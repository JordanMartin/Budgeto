import type { DB } from '../db.js';
import { marchand } from './marchands.js';
import { createRule, normalizeLabel, suggestPattern, type RuleConditions } from './rules.js';

/**
 * Tri des opérations sans catégorie : regroupées par motif (le libellé nettoyé de la date, de la
 * référence et du numéro de carte : « CARTE 20/10/26 GRAND FRAIS » → « GRAND FRAIS »), pour les
 * catégoriser en masse. Affecter une catégorie à un motif crée une règle « libellé contient le motif »,
 * éventuellement restreinte par les filtres (sens, compte, montant), qui vaut aussi pour l'historique.
 * Une catégorie est suggérée quand le libellé désigne un commerçant connu : elle n'est appliquée qu'une
 * fois validée.
 */

export interface FiltresTri {
  sens?: 'debit' | 'credit';
  accountId?: number;
  /** Bornes sur la valeur absolue, en centimes. */
  montantMin?: number;
  montantMax?: number;
  /** Texte cherché dans le libellé. */
  q?: string;
}

export interface GroupeTri {
  motif: string;
  nb: number;
  total: number;
  min: number;
  max: number;
  derniere: string;
  /** Libellés bruts différents, les plus fréquents d'abord (au plus 3). */
  exemples: string[];
  variantes: number;
  comptes: number[];
  sens: 'debit' | 'credit' | 'mixte';
  suggestion: { categoryId: number; marchand: string } | null;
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

export function groupesATrier(db: DB, f: FiltresTri = {}) {
  const ignores = new Set(motifsIgnores(db));
  const rows = db
    .prepare(`SELECT t.libelle_brut, t.montant, t.account_id, t.date_budget FROM "transaction" t WHERE t.category_id IS NULL AND ${PERIMETRE}`)
    .all() as { libelle_brut: string; montant: number; account_id: number; date_budget: string }[];
  const q = f.q?.trim() ? normalizeLabel(f.q) : null;
  const groupes = new Map<string, GroupeTri & { _lib: Map<string, number>; _comptes: Set<number>; _debit: number; _credit: number }>();
  let restantes = 0;
  let ignorees = 0;
  for (const r of rows) {
    const motif = suggestPattern(r.libelle_brut);
    if (ignores.has(motif)) {
      ignorees++;
      continue;
    }
    restantes++;
    const abs = Math.abs(r.montant);
    if (f.sens === 'debit' && r.montant >= 0) continue;
    if (f.sens === 'credit' && r.montant < 0) continue;
    if (f.accountId != null && r.account_id !== f.accountId) continue;
    if (f.montantMin != null && abs < f.montantMin) continue;
    if (f.montantMax != null && abs > f.montantMax) continue;
    if (q && !normalizeLabel(r.libelle_brut).includes(q)) continue;
    let g = groupes.get(motif);
    if (!g) {
      g = { motif, nb: 0, total: 0, min: abs, max: abs, derniere: r.date_budget, exemples: [], variantes: 0, comptes: [], sens: 'debit', suggestion: null, _lib: new Map(), _comptes: new Set(), _debit: 0, _credit: 0 };
      groupes.set(motif, g);
    }
    g.nb++;
    g.total += r.montant;
    g.min = Math.min(g.min, abs);
    g.max = Math.max(g.max, abs);
    if (r.date_budget > g.derniere) g.derniere = r.date_budget;
    g._lib.set(r.libelle_brut, (g._lib.get(r.libelle_brut) ?? 0) + 1);
    g._comptes.add(r.account_id);
    if (r.montant < 0) g._debit++;
    else g._credit++;
  }
  const cles = new Map((db.prepare('SELECT cle, category_id FROM category_cle').all() as { cle: string; category_id: number }[]).map((r) => [r.cle, r.category_id]));
  const out: GroupeTri[] = [...groupes.values()].map(({ _lib, _comptes, _debit, _credit, ...g }) => {
    const libs = [..._lib.entries()].sort((a, b) => b[1] - a[1]).map(([l]) => l);
    const m = marchand(g.motif) ?? marchand(libs[0]);
    const categoryId = m ? (cles.get(m.cle) ?? cles.get(m.cle.split('.')[0]) ?? null) : null;
    return {
      ...g,
      exemples: libs.slice(0, 3),
      variantes: libs.length,
      comptes: [..._comptes],
      sens: _debit && _credit ? 'mixte' : _credit ? 'credit' : 'debit',
      suggestion: m && categoryId != null ? { categoryId, marchand: m.nom } : null,
    };
  });
  out.sort((a, b) => b.nb - a.nb || Math.abs(b.total) - Math.abs(a.total) || a.motif.localeCompare(b.motif, 'fr'));
  const total = db.prepare(`SELECT COUNT(*) FROM "transaction" t WHERE ${PERIMETRE}`).pluck().get() as number;
  return { groupes: out, progression: { total, restantes, ignorees }, ignores: [...ignores] };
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
