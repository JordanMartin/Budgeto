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
import { cancelImport, commitSources, previewSources, type ImportPreview, type ImportSource } from './importer.js';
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
  comptes_ignores: string[];
  /** Compte carte de la banque (numéro) → carte de Budgeto, quand on l'a choisie. */
  cartes: Record<string, number>;
  utilisateur_id: number | null;
  cree_le: string;
  derniere_synchro: string | null;
  derniere_erreur: string | null;
}

function row(r: any): Connexion {
  const c = { ...r, comptes: JSON.parse(r.comptes || '[]'), comptes_ignores: JSON.parse(r.comptes_ignores || '[]'), cartes: JSON.parse(r.cartes || '{}') } as Connexion & { jeton_retour?: string };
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
  return getConnexion(db, r.id)!;
}

/** Imports Enable Banking (non annulés) des comptes d'une connexion. */
function importsDe(db: DB, c: Connexion): number[] {
  const numeros = c.comptes.map((a) => a.numero);
  if (!numeros.length) return [];
  const marks = numeros.map(() => '?').join(',');
  const cartes = c.comptes.map((a) => (carteSansDetail(a) ? carteLiee(db, c, a)?.id : undefined)).filter((x): x is number => x != null);
  const parCarte = cartes.length
    ? ` OR b.id IN (SELECT import_batch_id FROM "transaction" WHERE card_id IN (${cartes.map(() => '?').join(',')}))`
    : '';
  return db.prepare(
    `SELECT DISTINCT b.id FROM import_batch b JOIN import_batch_compte bc ON bc.batch_id = b.id JOIN account a ON a.id = bc.account_id
     WHERE b.format = ? AND b.statut = 'imported' AND (a.numero IN (${marks}) OR UPPER(REPLACE(a.iban, ' ', '')) IN (${marks})${parCarte})`,
  ).pluck().all(FORMAT_EB, ...numeros, ...numeros, ...cartes) as number[];
}

/**
 * Retire une connexion : la session est close chez Enable Banking (et le consentement à la banque avec).
 * Les opérations importées restent, sauf `supprimerOperations` : ses imports sont alors annulés.
 */
export async function removeConnexion(db: DB, client: EbClient | null, id: number, { supprimerOperations = false } = {}): Promise<{ importsAnnules: number }> {
  const c = getConnexion(db, id);
  if (!c) return { importsAnnules: 0 };
  if (client && c.session_id) await client.call('DELETE', `/sessions/${encodeURIComponent(c.session_id)}`).catch(() => undefined);
  const batches = supprimerOperations ? importsDe(db, c) : [];
  for (const b of batches) cancelImport(db, b);
  db.prepare('DELETE FROM main.connexion_bancaire WHERE id = ?').run(id);
  cache.delete(id);
  return { importsAnnules: batches.length };
}

/** Retire toutes les connexions (changement ou suppression de l'application : leurs sessions lui appartiennent). */
export async function removeAllConnexions(db: DB, client: EbClient | null, opts: { supprimerOperations?: boolean } = {}): Promise<{ connexions: number; importsAnnules: number }> {
  const ids = db.prepare('SELECT id FROM connexion_bancaire').pluck().all() as number[];
  let importsAnnules = 0;
  for (const id of ids) importsAnnules += (await removeConnexion(db, client, id, opts)).importsAnnules;
  return { connexions: ids.length, importsAnnules };
}

export function setCompteIgnore(db: DB, id: number, numero: string, ignore: boolean): void {
  const c = getConnexion(db, id);
  if (!c) return;
  const set = new Set(c.comptes_ignores);
  if (ignore) set.add(normIban(numero));
  else set.delete(normIban(numero));
  db.prepare('UPDATE main.connexion_bancaire SET comptes_ignores = ? WHERE id = ?').run(JSON.stringify([...set]), id);
}

export interface CarteBudgeto {
  id: number;
  numero_masque: string;
  last4: string;
  account_id: number;
}

/**
 * Carte de Budgeto d'un compte carte de la banque : celle choisie, sinon celle de même numéro, sinon la
 * seule carte de Budgeto qui finit par les mêmes 4 chiffres (carte d'abord importée par fichier).
 */
export function carteLiee(db: DB, c: Connexion, ref: EbAccountRef): CarteBudgeto | null {
  const cols = 'SELECT id, numero_masque, last4, account_id FROM card';
  const lien = c.cartes[ref.numero];
  if (lien) return (db.prepare(`${cols} WHERE id = ?`).get(lien) as CarteBudgeto | undefined) ?? null;
  const meme = db.prepare(`${cols} WHERE numero_masque = ?`).get(ref.numero) as CarteBudgeto | undefined;
  if (meme) return meme;
  const last4 = carteSansDetail(ref)?.last4;
  if (!last4) return null;
  const memes4 = db.prepare(`${cols} WHERE last4 = ? AND date_fin IS NULL`).all(last4) as CarteBudgeto[];
  return memes4.length === 1 ? memes4[0] : null;
}

/** Choisit (ou retire, avec `null`) la carte de Budgeto d'un compte carte de la connexion. */
export function setCarteLiee(db: DB, id: number, numero: string, cardId: number | null): void {
  const c = getConnexion(db, id);
  if (!c) return;
  const cartes = { ...c.cartes };
  if (cardId) cartes[numero] = cardId;
  else delete cartes[numero];
  db.prepare('UPDATE main.connexion_bancaire SET cartes = ? WHERE id = ?').run(JSON.stringify(cartes), id);
  cache.delete(id);
}

/** Est-ce un compte carte (déduit sans appel à la banque pour une connexion antérieure) ? */
export function estCarte(ref: EbAccountRef): { last4: string | null } | null {
  return carteSansDetail(ref);
}

/**
 * Connexion antérieure à la reconnaissance des cartes : le détail de chaque compte est relu une fois à la
 * banque pour savoir lesquels sont des cartes.
 */
export async function completerComptes(db: DB, client: EbClient, c: Connexion): Promise<Connexion> {
  if (c.etat !== 'active' || !c.comptes.some((a) => a.carte === undefined)) return c;
  const comptes: EbAccountRef[] = [];
  for (const a of c.comptes) {
    if (a.carte !== undefined) comptes.push(a);
    else {
      const detail = await client.call('GET', `/accounts/${encodeURIComponent(a.uid)}/details`).catch(() => null);
      comptes.push({ ...a, carte: detail ? (a.iban ? null : carteDe(detail) ?? carteSansDetail({ ...a, carte: undefined })) : carteSansDetail(a) });
    }
  }
  db.prepare('UPDATE main.connexion_bancaire SET comptes = ? WHERE id = ?').run(JSON.stringify(comptes), c.id);
  return { ...c, comptes };
}

// ---------------------------------------------------------------------------
// Synchronisation
// ---------------------------------------------------------------------------

export interface EbSync {
  sources: ImportSource[];
  soldes: { numero: string; montant: number; date: string }[];
  /** Sources des comptes cartes sans carte de Budgeto choisie : montrées dans l'aperçu, laissées de côté à la synchronisation. */
  cartesARegler?: string[];
  /** Comptes que la banque n'a pas servis cette fois (incident de son côté) : repris à la prochaine synchronisation. */
  comptesEnErreur?: string[];
  avertissement?: string | null;
}

/** Message gardé sur la connexion quand des comptes n'ont pas pu être lus. */
function avertissementComptes(banque: string, comptes: string[]): string | null {
  if (!comptes.length) return null;
  return `${banque} n’a pas servi ${comptes.length > 1 ? 'les comptes' : 'le compte'} ${comptes.join(', ')} (incident de son côté) : réessayez dans quelques minutes, les opérations manquantes seront reprises. Si cela dure plus de quelques heures, renouvelez l’accès à la banque.`;
}

/**
 * Lecture récente gardée quelques minutes : l'aperçu puis la validation ne coûtent qu'un accès à la
 * banque (certaines limitent le nombre d'accès par jour).
 */
const cache = new Map<number, { at: number; sync: EbSync }>();
const CACHE_MS = 10 * 60_000;

function requireActive(c: Connexion | null): Connexion {
  if (!c || !c.session_id) throw new EnableBankingError('Connexion bancaire introuvable.', 404);
  if (c.etat === 'expiree') throw new EnableBankingError(`Le consentement donné à ${c.banque} a expiré : renouvelez la connexion.`, 409);
  if (c.etat !== 'active') throw new EnableBankingError(`La connexion à ${c.banque} n’est pas active.`, 409);
  return c;
}

export async function fetchConnexion(db: DB, client: EbClient, id: number, { fresh = false } = {}): Promise<EbSync> {
  const hit = cache.get(id);
  if (!fresh && hit && Date.now() - hit.at < CACHE_MS) return hit.sync;
  const c = await completerComptes(db, client, requireActive(getConnexion(db, id)));
  const lastCarte = db.prepare(
    `SELECT MAX(t.date_op) FROM "transaction" t JOIN import_batch b ON b.id = t.import_batch_id
     WHERE b.format = ? AND b.statut = 'imported' AND t.card_id = ?`,
  ).pluck();
  const lastDate = db.prepare(
    `SELECT MAX(t.date_op) FROM "transaction" t JOIN import_batch b ON b.id = t.import_batch_id
     JOIN account a ON a.id = t.account_id
     WHERE b.format = ? AND b.statut = 'imported' AND (a.numero = @n OR UPPER(REPLACE(a.iban, ' ', '')) = @n)`,
  ).pluck();
  const today = localDate(new Date().toISOString());
  const sources: ImportSource[] = [];
  const soldes: EbSync['soldes'] = [];
  const cartesARegler: string[] = [];
  const comptesEnErreur: string[] = [];
  let derniereErreurBanque: EnableBankingError | null = null;
  const suivis = c.comptes.filter((a) => !c.comptes_ignores.includes(a.numero));
  try {
    for (const a of suivis) {
      const carte = carteSansDetail(a);
      const liee = carte ? carteLiee(db, c, a) : null;
      const last = (carte ? (liee ? lastCarte.get(FORMAT_EB, liee.id) : null) : lastDate.get(FORMAT_EB, { n: a.numero })) as string | null;
      const from = last ? new Date(Date.parse(last + 'T00:00:00Z') - OVERLAP_DAYS * 86_400_000).toISOString().slice(0, 10) : null;
      let txs: EbTransaction[];
      try {
        txs = await fetchTransactions(client, a.uid, from);
      } catch (e) {
        // Un compte que la banque ne sert pas n'empêche pas d'importer les autres ; ses opérations
        // seront reprises (depuis la dernière importée) à la synchronisation suivante.
        if (!erreurBanque(e)) throw e;
        derniereErreurBanque = e;
        comptesEnErreur.push(a.nom);
        continue;
      }
      let rows = toRows({ ...a, carte }, txs, { carte: !!carte });
      // Les opérations d'un compte carte vont sur la carte de Budgeto (et donc sur son compte) ;
      // sans carte choisie, elles restent « carte inconnue » et la connexion est à configurer.
      if (carte) rows = rows.map((r) => ({ ...r, numero: liee?.numero_masque ?? a.numero, last4: liee?.last4 ?? carte.last4 ?? a.numero.slice(-4) }));
      sources.push({ name: `${c.banque} · ${a.nom}`, banque: c.banque, parsed: { rows, errors: [], format: FORMAT_EB } });
      if (carte && !liee) cartesARegler.push(`${c.banque} · ${a.nom}`);
      // L'encours d'une carte n'est pas le solde d'un compte.
      if (carte) continue;
      const b = pickBalance(await fetchBalances(client, a.uid).catch((e) => {
        if (erreurBanque(e)) return [] as EbBalance[];
        throw e;
      }));
      if (b) soldes.push({ numero: a.numero, montant: cents(b.balance_amount.amount), date: b.reference_date && b.reference_date <= today ? b.reference_date : today });
    }
    // Aucun compte servi : l'erreur de la banque, telle quelle.
    if (derniereErreurBanque && comptesEnErreur.length === suivis.length) throw derniereErreurBanque;
  } catch (e) {
    const msg = (e as Error).message;
    // Session close ou consentement retiré côté banque.
    const revoked = e instanceof EnableBankingError && (e.status === 401 || e.status === 403 || e.status === 422) && /session|consent|expired|revoked|closed/i.test(msg);
    db.prepare('UPDATE main.connexion_bancaire SET derniere_erreur = ?, etat = CASE WHEN ? THEN \'expiree\' ELSE etat END WHERE id = ?').run(msg, revoked ? 1 : 0, id);
    throw e;
  }
  const avertissement = avertissementComptes(c.banque, comptesEnErreur);
  db.prepare('UPDATE main.connexion_bancaire SET derniere_erreur = ? WHERE id = ?').run(avertissement, id);
  const sync = { sources, soldes, cartesARegler, comptesEnErreur, avertissement };
  cache.set(id, { at: Date.now(), sync });
  return sync;
}

/**
 * Opérations déjà présentes par une autre source (fichier, autre synchronisation) sur un compte rattaché
 * à la banque : même compte, même montant, à un jour près, chacune ne couvrant qu'une opération. Elles
 * sont écartées, pour qu'une banque d'abord importée par fichier puis connectée n'ait pas de doublons.
 */
export function sansDoublonsAutresSources(db: DB, sources: ImportSource[]): ImportSource[] {
  const accountOf = db.prepare("SELECT id FROM account WHERE numero = @n OR UPPER(REPLACE(iban, ' ', '')) = @n ORDER BY numero = @n DESC LIMIT 1").pluck();
  const autres = db.prepare(
    `SELECT t.date_op, t.montant FROM "transaction" t LEFT JOIN import_batch b ON b.id = t.import_batch_id
     WHERE t.account_id = ? AND t.card_id IS NULL AND t.date_op BETWEEN ? AND ? AND (b.id IS NULL OR b.format <> ?)`,
  );
  const jour = (d: string) => Date.parse(d + 'T00:00:00Z') / 86_400_000;
  const carteParNumero = db.prepare("SELECT id FROM card WHERE numero_masque = ?").pluck();
  const autresCarte = db.prepare(
    `SELECT COALESCE(t.date_achat, t.date_op) AS date_op, t.montant FROM "transaction" t LEFT JOIN import_batch b ON b.id = t.import_batch_id
     WHERE t.card_id = ? AND COALESCE(t.date_achat, t.date_op) BETWEEN ? AND ? AND (b.id IS NULL OR b.format <> ?)`,
  );
  return sources.map((src) => {
    const rows = src.parsed.rows;
    if (!rows.length) return src;
    if (rows[0].isCard) {
      // Carte : la date d'achat est la référence commune au fichier et à la banque (2 jours de marge).
      const cardId = carteParNumero.get(rows[0].numero) as number | undefined;
      if (!cardId) return src;
      const ds = rows.map((r) => r.dateAchat ?? r.dateOp).sort();
      const sh = (d: string, n: number) => new Date((jour(d) + n) * 86_400_000).toISOString().slice(0, 10);
      const pool = (autresCarte.all(cardId, sh(ds[0], -2), sh(ds[ds.length - 1], 2), FORMAT_EB) as { date_op: string; montant: number }[]).map((t) => ({ ...t, pris: false }));
      if (!pool.length) return src;
      const gardees = rows.filter((r) => {
        const m = pool.find((t) => !t.pris && t.montant === r.montant && Math.abs(jour(t.date_op) - jour(r.dateAchat ?? r.dateOp)) <= 2);
        if (m) m.pris = true;
        return !m;
      });
      return gardees.length === rows.length ? src : { ...src, parsed: { ...src.parsed, rows: gardees } };
    }
    const accId = accountOf.get({ n: rows[0].numero }) as number | undefined;
    if (!accId) return src;
    const dates = rows.map((r) => r.dateOp).sort();
    const shift = (d: string, n: number) => new Date((jour(d) + n) * 86_400_000).toISOString().slice(0, 10);
    const pool = (autres.all(accId, shift(dates[0], -1), shift(dates[dates.length - 1], 1), FORMAT_EB) as { date_op: string; montant: number }[]).map((t) => ({ ...t, pris: false }));
    if (!pool.length) return src;
    const gardees = rows.filter((r) => {
      const m = pool.find((t) => !t.pris && t.montant === r.montant && Math.abs(jour(t.date_op) - jour(r.dateOp)) <= 1);
      if (m) m.pris = true;
      return !m;
    });
    return gardees.length === rows.length ? src : { ...src, parsed: { ...src.parsed, rows: gardees } };
  });
}

/** Aperçu ; `fresh` relit la banque, sinon une lecture de moins de 10 minutes sert (rechargement de la page). */
export async function previewConnexion(db: DB, client: EbClient, id: number, { fresh = true } = {}): Promise<ImportPreview & { avertissement: string | null }> {
  const f = await fetchConnexion(db, client, id, { fresh });
  return { ...previewSources(db, sansDoublonsAutresSources(db, f.sources)), avertissement: f.avertissement ?? null };
}

/** Comptes autorisés d'une connexion et leur état dans Budgeto : rattachés à un compte, ignorés, ou à configurer. */
export interface CompteConnexion {
  numero: string;
  nom: string;
  accountId: number | null;
  ignore: boolean;
  /** Compte carte : ses opérations vont sur une carte de Budgeto (`cardId`), pas sur un compte. */
  carte: boolean;
  last4: string | null;
  cardId: number | null;
  /** Compte de rattachement de la carte. */
  carteCompteId: number | null;
}

export function comptesConnexion(db: DB, c: Connexion): CompteConnexion[] {
  const accountOf = db.prepare("SELECT id FROM account WHERE numero = @n OR UPPER(REPLACE(iban, ' ', '')) = @n ORDER BY numero = @n DESC LIMIT 1").pluck();
  return c.comptes.map((a) => {
    const carte = carteSansDetail(a);
    const liee = carte ? carteLiee(db, c, a) : null;
    return {
      numero: a.numero,
      nom: a.nom,
      accountId: carte ? null : ((accountOf.get({ n: a.numero }) as number | undefined) ?? null),
      ignore: c.comptes_ignores.includes(a.numero),
      carte: !!carte,
      last4: carte?.last4 ?? null,
      cardId: liee?.id ?? null,
      carteCompteId: liee?.account_id ?? null,
    };
  });
}

/** Importe les nouvelles opérations de la connexion, puis enregistre le solde donné par la banque pour chaque compte. */
export async function syncConnexion(db: DB, client: EbClient, id: number) {
  const fetched = await fetchConnexion(db, client, id);
  // Une carte dont le compte débité reste à choisir n'empêche pas d'importer les comptes : ses opérations
  // arriveront (depuis le début) une fois la carte réglée.
  const aRegler = new Set(fetched.cartesARegler ?? []);
  const sources = sansDoublonsAutresSources(db, fetched.sources.filter((s) => !aRegler.has(s.name)));
  const { soldes } = fetched;
  const preview = previewSources(db, sources);
  if (!preview.pret) throw new EnableBankingError('Des comptes de cette banque ne sont pas encore configurés dans Budgeto.', 409);
  const kept = sources.filter((_, i) => preview.fichiers[i].nouvelles > 0);
  const result = kept.length ? commitSources(db, kept) : { batches: [] as number[], preview, categorisation: undefined };
  const batchOf = new Map(kept.map((s, i) => [s.parsed.rows[0]?.numero, result.batches[i]]));
  const byNumero = db.prepare("SELECT id FROM account WHERE numero = @n OR UPPER(REPLACE(iban, ' ', '')) = @n ORDER BY numero = @n DESC LIMIT 1").pluck();
  const snap = db.prepare(`INSERT INTO main.balance_snapshot (account_id, date, montant, source, import_batch_id) VALUES (?, ?, ?, 'csv', ?)
    ON CONFLICT (account_id, date, source) DO UPDATE SET montant = excluded.montant`);
  for (const s of soldes) {
    const accId = byNumero.get({ n: s.numero }) as number | undefined;
    if (accId) snap.run(accId, s.date, s.montant, batchOf.get(s.numero) ?? null);
  }
  db.prepare("UPDATE main.connexion_bancaire SET derniere_synchro = datetime('now'), derniere_erreur = ? WHERE id = ?").run(fetched.avertissement ?? null, id);
  cache.delete(id);
  return { batches: result.batches, preview, nouvelles: preview.total.nouvelles, categorisation: result.categorisation, avertissement: fetched.avertissement ?? null };
}

/** Pour les tests. */
export function clearEbCache(): void {
  cache.clear();
}
