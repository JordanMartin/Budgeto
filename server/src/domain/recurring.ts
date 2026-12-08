import type { DB } from '../db.js';
import { acces } from '../acces.js';
import { addDays, today } from './queries.js';
import { ruleMatches, suggestPattern, type LabelOp } from './rules.js';
import { addMonths, monthEnd } from './stats.js';
import { titulaireNames } from './personnes.js';

/**
 * Charges fixes (V3).
 *
 * Une charge fixe est déclarée (nom, motif de libellé, montant attendu, jour, périodicité) ou
 * proposée par la détection, puis rapprochée des transactions réelles :
 *   - toute transaction au débit, non neutre, dont le libellé correspond au motif (et au compte s'il
 *     est fixé) est rattachée à la charge, sauf rattachement manuel ;
 *   - chaque échéance attendue (mois, trimestre…) cherche la transaction rattachée la plus proche
 *     de sa date prévue, dans une fenêtre d'une demi-période ;
 *   - une échéance passée sans transaction est « absente » (alerte) si les données du compte couvrent
 *     cette date, « non importée » sinon ; un montant hors tolérance est signalé.
 * Une charge sans compte est « externe » : payée depuis un compte qui n'est pas importé (compte de passage), elle n'a pas de transactions
 * à rapprocher et compte pour son montant attendu.
 * La répartition indique la part (en %) de chaque personne, pour voir ce que chacun paie.
 *
 * Revenus fixes : le même modèle au crédit (`sens = 'credit'`). Un revenu fixe reconnaît les crédits
 * qui comptent comme revenus dans les statistiques (REVENU_SQL) : ni transfert interne, ni règlement ou
 * avoir carte. Un virement venant d'un compte de passage (celui d'un proche, par exemple) est en revanche
 * un revenu du foyer suivi, et peut donc être un revenu fixe.
 */

export const SENS = ['debit', 'credit'] as const;
export type Sens = (typeof SENS)[number];
/** Signe d'un montant d'opération pour un élément de ce sens : un débit compte en positif pour une charge. */
const signOf = (sens: Sens) => (sens === 'credit' ? 1 : -1);

export const PERIODICITES = { mensuel: 1, trimestriel: 3, semestriel: 6, annuel: 12 } as const;
export type Periodicite = keyof typeof PERIODICITES;

/** Jours de retard tolérés après la date prévue avant de déclarer une échéance absente. */
export const GRACE_JOURS = 5;
/** Les alertes portent sur les échéances des 3 derniers mois. */
const ALERTE_MOIS = 3;

export type Repartition = Record<string, number>;

export interface Recurring {
  id: number;
  nom: string;
  libelle_op: LabelOp;
  libelle_valeur: string | null;
  account_id: number | null;
  category_id: number | null;
  /** Montant attendu par échéance, en centimes positifs (null : pas de contrôle du montant). */
  montant_attendu: number | null;
  /** Écart toléré, en centimes (null : 5 % du montant, au moins 1 €). */
  tolerance: number | null;
  jour: number | null;
  periodicite: Periodicite;
  mois_debut: string | null;
  mois_fin: string | null;
  actif: boolean;
  repartition: Repartition | null;
  note: string | null;
  sens: Sens;
}

interface RecurringRow extends Omit<Recurring, 'actif' | 'repartition'> {
  actif: number;
  repartition: string | null;
}

const toRecurring = (r: RecurringRow): Recurring => ({
  ...r,
  periodicite: (r.periodicite in PERIODICITES ? r.periodicite : 'mensuel') as Periodicite,
  actif: !!r.actif,
  sens: r.sens === 'credit' ? 'credit' : 'debit',
  repartition: r.repartition ? (JSON.parse(r.repartition) as Repartition) : null,
});

export function listRecurring(db: DB): Recurring[] {
  return (db.prepare('SELECT * FROM recurring ORDER BY nom COLLATE NOCASE, id').all() as RecurringRow[]).map(toRecurring);
}

export function getRecurring(db: DB, id: number): Recurring | null {
  const r = db.prepare('SELECT * FROM recurring WHERE id = ?').get(id) as RecurringRow | undefined;
  return r ? toRecurring(r) : null;
}

// ---------------------------------------------------------------------------
// Saisie
// ---------------------------------------------------------------------------

export interface RecurringInput {
  nom?: string;
  libelle_op?: LabelOp;
  libelle_valeur?: string | null;
  account_id?: number | null;
  category_id?: number | null;
  montant_attendu?: number | null;
  tolerance?: number | null;
  jour?: number | null;
  periodicite?: Periodicite;
  mois_debut?: string | null;
  mois_fin?: string | null;
  actif?: boolean;
  repartition?: Repartition | null;
  note?: string | null;
  sens?: Sens;
}

const YM = /^\d{4}-\d{2}$/;

/** Nettoie une répartition : noms sans espaces superflus, parts > 0 ; null si vide. */
export function cleanRepartition(r: Repartition | null | undefined): Repartition | null {
  if (!r) return null;
  const out: Repartition = {};
  for (const [k, v] of Object.entries(r)) {
    const nom = k.trim();
    const part = Math.round(Number(v) * 100) / 100;
    if (nom && part > 0) out[nom] = (out[nom] ?? 0) + part;
  }
  return Object.keys(out).length ? out : null;
}

export function validateRecurring(v: RecurringInput): string | null {
  if (!v.nom?.trim()) return 'Nom obligatoire.';
  if (v.sens != null && !SENS.includes(v.sens)) return 'Sens inconnu (debit ou credit).';
  const quoi = v.sens === 'credit' ? 'un revenu externe' : 'une charge externe';
  if (v.account_id == null) {
    if (v.montant_attendu == null) return `Montant attendu obligatoire pour ${quoi} (hors comptes importés).`;
  } else if (!v.libelle_valeur?.trim()) return `Motif de libellé obligatoire : il reconnaît les transactions ${v.sens === 'credit' ? 'du revenu' : 'de la charge'}.`;
  if (v.libelle_op && !['contient', 'commence', 'egal'].includes(v.libelle_op)) return 'Opérateur de libellé inconnu.';
  if (v.periodicite && !(v.periodicite in PERIODICITES)) return 'Périodicité inconnue.';
  if (v.jour != null && (!Number.isInteger(v.jour) || v.jour < 1 || v.jour > 31)) return 'Le jour est entre 1 et 31.';
  if (v.montant_attendu != null && (!Number.isFinite(v.montant_attendu) || v.montant_attendu < 0)) return 'Montant attendu invalide.';
  if (v.tolerance != null && (!Number.isFinite(v.tolerance) || v.tolerance < 0)) return 'Tolérance invalide.';
  if (v.mois_debut && !YM.test(v.mois_debut)) return 'Mois de début invalide (AAAA-MM).';
  if (v.mois_fin && !YM.test(v.mois_fin)) return 'Mois de fin invalide (AAAA-MM).';
  if (v.mois_debut && v.mois_fin && v.mois_fin < v.mois_debut) return 'Le mois de fin précède le mois de début.';
  if (v.repartition) {
    for (const [k, p] of Object.entries(v.repartition)) {
      if (!k.trim()) return 'Chaque part de la répartition a un nom.';
      if (!Number.isFinite(Number(p)) || Number(p) < 0) return `Part de ${k} invalide.`;
    }
    const r = cleanRepartition(v.repartition);
    const total = r ? Object.values(r).reduce((s, p) => s + p, 0) : 0;
    if (r && Math.abs(total - 100) > 0.01) return `La répartition fait ${String(Math.round(total * 100) / 100).replace('.', ',')} % au lieu de 100 %.`;
  }
  return null;
}

const COLUMNS = ['nom', 'libelle_op', 'libelle_valeur', 'account_id', 'category_id', 'montant_attendu', 'tolerance', 'jour', 'periodicite', 'mois_debut', 'mois_fin', 'actif', 'repartition', 'note', 'sens'] as const;

function toRow(v: RecurringInput): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of COLUMNS) {
    if (!(k in v)) continue;
    const x = (v as Record<string, unknown>)[k];
    if (k === 'actif') out[k] = x === false ? 0 : 1;
    else if (k === 'sens') out[k] = x === 'credit' ? 'credit' : 'debit';
    else if (k === 'repartition') out[k] = cleanRepartition(x as Repartition) ? JSON.stringify(cleanRepartition(x as Repartition)) : null;
    else if (k === 'montant_attendu' || k === 'tolerance') out[k] = x == null || x === '' ? null : Math.abs(Math.round(Number(x)));
    else if (typeof x === 'string') out[k] = x.trim() || null;
    else out[k] = x ?? null;
  }
  return out;
}

export function createRecurring(db: DB, v: RecurringInput): number {
  // Une charge externe n'a pas de première opération : elle commence au mois de sa création.
  const debut = v.account_id == null && !v.mois_debut ? { mois_debut: new Date().toISOString().slice(0, 7) } : {};
  const row = { libelle_op: 'contient', periodicite: 'mensuel', ...toRow(v), ...debut, created_at: new Date().toISOString().slice(0, 19).replace('T', ' ') };
  const keys = Object.keys(row);
  const id = Number(db.prepare(`INSERT INTO main.recurring (${keys.join(', ')}) VALUES (${keys.map((k) => '@' + k).join(', ')})`).run(row).lastInsertRowid);
  matchRecurring(db);
  return id;
}

export function updateRecurring(db: DB, id: number, v: RecurringInput): void {
  const row = toRow(v);
  const keys = Object.keys(row);
  if (keys.length) db.prepare(`UPDATE main.recurring SET ${keys.map((k) => `${k} = @${k}`).join(', ')} WHERE id = @id`).run({ ...row, id });
  matchRecurring(db);
}

export function deleteRecurring(db: DB, id: number): void {
  db.transaction(() => {
    db.prepare('UPDATE main."transaction" SET recurring_id = NULL, recurring_manuel = 0 WHERE recurring_id = ?').run(id);
    db.prepare('DELETE FROM main.recurring WHERE id = ?').run(id);
  })();
  matchRecurring(db);
}

// ---------------------------------------------------------------------------
// Rattachement des transactions
// ---------------------------------------------------------------------------

export interface RecurringTarget {
  libelle_brut: string;
  montant: number;
  account_id: number;
  type: string;
  card_id?: number | null;
}

/** Requête des cibles de rapprochement : colonnes de RecurringTarget (alias t). */
const TARGET_SQL = `t.libelle_brut, t.montant, t.account_id, t.type, t.card_id`;

/**
 * Une charge fixe est un débit non neutre (ni règlement carte, ni transfert interne) qui correspond au motif.
 * Un revenu fixe est un crédit qui compte comme revenu : ni neutre, ni opération carte.
 */
export function recurringMatches(r: Pick<Recurring, 'libelle_op' | 'libelle_valeur' | 'account_id'> & { sens?: Sens }, t: RecurringTarget): boolean {
  // Élément externe (hors comptes importés) : aucune transaction à rattacher.
  if (r.account_id == null || !r.libelle_valeur?.trim()) return false;
  if (t.type === 'transfert_interne' || t.type === 'reglement_carte') return false;
  if (r.sens === 'credit') {
    if (t.montant <= 0 || t.card_id != null) return false;
  } else if (t.montant >= 0) return false;
  return ruleMatches({ libelle: { op: r.libelle_op, valeur: r.libelle_valeur }, accountId: r.account_id ?? undefined }, t);
}

/** Rattache chaque transaction à la première charge fixe dont le motif correspond (idempotent). */
export function matchRecurring(db: DB): void {
  const charges = listRecurring(db).filter((r) => r.libelle_valeur);
  const txs = db
    .prepare(`SELECT t.id, t.recurring_id, ${TARGET_SQL} FROM "transaction" t WHERE t.recurring_manuel = 0`)
    .all() as (RecurringTarget & { id: number; recurring_id: number | null })[];
  const set = db.prepare('UPDATE main."transaction" SET recurring_id = ? WHERE id = ?');
  db.transaction(() => {
    for (const t of txs) {
      // Une charge active passe avant une charge arrêtée qui aurait le même motif.
      const r = charges.find((c) => c.actif && recurringMatches(c, t)) ?? charges.find((c) => recurringMatches(c, t));
      const next = r?.id ?? null;
      if (next !== t.recurring_id) set.run(next, t.id);
    }
  })();
}

/** Transactions que reconnaîtrait un motif (aperçu dans le formulaire). */
export function previewRecurring(db: DB, r: Pick<Recurring, 'libelle_op' | 'libelle_valeur' | 'account_id'> & { sens?: Sens }, excludeId?: number) {
  const sign = signOf(r.sens ?? 'debit');
  const txs = db
    .prepare(
      `SELECT t.id, ${TARGET_SQL}, t.date_budget, t.category_id, t.recurring_id, t.recurring_manuel, a.nom AS compte
       FROM "transaction" t JOIN account a ON a.id = t.account_id WHERE acces(t.account_id) = 2 ORDER BY t.date_budget DESC, t.id DESC`,
    )
    .all() as (RecurringTarget & { id: number; date_budget: string; category_id: number | null; recurring_id: number | null; recurring_manuel: number; compte: string })[];
  const hits = txs.filter((t) => recurringMatches(r, t));
  const autres = hits.filter((t) => t.recurring_id != null && t.recurring_id !== excludeId).length;
  // Montant par mois (somme des lignes d'un même mois) : un revenu peut arriver en plusieurs lignes.
  const parMois = new Map<string, number>();
  for (const t of hits) parMois.set(t.date_budget.slice(0, 7), (parMois.get(t.date_budget.slice(0, 7)) ?? 0) + sign * t.montant);
  const montants = [...parMois.values()].slice(0, 6).sort((a, b) => a - b);
  return {
    total: hits.length,
    /** Transactions déjà rattachées à une autre charge. */
    autres,
    jour: medianDay(hits.slice(0, 12).map((t) => Number(t.date_budget.slice(8, 10)))),
    montant: montants.length ? montants[Math.floor(montants.length / 2)] : null,
    premierMois: hits.length ? hits[hits.length - 1].date_budget.slice(0, 7) : null,
    categoryId: mostFrequent(hits.slice(0, 12).map((t) => t.category_id)),
    exemples: hits.slice(0, 5).map((t) => ({ id: t.id, date: t.date_budget, libelle: t.libelle_brut, montant: t.montant, compte: t.compte })),
  };
}

// ---------------------------------------------------------------------------
// Échéances
// ---------------------------------------------------------------------------

export type Statut = 'payee' | 'montant_different' | 'a_venir' | 'non_importee' | 'absente' | 'externe';

export interface Echeance {
  mois: string;
  /** Date prévue (AAAA-MM-JJ). */
  prevue: string;
  statut: Statut;
  /** Opération la plus proche de la date prévue. */
  transaction: { id: number; date: string; montant: number; libelle: string } | null;
  /** Toutes les opérations de l'échéance (un revenu ou une charge peut arriver en plusieurs lignes). */
  transactions: { id: number; date: string; montant: number; libelle: string }[];
  /** Montant réellement payé (charge) ou reçu (revenu), en centimes positifs : somme des opérations de l'échéance. */
  paye: number | null;
  /** Écart avec le montant attendu (payé − attendu), si les deux sont connus. */
  ecart: number | null;
}

interface LinkedTx {
  id: number;
  date_budget: string;
  montant: number;
  libelle_brut: string;
  account_id: number;
}

const monthsDiff = (a: string, b: string) => {
  const [ya, ma] = a.split('-').map(Number);
  const [yb, mb] = b.split('-').map(Number);
  return (yb - ya) * 12 + (mb - ma);
};

const dayDiff = (a: string, b: string) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);

/** Jour médian d'une série de jours du mois, en tenant compte du passage d'un mois à l'autre (30, 31, 1, 2). */
export function medianDay(days: number[]): number | null {
  if (!days.length) return null;
  let best = days[0];
  let bestCost = Infinity;
  for (let c = 1; c <= 31; c++) {
    const cost = days.reduce((s, d) => s + Math.min(Math.abs(d - c), 31 - Math.abs(d - c)), 0);
    if (cost < bestCost) (best = c), (bestCost = cost);
  }
  return best;
}

function mostFrequent<T>(xs: (T | null)[]): T | null {
  const counts = new Map<T, number>();
  for (const x of xs) if (x != null) counts.set(x, (counts.get(x) ?? 0) + 1);
  let best: T | null = null;
  let n = 0;
  for (const [k, c] of counts) if (c > n) (best = k), (n = c);
  return best;
}

/** Date prévue d'une échéance : le jour de la charge, ramené au dernier jour des mois courts. */
export function expectedDate(mois: string, jour: number): string {
  const last = Number(monthEnd(mois).slice(8, 10));
  return `${mois}-${String(Math.min(jour, last)).padStart(2, '0')}`;
}

export const toleranceOf = (r: Pick<Recurring, 'tolerance' | 'montant_attendu'>) =>
  r.tolerance ?? Math.max(100, Math.round(((r.montant_attendu ?? 0) * 5) / 100));

/** Mois de première échéance : celui déclaré, sinon celui de la première transaction rattachée. */
function startMonth(r: Recurring, linked: LinkedTx[], ref: string): string {
  return r.mois_debut ?? linked[0]?.date_budget.slice(0, 7) ?? ref.slice(0, 7);
}

/** Mois d'échéance d'une charge entre deux mois inclus. */
export function dueMonths(r: Pick<Recurring, 'periodicite' | 'mois_fin'>, debut: string, from: string, to: string): string[] {
  const step = PERIODICITES[r.periodicite];
  const out: string[] = [];
  const end = r.mois_fin && r.mois_fin < to ? r.mois_fin : to;
  let m = debut;
  if (m < from) m = addMonths(debut, Math.ceil(monthsDiff(debut, from) / step) * step);
  for (; m <= end && out.length < 400; m = addMonths(m, step)) out.push(m);
  return out;
}

interface Context {
  ref: string;
  /** Première et dernière date d'opération importée, par compte et toutes confondues. */
  couverture: Map<number | 'tous', { min: string; max: string }>;
}

function context(db: DB, ref: string): Context {
  const rows = db.prepare('SELECT account_id, MIN(date_op) AS min, MAX(date_op) AS max FROM "transaction" GROUP BY account_id').all() as {
    account_id: number; min: string; max: string;
  }[];
  const couverture = new Map<number | 'tous', { min: string; max: string }>(rows.map((r) => [r.account_id, { min: r.min, max: r.max }]));
  if (rows.length)
    couverture.set('tous', { min: rows.reduce((m, r) => (r.min < m ? r.min : m), rows[0].min), max: rows.reduce((m, r) => (r.max > m ? r.max : m), rows[0].max) });
  return { ref, couverture };
}

/**
 * Échéances d'une charge entre deux mois. Chaque échéance prend toutes les transactions rattachées à moins
 * d'une demi-période de sa date prévue (un salaire versé en deux virements, deux allocations sous le même
 * libellé) et compte leur somme ; une transaction ne sert qu'une fois.
 */
export function schedule(r: Recurring, linked: LinkedTx[], from: string, to: string, ctx: Context, jourDefaut?: number | null): Echeance[] {
  const step = PERIODICITES[r.periodicite];
  const half = Math.round((step * 30.4) / 2);
  const jour = r.jour ?? jourDefaut ?? 1;
  const debut = startMonth(r, linked, ctx.ref);
  // On part d'une échéance plus tôt pour que les transactions déjà prises ne soient pas reprises.
  const mois = dueMonths(r, debut, addMonths(from, -step), to);
  const used = new Set<number>();
  const cov = (r.account_id != null ? ctx.couverture.get(r.account_id) : undefined) ?? ctx.couverture.get('tous');
  const tol = toleranceOf(r);
  const out: Echeance[] = [];
  for (const m of mois) {
    const prevue = expectedDate(m, jour);
    let best: LinkedTx | null = null;
    let bestGap = Infinity;
    const hits: LinkedTx[] = [];
    for (const t of linked) {
      if (used.has(t.id)) continue;
      const gap = Math.abs(dayDiff(prevue, t.date_budget));
      // Fenêtre [prévue − demi-période, prévue + demi-période[ : deux échéances voisines ne se recouvrent pas.
      const inWindow = dayDiff(prevue, t.date_budget) >= -half && dayDiff(prevue, t.date_budget) < half;
      if (!inWindow) continue;
      hits.push(t);
      if (gap < bestGap) (best = t), (bestGap = gap);
    }
    for (const t of hits) used.add(t.id);
    if (m < from) continue;
    let statut: Statut;
    let ecart: number | null = null;
    const paye = hits.length ? signOf(r.sens) * hits.reduce((s, t) => s + t.montant, 0) : null;
    if (r.account_id == null) statut = 'externe';
    else if (best) {
      ecart = r.montant_attendu != null ? paye! - r.montant_attendu : null;
      statut = ecart != null && Math.abs(ecart) > tol ? 'montant_different' : 'payee';
    } else {
      const limite = addDays(prevue, GRACE_JOURS);
      if (limite >= ctx.ref) statut = 'a_venir';
      else if (!cov || cov.max < limite || cov.min > prevue) statut = 'non_importee';
      else statut = 'absente';
    }
    out.push({
      mois: m,
      prevue,
      statut,
      transaction: best ? { id: best.id, date: best.date_budget, montant: best.montant, libelle: best.libelle_brut } : null,
      transactions: hits.map((t) => ({ id: t.id, date: t.date_budget, montant: t.montant, libelle: t.libelle_brut })),
      paye,
      ecart,
    });
  }
  return out;
}

function linkedByCharge(db: DB): Map<number, LinkedTx[]> {
  const rows = db
    .prepare('SELECT id, date_budget, montant, libelle_brut, account_id, recurring_id FROM "transaction" WHERE recurring_id IS NOT NULL AND acces(account_id) >= 1 ORDER BY date_budget, id')
    .all() as (LinkedTx & { recurring_id: number })[];
  const out = new Map<number, LinkedTx[]>();
  for (const r of rows) {
    const list = out.get(r.recurring_id) ?? [];
    list.push(r);
    out.set(r.recurring_id, list);
  }
  return out;
}

/** Part de chaque personne dans un montant, au centime, le reste d'arrondi allant à la plus grosse part. */
export function splitAmount(cents: number, repartition: Repartition | null): { personne: string | null; montant: number }[] {
  if (!repartition) return [{ personne: null, montant: cents }];
  const entries = Object.entries(repartition);
  const total = entries.reduce((s, [, p]) => s + p, 0) || 100;
  const parts = entries.map(([personne, p]) => ({ personne: personne as string | null, montant: Math.floor((cents * p) / total) }));
  const reste = cents - parts.reduce((s, p) => s + p.montant, 0);
  const big = entries.reduce((bi, [, p], i) => (p > entries[bi][1] ? i : bi), 0);
  parts[big].montant += reste;
  return parts;
}

/**
 * Répartition retenue pour les calculs : celle choisie, sinon, pour une charge ou un revenu posé sur un compte
 * à titulaire unique, ce titulaire à 100 % (le salaire versé sur le compte d'Alex est à Alex). Sans répartition
 * et sur un compte partagé (ou sans compte), le montant reste « non réparti ».
 */
export function repartitionEffective(r: Pick<Recurring, 'repartition' | 'account_id'>, titulaires: Map<number, string[]>) {
  if (r.repartition) return { repartitionEffective: r.repartition as Repartition | null, repartitionParDefaut: false };
  const t = r.account_id != null ? titulaires.get(r.account_id) : undefined;
  if (t && t.length === 1) return { repartitionEffective: { [t[0]]: 100 } as Repartition | null, repartitionParDefaut: true };
  return { repartitionEffective: null as Repartition | null, repartitionParDefaut: false };
}

// ---------------------------------------------------------------------------
// Vue du mois
// ---------------------------------------------------------------------------

/** Vue du mois des charges fixes (sens « debit », par défaut) ou des revenus fixes (« credit »). */
export function recurringOverview(db: DB, mois: string, ref = today(), sens: Sens = 'debit') {
  const ctx = context(db, ref);
  const linked = linkedByCharge(db);
  const cats = new Map(
    (db.prepare('SELECT c.id, c.nom, c.couleur, p.nom AS parent, p.couleur AS parent_couleur FROM category c LEFT JOIN category p ON p.id = c.parent_id').all() as {
      id: number; nom: string; couleur: string | null; parent: string | null; parent_couleur: string | null;
    }[]).map((c) => [c.id, c]),
  );
  const comptes = new Map((db.prepare('SELECT id, nom FROM account').all() as { id: number; nom: string }[]).map((a) => [a.id, a.nom]));
  const titulaires = titulaireNames(db);
  // Une charge rattachée à un compte privé d'un autre membre n'apparaît pas ; celles d'un compte vu en totaux
  // seulement sont regroupées plus bas en une ligne anonyme par compte.
  const detaillees = listRecurring(db).filter((r) => r.sens === sens && acces(r.account_id) >= 1).map((r) => {
    const txs = linked.get(r.id) ?? [];
    const jourDefaut = medianDay(txs.slice(-12).map((t) => Number(t.date_budget.slice(8, 10))));
    const historique = schedule(r, txs, addMonths(mois, -11), mois, ctx, jourDefaut).reverse();
    const echeance = historique.find((e) => e.mois === mois) ?? null;
    const step = PERIODICITES[r.periodicite];
    // Dernier montant : celui de la dernière échéance trouvée (somme de ses lignes), sinon la dernière opération.
    const derniere = historique.find((e) => e.paye != null);
    const dernier = derniere?.paye ?? (txs.length ? signOf(r.sens) * txs[txs.length - 1].montant : null);
    // Montant de référence : attendu, sinon le dernier payé.
    const reference = r.montant_attendu ?? dernier ?? 0;
    const c = r.category_id != null ? cats.get(r.category_id) : undefined;
    const actif = r.actif && (!r.mois_fin || r.mois_fin >= mois) && startMonth(r, txs, ref) <= mois;
    return {
      ...r,
      ...repartitionEffective(r, titulaires),
      jourEffectif: r.jour ?? jourDefaut ?? 1,
      moisDebutEffectif: startMonth(r, txs, ref),
      toleranceEffective: toleranceOf(r),
      compte: r.account_id != null ? comptes.get(r.account_id) ?? null : null,
      categorie: c ? { nom: c.nom, parent: c.parent, couleur: c.couleur ?? c.parent_couleur } : null,
      nbTransactions: txs.length,
      dernierMontant: dernier,
      /** Équivalent mensuel du montant de référence. */
      mensuel: Math.round(reference / step),
      enCours: actif,
      echeance: actif ? echeance : null,
      historique: historique.slice(0, 12),
    };
  });

  // Totaux du mois et répartition par personne, sur les charges actives.
  const charges = [...detaillees.filter((c) => c.account_id == null || acces(c.account_id) === 2), ...regrouperMasquees(detaillees, sens, comptes)];
  const actives = charges.filter((c) => c.enCours);
  const dues = actives.filter((c) => c.echeance);
  const montantMois = (c: (typeof charges)[number]) => c.echeance?.paye ?? c.montant_attendu ?? c.dernierMontant ?? 0;
  const personnes = new Map<string | null, { personne: string | null; mois: number; mensuel: number; charges: number }>();
  const add = (p: string | null, k: 'mois' | 'mensuel', v: number) => {
    const cur = personnes.get(p) ?? { personne: p, mois: 0, mensuel: 0, charges: 0 };
    cur[k] += v;
    personnes.set(p, cur);
  };
  for (const c of actives) {
    for (const s of splitAmount(c.mensuel, c.repartitionEffective)) add(s.personne, 'mensuel', s.montant);
    if (c.echeance) for (const s of splitAmount(montantMois(c), c.repartitionEffective)) add(s.personne, 'mois', s.montant);
    for (const s of splitAmount(1, c.repartitionEffective)) {
      const cur = personnes.get(s.personne);
      if (cur) cur.charges++;
    }
  }
  const total = {
    attendu: dues.reduce((s, c) => s + montantMois(c), 0),
    paye: dues.reduce((s, c) => s + (c.echeance?.paye ?? 0), 0),
    aVenir: dues.filter((c) => c.echeance?.statut === 'a_venir' || c.echeance?.statut === 'non_importee').reduce((s, c) => s + montantMois(c), 0),
    mensuel: actives.reduce((s, c) => s + c.mensuel, 0),
    alertes: dues.filter((c) => c.echeance?.statut === 'absente' || c.echeance?.statut === 'montant_different').length,
  };
  return {
    mois,
    sens,
    charges,
    total,
    personnes: [...personnes.values()].sort((a, b) => (a.personne == null ? 1 : b.personne == null ? -1 : a.personne.localeCompare(b.personne, 'fr'))),
  };
}

type ChargeDuMois = Recurring & {
  repartitionEffective: Repartition | null;
  repartitionParDefaut: boolean;
  jourEffectif: number;
  moisDebutEffectif: string;
  toleranceEffective: number;
  compte: string | null;
  categorie: { nom: string; parent: string | null; couleur: string | null } | null;
  nbTransactions: number;
  dernierMontant: number | null;
  mensuel: number;
  enCours: boolean;
  echeance: Echeance | null;
  historique: Echeance[];
  /** Ligne anonyme : charges d'un compte vu en totaux seulement, regroupées (nombre de charges regroupées). */
  regroupees?: number;
};

/** Échéances de plusieurs charges d'un même mois, fusionnées sans rien en montrer (ni libellé ni opération). */
function fusionnerEcheances(es: Echeance[]): Echeance {
  const payees = es.every((e) => e.paye != null);
  return {
    mois: es[0].mois,
    prevue: es.reduce((m, e) => (e.prevue < m ? e.prevue : m), es[0].prevue),
    // Pas d'alerte sur une ligne que le membre ne peut pas traiter : payée, à venir, ou pas encore vue.
    statut: payees ? 'payee' : es.some((e) => e.statut === 'a_venir') ? 'a_venir' : 'non_importee',
    transaction: null,
    transactions: [],
    paye: payees ? es.reduce((s, e) => s + (e.paye ?? 0), 0) : null,
    ecart: null,
  };
}

/**
 * Charges (ou revenus) fixes des comptes vus en totaux seulement : une ligne anonyme par compte, « Charges fixes du
 * compte », avec leur montant total et l'état global de l'échéance. Ni libellé, ni catégorie, ni opération.
 */
function regrouperMasquees(charges: ChargeDuMois[], sens: Sens, comptes: Map<number, string>): ChargeDuMois[] {
  const parCompte = new Map<number, ChargeDuMois[]>();
  for (const c of charges) if (c.account_id != null && acces(c.account_id) === 1) parCompte.set(c.account_id, [...(parCompte.get(c.account_id) ?? []), c]);
  return [...parCompte].map(([accountId, cs]) => {
    const enCours = cs.filter((c) => c.enCours);
    // Ce que pèse une charge sur un mois : le payé, sinon l'attendu, sinon le dernier montant.
    const poids = (c: ChargeDuMois, e: Echeance | null) => e?.paye ?? c.montant_attendu ?? c.dernierMontant ?? 0;
    const dues = enCours.filter((c) => c.echeance);
    const echeance = dues.length ? fusionnerEcheances(dues.map((c) => c.echeance!)) : null;
    const montant = (dues.length ? dues : enCours).reduce((s, c) => s + poids(c, c.echeance), 0);
    const moisHisto = [...new Set(cs.flatMap((c) => c.historique.map((e) => e.mois)))].sort().reverse();
    const historique = moisHisto.map((m) => fusionnerEcheances(cs.flatMap((c) => c.historique.filter((e) => e.mois === m))));
    const compte = comptes.get(accountId) ?? null;
    const premiere = cs[0];
    return {
      id: -accountId,
      nom: `${sens === 'credit' ? 'Revenus' : 'Charges fixes'} · ${compte ?? 'compte'}`,
      libelle_op: 'contient',
      libelle_valeur: null,
      account_id: accountId,
      category_id: null,
      montant_attendu: montant || null,
      tolerance: null,
      jour: null,
      periodicite: 'mensuel',
      mois_debut: null,
      mois_fin: null,
      actif: enCours.length > 0,
      repartition: null,
      note: null,
      sens,
      repartitionEffective: premiere.repartitionEffective,
      repartitionParDefaut: premiere.repartitionParDefaut,
      jourEffectif: Math.min(...(enCours.length ? enCours : cs).map((c) => c.jourEffectif)),
      moisDebutEffectif: cs.reduce((m, c) => (c.moisDebutEffectif < m ? c.moisDebutEffectif : m), premiere.moisDebutEffectif),
      toleranceEffective: 0,
      compte,
      categorie: null,
      nbTransactions: 0,
      dernierMontant: montant || null,
      mensuel: enCours.reduce((s, c) => s + c.mensuel, 0),
      enCours: enCours.length > 0,
      echeance,
      historique: historique.slice(0, 12),
      regroupees: cs.length,
    };
  });
}

// ---------------------------------------------------------------------------
// Alertes (écran Anomalies)
// ---------------------------------------------------------------------------

export interface RecurringAlert {
  recurringId: number;
  nom: string;
  sens: Sens;
  statut: 'absente' | 'montant_different';
  echeance: Echeance;
  attendu: number | null;
  accountId: number | null;
}

/** Échéances absentes ou au montant changé, sur les 3 derniers mois, pour les charges actives. */
export function recurringAlerts(db: DB, ref = today()): RecurringAlert[] {
  const ctx = context(db, ref);
  const linked = linkedByCharge(db);
  const to = ref.slice(0, 7);
  const from = addMonths(to, -(ALERTE_MOIS - 1));
  const out: RecurringAlert[] = [];
  for (const r of listRecurring(db)) {
    if (!r.actif) continue;
    const txs = linked.get(r.id) ?? [];
    const jourDefaut = medianDay(txs.slice(-12).map((t) => Number(t.date_budget.slice(8, 10))));
    for (const e of schedule(r, txs, from, to, ctx, jourDefaut))
      if (e.statut === 'absente' || e.statut === 'montant_different')
        out.push({ recurringId: r.id, nom: r.nom, sens: r.sens, statut: e.statut, echeance: e, attendu: r.montant_attendu, accountId: r.account_id });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Détection
// ---------------------------------------------------------------------------

export interface Detected {
  cle: string;
  nom: string;
  motif: string;
  accountId: number;
  compte: string;
  /** Titulaires du compte : un seul titulaire = sa part par défaut. */
  titulaires: string[];
  periodicite: Periodicite;
  jour: number;
  montant: number;
  dernierMontant: number;
  derniereDate: string;
  nb: number;
  moisDebut: string;
  categoryId: number | null;
  tolerance: number;
  exemple: string;
  sens: Sens;
}

const titleCase = (s: string) => s.toLowerCase().replace(/(^|\s)\p{L}/gu, (c) => c.toUpperCase());

/** Clé d'un élément détecté : compte et motif, préfixée par « + » pour un revenu. */
const detectKey = (sens: Sens, accountId: number, motif: string) => `${sens === 'credit' ? '+' : ''}${accountId}|${motif}`;

/**
 * Propose des charges fixes à partir des débits non rattachés des 14 derniers mois : même compte et même
 * motif de libellé, au plus une fois par période, à jour presque fixe ou à montant constant, encore présents récemment.
 * Les paiements carte doivent revenir une fois par période à montant constant (abonnement) : les achats
 * répétés chez un commerçant du quotidien ne sont pas proposés.
 * Avec `sens = 'credit'`, propose de la même façon des revenus fixes à partir des crédits qui comptent comme
 * revenus (hors opérations carte et transferts internes).
 */
export function detectRecurring(db: DB, sens: Sens = 'debit'): Detected[] {
  const sign = signOf(sens);
  const last = db.prepare('SELECT MAX(date_budget) FROM "transaction"').pluck().get() as string | null;
  if (!last) return [];
  const since = `${addMonths(last.slice(0, 7), -13)}-01`;
  const ignored = new Set(db.prepare('SELECT cle FROM recurring_ignore').pluck().all() as string[]);
  const rows = db
    .prepare(
      `SELECT t.id, t.account_id, t.card_id, t.date_budget, t.montant, t.libelle_brut, t.libelle_suggere, t.category_id, a.nom AS compte
       FROM "transaction" t JOIN account a ON a.id = t.account_id
       WHERE ${
         sens === 'credit'
           ? `t.montant > 0 AND t.card_id IS NULL AND t.type = 'normal'`
           : `t.montant < 0 AND t.type = 'normal'`
       } AND t.recurring_id IS NULL AND t.recurring_manuel = 0 AND t.date_budget >= ? AND acces(t.account_id) = 2
       ORDER BY t.date_budget, t.id`,
    )
    .all(since) as {
    id: number; account_id: number; card_id: number | null; date_budget: string; montant: number; libelle_brut: string; libelle_suggere: string | null;
    category_id: number | null; compte: string;
  }[];
  const titulaires = titulaireNames(db);

  const groups = new Map<string, typeof rows>();
  for (const r of rows) {
    const motif = suggestPattern(r.libelle_brut);
    if (motif.length < 3) continue;
    const cle = detectKey(sens, r.account_id, motif);
    const g = groups.get(cle) ?? [];
    g.push(r);
    groups.set(cle, g);
  }

  const out: Detected[] = [];
  for (const [cle, lignes] of groups) {
    if (ignored.has(cle) || lignes.length < 3) continue;
    let g = lignes;
    // Revenu versé en plusieurs lignes le même mois (salaire en deux virements, plusieurs allocations sous
    // le même libellé) : on regroupe les lignes de chaque mois en une occurrence, si leur nombre reste petit
    // (au plus 3 par mois). Pas pour les débits : des achats répétés chez un même commerçant ne sont pas une charge.
    if (sens === 'credit') {
      const parMois = new Map<string, typeof lignes>();
      for (const t of lignes) parMois.set(t.date_budget.slice(0, 7), [...(parMois.get(t.date_budget.slice(0, 7)) ?? []), t]);
      if ([...parMois.values()].some((l) => l.length > 1) && [...parMois.values()].every((l) => l.length <= 3))
        g = [...parMois.values()].map((l) => ({ ...l[0], montant: l.reduce((s, t) => s + t.montant, 0) }));
    }
    const months = [...new Set(g.map((t) => t.date_budget.slice(0, 7)))];
    if (months.length < 3 || g.length > months.length * 1.34) continue;
    // Paiements carte : un abonnement payé par carte revient une fois par période, au même montant.
    // Des achats chez un commerçant du quotidien (boulangerie, supermarché) reviennent eux aussi
    // souvent, et parfois vers le même jour, mais à des montants qui varient : ce n'est pas une charge.
    const parCarte = g.filter((t) => t.card_id != null).length > g.length / 2;
    if (parCarte && g.length > months.length) continue;
    const gaps = months.slice(1).map((m, i) => monthsDiff(months[i], m));
    const step = mostFrequent(gaps)!;
    const periodicite = (Object.entries(PERIODICITES).find(([, s]) => s === step)?.[0] ?? null) as Periodicite | null;
    if (!periodicite || gaps.filter((x) => x === step).length < gaps.length * 0.75) continue;
    // Toujours en cours : dernière occurrence au plus une période (et un mois de marge) avant les dernières données.
    if (monthsDiff(months[months.length - 1], last.slice(0, 7)) > step + 1) continue;
    // Jour presque fixe (±4 jours), ou montant constant : un même montant chaque période, quel que soit
    // le jour, suffit (abonnement prélevé à date variable, virement fait à la main). Jugé sur tout
    // l'historique, ou à défaut sur les 4 dernières occurrences : une charge dont le jour ou le montant
    // a changé (nouveau contrat) reste proposée avec ses valeurs actuelles.
    const regular = (sample: typeof g) => {
      const days = sample.map((t) => Number(t.date_budget.slice(8, 10)));
      const jour = medianDay(days)!;
      const montants = sample.map((t) => sign * t.montant).sort((a, b) => a - b);
      const median = montants[Math.floor(montants.length / 2)];
      const near = days.filter((d) => Math.min(Math.abs(d - jour), 31 - Math.abs(d - jour)) <= 4).length;
      const constant = montants.every((m) => Math.abs(m - median) <= Math.max(100, median * 0.02));
      // Jour fixe mais montant variable : accepté pour un prélèvement (énergie, eau), pas pour la carte.
      return constant || (near >= sample.length * 0.75 && !parCarte) ? { jour, median } : null;
    };
    const fit = regular(g) ?? (g.length > 4 ? regular(g.slice(-4)) : null);
    if (!fit) continue;
    const { jour, median } = fit;
    const recent = g.slice(-6).map((t) => sign * t.montant);
    const spread = Math.min(...[recent, g.slice(-4).map((t) => sign * t.montant)].map((r) => Math.max(...r.map((m) => Math.abs(m - median)))));
    const motif = cle.slice(cle.indexOf('|') + 1);
    const sugg = mostFrequent(g.map((t) => t.libelle_suggere?.trim() || null));
    const lastTx = g[g.length - 1];
    out.push({
      cle,
      nom: sugg ?? titleCase(motif.replace(/^(PRLV SEPA|PRLV|VIR SEPA RECU|VIR SEPA|VIREMENT DE|VIREMENT|VIR INST|VIR)\s+/, '')),
      motif,
      accountId: lastTx.account_id,
      compte: lastTx.compte,
      titulaires: titulaires.get(lastTx.account_id) ?? [],
      periodicite,
      jour,
      montant: median,
      dernierMontant: sign * lastTx.montant,
      derniereDate: lastTx.date_budget,
      nb: g.length,
      moisDebut: months[0],
      categoryId: mostFrequent(g.map((t) => t.category_id)),
      tolerance: Math.max(100, Math.ceil(Math.max(spread, (median * 5) / 100) / 100) * 100),
      exemple: lastTx.libelle_brut,
      sens,
    });
  }
  return out.sort((a, b) => b.montant / PERIODICITES[b.periodicite] - a.montant / PERIODICITES[a.periodicite]);
}

export function ignoreDetected(db: DB, cle: string): void {
  db.prepare('INSERT OR IGNORE INTO main.recurring_ignore (cle) VALUES (?)').run(cle);
}

