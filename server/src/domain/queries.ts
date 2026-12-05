import type { DB } from '../db.js';
import { entreeAnnuaire } from './annuaire.js';
import { cleMarchand, nomDepuisCle } from './marchands.js';
import { checkBalances, pairTransfers } from './matching.js';
import { recurringAlerts } from './recurring.js';
import { accountPositions, listInstruments, STALE_PRICE_DAYS, trackedAccountIds } from './placements.js';
import { titulaireNames } from './personnes.js';
import { depenseSql, neutreSql, revenuSql, TX_COLONNES } from './stats.js';

// ---------------------------------------------------------------------------
// Transactions
// ---------------------------------------------------------------------------

export const NEUTRAL_TYPES = ['transfert_interne', 'reglement_carte'] as const;
export const ALL_TYPES = ['normal', 'transfert_interne', 'reglement_carte'] as const;

export interface TxFilters {
  accounts?: number[];
  cards?: number[];
  from?: string;
  to?: string;
  min?: number; // centimes, sur la valeur absolue
  max?: number;
  /**
   * debit / credit : signe du montant. depenses / revenus : selon les règles de comptage de l'Analyse (un avoir carte
   * est une dépense négative, un transfert qui sort du périmètre compte).
   */
  sens?: 'debit' | 'credit' | 'depenses' | 'revenus';
  categories?: number[];
  /** Catégories prises seules, sans leurs sous-catégories (le « sans sous-catégorie » d'une catégorie parente). */
  exact?: boolean;
  /**
   * Par défaut : les opérations comptées, comme dans l'Analyse (règlements carte et transferts internes masqués,
   * sauf un transfert dont l'autre côté sort du périmètre : il compte comme revenu ou dépense).
   */
  types?: string[];
  /** Personnes (identifiants) ; null = opérations partagées, sans personne. */
  personnes?: (number | null)[];
  /** Charges fixes : transactions rattachées à l'une d'elles. */
  recurring?: number[];
  /** Autre compte de l'opération (identifiants) ; null = aucun (achat, salaire… : opération avec l'extérieur). */
  contreparties?: (number | null)[];
  /** Origine de la catégorie : manual, rule, import, ou aucune (sans catégorie). */
  sources?: string[];
  /** Ajoute les opérations sans catégorie à celles des catégories choisies (ou les retient seules). */
  sansCategorie?: boolean;
  q?: string;
  /** Libellé affiché exact (perso, suggéré ou brut), sans tenir compte de la casse : les opérations d'un même commerçant. */
  libelle?: string;
  /** Seulement les opérations marquées « à vérifier ». */
  aVerifier?: boolean;
  sort?: TxSort;
  dir?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
}

export function ftsQuery(q: string): string {
  // Chaque mot devient un préfixe ; les guillemets sont neutralisés.
  return q
    .split(/\s+/)
    .map((w) => w.replace(/"/g, ''))
    .filter(Boolean)
    .map((w) => `"${w}"*`)
    .join(' ');
}

/** Libellé affiché d'une opération : celui choisi à la main, sinon le libellé nettoyé, sinon le brut. */
const LIBELLE_SQL = 'COALESCE(t.libelle_perso, t.libelle_suggere, t.libelle_brut)';

function buildWhere(f: TxFilters): { sql: string; params: unknown[] } {
  const where: string[] = [];
  const params: unknown[] = [];
  const inList = (col: string, values: unknown[]) => {
    where.push(`${col} IN (${values.map(() => '?').join(',')})`);
    params.push(...values);
  };
  if (f.accounts?.length) inList('t.account_id', f.accounts);
  if (f.cards?.length) inList('t.card_id', f.cards);
  if (f.from) (where.push('t.date_budget >= ?'), params.push(f.from));
  if (f.to) (where.push('t.date_budget <= ?'), params.push(f.to));
  if (f.min != null) (where.push('ABS(t.montant) >= ?'), params.push(f.min));
  if (f.max != null) (where.push('ABS(t.montant) <= ?'), params.push(f.max));
  if (f.sens === 'debit') where.push('t.montant < 0');
  if (f.sens === 'credit') where.push('t.montant > 0');
  if (f.sens === 'depenses') where.push(depenseSql(f.accounts, TX_COLONNES));
  if (f.sens === 'revenus') where.push(revenuSql(f.accounts, TX_COLONNES));
  const catParts: string[] = [];
  if (f.categories?.length) {
    // Une transaction découpée correspond si l'une de ses parts est dans la catégorie (ou ses sous-catégories).
    const marks = f.categories.map(() => '?').join(',');
    if (f.exact) {
      catParts.push(`((t.category_id IN (${marks}) AND NOT EXISTS (SELECT 1 FROM transaction_split s0 WHERE s0.transaction_id = t.id))
        OR t.id IN (SELECT s.transaction_id FROM transaction_split s WHERE s.category_id IN (${marks})))`);
      params.push(...f.categories, ...f.categories);
    } else {
      catParts.push(`(((t.category_id IN (${marks}) OR c.parent_id IN (${marks})) AND NOT EXISTS (SELECT 1 FROM transaction_split s0 WHERE s0.transaction_id = t.id))
        OR t.id IN (SELECT s.transaction_id FROM transaction_split s LEFT JOIN category sc ON sc.id = s.category_id WHERE s.category_id IN (${marks}) OR sc.parent_id IN (${marks})))`);
      params.push(...f.categories, ...f.categories, ...f.categories, ...f.categories);
    }
  }
  if (f.sansCategorie) catParts.push('t.category_id IS NULL');
  if (catParts.length) where.push(`(${catParts.join(' OR ')})`);
  if (f.sources?.length) {
    const named = f.sources.filter((x) => x !== 'aucune');
    const parts: string[] = [];
    if (named.length) {
      parts.push(`t.category_source IN (${named.map(() => '?').join(',')})`);
      params.push(...named);
    }
    if (f.sources.includes('aucune')) parts.push('t.category_id IS NULL');
    where.push(`(${parts.join(' OR ')})`);
  }
  if (f.types?.length) inList('t.type', f.types);
  else where.push(`NOT ${neutreSql(f.accounts, TX_COLONNES)}`);
  if (f.personnes?.length) {
    const ids = f.personnes.filter((p): p is number => p != null);
    const parts: string[] = [];
    if (ids.length) (parts.push(`t.personne_id IN (${ids.map(() => '?').join(',')})`), params.push(...ids));
    if (f.personnes.includes(null)) parts.push('t.personne_id IS NULL');
    where.push(`(${parts.join(' OR ')})`);
  }
  if (f.recurring?.length) inList('t.recurring_id', f.recurring);
  if (f.contreparties?.length) {
    const ids = f.contreparties.filter((p): p is number => p != null);
    const parts: string[] = [];
    // Un compte invisible ne se filtre pas : on ne révèle pas quelles opérations vont vers lui.
    if (ids.length) (parts.push(`(t.contrepartie_id IN (${ids.map(() => '?').join(',')}) AND acces(t.contrepartie_id) >= 1)`), params.push(...ids));
    if (f.contreparties.includes(null)) parts.push('t.contrepartie_id IS NULL');
    where.push(`(${parts.join(' OR ')})`);
  }
  if (f.q?.trim()) {
    where.push('t.id IN (SELECT rowid FROM transaction_fts WHERE transaction_fts MATCH ?)');
    params.push(ftsQuery(f.q));
  }
  if (f.libelle) (where.push(`${LIBELLE_SQL} = ? COLLATE NOCASE`), params.push(f.libelle));
  if (f.aVerifier) where.push('t.a_verifier = 1');
  // Visibilité : seules les opérations des comptes vus en détail (voir acces.ts).
  where.push('acces(t.account_id) = 2');
  // Le filtre de type est toujours présent : la clause WHERE n'est jamais vide.
  return { sql: 'WHERE ' + where.join(' AND '), params };
}

const FROM = `FROM "transaction" t
  JOIN account a ON a.id = t.account_id
  LEFT JOIN card k ON k.id = t.card_id
  LEFT JOIN category c ON c.id = t.category_id
  LEFT JOIN category cp ON cp.id = c.parent_id
  LEFT JOIN personne pe ON pe.id = t.personne_id
  LEFT JOIN account ca ON ca.id = t.contrepartie_id`;

/**
 * Autre compte de l'opération (contrepartie), sans rien dire d'un compte que l'utilisateur ne voit pas : son nom et
 * son identifiant sont masqués (`contrepartie_masquee` = 1, choix à la main = -1). Remplace les colonnes de `t.*`.
 */
export const CONTREPARTIE_COLONNES = `CASE WHEN acces(t.contrepartie_id) >= 1 THEN t.contrepartie_id END AS contrepartie_id,
        CASE WHEN acces(t.contrepartie_id) >= 1 THEN ca.nom END AS contrepartie_nom,
        CASE WHEN acces(t.contrepartie_id) >= 1 THEN ca.nature END AS contrepartie_nature,
        CASE WHEN acces(t.contrepartie_id) >= 1 THEN ca.passage END AS contrepartie_passage,
        CASE WHEN acces(t.contrepartie_id) >= 1 THEN ca.groupe_360 END AS contrepartie_groupe,
        CASE WHEN t.contrepartie_id IS NOT NULL AND acces(t.contrepartie_id) = 0 THEN 1 ELSE 0 END AS contrepartie_masquee,
        CASE WHEN t.contrepartie_manuelle IS NULL OR t.contrepartie_manuelle = 0 OR acces(t.contrepartie_manuelle) >= 1
          THEN t.contrepartie_manuelle ELSE -1 END AS contrepartie_manuelle`;

export const TX_SORTS = ['date', 'libelle', 'categorie', 'compte', 'montant'] as const;
export type TxSort = (typeof TX_SORTS)[number];

function orderBy(f: TxFilters): string {
  const d = f.dir === 'asc' ? 'ASC' : 'DESC';
  const byDate = `t.date_budget ${d}, t.date_op ${d}, t.id ${d}`;
  // Tri secondaire par date, la plus récente d'abord ; les valeurs vides vont toujours à la fin.
  const then = 't.date_budget DESC, t.date_op DESC, t.id DESC';
  switch (f.sort) {
    case 'montant':
      return `t.montant ${d}, ${then}`;
    case 'libelle':
      return `COALESCE(t.libelle_perso, t.libelle_suggere, t.libelle_brut) COLLATE NOCASE ${d}, ${then}`;
    case 'categorie':
      return `c.id IS NULL, COALESCE(cp.nom || ' › ' || c.nom, c.nom) COLLATE NOCASE ${d}, ${then}`;
    case 'compte':
      return `a.nom COLLATE NOCASE ${d}, k.nom IS NULL, k.nom COLLATE NOCASE ${d}, ${then}`;
    default:
      return byDate;
  }
}

/** Montant compté : avec un filtre de catégorie, une transaction découpée ne compte que pour ses parts dans ces catégories. */
function amountOf(f: TxFilters): { amountExpr: string; amountParams: unknown[] } {
  if (!f.categories?.length) return { amountExpr: 't.montant', amountParams: [] };
  const marks = f.categories.map(() => '?').join(',');
  const inCats = f.exact ? `s2.category_id IN (${marks})` : `(s2.category_id IN (${marks}) OR c2.parent_id IN (${marks}))`;
  return {
    amountExpr: `(CASE WHEN EXISTS (SELECT 1 FROM transaction_split s1 WHERE s1.transaction_id = t.id)
      THEN (SELECT COALESCE(SUM(s2.montant), 0) FROM transaction_split s2 LEFT JOIN category c2 ON c2.id = s2.category_id
            WHERE s2.transaction_id = t.id AND ${inCats})
      ELSE t.montant END)`,
    amountParams: f.exact ? [...f.categories] : [...f.categories, ...f.categories],
  };
}

export interface TxGroupe {
  libelle: string;
  nb: number;
  /** Somme signée (négative pour des dépenses), en centimes. */
  total: number;
  derniere: string;
}

/**
 * Opérations de la sélection regroupées par libellé affiché (un commerçant : Auchan, Amazon…), mouvements neutres exclus,
 * les plus gros montants d'abord.
 */
export function groupTransactions(db: DB, f: TxFilters, limit = 100): { groupes: TxGroupe[]; total: number } {
  const { sql, params } = buildWhere(f);
  const { amountExpr, amountParams } = amountOf(f);
  const all = db
    .prepare(
      `SELECT MIN(${LIBELLE_SQL}) AS libelle, COUNT(*) AS nb, SUM(${amountExpr}) AS total, MAX(t.date_op) AS derniere
       ${FROM} ${sql} AND NOT ${neutreSql(f.accounts, TX_COLONNES)}
       GROUP BY ${LIBELLE_SQL} COLLATE NOCASE ORDER BY ABS(SUM(${amountExpr})) DESC, nb DESC`,
    )
    .all(...amountParams, ...params, ...amountParams) as TxGroupe[];
  return { groupes: all.slice(0, limit), total: all.length };
}

export function listTransactions(db: DB, f: TxFilters) {
  const { sql, params } = buildWhere(f);
  const { amountExpr, amountParams } = amountOf(f);
  const order = orderBy(f);
  const pageSize = Math.min(Math.max(f.pageSize ?? 50, 1), 500);
  const page = Math.max(f.page ?? 1, 1);

  // Règles de comptage de l'Analyse (stats.ts), sur le même périmètre (filtre de comptes) : un avoir carte réduit
  // les dépenses, un transfert dont l'autre côté sort du périmètre est un revenu ou une dépense, le reste est neutre.
  const DEPENSE = depenseSql(f.accounts, TX_COLONNES);
  const REVENU = revenuSql(f.accounts, TX_COLONNES);
  const rows = db
    .prepare(
      `SELECT t.*,
        a.nom AS compte_nom, k.nom AS carte_nom, k.last4 AS carte_last4, pe.nom AS personne_nom,
        c.nom AS categorie_nom, c.couleur AS categorie_couleur, cp.nom AS categorie_parent_nom, cp.couleur AS categorie_parent_couleur,
        (SELECT COUNT(*) FROM transaction_split s WHERE s.transaction_id = t.id) AS nb_parts,
        (SELECT r.nom FROM recurring r WHERE r.id = t.recurring_id) AS charge_nom,
        (SELECT m.nom FROM marchand m WHERE m.id = t.marchand_id) AS marchand_nom,
        CASE WHEN ${DEPENSE} OR ${REVENU} THEN 1 ELSE 0 END AS comptee,
        ${CONTREPARTIE_COLONNES}
       ${FROM} ${sql} ORDER BY ${order} LIMIT ? OFFSET ?`,
    )
    .all(...params, pageSize, (page - 1) * pageSize);
  // Nom sous lequel le marchand entrerait au carnet, pour proposer « toujours » lors d'une correction.
  for (const r of rows as { libelle_brut: string; marchand_nom: string | null; marchand_propose?: string }[]) {
    const e = entreeAnnuaire(r.libelle_brut);
    r.marchand_propose = r.marchand_nom ?? (e?.enseigne ? e.nom : nomDepuisCle(cleMarchand(r.libelle_brut)));
  }

  // Dépenses en négatif (somme des montants : un avoir carte les réduit), revenus en positif.
  const totals = db
    .prepare(
      `SELECT COUNT(*) AS nombre, COALESCE(SUM(${amountExpr}), 0) AS somme,
        COALESCE(SUM(CASE WHEN ${DEPENSE} THEN ${amountExpr} END), 0) AS depenses,
        COALESCE(SUM(CASE WHEN ${REVENU} THEN ${amountExpr} END), 0) AS revenus
       ${FROM} ${sql} AND (${DEPENSE} OR ${REVENU})`,
    )
    .get(...amountParams, ...amountParams, ...amountParams, ...params) as { nombre: number; somme: number; depenses: number; revenus: number };
  const total = db.prepare(`SELECT COUNT(*) ${FROM} ${sql}`).pluck().get(...params) as number;
  return {
    rows,
    page,
    pageSize,
    total,
    totaux: { ...totals, moyenne: totals.nombre ? Math.round(totals.somme / totals.nombre) : 0 },
  };
}

export function exportTransactionsCsv(db: DB, f: TxFilters): string {
  const { rows } = listTransactions(db, { ...f, page: 1, pageSize: 500 });
  const all: Record<string, unknown>[] = [];
  let page = 1;
  let batch = rows as Record<string, unknown>[];
  while (batch.length) {
    all.push(...batch);
    if (batch.length < 500) break;
    page++;
    batch = listTransactions(db, { ...f, page, pageSize: 500 }).rows as Record<string, unknown>[];
  }
  const head = ['Date budget', 'Date opération', 'Date valeur', 'Libellé', 'Libellé brut', 'Catégorie', 'Compte', 'Carte', 'Type', 'Personne', 'Autre compte', 'Montant', 'Note'];
  const esc = (v: unknown) => {
    const s = v == null ? '' : String(v);
    return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const fr = (cents: number) => (cents / 100).toFixed(2).replace('.', ',');
  const lines = all.map((r) =>
    [
      r.date_budget, r.date_op, r.date_valeur,
      r.libelle_perso ?? r.libelle_suggere ?? r.libelle_brut, r.libelle_brut,
      r.categorie_parent_nom ? `${r.categorie_parent_nom} › ${r.categorie_nom}` : r.categorie_nom,
      r.compte_nom, r.carte_nom ?? (r.carte_last4 ? `… ${r.carte_last4}` : ''), r.type, r.personne_nom,
      r.contrepartie_masquee ? 'Compte non partagé' : r.contrepartie_nom,
      fr(r.montant as number), r.note,
    ].map(esc).join(';'),
  );
  return '﻿' + [head.join(';'), ...lines].join('\r\n') + '\r\n';
}

// ---------------------------------------------------------------------------
// Patrimoine (ex-« vue 360 ») : soldes des comptes rangés par groupe
// ---------------------------------------------------------------------------

const STALE_DAYS = 92;

export function addDays(iso: string, days: number): string {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function today(): string {
  return new Date().toISOString().slice(0, 10);
}

/** En-cours non réglé d'une carte différée : opérations postérieures au dernier lot réglé. */
export function cardPending(db: DB, cardId: number): number {
  const last = db.prepare('SELECT MAX(date_op) FROM "transaction" WHERE card_id = ? AND settlement_id IS NOT NULL').pluck().get(cardId) as
    | string
    | null;
  return (db
    .prepare(`SELECT COALESCE(SUM(montant), 0) FROM "transaction" WHERE card_id = ? AND settlement_id IS NULL AND date_op > ?`)
    .pluck()
    .get(cardId, last ?? '0000-00-00') as number);
}

export function accounts360(db: DB, ref = today()) {
  const accounts = db.prepare('SELECT * FROM account WHERE actif = 1 AND acces(id) >= 1 ORDER BY groupe_360, passage, nature, nom').all() as Record<string, any>[];
  // Compte de passage : pas de solde, seulement ce que les comptes visibles lui ont versé (ou en ont reçu) ce mois-ci.
  const flux = db.prepare(
    `SELECT COALESCE(-SUM(t.montant), 0) FROM "transaction" t
     WHERE t.contrepartie_id = ? AND t.card_id IS NULL AND acces(t.account_id) >= 1 AND substr(t.date_budget, 1, 7) = ?`,
  ).pluck();
  const titulaires = titulaireNames(db);
  const lastSnap = db.prepare('SELECT date, montant, source FROM balance_snapshot WHERE account_id = ? ORDER BY date DESC, source = \'manual\' DESC LIMIT 1');
  const cards = db.prepare('SELECT id, nom, last4, date_fin FROM card WHERE account_id = ?');
  const staleLimit = addDays(ref, -STALE_DAYS);
  const tracked = trackedAccountIds(db);
  const items = accounts.map((a) => {
    // Compte suivi par positions (placements) : quantité × dernier cours + liquidités.
    const pos = tracked.has(a.id) ? accountPositions(db, a.id, ref) : null;
    const snap = lastSnap.get(a.id) as { date: string; montant: number; source: string } | undefined;
    // Une carte expirée ou remplacée n'apparaît plus, sauf s'il lui reste un en-cours à régler.
    const cs = (cards.all(a.id) as { id: number; nom: string; last4: string; date_fin: string | null }[])
      .map(({ date_fin, ...c }) => ({ ...c, finie: date_fin != null && date_fin < ref, enCours: cardPending(db, c.id) }))
      .filter((c) => !c.finie || c.enCours !== 0)
      .map(({ finie, ...c }) => c);
    return {
      id: a.id,
      nom: a.nom,
      nature: a.nature,
      type: a.type,
      institution: a.institution,
      groupe: a.groupe_360,
      titulaires: titulaires.get(a.id) ?? [],
      solde: a.passage ? 0 : pos ? pos.total : snap?.montant ?? 0,
      passage: !!a.passage,
      /** Compte de passage : montant reçu ce mois-ci des comptes visibles (négatif : il en a versé). */
      fluxMois: a.passage ? (flux.get(a.id, ref.slice(0, 7)) as number) : null,
      motif: a.passage ? ([a.motif_libelle, a.iban].filter(Boolean).join(' · ') || null) : null,
      date: a.passage ? null : pos ? pos.coursAu : snap?.date ?? null,
      manuel: !pos && snap?.source === 'manual',
      ancien: pos ? pos.ancien : a.nature === 'external' && !a.passage && (!snap || snap.date < staleLimit),
      positions: pos ? pos.lignes.filter((l) => l.quantite > 0).length : null,
      cartes: cs,
      enCours: cs.reduce((s, c) => s + c.enCours, 0),
    };
  });
  const groups = (['courant', 'epargne', 'placement'] as const).map((g) => {
    const accs = items.filter((i) => i.groupe === g);
    return { groupe: g, total: accs.reduce((s, x) => s + x.solde, 0), comptes: accs };
  });
  return { date: ref, total: items.reduce((s, x) => s + x.solde, 0), groupes: groups };
}

// ---------------------------------------------------------------------------
// Anomalies
// ---------------------------------------------------------------------------

export interface Anomaly {
  id: string;
  kind: 'ecart_solde' | 'reglement_non_rapproche' | 'transfert_ambigu' | 'releve_ancien' | 'reglement_rapproche' | 'charge_absente' | 'charge_montant' | 'cours_ancien';
  tone: 'danger' | 'warning' | 'success';
  date: string | null;
  data: Record<string, unknown>;
}

export function anomalies(db: DB, ref = today()): Anomaly[] {
  const out: Anomaly[] = [];

  // Écarts de solde sur les comptes importés (voir checkBalances pour la convention Bourso).
  const imported = db.prepare("SELECT id, nom FROM account WHERE nature = 'imported'").all() as { id: number; nom: string }[];
  for (const a of imported) {
    const txs = db
      .prepare('SELECT date_op AS dateOp, montant FROM "transaction" WHERE account_id = ? AND card_id IS NULL')
      .all(a.id) as { dateOp: string; montant: number }[];
    const snaps = db.prepare("SELECT date, montant FROM balance_snapshot WHERE account_id = ? AND source = 'csv'").all(a.id) as {
      date: string; montant: number;
    }[];
    for (const g of checkBalances(txs, snaps))
      out.push({ id: `solde-${a.id}-${g.date}`, kind: 'ecart_solde', tone: 'danger', date: g.date, data: { compte: a.nom, accountId: a.id, ...g, ecart: g.attendu - g.calcule } });
  }

  // Règlements carte.
  const settlements = db
    .prepare(
      `SELECT s.id, s.statut, t.date_op, t.montant, k.last4, k.id AS card_id,
        (SELECT COUNT(*) FROM "transaction" o WHERE o.settlement_id = s.id) AS nb,
        (SELECT MIN(date_op) FROM "transaction" o WHERE o.settlement_id = s.id) AS du,
        (SELECT MAX(date_op) FROM "transaction" o WHERE o.settlement_id = s.id) AS au
       FROM settlement s JOIN "transaction" t ON t.id = s.transaction_id JOIN card k ON k.id = s.card_id ORDER BY t.date_op DESC`,
    )
    .all() as Record<string, any>[];
  const recent = addDays(ref, -62);
  for (const s of settlements) {
    if (s.statut === 'unmatched')
      out.push({ id: `reglement-${s.id}`, kind: 'reglement_non_rapproche', tone: 'warning', date: s.date_op, data: { last4: s.last4, cardId: s.card_id, montant: s.montant } });
    else if (s.date_op >= recent)
      out.push({ id: `reglement-${s.id}`, kind: 'reglement_rapproche', tone: 'success', date: s.date_op, data: { last4: s.last4, cardId: s.card_id, montant: s.montant, nb: s.nb, du: s.du, au: s.au } });
  }

  // Paires de transferts ambiguës.
  const remaining = db
    .prepare(`SELECT t.id, t.account_id AS accountId, t.date_op AS dateOp, t.montant, t.libelle_brut, t.nature_op AS nature, a.nom AS compte
      FROM "transaction" t JOIN account a ON a.id = t.account_id WHERE t.card_id IS NULL AND t.type = 'normal' AND t.type_manuel = 0 AND t.contrepartie_manuelle IS NULL`)
    .all() as { id: number; accountId: number; dateOp: string; montant: number; libelle_brut: string; nature: string | null; compte: string }[];
  const byId = new Map(remaining.map((r) => [r.id, r]));
  for (const amb of pairTransfers(remaining.map((r) => ({ ...r, libelle: r.libelle_brut }))).ambiguous) {
    const o = byId.get(amb.outId)!;
    out.push({
      id: `transfert-${amb.outId}`,
      kind: 'transfert_ambigu',
      tone: 'warning',
      date: o.dateOp,
      data: {
        sortie: { id: o.id, compte: o.compte, date: o.dateOp, montant: o.montant, libelle: o.libelle_brut },
        candidats: amb.inIds.map((id) => {
          const i = byId.get(id)!;
          return { id: i.id, compte: i.compte, date: i.dateOp, montant: i.montant, libelle: i.libelle_brut };
        }),
      },
    });
  }

  // Relevés externes de plus de 3 mois.
  const limit = addDays(ref, -STALE_DAYS);
  const externals = db
    .prepare(`SELECT a.id, a.nom, (SELECT date FROM balance_snapshot WHERE account_id = a.id ORDER BY date DESC LIMIT 1) AS date,
      (SELECT montant FROM balance_snapshot WHERE account_id = a.id ORDER BY date DESC LIMIT 1) AS montant
      FROM account a WHERE a.nature = 'external' AND a.actif = 1 AND a.passage = 0`)
    .all() as { id: number; nom: string; date: string | null; montant: number | null }[];
  const tracked = trackedAccountIds(db);
  for (const e of externals)
    if (tracked.has(e.id)) continue;
    else if (!e.date || e.date < limit)
      out.push({ id: `releve-${e.id}`, kind: 'releve_ancien', tone: 'warning', date: e.date, data: { compte: e.nom, accountId: e.id, montant: e.montant } });

  // Placements : cours d'un actif détenu absent ou trop ancien.
  for (const i of listInstruments(db, ref))
    if (i.ancien)
      out.push({ id: `cours-${i.id}`, kind: 'cours_ancien', tone: 'warning', date: i.cours?.date ?? null, data: { instrumentId: i.id, nom: i.nom, code: i.code, cours: i.cours?.cours ?? null, jours: STALE_PRICE_DAYS } });

  // Charges fixes (V3) : échéance absente ou montant changé.
  for (const c of recurringAlerts(db, ref))
    out.push({
      id: `charge-${c.recurringId}-${c.echeance.mois}`,
      kind: c.statut === 'absente' ? 'charge_absente' : 'charge_montant',
      tone: 'warning',
      date: c.echeance.transaction?.date ?? c.echeance.prevue,
      data: { recurringId: c.recurringId, nom: c.nom, sens: c.sens, accountId: c.accountId, attendu: c.attendu, ...c.echeance },
    });

  const rank = { danger: 0, warning: 1, success: 2 };
  return out.sort((a, b) => rank[a.tone] - rank[b.tone] || (b.date ?? '').localeCompare(a.date ?? ''));
}
