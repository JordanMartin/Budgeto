import type { DB } from '../db.js';
import { createRule, normalizeLabel, suggestPattern, type RuleConditions } from './rules.js';

/**
 * Tri des opérations sans catégorie : regroupées par motif (le libellé nettoyé de la date, de la
 * référence et du numéro de carte : « CARTE 20/10/26 GRAND FRAIS » → « GRAND FRAIS »), pour les
 * catégoriser en masse. Affecter une catégorie à un motif crée une règle « libellé contient le motif »,
 * éventuellement restreinte par les filtres (sens, compte, montant), qui vaut aussi pour l'historique.
 * Les commerçants courants sont déjà catégorisés par les règles de base (regles-base.ts).
 */

export interface FiltresTri {
  sens?: 'debit' | 'credit';
  accountId?: number;
  /** Bornes sur la valeur absolue, en centimes. */
  montantMin?: number;
  montantMax?: number;
  /** Texte cherché dans le libellé. */
  q?: string;
  /** Période (date budgétaire, AAAA-MM-JJ, bornes incluses). */
  from?: string;
  to?: string;
  /** Ordre des lignes : enjeu (montant total, par défaut) ou nombre d'opérations. */
  ordre?: 'montant' | 'nombre';
}

export interface GroupeTri {
  motif: string;
  nb: number;
  total: number;
  /** Montant brassé : somme des valeurs absolues (sert au classement par enjeu). */
  enjeu: number;
  min: number;
  max: number;
  derniere: string;
  /** Libellés bruts différents, les plus fréquents d'abord (au plus 3). */
  exemples: string[];
  variantes: number;
  comptes: number[];
  sens: 'debit' | 'credit' | 'mixte';
}

const CLE_IGNORES = 'tri_motifs_ignores';

export function motifsIgnores(db: DB): string[] {
  const v = db.prepare('SELECT value FROM setting WHERE key = ?').pluck().get(CLE_IGNORES) as string | undefined;
  try {
    const l = v ? JSON.parse(v) : [];
    return Array.isArray(l) ? l.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function ignorerMotifs(db: DB, motifs: string[], ignorer: boolean): string[] {
  const cur = new Set(motifsIgnores(db));
  for (const m of motifs.map((x) => String(x).trim()).filter(Boolean)) {
    if (ignorer) cur.add(m);
    else cur.delete(m);
  }
  const l = [...cur].sort();
  db.prepare('INSERT INTO setting (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(CLE_IGNORES, JSON.stringify(l));
  return l;
}

/** Opérations comptées dans la catégorisation (hors virements internes et règlements de carte), visibles en détail. */
const PERIMETRE = `t.type NOT IN ('transfert_interne', 'reglement_carte') AND acces(t.account_id) = 2
  AND NOT EXISTS (SELECT 1 FROM transaction_split s WHERE s.transaction_id = t.id)`;

interface LigneTri {
  id: number;
  libelle_brut: string;
  montant: number;
  account_id: number;
  date_budget: string;
  motif: string;
}

/** Opérations sans catégorie hors motifs ignorés, puis celles qui passent les filtres. */
function lignes(db: DB, f: FiltresTri) {
  const ignores = new Set(motifsIgnores(db));
  const rows = db
    .prepare(`SELECT t.id, t.libelle_brut, t.montant, t.account_id, t.date_budget FROM "transaction" t WHERE t.category_id IS NULL AND ${PERIMETRE}`)
    .all() as Omit<LigneTri, 'motif'>[];
  const q = f.q?.trim() ? normalizeLabel(f.q) : null;
  const restantes: LigneTri[] = [];
  let ignorees = 0;
  for (const r of rows) {
    const motif = suggestPattern(r.libelle_brut);
    if (ignores.has(motif)) ignorees++;
    else restantes.push({ ...r, motif });
  }
  const filtrees = restantes.filter((r) => {
    const abs = Math.abs(r.montant);
    if (f.sens === 'debit' && r.montant >= 0) return false;
    if (f.sens === 'credit' && r.montant < 0) return false;
    if (f.accountId != null && r.account_id !== f.accountId) return false;
    if (f.montantMin != null && abs < f.montantMin) return false;
    if (f.montantMax != null && abs > f.montantMax) return false;
    if (f.from && r.date_budget < f.from) return false;
    if (f.to && r.date_budget > f.to) return false;
    if (q && !normalizeLabel(r.libelle_brut).includes(q)) return false;
    return true;
  });
  return { ignores, ignorees, restantes, filtrees };
}

export function groupesATrier(db: DB, f: FiltresTri = {}) {
  const { ignores, ignorees, restantes, filtrees } = lignes(db, f);
  const groupes = new Map<string, GroupeTri & { _lib: Map<string, number>; _comptes: Set<number>; _debit: number; _credit: number }>();
  for (const r of filtrees) {
    const abs = Math.abs(r.montant);
    let g = groupes.get(r.motif);
    if (!g) {
      g = { motif: r.motif, nb: 0, total: 0, enjeu: 0, min: abs, max: abs, derniere: r.date_budget, exemples: [], variantes: 0, comptes: [], sens: 'debit', _lib: new Map(), _comptes: new Set(), _debit: 0, _credit: 0 };
      groupes.set(r.motif, g);
    }
    g.nb++;
    g.total += r.montant;
    g.enjeu += abs;
    g.min = Math.min(g.min, abs);
    g.max = Math.max(g.max, abs);
    if (r.date_budget > g.derniere) g.derniere = r.date_budget;
    g._lib.set(r.libelle_brut, (g._lib.get(r.libelle_brut) ?? 0) + 1);
    g._comptes.add(r.account_id);
    if (r.montant < 0) g._debit++;
    else g._credit++;
  }
  const out: GroupeTri[] = [...groupes.values()].map(({ _lib, _comptes, _debit, _credit, ...g }) => {
    const libs = [..._lib.entries()].sort((a, b) => b[1] - a[1]).map(([l]) => l);
    return { ...g, exemples: libs.slice(0, 3), variantes: libs.length, comptes: [..._comptes], sens: _debit && _credit ? 'mixte' : _credit ? 'credit' : 'debit' };
  });
  // Par enjeu : le montant brassé (valeur absolue de chaque opération), puis le nombre.
  if (f.ordre === 'nombre') out.sort((a, b) => b.nb - a.nb || b.enjeu - a.enjeu || a.motif.localeCompare(b.motif, 'fr'));
  else out.sort((a, b) => b.enjeu - a.enjeu || b.nb - a.nb || a.motif.localeCompare(b.motif, 'fr'));
  const tot = db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(ABS(t.montant)), 0) AS m FROM "transaction" t WHERE ${PERIMETRE}`).get() as { n: number; m: number };
  const abs = (l: LigneTri[]) => l.reduce((s, r) => s + Math.abs(r.montant), 0);
  return {
    groupes: out,
    progression: { total: tot.n, restantes: restantes.length, ignorees, montantTotal: tot.m, montantRestant: abs(restantes) },
    filtre: { nb: filtrees.length, montant: abs(filtrees) },
    ignores: [...ignores],
  };
}

/**
 * « Classer tout le reste » : les opérations sans catégorie qui passent les filtres reçoivent la catégorie
 * choisie, comme un choix fait à la main (sans créer de règle : la longue traîne n'en mérite pas).
 */
export function classerReste(db: DB, f: FiltresTri, categoryId: number): number {
  if (!categoryId || !db.prepare('SELECT 1 FROM category WHERE id = ?').get(categoryId)) throw new TriError('Catégorie introuvable.');
  const { filtrees } = lignes(db, f);
  const set = db.prepare("UPDATE \"transaction\" SET category_id = ?, category_source = 'manual', rule_id = NULL WHERE id = ? AND category_id IS NULL");
  db.transaction(() => {
    for (const r of filtrees) set.run(categoryId, r.id);
  })();
  return filtrees.length;
}

export class TriError extends Error {}

/**
 * Une règle par motif (« libellé contient »), restreinte par `conditions` (sens, compte, montant) quand
 * elles sont données. Renvoie le nombre de règles créées ; categorize() est à appeler ensuite.
 */
export function affecterMotifs(db: DB, items: { motif: string; categoryId: number }[], conditions: Omit<RuleConditions, 'libelle'> = {}): number {
  const valides = items.map((i) => ({ motif: String(i.motif ?? '').trim(), categoryId: Number(i.categoryId) })).filter((i) => i.motif);
  if (!valides.length) throw new TriError('Choisissez au moins un libellé.');
  const existe = db.prepare('SELECT 1 FROM category WHERE id = ?');
  for (const i of valides) if (!i.categoryId || !existe.get(i.categoryId)) throw new TriError('Catégorie introuvable.');
  const extra: RuleConditions = {};
  if (conditions.sens === 'debit' || conditions.sens === 'credit') extra.sens = conditions.sens;
  if (conditions.accountId != null) extra.accountId = Number(conditions.accountId);
  if (conditions.montantMin != null) extra.montantMin = Number(conditions.montantMin);
  if (conditions.montantMax != null) extra.montantMax = Number(conditions.montantMax);
  // Une règle restreinte passe avant une règle générale sur le même libellé.
  const priorite = Object.keys(extra).length ? 1 : 0;
  db.transaction(() => {
    for (const i of valides) createRule(db, { conditions: { libelle: { op: 'contient', valeur: i.motif }, ...extra }, actions: { categoryId: i.categoryId }, priorite });
  })();
  return valides.length;
}
