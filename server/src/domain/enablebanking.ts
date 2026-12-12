/**
 * Synchronisation des comptes bancaires par Enable Banking, agrégateur DSP2 (accès aux comptes
 * de la plupart des banques européennes avec le consentement de leur titulaire).
 *
 * Doc : https://enablebanking.com/docs/api/latest/ — chaque appel est signé d'un JWT RS256
 * (clé privée de l'application enregistrée chez Enable Banking, `kid` = identifiant de l'application).
 *  1. GET /aspsps : banques disponibles d'un pays ;
 *  2. POST /auth : URL où la personne s'identifie chez sa banque, qui la renvoie vers notre
 *     adresse de retour avec un `code` ;
 *  3. POST /sessions : échange du code contre une session (comptes autorisés, fin du consentement) ;
 *  4. GET /accounts/{uid}/balances et /transactions : soldes et opérations comptabilisées.
 *
 * Tout ce qui est propre à Enable Banking (et aux conventions des banques) s'arrête ici : chaque
 * opération devient une CsvRow ordinaire, avec sa nature (carte, prélèvement, virement…) déduite
 * du code d'opération ISO 20022 fourni par la banque, puis suit le même chemin qu'un import de fichier.
 */
import { ESPACE_INSTANCE, espaceCourant } from '../acces.js';
import { chiffrer, dechiffrer } from '../secrets.js';
import { createPrivateKey, createSign, randomBytes, type KeyObject } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { DB } from '../db.js';
import type { CsvRow, NatureOperation } from './csv.js';
import { importerLignes, type ResultatImport } from './importer.js';
import { localDate } from './qonto.js';

export const ENABLE_BANKING_API = process.env.ENABLE_BANKING_API_URL || 'https://api.enablebanking.com';
export const FORMAT_EB = 'enablebanking-api';
/** Chemin de retour après l'identification à la banque (à déclarer dans l'application Enable Banking). */
export const CHEMIN_RETOUR = '/retour-banque';
/** Marge de recouvrement d'une synchronisation à la suivante (opérations comptabilisées en retard). */
const OVERLAP_DAYS = 10;
/** Une autorisation non terminée chez la banque expire au bout d'une heure. */
const JETON_DUREE_MS = 3_600_000;

export class EnableBankingError extends Error {
  /** Code d'erreur d'Enable Banking (ASPSP_ERROR, WRONG_TRANSACTIONS_PERIOD…), quand il est donné. */
  constructor(message: string, readonly status?: number, readonly code?: string) {
    super(message);
  }
}

/**
 * Erreurs de la banque elle-même (panne, maintenance, historique demandé qu'elle ne sert pas) : passagères
 * le plus souvent, elles ne mettent en cause ni la connexion ni les autres comptes.
 */
const ERREURS_BANQUE = new Set(['ASPSP_ERROR', 'ASPSP_TIMEOUT', 'WRONG_TRANSACTIONS_PERIOD']);
export const erreurBanque = (e: unknown): e is EnableBankingError => e instanceof EnableBankingError && !!e.code && ERREURS_BANQUE.has(e.code);

/** Historique que les banques servent sans nouvelle identification passé la première heure (DSP2). */
const HISTORIQUE_SANS_SCA_JOURS = 89;

export type Fetcher = (
  url: string,
  init: { method?: string; headers: Record<string, string>; body?: string },
) => Promise<{ ok: boolean; status: number; json(): Promise<any>; text(): Promise<string> }>;

/** En-têtes de la personne présente : la banque ne compte pas l'appel dans ses accès « en son absence » (4 par jour). */
export interface Psu {
  ip?: string;
  userAgent?: string;
}

// ---------------------------------------------------------------------------
// Application Enable Banking (variables d'environnement, sinon table setting)
// ---------------------------------------------------------------------------

export interface EbApplication {
  appId: string;
  privateKey: string;
}

export function ebApplication(db: DB, env = process.env): (EbApplication & { source: 'env' | 'config' }) | null {
  const envKey = env.ENABLE_BANKING_PRIVATE_KEY?.replace(/\\n/g, '\n') || (env.ENABLE_BANKING_PRIVATE_KEY_FILE ? readFileSync(env.ENABLE_BANKING_PRIVATE_KEY_FILE, 'utf8') : '');
  // L'application de l'environnement est celle de l'instance : elle ne sert qu'au premier espace.
  if (env.ENABLE_BANKING_APP_ID && envKey && espaceCourant(db) === ESPACE_INSTANCE) return { appId: env.ENABLE_BANKING_APP_ID, privateKey: envKey, source: 'env' };
  const get = db.prepare('SELECT value FROM setting WHERE key = ?').pluck();
  const appId = get.get('enablebanking_app_id') as string | undefined;
  const chiffre = get.get('enablebanking_private_key') as string | undefined;
  const privateKey = chiffre ? dechiffrer(chiffre) : undefined;
  return appId && privateKey ? { appId, privateKey, source: 'config' } : null;
}

export function saveEbApplication(db: DB, a: EbApplication | null): void {
  const set = db.prepare('INSERT INTO main.setting (key, value) VALUES (?, ?) ON CONFLICT (espace_id, key) DO UPDATE SET value = excluded.value');
  db.transaction(() => {
    if (!a) db.prepare("DELETE FROM main.setting WHERE key IN ('enablebanking_app_id', 'enablebanking_private_key')").run();
    else {
      set.run('enablebanking_app_id', a.appId.trim());
      set.run('enablebanking_private_key', chiffrer(a.privateKey.trim() + '\n'));
    }
  })();
}

/** Vérifie la clé privée (format PEM RSA) avant de l'enregistrer. */
export function checkPrivateKey(pem: string): KeyObject {
  try {
    const key = createPrivateKey(pem);
    if (key.asymmetricKeyType !== 'rsa') throw new Error();
    return key;
  } catch {
    throw new EnableBankingError('Clé privée illisible : collez le contenu du fichier .pem téléchargé à la création de l’application.', 400);
  }
}

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------

const b64url = (s: string | Buffer) => Buffer.from(s).toString('base64url');

/** JWT RS256 d'une heure (24 h au plus côté Enable Banking). */
export function ebJwt(app: EbApplication, now = Date.now()): string {
  const iat = Math.floor(now / 1000);
  const header = b64url(JSON.stringify({ typ: 'JWT', alg: 'RS256', kid: app.appId }));
  const body = b64url(JSON.stringify({ iss: 'enablebanking.com', aud: 'api.enablebanking.com', iat, exp: iat + 3600 }));
  const signature = createSign('RSA-SHA256').update(`${header}.${body}`).sign(checkPrivateKey(app.privateKey));
  return `${header}.${body}.${b64url(signature)}`;
}

export class EbClient {
  constructor(
    readonly app: EbApplication,
    readonly fetcher: Fetcher = fetch as unknown as Fetcher,
    readonly psu: Psu = {},
  ) {}

  async call(method: 'GET' | 'POST' | 'DELETE', path: string, { params, body }: { params?: [string, string][]; body?: unknown } = {}): Promise<any> {
    const url = new URL(path, ENABLE_BANKING_API);
    for (const [k, v] of params ?? []) url.searchParams.append(k, v);
    const headers: Record<string, string> = { Authorization: `Bearer ${ebJwt(this.app)}`, Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (this.psu.ip) headers['Psu-Ip-Address'] = this.psu.ip;
    if (this.psu.userAgent) headers['Psu-User-Agent'] = this.psu.userAgent;
    let res;
    try {
      res = await this.fetcher(url.toString(), { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    } catch (e) {
      throw new EnableBankingError(`Enable Banking injoignable : ${(e as Error).message}`);
    }
    if (res.ok) return res.json();
    const text = await res.text();
    let detail = text.slice(0, 200);
    let code: string | undefined;
    try {
      const j = JSON.parse(text);
      code = typeof j.error === 'string' ? j.error : undefined;
      detail = [j.message, j.detail && typeof j.detail === 'string' ? j.detail : null, j.error].filter(Boolean).join(' · ') || detail;
    } catch {
      /* texte brut */
    }
    if (res.status === 401) throw new EnableBankingError(`Application Enable Banking refusée : ${detail}`, 401, code);
    if (res.status === 429) throw new EnableBankingError('La banque limite le nombre d’accès par jour : réessayez plus tard.', 429, code);
    if (code === 'ASPSP_ERROR' || code === 'ASPSP_TIMEOUT')
      throw new EnableBankingError(
        'La banque n’a pas répondu correctement (incident de son côté, souvent passager) : réessayez dans quelques minutes. Si l’erreur dure plus de quelques heures, renouvelez l’accès à la banque.',
        res.status,
        code,
      );
    throw new EnableBankingError(`Enable Banking a répondu ${res.status} : ${detail}`, res.status, code);
  }
}

export interface EbAspsp {
  name: string;
  country: string;
  logo?: string;
  bic?: string;
  beta?: boolean;
  psu_types?: string[];
  maximum_consent_validity?: number;
}

/** Banques d'un pays (accès aux comptes). */
export async function listAspsps(client: EbClient, country: string): Promise<EbAspsp[]> {
  const body = await client.call('GET', '/aspsps', { params: [['country', country.toUpperCase()], ['service', 'AIS']] });
  return ((body?.aspsps ?? []) as EbAspsp[]).map((a) => ({
    name: a.name, country: a.country, logo: a.logo, bic: a.bic, beta: a.beta, psu_types: a.psu_types, maximum_consent_validity: a.maximum_consent_validity,
  }));
}

/** Application liée à la clé : environnement (bac à sable ou production) et adresses de retour déclarées. */
export async function getApplication(client: EbClient): Promise<{ name: string; environment: string; redirect_urls: string[]; active: boolean }> {
  const a = await client.call('GET', '/application');
  return { name: a?.name ?? '', environment: a?.environment ?? '', redirect_urls: a?.redirect_urls ?? [], active: a?.active !== false };
}

export interface EbAccountRef {
  uid: string;
  /** Identifiant du compte dans Budgeto : l'IBAN, sinon un identifiant stable fourni par Enable Banking. */
  numero: string;
  iban: string | null;
  nom: string;
  devise: string;
  hash: string | null;
  /**
   * Compte carte (carte à débit différé que la banque présente comme un compte) : 4 derniers chiffres
   * s'ils sont connus. `null` : compte ordinaire. Absent : connexion antérieure, à compléter.
   */
  carte?: { last4: string | null } | null;
}

export interface EbTransaction {
  entry_reference?: string | null;
  transaction_id?: string | null;
  transaction_amount: { amount: string; currency: string };
  credit_debit_indicator: 'CRDT' | 'DBIT';
  status: string;
  booking_date?: string | null;
  value_date?: string | null;
  transaction_date?: string | null;
  creditor?: { name?: string | null } | null;
  debtor?: { name?: string | null } | null;
  remittance_information?: string[] | null;
  balance_after_transaction?: { amount: string; currency: string } | null;
  bank_transaction_code?: { description?: string | null; code?: string | null; sub_code?: string | null } | null;
  merchant_category_code?: string | null;
  note?: string | null;
}

export interface EbBalance {
  name?: string;
  balance_amount: { amount: string; currency: string };
  balance_type: string;
  reference_date?: string | null;
  last_change_date_time?: string | null;
}

const normIban = (s: string) => s.replace(/\s/g, '').toUpperCase();

/** Compte d'une session → référence gardée par la connexion. */
export function accountRef(a: any): EbAccountRef {
  const iban = a?.account_id?.iban ? normIban(a.account_id.iban) : null;
  const other = a?.account_id?.other?.identification ? normIban(String(a.account_id.other.identification)) : null;
  const hash = a?.identification_hash ?? null;
  const numero = iban ?? other ?? `EB-${String(hash ?? a.uid).slice(0, 24)}`;
  return { uid: a.uid, numero, iban, nom: a?.name || a?.product || a?.details || numero, devise: a?.currency ?? 'EUR', hash, carte: iban ? null : carteDe(a) };
}

const MASQUE_CARTE = /^\d{0,6}[*xX•.]{4,}\d{4}$/;

/**
 * Un compte est une carte quand la banque le dit (cash_account_type CARD), quand son identifiant est
 * un numéro de carte masqué ou de schéma PAN. Les 4 derniers chiffres viennent du numéro ou du nom.
 */
export function carteDe(a: any): { last4: string | null } | null {
  const ids = [a?.account_id, ...((a?.all_account_ids ?? []) as any[])].filter(Boolean);
  const autres = ids.map((x) => x?.other ?? x).filter((o) => o?.identification);
  const masque = autres.map((o) => String(o.identification).replace(/\s/g, '')).find((id) => MASQUE_CARTE.test(id));
  const pan = autres.find((o) => /PAN/i.test(String(o.scheme_name ?? '')));
  const type = String(a?.cash_account_type ?? '').toUpperCase() === 'CARD';
  if (!type && !masque && !pan) return null;
  const source = masque ?? (pan ? String(pan.identification) : '') ?? '';
  const last4 = /(\d{4})\D*$/.exec(source)?.[1] ?? /(\d{4})\s*\)?\s*$/.exec(String(a?.name ?? a?.details ?? ''))?.[1] ?? null;
  return { last4 };
}

/** Comptes carte d'une connexion antérieure à leur reconnaissance : l'identifiant ou le nom suffisent. */
function carteSansDetail(ref: EbAccountRef): { last4: string | null } | null {
  if (ref.carte !== undefined) return ref.carte;
  if (ref.iban) return null;
  if (MASQUE_CARTE.test(ref.numero)) return { last4: ref.numero.slice(-4) };
  if (/\bcarte\b|\bcard\b|\bvisa\b|mastercard/i.test(ref.nom)) return { last4: /(\d{4})\D*$/.exec(ref.nom)?.[1] ?? null };
  return null;
}

/**
 * Opérations comptabilisées d'un compte (toutes les pages). Sans date de début : l'historique le plus long
 * proposé par la banque. Passé l'heure qui suit l'identification, bien des banques ne servent plus que les
 * 90 derniers jours et certaines échouent (ASPSP_ERROR) au lieu de s'arrêter là : la lecture est alors
 * reprise sur ces 90 jours.
 */
export async function fetchTransactions(client: EbClient, uid: string, dateFrom: string | null, now = new Date()): Promise<EbTransaction[]> {
  try {
    return await lireTransactions(client, uid, dateFrom);
  } catch (e) {
    const repli = new Date(now.getTime() - HISTORIQUE_SANS_SCA_JOURS * 86_400_000).toISOString().slice(0, 10);
    if (!erreurBanque(e) || (dateFrom && dateFrom >= repli)) throw e;
    return lireTransactions(client, uid, repli);
  }
}

async function lireTransactions(client: EbClient, uid: string, dateFrom: string | null): Promise<EbTransaction[]> {
  const out: EbTransaction[] = [];
  let continuation: string | null = null;
  for (let page = 0; page < 500; page++) {
    const params: [string, string][] = [];
    if (dateFrom) params.push(['date_from', dateFrom]);
    else params.push(['strategy', 'longest']);
    if (continuation) params.push(['continuation_key', continuation]);
    const body = await client.call('GET', `/accounts/${encodeURIComponent(uid)}/transactions`, { params });
    out.push(...((body?.transactions ?? []) as EbTransaction[]));
    continuation = body?.continuation_key || null;
    if (!continuation) break;
  }
  return out;
}

export async function fetchBalances(client: EbClient, uid: string): Promise<EbBalance[]> {
  const body = await client.call('GET', `/accounts/${encodeURIComponent(uid)}/balances`);
  return (body?.balances ?? []) as EbBalance[];
}

// ---------------------------------------------------------------------------
// Conversion en lignes d'import
// ---------------------------------------------------------------------------

const cents = (amount: string | number) => Math.round(Number(String(amount).replace(',', '.')) * 100);
const clean = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();

/**
 * Nature d'une opération d'après le code d'opération ISO 20022 (domaine, famille, sous-famille)
 * que la banque transmet, puis le code commerçant (paiement carte), puis les préfixes de libellé
 * usuels des banques françaises quand la banque ne transmet aucun code.
 */
export function natureEb(t: EbTransaction, libelle: string): { nature: NatureOperation | null; carteReglee: string | null } {
  const credit = t.credit_debit_indicator === 'CRDT';
  const reglee = carteReglee(libelle);
  if (reglee) return { nature: 'reglement_carte', carteReglee: reglee };
  const btc = t.bank_transaction_code;
  const code = [btc?.code, btc?.sub_code].filter(Boolean).join('-').toUpperCase();
  const desc = clean(btc?.description);
  const byCode: [RegExp, NatureOperation, NatureOperation?][] = [
    [/\b(CWDL|ATMW?)\b/, 'retrait'],
    [/\b(CCRD|POSD|POSP|SMRT|CDPT)\b/, 'carte', 'avoir_carte'],
    [/\b(RDDT|IDDT|DDBT|DD|PMDD|UPDD|ESDD|BBDD)\b/, 'prelevement'],
    [/\b(CHK|CCHQ|BCHQ|CQRV|ICHQ|RCHQ|URCQ|UPCQ)\b/, 'cheque', 'remise_cheque'],
    [/\b(FEES|COMM|CHRG|COMI|ADBA)\b/, 'frais'],
    [/\b(INTR|INTE)\b/, 'interet'],
    [/\b(ICDT|RCDT|ESCT|STDO|SDVA|XBCT|DMCT|BOOK|ACMT|TRF|ESCI)\b/, 'virement'],
  ];
  for (const [re, debit, avoir] of byCode) if (re.test(code)) return { nature: credit && avoir ? avoir : debit, carteReglee: null };
  if (t.merchant_category_code) return { nature: credit ? 'avoir_carte' : 'carte', carteReglee: null };
  const n = natureLibelle(`${desc} ${libelle}`.trim()) ?? natureLibelle(libelle);
  if (n === 'carte' && credit) return { nature: 'avoir_carte', carteReglee: null };
  if (n === 'cheque' && credit) return { nature: 'remise_cheque', carteReglee: null };
  return { nature: n, carteReglee: null };
}

/** Préfixes de libellé usuels des banques françaises (en dernier recours). */
function natureLibelle(s: string): NatureOperation | null {
  const rules: [RegExp, NatureOperation][] = [
    [/^(PRLV|PRELEVEMENT|PRÉLÈVEMENT|PRELEV)\b/i, 'prelevement'],
    [/^(CB|CARTE|PAIEMENT (PAR )?CARTE|ACHAT CB|PAIEMENT CB|FACTURE CARTE)\b/i, 'carte'],
    [/^(AVOIR|REMBOURSEMENT CB)\b/i, 'avoir_carte'],
    [/^(RETRAIT|RET DAB|DAB)\b/i, 'retrait'],
    [/^(CHQ|CHEQUE|CHÈQUE)\b/i, 'cheque'],
    [/^(REMISE( DE)? CH)/i, 'remise_cheque'],
    [/^(FRAIS|COMMISSION|COTISATION|COTIS)\b/i, 'frais'],
    [/^(INTERETS?|INTÉRÊTS?|INTER\.?\s*BRUTS)\b/i, 'interet'],
    [/^(VIR|VIREMENT|VRT)\b/i, 'virement'],
  ];
  for (const [re, n] of rules) if (re.test(s)) return n;
  return null;
}

/** Règlement d'une carte à débit différé : « relevé différé carte 4810********6565 », « facture carte … ». */
function carteReglee(libelle: string): string | null {
  if (!/(diff[ée]r[ée]|relev[ée]|total|facture)\b/i.test(libelle)) return null;
  const m = /(?:carte|cb)\s*(?:n[°o]?\s*)?\d{4,6}[*xX•.]{4,}(\d{4})\b/i.exec(libelle);
  return m ? m[1] : null;
}

/** Opérations d'un compte → lignes d'import, du plus ancien au plus récent. Le solde n'est gardé que sur la dernière opération de chaque jour. */
export function toRows(account: EbAccountRef, txs: EbTransaction[], { carte = false } = {}): CsvRow[] {
  const booked = txs
    .filter((t) => (t.status ?? 'BOOK') === 'BOOK' && (t.booking_date || t.value_date || t.transaction_date) && cents(t.transaction_amount.amount) !== 0)
    .map((t, i) => ({ t, i, d: (t.booking_date || t.value_date || t.transaction_date)! }))
    // Ordre stable : par date, puis dans l'ordre rendu par la banque.
    .sort((a, b) => a.d.localeCompare(b.d) || a.i - b.i);
  const rows = booked.map(({ t, d }, i): CsvRow => {
    // « XXX » : pas de devise (certaines banques la donnent ainsi pour une carte) ; les montants sont alors en euros.
    if (t.transaction_amount.currency && !['EUR', 'XXX'].includes(t.transaction_amount.currency))
      throw new EnableBankingError(`Devise non prise en charge : ${t.transaction_amount.currency} (compte ${account.nom})`);
    const credit = t.credit_debit_indicator === 'CRDT';
    const contrepartie = clean(credit ? t.debtor?.name : t.creditor?.name);
    const remittance = clean((t.remittance_information ?? []).join(' '));
    const libelle = remittance || contrepartie || clean(t.bank_transaction_code?.description) || '(sans libellé)';
    const { nature, carteReglee: reglee } = natureEb(t, libelle);
    // Sur un compte carte, toute opération est un achat (ou un avoir) : sa date est celle de l'achat.
    const achat = carte
      ? t.transaction_date || d
      : t.transaction_date && t.transaction_date !== d && (nature === 'carte' || nature === 'avoir_carte') ? t.transaction_date : null;
    const ref = t.entry_reference || t.transaction_id;
    const amount = Math.abs(cents(t.transaction_amount.amount));
    return {
      line: i + 1,
      dateOp: d,
      dateValeur: t.value_date || d,
      libelle,
      libelleSuggere: contrepartie && contrepartie !== libelle ? contrepartie : null,
      // Code commerçant des paiements carte, quand la banque le transmet.
      categorie: /^\d{4}$/.test(t.merchant_category_code ?? '') ? t.merchant_category_code! : null,
      categorieParente: null,
      sourceCategorie: 'mcc',
      montant: credit ? amount : -amount,
      commentaire: clean(t.note) || null,
      numero: account.numero,
      libelleCompte: account.nom,
      solde: null,
      pointage: null,
      isCard: carte,
      last4: carte ? (account.carte?.last4 ?? null) : null,
      dateAchat: achat,
      // Référence de la banque, propre au compte : stable d'une synchronisation à l'autre.
      idExterne: ref ? `eb:${account.hash ?? account.numero}:${ref}` : null,
      nature: carte ? (credit ? 'avoir_carte' : 'carte') : nature,
      carteReglee: carte ? null : reglee,
    };
  });
  if (carte) {
    // Le remboursement mensuel apparaît parfois au crédit du compte carte : il est déjà sur le compte
    // courant (règlement de la carte), il n'est pas un avoir.
    return rows.filter((r, i) => !(r.montant > 0 && (natureEb(booked[i].t, r.libelle).nature === 'reglement_carte' || REMBOURSEMENT_CARTE.test(r.libelle))));
  }
  const lastOfDay = new Map<string, number>();
  rows.forEach((r, i) => lastOfDay.set(r.dateOp, i));
  for (const i of lastOfDay.values()) {
    const b = booked[i].t.balance_after_transaction;
    if (b?.amount != null) rows[i].solde = cents(b.amount);
  }
  return rows;
}

const REMBOURSEMENT_CARTE = /relev[ée]|d[ée]bit\s+diff[ée]r[ée]|remboursement|pr[ée]l[èe]vement|\bprlv\b|r[èe]glement/i;

/** Solde à retenir parmi ceux que la banque donne : comptable d'abord, puis disponible. */
export function pickBalance(balances: EbBalance[]): EbBalance | null {
  const order = ['CLBD', 'ITBD', 'XPCD', 'CLAV', 'ITAV', 'VALU', 'OTHR', 'INFO'];
  const eur = balances.filter((b) => !b.balance_amount.currency || b.balance_amount.currency === 'EUR');
  return [...eur].sort((a, b) => (order.indexOf(a.balance_type) + 1 || 99) - (order.indexOf(b.balance_type) + 1 || 99))[0] ?? null;
}

// ---------------------------------------------------------------------------
// Connexions (une par banque)
// ---------------------------------------------------------------------------

export interface Connexion {
  id: number;
  fournisseur: string;
  banque: string;
  pays: string;
  psu_type: string;
  etat: 'en_attente' | 'active' | 'expiree' | 'revoquee';
  session_id: string | null;
  valide_jusqu_au: string | null;
  comptes: EbAccountRef[];
  utilisateur_id: number | null;
  cree_le: string;
  derniere_synchro: string | null;
  derniere_erreur: string | null;
}

function row(r: any): Connexion {
  const c = { ...r, comptes: JSON.parse(r.comptes || '[]') } as Connexion & { jeton_retour?: string };
  delete c.jeton_retour;
  delete (c as any).jeton_expire_le;
  // Consentement échu : la banque refusera l'accès, il faut le renouveler.
  if (c.etat === 'active' && c.valide_jusqu_au && Date.parse(c.valide_jusqu_au) < Date.now()) c.etat = 'expiree';
  return c;
}

/** Connexions établies (les autorisations abandonnées ne sont pas montrées). */
export function listConnexions(db: DB): Connexion[] {
  return (db.prepare("SELECT * FROM connexion_bancaire WHERE session_id IS NOT NULL ORDER BY banque, id").all() as any[]).map(row);
}

export function getConnexion(db: DB, id: number): Connexion | null {
  const r = db.prepare('SELECT * FROM connexion_bancaire WHERE id = ?').get(id);
  return r ? row(r) : null;
}

/** Durée maximale du consentement : celle de la banque, plafonnée à 180 jours. */
function validUntil(aspsp: EbAspsp | undefined, now = Date.now()): string {
  const max = Math.min(aspsp?.maximum_consent_validity ?? 90 * 86_400, 180 * 86_400);
  return new Date(now + max * 1000).toISOString();
}

/**
 * Démarre la connexion à une banque (ou le renouvellement d'une connexion) : renvoie l'URL où la
 * personne s'identifie. La banque la renvoie ensuite sur l'adresse de retour, avec le jeton (`state`).
 */
export async function startAuthorization(
  db: DB,
  client: EbClient,
  input: { banque: string; pays: string; psuType?: string; redirectUrl: string; utilisateurId?: number | null; connexionId?: number | null },
): Promise<{ url: string; connexionId: number }> {
  const pays = input.pays.toUpperCase();
  const aspsps = await listAspsps(client, pays);
  const aspsp = aspsps.find((a) => a.name === input.banque);
  if (!aspsp) throw new EnableBankingError(`Banque inconnue d’Enable Banking : ${input.banque} (${pays}).`, 400);
  const psuType = input.psuType === 'business' ? 'business' : 'personal';
  const jeton = randomBytes(24).toString('base64url');
  const expire = new Date(Date.now() + JETON_DUREE_MS).toISOString();
  let id = input.connexionId ?? null;
  if (id) {
    const c = getConnexion(db, id);
    if (!c) throw new EnableBankingError('Connexion introuvable.', 404);
    db.prepare('UPDATE main.connexion_bancaire SET jeton_retour = ?, jeton_expire_le = ? WHERE id = ?').run(jeton, expire, id);
  } else {
    id = Number(
      db.prepare('INSERT INTO main.connexion_bancaire (banque, pays, psu_type, jeton_retour, jeton_expire_le, utilisateur_id) VALUES (?, ?, ?, ?, ?, ?)')
        .run(aspsp.name, pays, psuType, jeton, expire, input.utilisateurId ?? null).lastInsertRowid,
    );
  }
  const body = await client.call('POST', '/auth', {
    body: {
      access: { valid_until: validUntil(aspsp) },
      aspsp: { name: aspsp.name, country: pays },
      state: jeton,
      redirect_url: input.redirectUrl,
      psu_type: psuType,
      language: 'fr',
    },
  });
  if (!body?.url) throw new EnableBankingError('Enable Banking n’a pas donné d’adresse d’identification.');
  return { url: body.url as string, connexionId: id };
}

/** Retour de la banque : échange le code contre une session, enregistre les comptes autorisés. */
export async function completeAuthorization(db: DB, client: EbClient, { code, state }: { code: string; state: string }): Promise<Connexion> {
  const r = db.prepare('SELECT * FROM connexion_bancaire WHERE jeton_retour = ?').get(state) as any;
  if (!r) throw new EnableBankingError('Retour de la banque inattendu : relancez la connexion depuis Budgeto.', 400);
  if (r.jeton_expire_le && Date.parse(r.jeton_expire_le) < Date.now()) throw new EnableBankingError('L’autorisation a expiré : relancez la connexion.', 400);
  const s = await client.call('POST', '/sessions', { body: { code } });
  const comptes = ((s?.accounts ?? []) as any[]).map(accountRef);
  const ancienne = r.session_id as string | null;
  db.prepare(`UPDATE main.connexion_bancaire SET session_id = ?, valide_jusqu_au = ?, comptes = ?, etat = 'active', jeton_retour = NULL,
      jeton_expire_le = NULL, derniere_erreur = NULL WHERE id = ?`)
    .run(s.session_id, s?.access?.valid_until ?? null, JSON.stringify(comptes), r.id);
  // Renouvellement : l'ancienne session est close (sans bloquer si la banque l'a déjà fermée).
  if (ancienne && ancienne !== s.session_id) await client.call('DELETE', `/sessions/${encodeURIComponent(ancienne)}`).catch(() => undefined);
  db.prepare("DELETE FROM main.connexion_bancaire WHERE session_id IS NULL AND jeton_expire_le < datetime('now')").run();
  const c = getConnexion(db, r.id)!;
  enregistrerComptes(db, c);
  return c;
}

/**
 * Comptes donnés par la banque : chacun devient un compte de Budgeto, non suivi tant que l'utilisateur ne l'a pas
 * choisi. Un compte déjà connu (importé par fichier, connexion renouvelée) est rattaché à la connexion tel quel.
 */
export function enregistrerComptes(db: DB, c: Connexion): void {
  const connu = db.prepare('SELECT id FROM compte WHERE numero = ?').pluck();
  db.transaction(() => {
    for (const a of c.comptes) {
      const id = connu.get(a.numero) as number | undefined;
      if (id) db.prepare("UPDATE main.compte SET connexion_id = ?, source = 'eb', institution = COALESCE(institution, ?) WHERE id = ?").run(c.id, c.banque, id);
      else
        db.prepare("INSERT INTO main.compte (nom, numero, institution, source, connexion_id, carte, suivi) VALUES (?, ?, ?, 'eb', ?, ?, 0)").run(
          a.nom, a.numero, c.banque, c.id, carteSansDetail(a) ? 1 : 0,
        );
    }
  })();
}

/**
 * Retire une connexion : la session est close chez Enable Banking (et le consentement à la banque avec).
 * Les comptes et leurs opérations restent, sauf `supprimerComptes`.
 */
export async function removeConnexion(db: DB, client: EbClient | null, id: number, { supprimerComptes = false } = {}): Promise<void> {
  const c = getConnexion(db, id);
  if (!c) return;
  if (client && c.session_id) await client.call('DELETE', `/sessions/${encodeURIComponent(c.session_id)}`).catch(() => undefined);
  db.transaction(() => {
    // Les comptes jamais suivis n'ont rien à garder.
    db.prepare(`DELETE FROM main.compte WHERE connexion_id = ?${supprimerComptes ? '' : ' AND suivi = 0'}`).run(id);
    db.prepare('DELETE FROM main.connexion_bancaire WHERE id = ?').run(id);
  })();
}

/** Retire toutes les connexions (changement ou suppression de l'application : leurs sessions lui appartiennent). */
export async function removeAllConnexions(db: DB, client: EbClient | null, opts: { supprimerComptes?: boolean } = {}): Promise<number> {
  const ids = db.prepare('SELECT id FROM connexion_bancaire').pluck().all() as number[];
  for (const id of ids) await removeConnexion(db, client, id, opts);
  return ids.length;
}

// ---------------------------------------------------------------------------
// Synchronisation
// ---------------------------------------------------------------------------

/** Message gardé sur la connexion quand des comptes n'ont pas pu être lus. */
function avertissementComptes(banque: string, comptes: string[]): string | null {
  if (!comptes.length) return null;
  return `${banque} n’a pas servi ${comptes.length > 1 ? 'les comptes' : 'le compte'} ${comptes.join(', ')} (incident de son côté) : réessayez dans quelques minutes, les opérations manquantes seront reprises. Si cela dure plus de quelques heures, renouvelez l’accès à la banque.`;
}

function requireActive(c: Connexion | null): Connexion {
  if (!c || !c.session_id) throw new EnableBankingError('Connexion bancaire introuvable.', 404);
  if (c.etat === 'expiree') throw new EnableBankingError(`Le consentement donné à ${c.banque} a expiré : renouvelez la connexion.`, 409);
  if (c.etat !== 'active') throw new EnableBankingError(`La connexion à ${c.banque} n’est pas active.`, 409);
  return c;
}

export interface SyncConnexion extends ResultatImport {
  avertissement: string | null;
}

/**
 * Importe les nouvelles opérations des comptes suivis de la connexion (depuis la dernière importée moins une
 * marge, ou tout l'historique servi par la banque), puis enregistre le solde donné par la banque.
 */
export async function syncConnexion(db: DB, client: EbClient, id: number, utilisateurId: number | null = null): Promise<SyncConnexion> {
  const c = requireActive(getConnexion(db, id));
  const suivis = db.prepare('SELECT id, numero, nom FROM compte WHERE connexion_id = ? AND suivi = 1').all(id) as { id: number; numero: string; nom: string }[];
  const lastDate = db.prepare('SELECT MAX(date_op) FROM "transaction" WHERE compte_id = ? AND format = ?').pluck();
  const today = localDate(new Date().toISOString());
  const rows: CsvRow[] = [];
  const soldes: { compteId: number; montant: number; date: string }[] = [];
  const comptesEnErreur: string[] = [];
  let derniereErreurBanque: EnableBankingError | null = null;
  let lus = 0;
  try {
    for (const compte of suivis) {
      const a = c.comptes.find((x) => x.numero === compte.numero);
      // Compte que la banque ne donne plus dans ce consentement.
      if (!a) continue;
      lus++;
      const carte = carteSansDetail(a);
      const last = lastDate.get(compte.id, FORMAT_EB) as string | null;
      const from = last ? new Date(Date.parse(last + 'T00:00:00Z') - OVERLAP_DAYS * 86_400_000).toISOString().slice(0, 10) : null;
      let txs: EbTransaction[];
      try {
        txs = await fetchTransactions(client, a.uid, from);
      } catch (e) {
        // Un compte que la banque ne sert pas n'empêche pas d'importer les autres ; ses opérations
        // seront reprises (depuis la dernière importée) à la synchronisation suivante.
        if (!erreurBanque(e)) throw e;
        derniereErreurBanque = e;
        comptesEnErreur.push(compte.nom);
        continue;
      }
      rows.push(...toRows({ ...a, carte }, txs, { carte: !!carte }));
      // L'encours d'une carte n'est pas le solde d'un compte.
      if (carte) continue;
      const b = pickBalance(await fetchBalances(client, a.uid).catch((e) => {
        if (erreurBanque(e)) return [] as EbBalance[];
        throw e;
      }));
      if (b) soldes.push({ compteId: compte.id, montant: cents(b.balance_amount.amount), date: b.reference_date && b.reference_date <= today ? b.reference_date : today });
    }
    // Aucun compte servi : l'erreur de la banque, telle quelle.
    if (derniereErreurBanque && comptesEnErreur.length === lus) throw derniereErreurBanque;
  } catch (e) {
    const msg = (e as Error).message;
    // Session close ou consentement retiré côté banque.
    const revoked = e instanceof EnableBankingError && (e.status === 401 || e.status === 403 || e.status === 422) && /session|consent|expired|revoked|closed/i.test(msg);
    db.prepare('UPDATE main.connexion_bancaire SET derniere_erreur = ?, etat = CASE WHEN ? THEN \'expiree\' ELSE etat END WHERE id = ?').run(msg, revoked ? 1 : 0, id);
    throw e;
  }
  const avertissement = avertissementComptes(c.banque, comptesEnErreur);
  const resultat = importerLignes(db, { source: 'eb', nom: c.banque, format: FORMAT_EB, rows, utilisateurId });
  db.transaction(() => {
    const set = db.prepare("UPDATE main.compte SET solde = ?, solde_date = ?, solde_manuel = 0 WHERE id = ?");
    for (const s of soldes) set.run(s.montant, s.date, s.compteId);
    db.prepare("UPDATE main.compte SET derniere_synchro = datetime('now') WHERE connexion_id = ? AND suivi = 1").run(id);
    db.prepare("UPDATE main.connexion_bancaire SET derniere_synchro = datetime('now'), derniere_erreur = ? WHERE id = ?").run(avertissement, id);
  })();
  return { ...resultat, avertissement };
}
