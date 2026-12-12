import type { DB } from '../db.js';
import { FAMILLE_SQL, filtresSql, type Filtres } from './transactions.js';

/**
 * Statistiques par période et par catégorie (Analyse, Budget).
 *
 * Règles de comptage, les seules de l'application :
 *  - une opération ignorée ne compte nulle part ;
 *  - la famille de la catégorie dit où compte l'opération : dépense, revenu ou épargne. Sans catégorie, son sens
 *    le dit (sortie = dépense, entrée = revenu) ;
 *  - dans une famille, les montants se compensent : un remboursement rangé dans une catégorie de dépense la
 *    réduit, il n'est pas un revenu ;
 *  - l'épargne est nette : versements moins retraits. Un retrait d'épargne n'est jamais un revenu ; quand les
 *    retraits dépassent les versements, l'épargne de la période est négative (« puisé dans l'épargne ») ;
 *  - reste = revenus − dépenses − épargne.
 */

/** « 2026-11 » → dernier jour du mois. */
export function monthEnd(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

export function addMonths(ym: string, n: number): string {
  const [y, m] = ym.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
}

export function monthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let m = from; m <= to && out.length < 240; m = addMonths(m, 1)) out.push(m);
  return out;
}

export function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  const d = new Date(`${from}T00:00:00Z`);
  for (let k = d.toISOString().slice(0, 10); k <= to && out.length < 400; d.setUTCDate(d.getUTCDate() + 1), k = d.toISOString().slice(0, 10)) out.push(k);
  return out;
}

/** Au-delà de cette durée, les statistiques sont par mois ; en dessous, par jour. */
export const MAX_DAYS_PAR_JOUR = 31;

export interface StatsQuery {
  /** Début : AAAA-MM (premier jour du mois) ou AAAA-MM-JJ. */
  from: string;
  /** Fin : AAAA-MM (dernier jour du mois) ou AAAA-MM-JJ. */
  to: string;
  comptes?: number[];
  /** Catégories retenues (une catégorie de niveau 1 inclut ses sous-catégories). Le classement est alors par sous-catégorie. */
  categories?: number[];
  q?: string;
}

export interface CategorySerie {
  id: number | null;
  nom: string;
  /** Nom de la catégorie parente, quand le classement est par sous-catégorie. */
  parent: string | null;
  couleur: string | null;
  icone: string | null;
  total: number;
  /** Nombre d'opérations. */
  nb: number;
  mois: number[];
}

type Famille = 'depense' | 'revenu' | 'epargne';
/** Signe qui rend positif le sens habituel de la famille (une dépense est une sortie, l'épargne aussi). */
const SIGNE: Record<Famille, number> = { depense: -1, revenu: 1, epargne: -1 };

export function stats(db: DB, q: StatsQuery) {
  const du = q.from.length === 7 ? `${q.from}-01` : q.from;
  const au = q.to.length === 7 ? monthEnd(q.to) : q.to;
  const jours = daysBetween(du, au);
  const pas: 'jour' | 'mois' = jours.length <= MAX_DAYS_PAR_JOUR ? 'jour' : 'mois';
  // Clés des périodes : AAAA-MM-JJ par jour, AAAA-MM par mois. Le nom « mois » est gardé pour l'API.
  const mois = pas === 'jour' ? jours : monthsBetween(du.slice(0, 7), au.slice(0, 7));
  const keyLen = pas === 'jour' ? 10 : 7;
  const idx = new Map(mois.map((m, i) => [m, i]));
  const filtres: Filtres = { du, au, comptes: q.comptes, categories: q.categories, q: q.q, etat: 'comptees' };
  const { where, params } = filtresSql(filtres);
  const detail = (q.categories ?? []).some((c) => c > 0);
  const groupe = detail ? 't.category_id' : 'COALESCE(c.parent_id, t.category_id)';

  // GROUP BY par position : « famille » désignerait la colonne de la catégorie (vide sans catégorie), pas la famille comptée.
  const rows = db
    .prepare(
      `SELECT ${FAMILLE_SQL} AS famille, ${groupe} AS cat, substr(t.date, 1, ${keyLen}) AS m, SUM(t.montant) AS s, COUNT(*) AS n
       FROM "transaction" t LEFT JOIN category c ON c.id = t.category_id WHERE ${where} GROUP BY 1, 2, 3`,
    )
    .all(...params) as { famille: Famille; cat: number | null; m: string; s: number; n: number }[];

  const cats = new Map(
    (db.prepare('SELECT id, nom, couleur, icone, parent_id FROM category').all() as { id: number; nom: string; couleur: string | null; icone: string | null; parent_id: number | null }[]).map((c) => [c.id, c]),
  );
  const aEnfants = new Set([...cats.values()].map((c) => c.parent_id).filter((p): p is number => p != null));
  const totaux = mois.map((m) => ({ mois: m, depenses: 0, revenus: 0, epargne: 0 }));
  const series: Record<Famille, Map<number | null, CategorySerie>> = { depense: new Map(), revenu: new Map(), epargne: new Map() };
  const CHAMP = { depense: 'depenses', revenu: 'revenus', epargne: 'epargne' } as const;
  for (const r of rows) {
    const i = idx.get(r.m);
    if (i === undefined) continue;
    const v = SIGNE[r.famille] * r.s;
    totaux[i][CHAMP[r.famille]] += v;
    let s = series[r.famille].get(r.cat);
    if (!s) {
      const c = r.cat != null ? cats.get(r.cat) : undefined;
      const parent = c?.parent_id ? cats.get(c.parent_id) : undefined;
      const nom = !c ? 'Sans catégorie' : detail && aEnfants.has(c.id) ? `${c.nom} (sans sous-catégorie)` : c.nom;
      series[r.famille].set(r.cat, (s = { id: r.cat, nom, parent: detail ? (parent?.nom ?? null) : null, couleur: c?.couleur ?? parent?.couleur ?? null, icone: c?.icone ?? parent?.icone ?? null, total: 0, nb: 0, mois: mois.map(() => 0) }));
    }
    s.mois[i] += v;
    s.total += v;
    s.nb += r.n;
  }
  const liste = (f: Famille) => [...series[f].values()].filter((s) => s.total !== 0 || s.nb > 0).sort((a, b) => b.total - a.total);
  const sum = (k: 'depenses' | 'revenus' | 'epargne') => totaux.reduce((s, t) => s + t[k], 0);
  const total = { depenses: sum('depenses'), revenus: sum('revenus'), epargne: sum('epargne'), reste: 0 };
  total.reste = total.revenus - total.depenses - total.epargne;
  return { du, au, pas, mois, totaux, total, depenses: liste('depense'), revenus: liste('revenu'), epargne: liste('epargne') };
}

/** Premier et dernier mois qui ont des opérations (bornes des sélecteurs de période). */
export function etendue(db: DB): { premier: string | null; dernier: string | null } {
  const r = db.prepare('SELECT MIN(date) AS a, MAX(date) AS b FROM "transaction"').get() as { a: string | null; b: string | null };
  return { premier: r.a?.slice(0, 7) ?? null, dernier: r.b?.slice(0, 7) ?? null };
}
