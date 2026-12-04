import type { DB } from '../db.js';
import { ftsQuery } from './queries.js';

/**
 * Statistiques par période et par catégorie (V2), calculées sur la vue `ligne_budget` :
 * une ligne par transaction, ou une ligne par part quand elle est découpée.
 *
 * Conventions :
 *  - neutre : règlement carte, transfert interne (entre comptes suivis, ou vers un placement) ;
 *    jamais compté comme dépense ni revenu, sauf à la frontière du périmètre (voir `horsPerimetreSql`) ;
 *  - dépense : ligne non neutre au débit, ou opération carte (un avoir carte réduit la dépense
 *    de sa catégorie au lieu de compter comme revenu) ;
 *  - revenu : ligne non neutre au crédit, hors opérations carte (salaire, intérêts, virement d'un compte de passage…).
 */

/**
 * Colonnes sur lesquelles portent les règles de comptage : la vue `ligne_budget` (alias `l`) pour l'Analyse et le
 * Budget, la table `transaction` (alias `t`, voir `TX_COLONNES`) pour les totaux de l'écran Transactions. Les deux
 * écrans comptent ainsi de la même façon.
 */
export interface Colonnes {
  type: string;
  montant: string;
  carte: string;
  /** 1 quand l'opération est un transfert entre deux comptes courants importés (voir la vue `ligne_budget`). */
  frontiere: string;
  contrepartie: string;
}
const LIGNE: Colonnes = { type: 'l.type', montant: 'l.montant', carte: 'l.card_id', frontiere: 'l.frontiere', contrepartie: 'l.contrepartie_id' };
/**
 * Mêmes colonnes sur une requête `FROM "transaction" t JOIN account a … LEFT JOIN account ca ON ca.id = t.contrepartie_id`.
 * La frontière reprend la définition de la colonne `frontiere` de la vue `ligne_budget` (migration 019).
 */
export const TX_COLONNES: Colonnes = {
  type: 't.type',
  montant: 't.montant',
  carte: 't.card_id',
  frontiere: "(CASE WHEN t.type = 'transfert_interne' AND a.groupe_360 = 'courant' AND ca.nature = 'imported' AND ca.groupe_360 = 'courant' THEN 1 ELSE 0 END)",
  contrepartie: 't.contrepartie_id',
};

/**
 * Frontière du périmètre regardé : seul ce qui entre dans le périmètre ou en sort compte. Un transfert entre deux
 * comptes courants importés (colonne `frontiere` de la vue) est neutre quand ses deux côtés sont dans le périmètre,
 * et devient revenu ou dépense quand l'autre côté en sort : compte privé que l'utilisateur ne voit pas, ou compte
 * non retenu par un filtre de comptes (le compte joint seul : les virements des comptes perso sont ses revenus).
 * Ainsi un salaire reçu sur un compte perso puis versé au joint ne compte jamais deux fois dans un même périmètre.
 * Les mouvements d'épargne (livrets, placements) restent neutres.
 */
export function horsPerimetreSql(accounts?: number[], c: Colonnes = LIGNE): string {
  const ids = (accounts ?? []).map(Number).filter(Number.isInteger);
  return `(${c.frontiere} = 1 AND (acces(${c.contrepartie}) = 0${ids.length ? ` OR ${c.contrepartie} NOT IN (${ids.join(',')})` : ''}))`;
}
export const neutreSql = (accounts?: number[], c: Colonnes = LIGNE) =>
  `(${c.type} IN ('transfert_interne', 'reglement_carte') AND NOT ${horsPerimetreSql(accounts, c)})`;
export const depenseSql = (accounts?: number[], c: Colonnes = LIGNE) =>
  `(NOT ${neutreSql(accounts, c)} AND (${c.montant} < 0 OR ${c.carte} IS NOT NULL))`;
export const revenuSql = (accounts?: number[], c: Colonnes = LIGNE) => `(NOT ${neutreSql(accounts, c)} AND ${c.montant} > 0 AND ${c.carte} IS NULL)`;

/** Périmètre par défaut : tous les comptes que l'utilisateur voit (vue Foyer). */
export const NEUTRAL_SQL = neutreSql();
export const DEPENSE_SQL = depenseSql();
export const REVENU_SQL = revenuSql();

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
  /**
   * Comptes du périmètre pour la frontière (voir `horsPerimetreSql`) : par défaut les comptes retenus (`accounts`) ;
   * null : tous les comptes visibles, même quand `accounts` ne garde que certaines lignes.
   */
  perimetre?: number[] | null;
  /** Catégories retenues (une catégorie de niveau 1 inclut ses sous-catégories). Le classement est alors par sous-catégorie. */
  categories?: number[];
  /** Ancien paramètre : équivaut à categories = [parent]. */
  parent?: number;
  /** Recherche plein texte (libellés, note) : seules les opérations qui correspondent sont comptées. */
  q?: string;
  /** Personnes retenues (identifiants) ; null = opérations partagées, sans personne. */
  personnes?: (number | null)[];
}

/** Filtre SQL sur la personne d'une opération (colonne `col`), ou chaîne vide. */
export function personneSql(col: string, personnes: (number | null)[] | undefined, params: unknown[]): string {
  if (!personnes?.length) return '';
  const ids = personnes.filter((p): p is number => p != null);
  const parts: string[] = [];
  if (ids.length) {
    parts.push(`${col} IN (${ids.map(() => '?').join(',')})`);
    params.push(...ids);
  }
  if (personnes.includes(null)) parts.push(`${col} IS NULL`);
  return ` AND (${parts.join(' OR ')})`;
}

export interface PersonneSerie {
  /** null : opérations partagées (aucune personne). */
  id: number | null;
  nom: string;
  depenses: { total: number; mois: number[] };
  revenus: { total: number; mois: number[] };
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
  const perimetre = q.perimetre === undefined ? q.accounts : (q.perimetre ?? undefined);
  const DEPENSE = depenseSql(perimetre);
  const REVENU = revenuSql(perimetre);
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
  accountSql += personneSql('l.personne_id', q.personnes, params);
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
        COALESCE(-SUM(CASE WHEN ${DEPENSE} THEN l.montant END), 0) AS depenses,
        COALESCE(SUM(CASE WHEN ${REVENU} THEN l.montant END), 0) AS revenus
       ${base} GROUP BY m`,
    )
    .all(...params) as { m: string; depenses: number; revenus: number }[]) {
    const i = idx.get(r.m);
    if (i !== undefined) Object.assign(totaux[i], { depenses: r.depenses, revenus: r.revenus });
  }

  // Dépenses rattachées à une charge fixe active (V3) : la part peu pilotable des dépenses.
  const fixes = db
    .prepare(
      `SELECT COALESCE(-SUM(l.montant), 0) ${base} AND ${DEPENSE}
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
  linkAccounts += personneSql('o.personne_id', q.personnes, linkParams);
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
       WHERE o.date_budget BETWEEN ? AND ? AND acces(o.account_id) >= 1${linkAccounts}`,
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
      // Placement externe : épargne si l'argent part d'un compte courant (et y revient pour un rachat).
      if (!outSaving && inSaving) totaux[i].epargne += amount;
    } else if (!outSaving && inSaving) totaux[i].epargne += Math.abs(amount);
    else if (outSaving && !inSaving) totaux[i].epargne -= Math.abs(amount);
  }

  // Dépenses par catégorie : niveau 1, ou sous-catégories quand un filtre de catégories est posé.
  const detail = categories.length > 0;
  const groupExpr = detail ? 'l.category_id' : 'COALESCE(c.parent_id, l.category_id)';
  const byCat = (kind: string) => {
    const series = new Map<number | null, CategorySerie>();
    const sign = kind === DEPENSE ? -1 : 1;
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

  // Dépenses et revenus par personne (porteur de carte, titulaire du compte…).
  const noms = new Map((db.prepare('SELECT id, nom FROM personne').all() as { id: number; nom: string }[]).map((p) => [p.id, p.nom]));
  const ordre = (db.prepare('SELECT id FROM personne ORDER BY ordre, id').pluck().all() as number[]);
  const parPersonne = new Map<number | null, PersonneSerie>();
  for (const r of db
    .prepare(
      `SELECT l.personne_id AS p, substr(l.date_budget, 1, ${keyLen}) AS m,
        COALESCE(-SUM(CASE WHEN ${DEPENSE} THEN l.montant END), 0) AS d,
        COALESCE(SUM(CASE WHEN ${REVENU} THEN l.montant END), 0) AS r
       ${base} GROUP BY p, m`,
    )
    .all(...params) as { p: number | null; m: string; d: number; r: number }[]) {
    const i = idx.get(r.m);
    if (i === undefined || (!r.d && !r.r)) continue;
    let s = parPersonne.get(r.p);
    if (!s)
      parPersonne.set(
        r.p,
        (s = { id: r.p, nom: r.p == null ? 'Partagées' : (noms.get(r.p) ?? '?'), depenses: { total: 0, mois: mois.map(() => 0) }, revenus: { total: 0, mois: mois.map(() => 0) } }),
      );
    s.depenses.mois[i] += r.d;
    s.depenses.total += r.d;
    s.revenus.mois[i] += r.r;
    s.revenus.total += r.r;
  }
  const rang = (id: number | null) => (id == null ? Infinity : ordre.indexOf(id));

  const sum = (k: 'depenses' | 'revenus' | 'epargne') => totaux.reduce((s, t) => s + t[k], 0);
  return {
    du,
    au,
    pas,
    mois,
    totaux,
    total: { depenses: sum('depenses'), revenus: sum('revenus'), epargne: sum('epargne'), fixes },
    depenses: byCat(DEPENSE),
    revenus: byCat(REVENU),
    personnes: [...parPersonne.values()].sort((a, b) => rang(a.id) - rang(b.id)),
  };
}

export interface Alimentation {
  compte: { id: number; nom: string };
  titulaires: string[];
  /** Entrées d'argent par personne ; personne null = entrées sans personne (ex. remboursement, salaire commun). */
  entrees: { personne: number | null; nom: string; total: number; internes: number; externes: number; nb: number }[];
  total: number;
}

/**
 * Qui alimente les comptes partagés (plusieurs titulaires) : leurs entrées d'argent hors opérations carte,
 * par personne. Les virements depuis un compte suivi (transferts internes) comptent comme les virements
 * reçus d'un compte de passage.
 */
export function alimentation(db: DB, from: string, to: string, accounts?: number[]): Alimentation[] {
  const du = from.length === 7 ? `${from}-01` : from;
  const au = to.length === 7 ? monthEnd(to) : to;
  const partages = db
    .prepare(
      `SELECT a.id, a.nom FROM account a WHERE a.nature = 'imported' AND acces(a.id) >= 1
       AND (SELECT COUNT(*) FROM account_titulaire t WHERE t.account_id = a.id) > 1 ORDER BY a.nom`,
    )
    .all() as { id: number; nom: string }[];
  return partages
    .filter((a) => !accounts?.length || accounts.includes(a.id))
    .map((a) => {
      const titulaires = db
        .prepare('SELECT p.nom FROM account_titulaire t JOIN personne p ON p.id = t.personne_id WHERE t.account_id = ? ORDER BY p.ordre, p.id')
        .pluck()
        .all(a.id) as string[];
      const entrees = (
        db
          .prepare(
            `SELECT t.personne_id AS personne, p.nom AS nom, SUM(t.montant) AS total, COUNT(*) AS nb,
              COALESCE(SUM(CASE WHEN t.type = 'transfert_interne' THEN t.montant END), 0) AS internes
             FROM "transaction" t LEFT JOIN personne p ON p.id = t.personne_id
             WHERE t.account_id = ? AND t.montant > 0 AND t.card_id IS NULL AND t.type <> 'reglement_carte'
               AND t.date_budget BETWEEN ? AND ?
             GROUP BY t.personne_id ORDER BY t.personne_id IS NULL, total DESC`,
          )
          .all(a.id, du, au) as { personne: number | null; nom: string | null; total: number; nb: number; internes: number }[]
      ).map((r) => ({ ...r, nom: r.nom ?? 'Sans personne', externes: r.total - r.internes }));
      return { compte: a, titulaires, entrees, total: entrees.reduce((s, e) => s + e.total, 0) };
    });
}

/**
 * Frontière de la vue « Moi » : ce qui passe entre les comptes d'une personne (dont elle est seule titulaire)
 * et les comptes partagés ou ceux d'autres personnes du foyer. Neutres en vue Foyer (transferts internes),
 * ces virements deviennent « versé au commun » et « reçu du commun » en vue Moi. Les dépenses communes
 * sont les opérations sans personne des comptes partagés dont elle est titulaire.
 * Un compte sans titulaire renseigné n'est d'aucun côté : ses virements restent neutres. Un virement vers un livret
 * ou un placement partagé est de l'épargne (voir `stats`), pas du versé au commun.
 * Un compte privé que la personne ne voit pas n'en fait pas partie : la frontière du périmètre (voir `horsPerimetreSql`)
 * compte déjà ces virements en dépense ou en revenu.
 */
export interface FrontiereMoi {
  verse: number;
  recu: number;
  depensesCommunes: number;
  /** Comptes partagés dont la personne est titulaire. */
  partages: number[];
}

export function comptesDe(db: DB, personneId: number): { siens: number[]; partages: number[] } {
  const rows = db
    .prepare(
      `SELECT t.account_id AS id, (SELECT COUNT(*) FROM account_titulaire x WHERE x.account_id = t.account_id) AS n
       FROM account_titulaire t WHERE t.personne_id = ?`,
    )
    .all(personneId) as { id: number; n: number }[];
  return { siens: rows.filter((r) => r.n === 1).map((r) => r.id), partages: rows.filter((r) => r.n > 1).map((r) => r.id) };
}

export function frontiereMoi(db: DB, personneId: number, from: string, to: string): FrontiereMoi {
  const du = from.length === 7 ? `${from}-01` : from;
  const au = to.length === 7 ? monthEnd(to) : to;
  const { siens, partages } = comptesDe(db, personneId);
  const sql = (sens: 'out' | 'in') => {
    const mine = sens === 'out' ? 'o' : 'i';
    const autreCompte = sens === 'out' ? `COALESCE(i.account_id, tl.external_account_id)` : `o.account_id`;
    return `SELECT COALESCE(SUM(ABS(${mine}.montant)), 0) FROM transfer_link tl
      JOIN "transaction" o ON o.id = tl.tx_out_id
      LEFT JOIN "transaction" i ON i.id = tl.tx_in_id
      WHERE ${mine}.id IS NOT NULL AND ${mine}.type = 'transfert_interne' AND ${mine}.date_budget BETWEEN ? AND ?
        AND ${mine}.account_id IN (SELECT value FROM json_each(?))
        AND ${autreCompte} NOT IN (SELECT value FROM json_each(?))
        AND acces(${autreCompte}) >= 1
        AND EXISTS (SELECT 1 FROM account_titulaire x WHERE x.account_id = ${autreCompte})
        AND (SELECT groupe_360 FROM account g WHERE g.id = ${autreCompte}) = 'courant'`;
  };
  const ids = JSON.stringify(siens);
  const verse = db.prepare(sql('out')).pluck().get(du, au, ids, ids) as number;
  const recu = db.prepare(sql('in')).pluck().get(du, au, ids, ids) as number;
  const depensesCommunes = partages.length ? stats(db, { from: du, to: au, accounts: partages, perimetre: null, personnes: [null] }).total.depenses : 0;
  return { verse, recu, depensesCommunes, partages };
}
