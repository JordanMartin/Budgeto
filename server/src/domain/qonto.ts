/**
 * Synchronisation des comptes Qonto par leur API (« Business API », clé API du client).
 *
 * Doc : https://docs.qonto.com — authentification `Authorization: {identifiant}:{clé secrète}`,
 * GET /v2/organization (comptes et soldes), GET /v2/transactions (opérations réglées, paginées).
 *
 * Tout ce qui est propre à Qonto s'arrête ici : chaque opération devient une CsvRow ordinaire
 * (nature de l'opération d'après son type Qonto, libellé brut aux préfixes usuels CARTE, PRLV, VIR…,
 * solde après opération, identifiant Qonto pour le dédoublonnage), puis suit le même chemin
 * qu'un import de fichier.
 */
import { ESPACE_INSTANCE, espaceCourant } from '../acces.js';
import { chiffrer, dechiffrer } from '../secrets.js';
import type { DB } from '../db.js';
import { qontoIgnores } from './suppression.js';
import type { CsvRow, NatureOperation } from './csv.js';
import { commitSources, previewSources, type ImportPreview, type ImportSource } from './importer.js';

/** Production par défaut ; QONTO_API_URL (+ QONTO_STAGING_TOKEN) pour viser le bac à sable de Qonto. */
export const QONTO_API = process.env.QONTO_API_URL || 'https://thirdparty.qonto.com';
const BANQUE = 'Qonto';
const FORMAT = 'qonto-api';
/** Marge de recouvrement d'une synchronisation à la suivante (opérations réglées en retard). */
const OVERLAP_DAYS = 10;

export interface QontoBankAccount {
  id: string;
  slug?: string;
  iban: string;
  name: string;
  currency: string;
  balance_cents: number;
  status?: 'active' | 'closed';
  is_external_account?: boolean;
  updated_at?: string;
}

export interface QontoTransaction {
  id: string;
  amount_cents: number;
  settled_balance_cents?: number | null;
  side: 'credit' | 'debit';
  operation_type: string;
  currency: string;
  label: string | null;
  clean_counterparty_name?: string | null;
  settled_at: string | null;
  emitted_at: string | null;
  status: string;
  note?: string | null;
  reference?: string | null;
  category?: string | null;
  cashflow_category?: { id?: string; name?: string } | null;
}

export type Fetcher = (url: string, init: { headers: Record<string, string> }) => Promise<{ ok: boolean; status: number; json(): Promise<any>; text(): Promise<string> }>;

export class QontoError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
  }
}

// ---------------------------------------------------------------------------
// Identifiants (table setting ; les variables d'environnement l'emportent)
// ---------------------------------------------------------------------------

export interface QontoCredentials {
  login: string;
  secret: string;
}

export function qontoCredentials(db: DB, env = process.env): (QontoCredentials & { source: 'env' | 'config' }) | null {
  // Les identifiants de l'environnement sont ceux de l'instance : ils ne servent qu'au premier espace.
  if (env.QONTO_LOGIN && env.QONTO_SECRET_KEY && espaceCourant(db) === ESPACE_INSTANCE) return { login: env.QONTO_LOGIN, secret: env.QONTO_SECRET_KEY, source: 'env' };
  const get = db.prepare('SELECT value FROM setting WHERE key = ?').pluck();
  const login = get.get('qonto_login') as string | undefined;
  const chiffre = get.get('qonto_secret') as string | undefined;
  const secret = chiffre ? dechiffrer(chiffre) : undefined;
  return login && secret ? { login, secret, source: 'config' } : null;
}

export function saveQontoCredentials(db: DB, c: QontoCredentials | null): void {
  const set = db.prepare('INSERT INTO main.setting (key, value) VALUES (?, ?) ON CONFLICT (espace_id, key) DO UPDATE SET value = excluded.value');
  db.transaction(() => {
    if (!c) db.prepare("DELETE FROM main.setting WHERE key IN ('qonto_login', 'qonto_secret')").run();
    else {
      set.run('qonto_login', c.login.trim());
      set.run('qonto_secret', chiffrer(c.secret.trim()));
    }
  })();
}

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------

async function call(fetcher: Fetcher, creds: QontoCredentials, path: string, params: [string, string][] = []): Promise<any> {
  const url = new URL(path, QONTO_API);
  for (const [k, v] of params) url.searchParams.append(k, v);
  let res;
  try {
    const headers: Record<string, string> = { Authorization: `${creds.login}:${creds.secret}`, Accept: 'application/json' };
    if (process.env.QONTO_STAGING_TOKEN) headers['X-Qonto-Staging-Token'] = process.env.QONTO_STAGING_TOKEN;
    res = await fetcher(url.toString(), { headers });
  } catch (e) {
    throw new QontoError(`Qonto injoignable : ${(e as Error).message}`);
  }
  if (res.status === 401 || res.status === 403) throw new QontoError('Identifiant ou clé secrète Qonto refusés.', res.status);
  if (res.status === 429) throw new QontoError('Trop de requêtes vers Qonto : réessayez dans quelques minutes.', 429);
  if (!res.ok) throw new QontoError(`Qonto a répondu ${res.status} : ${(await res.text()).slice(0, 200)}`, res.status);
  return res.json();
}

export async function fetchBankAccounts(fetcher: Fetcher, creds: QontoCredentials): Promise<QontoBankAccount[]> {
  const body = await call(fetcher, creds, '/v2/organization');
  const accounts = (body?.organization?.bank_accounts ?? []) as QontoBankAccount[];
  return accounts.filter((a) => !a.is_external_account && a.status !== 'closed');
}

/**
 * Opérations réglées d'un compte, de la plus ancienne à la plus récente. L'API refuse d'aller
 * au-delà de 10 000 résultats par recherche : on repart alors de la dernière date de règlement lue.
 */
export async function fetchTransactions(fetcher: Fetcher, creds: QontoCredentials, accountId: string, settledFrom: string | null): Promise<QontoTransaction[]> {
  const out = new Map<string, QontoTransaction>();
  let from = settledFrom;
  for (;;) {
    let last: string | null = null;
    let page = 1;
    let more = false;
    for (;;) {
      const params: [string, string][] = [
        ['bank_account_id', accountId],
        ['status[]', 'completed'],
        ['sort_by', 'settled_at:asc'],
        ['per_page', '100'],
        ['page', String(page)],
      ];
      if (from) params.push(['settled_at_from', from]);
      const body = await call(fetcher, creds, '/v2/transactions', params);
      const list = (body?.transactions ?? []) as QontoTransaction[];
      for (const t of list) {
        out.set(t.id, t);
        if (t.settled_at) last = t.settled_at;
      }
      const next = body?.meta?.next_page as number | null | undefined;
      if (!next || list.length === 0) break;
      if (next * 100 > 10_000) {
        more = true;
        break;
      }
      page = next;
    }
    if (!more || !last || last === from) break;
    from = last;
  }
  return [...out.values()].sort((a, b) => (a.settled_at ?? '').localeCompare(b.settled_at ?? ''));
}

// ---------------------------------------------------------------------------
// Conversion en lignes d'import
// ---------------------------------------------------------------------------

/** Date du jour (AAAA-MM-JJ) d'un instant, dans le fuseau du foyer. */
export function localDate(iso: string, timeZone = process.env.TZ || 'Europe/Paris'): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
}

/** Nature de l'opération d'après son type Qonto : c'est elle que lit le rapprochement. */
const NATURES: Record<string, NatureOperation> = {
  card: 'carte',
  direct_debit: 'prelevement',
  direct_debit_hold: 'prelevement',
  direct_debit_collection: 'prelevement',
  transfer: 'virement',
  income: 'virement',
  swift_income: 'virement',
  recall: 'virement',
  cheque: 'cheque',
  qonto_fee: 'frais',
};

/** Préfixe ajouté au libellé, pour la lecture et les règles de catégorisation (le rapprochement ne s'en sert pas). */
const PREFIXES: Record<string, string> = {
  card: 'CARTE',
  direct_debit: 'PRLV',
  direct_debit_hold: 'PRLV',
  direct_debit_collection: 'PRLV',
  transfer: 'VIR',
  income: 'VIR',
  swift_income: 'VIR',
  recall: 'VIR',
  cheque: 'CHQ',
  qonto_fee: 'FRAIS',
};

/** Catégorie brute : celle de trésorerie choisie dans Qonto (son nom), sinon le code de la catégorie Qonto. */
function categoryOf(t: QontoTransaction): string | null {
  const named = t.cashflow_category?.name?.trim();
  if (named) return named;
  // « transfer », « treasury_and_interco » : le mode de paiement ou un mouvement interne, pas une catégorie.
  const slug = t.category?.trim().toLowerCase();
  if (!slug || /^(other|uncategorized|transfer|treasury_and_interco|fallback|pending)$/.test(slug)) return null;
  return slug;
}

/**
 * Catégories Qonto (codes de l'API) → catégories par défaut : la clé du jeu « Professionnel » d'abord, puis
 * celle du jeu « Personnel ». La première présente dans l'espace l'emporte (voir correspondances.ts).
 */
export const QONTO_CATEGORIES: Record<string, string[]> = {
  sales: ['ca.ventes', 'revenus.chiffre-affaires'],
  other_income: ['ca.autres', 'revenus.autres'],
  refund: ['ca.remboursements', 'remboursements.avoirs'],
  manufacturing: ['achats.marchandises', 'pro.fournitures'],
  hardware_and_equipment: ['achats.materiel', 'pro.fournitures'],
  it_and_electronics: ['achats.informatique', 'shopping.high-tech'],
  office_supply: ['achats.fournitures', 'pro.fournitures'],
  other_service: ['services.sous-traitance', 'pro'],
  legal_and_accounting: ['services.comptabilite', 'pro.comptabilite'],
  logistics: ['services.logistique', 'pro.logistique'],
  online_service: ['logiciels.en-ligne', 'abonnements.logiciels'],
  subscription: ['logiciels.abonnements', 'abonnements.logiciels'],
  office_rental: ['locaux.loyer', 'pro.bureaux'],
  utility: ['locaux.energie', 'logement.energie'],
  transport: ['deplacements.transport', 'transports'],
  gas_station: ['deplacements.carburant', 'transports.carburant'],
  hotel_and_lodging: ['deplacements.hebergement', 'voyages.hebergement'],
  restaurant_and_bar: ['deplacements.restaurants', 'loisirs.restaurants'],
  food_and_grocery: ['deplacements.alimentation', 'alimentation.courses'],
  marketing: ['marketing.publicite', 'pro.marketing'],
  salary: ['personnel.salaires', 'revenus.salaire'],
  voucher: ['personnel.avantages', 'pro'],
  tax: ['fiscal', 'impots'],
  fees: ['finance.frais', 'banque.frais'],
  finance: ['finance.frais', 'banque.frais'],
  insurance: ['finance.assurances', 'banque.assurances'],
  atm: ['finance.especes', 'banque.especes'],
  other_expense: ['autres'],
};

/** Libellé lisible d'un code Qonto (restaurant_and_bar → Restaurant and bar). */
export function libelleQonto(code: string): string {
  if (!/^[a-z_]+$/.test(code)) return code;
  const w = code.replace(/_/g, ' ');
  return w.charAt(0).toUpperCase() + w.slice(1);
}

/** Opérations d'un compte Qonto → lignes d'import. Le solde n'est gardé que sur la dernière opération de chaque jour. */
export function toRows(account: QontoBankAccount, txs: QontoTransaction[], timeZone?: string): CsvRow[] {
  const settled = txs.filter((t) => t.status === 'completed' && t.settled_at && t.amount_cents !== 0);
  const rows = settled.map((t, i): CsvRow => {
    if (t.currency && t.currency !== 'EUR') throw new QontoError(`Devise non prise en charge : ${t.currency}`);
    const dateOp = localDate(t.settled_at!, timeZone);
    const emitted = t.emitted_at ? localDate(t.emitted_at, timeZone) : null;
    const contrepartie = (t.clean_counterparty_name || t.label || '').replace(/\s+/g, ' ').trim();
    const brut = (t.label || contrepartie).replace(/\s+/g, ' ').trim();
    const reference = (t.reference ?? '').replace(/\s+/g, ' ').trim();
    const prefix = PREFIXES[t.operation_type] ?? '';
    return {
      line: i + 1,
      dateOp,
      dateValeur: dateOp,
      libelle: [prefix, brut, reference && reference !== brut ? reference : ''].filter(Boolean).join(' ') || '(sans libellé)',
      libelleSuggere: contrepartie || null,
      categorie: categoryOf(t),
      categorieParente: null,
      sourceCategorie: 'qonto',
      montant: t.side === 'debit' ? -Math.abs(t.amount_cents) : Math.abs(t.amount_cents),
      commentaire: t.note?.trim() || null,
      numero: account.iban.replace(/\s/g, '').toUpperCase(),
      libelleCompte: account.name,
      solde: null,
      pointage: null,
      isCard: false,
      last4: null,
      // Date du paiement quand il est réglé plus tard (paiement carte) : elle porte le budget.
      dateAchat: emitted && emitted !== dateOp ? emitted : null,
      idExterne: `qonto:${t.id}`,
      nature: NATURES[t.operation_type] ?? null,
      carteReglee: null,
    };
  });
  // Solde de fin de journée : celui de la dernière opération réglée du jour (tri par date de règlement).
  const lastOfDay = new Map<string, number>();
  rows.forEach((r, i) => lastOfDay.set(r.dateOp, i));
  for (const i of lastOfDay.values()) {
    const s = settled[i].settled_balance_cents;
    if (typeof s === 'number') rows[i].solde = s;
  }
  return rows;
}

// ---------------------------------------------------------------------------
// Synchronisation
// ---------------------------------------------------------------------------

export interface QontoSync {
  sources: ImportSource[];
  comptes: { iban: string; nom: string; solde: number }[];
}

/** Lit les comptes et les opérations depuis la dernière synchronisation (moins une marge), ou tout l'historique. */
export async function fetchQonto(db: DB, fetcher: Fetcher = fetch as unknown as Fetcher, creds = qontoCredentials(db)): Promise<QontoSync> {
  if (!creds) throw new QontoError('Qonto n’est pas connecté : renseignez l’identifiant et la clé secrète.');
  // Comptes écartés (supprimés de Budgeto, par exemple) : laissés de côté.
  const ignores = new Set(qontoIgnores(db));
  const accounts = (await fetchBankAccounts(fetcher, creds)).filter((a) => !ignores.has(a.iban.replace(/\s/g, '').toUpperCase()));
  const lastDate = db.prepare(
    `SELECT MAX(t.date_op) FROM "transaction" t JOIN import_batch b ON b.id = t.import_batch_id
     JOIN account a ON a.id = t.account_id
     WHERE b.format = ? AND b.statut = 'imported' AND (a.numero = @n OR UPPER(REPLACE(a.iban, ' ', '')) = @n)`,
  ).pluck();
  const sources: ImportSource[] = [];
  for (const a of accounts) {
    const iban = a.iban.replace(/\s/g, '').toUpperCase();
    const last = lastDate.get(FORMAT, { n: iban }) as string | null;
    const from = last ? new Date(Date.parse(last + 'T00:00:00Z') - OVERLAP_DAYS * 86_400_000).toISOString() : null;
    const txs = await fetchTransactions(fetcher, creds, a.id, from);
    sources.push({ name: `Qonto · ${a.name}`, banque: BANQUE, parsed: { rows: toRows(a, txs), errors: [], format: FORMAT } });
  }
  return { sources, comptes: accounts.map((a) => ({ iban: a.iban.replace(/\s/g, '').toUpperCase(), nom: a.name, solde: a.balance_cents })) };
}

export async function previewQonto(db: DB, fetcher?: Fetcher): Promise<ImportPreview> {
  return previewSources(db, (await fetchQonto(db, fetcher)).sources);
}

/** Importe les nouvelles opérations, puis enregistre le solde actuel de chaque compte. */
export async function syncQonto(db: DB, fetcher?: Fetcher, today = localDate(new Date().toISOString())) {
  const { sources, comptes } = await fetchQonto(db, fetcher);
  // Une synchronisation sans nouveauté sur un compte n'ajoute pas de ligne à l'historique des imports.
  const preview = previewSources(db, sources);
  if (!preview.pret) throw new QontoError('Des comptes Qonto ne sont pas encore configurés dans Budgeto.', 409);
  const kept = sources.filter((_, i) => preview.fichiers[i].nouvelles > 0);
  const result = kept.length ? commitSources(db, kept) : { batches: [] as number[], preview, categorisation: undefined };
  const batchOf = new Map(kept.map((s, i) => [s, result.batches[i]]));
  const byIban = db.prepare("SELECT id FROM account WHERE numero = @n OR UPPER(REPLACE(iban, ' ', '')) = @n ORDER BY numero = @n DESC LIMIT 1").pluck();
  const snap = db.prepare(`INSERT INTO main.balance_snapshot (account_id, date, montant, source, import_batch_id) VALUES (?, ?, ?, 'csv', ?)
    ON CONFLICT (account_id, date, source) DO UPDATE SET montant = excluded.montant`);
  comptes.forEach((c, i) => {
    const id = byIban.get({ n: c.iban }) as number | undefined;
    if (id) snap.run(id, today, c.solde, batchOf.get(sources[i]) ?? null);
  });
  return { batches: result.batches, preview, nouvelles: preview.total.nouvelles, categorisation: result.categorisation };
}
