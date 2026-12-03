import type { DB } from '../db.js';
import { ftsQuery } from './queries.js';

/**
 * Statistiques par période et par catégorie (V2), calculées sur la vue `ligne_budget` :
 * une ligne par transaction, ou une ligne par part quand elle est découpée.
 *
 * Conventions :
 *  - neutre : règlement carte, transfert interne, et contribution qui est l'arrivée d'un transfert
 *    entre comptes suivis (perso → joint) ; jamais compté comme dépense ni revenu ;
 *  - dépense : ligne non neutre au débit, ou opération carte (un avoir carte réduit la dépense
 *    de sa catégorie au lieu de compter comme revenu) ;
 *  - revenu : ligne non neutre au crédit, hors opérations carte (salaire, intérêts, contribution externe…).
 */

export const NEUTRAL_SQL = `(l.type IN ('transfert_interne', 'reglement_carte')
  OR (l.type = 'contribution' AND EXISTS (SELECT 1 FROM transfer_link tl WHERE tl.tx_in_id = l.transaction_id)))`;
export const DEPENSE_SQL = `(NOT ${NEUTRAL_SQL} AND (l.montant < 0 OR l.card_id IS NOT NULL))`;
export const REVENU_SQL = `(NOT ${NEUTRAL_SQL} AND l.montant > 0 AND l.card_id IS NULL)`;

/** « 2026-11 » → dernier jour du mois. */
export function monthEnd(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m, 0));
  return d.toISOString().slice(0, 10);
}

export function addMonths(ym: string, n: number): string {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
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
  accounts?: number[];
  /** Catégories retenues (une catégorie de niveau 1 inclut ses sous-catégories). Le classement est alors par sous-catégorie. */
  categories?: number[];
  /** Ancien paramètre : équivaut à categories = [parent]. */
  parent?: number;
  /** Recherche plein texte (libellés, note) : seules les opérations qui correspondent sont comptées. */
  q?: string;
}

export interface CategorySerie {
  id: number | null;
  nom: string;
  /** Nom de la catégorie parente, quand le classement est par sous-catégorie. */
  parent: string | null;
  couleur: string | null;
  total: number;
  mois: number[];
}

export function stats(db: DB, q: StatsQuery) {
  const du = q.from.length === 7 ? `${q.from}-01` : q.from;
  const au = q.to.length === 7 ? monthEnd(q.to) : q.to;
  const jours = daysBetween(du, au);
  const pas: 'jour' | 'mois' = jours.length <= MAX_DAYS_PAR_JOUR ? 'jour' : 'mois';
  // Clés des périodes : AAAA-MM-JJ par jour, AAAA-MM par mois. Le nom « mois » est gardé pour l'API.
  const mois = pas === 'jour' ? jours : monthsBetween(du.slice(0, 7), au.slice(0, 7));
  const keyLen = pas === 'jour' ? 10 : 7;
  const idx = new Map(mois.map((m, i) => [m, i]));
  const params: unknown[] = [du, au];
  let accountSql = '';
  if (q.accounts?.length) {
    accountSql = ` AND l.account_id IN (${q.accounts.map(() => '?').join(',')})`;
    params.push(...q.accounts);
  }
  const categories = q.categories?.length ? q.categories : q.parent ? [q.parent] : [];
  if (categories.length) {
    const marks = categories.map(() => '?').join(',');
    accountSql += ` AND (l.category_id IN (${marks}) OR c.parent_id IN (${marks}))`;
    params.push(...categories, ...categories);
  }
  const fts = q.q?.trim() ? ftsQuery(q.q) : '';
  if (fts) {
    accountSql += ' AND l.transaction_id IN (SELECT rowid FROM transaction_fts WHERE transaction_fts MATCH ?)';
    params.push(fts);
  }
  const base = `FROM ligne_budget l LEFT JOIN category c ON c.id = l.category_id
    WHERE l.date_budget BETWEEN ? AND ?${accountSql}`;

  // Totaux mensuels.
  const totaux = mois.map((m) => ({ mois: m, depenses: 0, revenus: 0, epargne: 0 }));
  for (const r of db
    .prepare(
      `SELECT substr(l.date_budget, 1, ${keyLen}) AS m,
        COALESCE(-SUM(CASE WHEN ${DEPENSE_SQL} THEN l.montant END), 0) AS depenses,
        COALESCE(SUM(CASE WHEN ${REVENU_SQL} THEN l.montant END), 0) AS revenus
       ${base} GROUP BY m`,
    )
    .all(...params) as { m: string; depenses: number; revenus: number }[]) {
    const i = idx.get(r.m);
    if (i !== undefined) Object.assign(totaux[i], { depenses: r.depenses, revenus: r.revenus });
  }

  // Dépenses rattachées à une charge fixe active (V3) : la part peu pilotable des dépenses.
  const fixes = db
    .prepare(
      `SELECT COALESCE(-SUM(l.montant), 0) ${base} AND ${DEPENSE_SQL}
        AND EXISTS (SELECT 1 FROM "transaction" tr JOIN recurring r ON r.id = tr.recurring_id WHERE tr.id = l.transaction_id AND r.actif = 1)`,
    )
    .pluck()
    .get(...params) as number;

  // Épargne du mois : transferts des comptes courants vers les livrets et placements, moins les retours.
  const linkParams: unknown[] = [du, au];
  let linkAccounts = '';
  if (q.accounts?.length) {
    const marks = q.accounts.map(() => '?').join(',');
    linkAccounts = ` AND (o.account_id IN (${marks}) OR i.account_id IN (${marks}))`;
    linkParams.push(...q.accounts, ...q.accounts);
  }
  if (fts) {
    linkAccounts += ' AND (o.id IN (SELECT rowid FROM transaction_fts WHERE transaction_fts MATCH ?) OR i.id IN (SELECT rowid FROM transaction_fts WHERE transaction_fts MATCH ?))';
    linkParams.push(fts, fts);
  }
  for (const r of db
    .prepare(
      `SELECT substr(o.date_budget, 1, ${keyLen}) AS m, o.montant, ao.groupe_360 AS g_out, ai.groupe_360 AS g_in, tl.external_account_id AS ext,
        ae.groupe_360 AS g_ext
       FROM transfer_link tl
       JOIN "transaction" o ON o.id = tl.tx_out_id
       JOIN account ao ON ao.id = o.account_id
       LEFT JOIN "transaction" i ON i.id = tl.tx_in_id
       LEFT JOIN account ai ON ai.id = i.account_id
       LEFT JOIN account ae ON ae.id = tl.external_account_id
       WHERE o.date_budget BETWEEN ? AND ?${linkAccounts}`,
    )
    .all(...linkParams) as { m: string; montant: number; g_out: string; g_in: string | null; ext: number | null; g_ext: string | null }[]) {
    const i = idx.get(r.m);
    if (i === undefined) continue;
    const dest = r.ext ? (r.g_ext ?? 'placement') : r.g_in;
    const outSaving = r.g_out !== 'courant';
    const inSaving = dest !== null && dest !== 'courant';
    // Le sens suit le montant de la ligne de sortie (négatif) ; une ligne « rachat » vers un externe est positive.
    const amount = -r.montant;
    if (r.ext) {
      if (!outSaving) totaux[i].epargne += amount;
    } else if (!outSaving && inSaving) totaux[i].epargne += Math.abs(amount);
    else if (outSaving && !inSaving) totaux[i].epargne -= Math.abs(amount);
  }

  // Dépenses par catégorie : niveau 1, ou sous-catégories quand un filtre de catégories est posé.
  const detail = categories.length > 0;
  const groupExpr = detail ? 'l.category_id' : 'COALESCE(c.parent_id, l.category_id)';
  const byCat = (kind: string) => {
    const series = new Map<number | null, CategorySerie>();
    const sign = kind === DEPENSE_SQL ? -1 : 1;
    for (const r of db
      .prepare(
        `SELECT ${groupExpr} AS cat, substr(l.date_budget, 1, ${keyLen}) AS m, SUM(l.montant) AS s
         ${base} AND ${kind} GROUP BY cat, m`,
      )
      .all(...params) as { cat: number | null; m: string; s: number }[]) {
      const i = idx.get(r.m);
      if (i === undefined) continue;
      let serie = series.get(r.cat);
      if (!serie) series.set(r.cat, (serie = { id: r.cat, nom: '', parent: null, couleur: null, total: 0, mois: mois.map(() => 0) }));
      serie.mois[i] += sign * r.s;
      serie.total += sign * r.s;
    }
    const cats = new Map(
      (db.prepare('SELECT id, nom, couleur, parent_id FROM category').all() as { id: number; nom: string; couleur: string | null; parent_id: number | null }[]).map(
        (c) => [c.id, c],
      ),
    );
    return [...series.values()]
      .map((s) => {
        const c = s.id != null ? cats.get(s.id) : undefined;
        const hasChildren = detail && c && c.parent_id === null && [...cats.values()].some((x) => x.parent_id === c.id);
        const nom = !c ? 'Sans catégorie' : hasChildren ? `${c.nom} (sans sous-catégorie)` : c.nom;
        const parent = detail && c?.parent_id ? (cats.get(c.parent_id)?.nom ?? null) : null;
        return { ...s, nom, parent, couleur: c?.couleur ?? (c?.parent_id ? (cats.get(c.parent_id)?.couleur ?? null) : null) };
      })
      .filter((s) => s.total !== 0)
      .sort((a, b) => b.total - a.total);
  };

  // Contributions au compte joint, par contributeur.
  const contributions = new Map<string, { contributeur: string; total: number; mois: number[] }>();
  for (const r of db
    .prepare(`SELECT l.contributeur AS who, substr(l.date_budget, 1, ${keyLen}) AS m, SUM(l.montant) AS s ${base} AND l.type = 'contribution' AND l.contributeur IS NOT NULL GROUP BY who, m`)
    .all(...params) as { who: string; m: string; s: number }[]) {
    const i = idx.get(r.m);
    if (i === undefined) continue;
    let c = contributions.get(r.who);
    if (!c) contributions.set(r.who, (c = { contributeur: r.who, total: 0, mois: mois.map(() => 0) }));
    c.mois[i] += r.s;
    c.total += r.s;
  }

  const sum = (k: 'depenses' | 'revenus' | 'epargne') => totaux.reduce((s, t) => s + t[k], 0);
  return {
    du,
    au,
    pas,
    mois,
    totaux,
    total: { depenses: sum('depenses'), revenus: sum('revenus'), epargne: sum('epargne'), fixes },
    depenses: byCat(DEPENSE_SQL),
    revenus: byCat(REVENU_SQL),
    contributions: [...contributions.values()].sort((a, b) => b.total - a.total),
  };
}
