import type { DB } from '../db.js';
import { perimetreSqlDe } from './perimetre.js';
import { addMonths, DEPENSE_SQL, monthEnd } from './stats.js';

/**
 * Budgets mensuels par catégorie (V2). Un budget posé sur une catégorie de niveau 1 couvre aussi
 * ses sous-catégories. Le montant est historisé : il vaut à partir de son mois de début.
 * La dépense suit les mêmes conventions que les statistiques (parts des transactions découpées,
 * avoirs carte déduits, règlements carte et transferts internes exclus).
 *
 * Écran Budget unique : les budgets par catégorie sont des « enveloppes » à côté des charges fixes.
 * Une opération rattachée à une charge fixe active est déjà suivie par sa charge : elle ne compte ni dans
 * une enveloppe ni dans les dépenses hors budget, pour ne pas la compter deux fois.
 *
 * Un achat ponctuel payé par un projet ou par l'épargne ne compte pas non plus (voir pilotage.ts).
 *
 * Portée : les enveloppes du foyer (personne 0) comptent les dépenses des comptes que tout le foyer voit (visibilité
 * « tout » ou « totaux ») : un achat sur un compte privé ne consomme pas d'enveloppe du foyer, et chaque membre voit
 * donc les mêmes enveloppes. Celles d'une personne (vue Moi) ne comptent que les dépenses de son périmètre (ses
 * comptes, privés compris, voir perimetre.ts). Chaque vue a ses propres enveloppes.
 */

/** Exclut les lignes dont l'opération est rattachée à une charge fixe active (alias de ligne_budget : l). */
export const HORS_CHARGES_SQL = `NOT EXISTS (SELECT 1 FROM "transaction" tr JOIN recurring r ON r.id = tr.recurring_id
  WHERE tr.id = l.transaction_id AND r.actif = 1)`;

/**
 * Exclut les achats ponctuels financés hors du mois (alias l) : payés par un projet (ou étalés) ou pris sur l'épargne.
 * Ils sont suivis par leur projet ou par l'épargne, pas par les enveloppes.
 */
export const HORS_FINANCES_SQL = `NOT EXISTS (SELECT 1 FROM "transaction" tf WHERE tf.id = l.transaction_id AND (tf.projet_id IS NOT NULL OR tf.financement = 'epargne'))`;

export interface BudgetLine {
  categoryId: number;
  nom: string;
  parent: string | null;
  couleur: string | null;
  budget: number;
  depense: number;
  reste: number;
  /** Dépense moyenne des 3 mois précédents (hors charges fixes, comme la dépense). */
  moyenne3: number;
  depuis: string;
}

/** Budgets actifs pour un mois (AAAA-MM) : la dernière ligne de chaque catégorie dont le début est ≤ ce mois. */
export function activeBudgets(db: DB, mois: string, personne = 0) {
  return db
    .prepare(
      `SELECT b.category_id, b.montant, b.mois_debut FROM budget b
       WHERE b.personne_id = ? AND b.mois_debut = (SELECT MAX(mois_debut) FROM budget x WHERE x.category_id = b.category_id AND x.personne_id = b.personne_id AND x.mois_debut <= ?)
         AND b.montant > 0`,
    )
    .all(personne, mois) as { category_id: number; montant: number; mois_debut: string }[];
}

/** Exclut les lignes des comptes privés (alias l) : ils ne comptent pas dans les enveloppes du foyer. */
export const HORS_PRIVES_SQL = `l.account_id NOT IN (SELECT id FROM account WHERE visibilite = 'prive')`;

/** Filtre sur le périmètre d'une ligne de budget (alias l) : comptes non privés pour le foyer, celui de la vue Moi sinon. */
const personneDe = (db: DB, personne: number) => (personne ? perimetreSqlDe(db, personne, 'l') : ` AND ${HORS_PRIVES_SQL}`);

/** Dépense d'une catégorie (et de ses sous-catégories) entre deux mois inclus. */
function spentStmt(db: DB, personne: number) {
  return db.prepare(
    `SELECT COALESCE(-SUM(l.montant), 0) FROM ligne_budget l LEFT JOIN category c ON c.id = l.category_id
     WHERE l.date_budget BETWEEN ? AND ? AND (l.category_id = ? OR c.parent_id = ?) AND ${DEPENSE_SQL} AND ${HORS_CHARGES_SQL} AND ${HORS_FINANCES_SQL}${personneDe(db, personne)}`,
  ).pluck();
}

/** `personne` : 0 pour les enveloppes du foyer, sinon celles de cette personne (et ses seules dépenses). */
export function budgetsForMonth(db: DB, mois: string, personne = 0) {
  const cats = new Map(
    (db.prepare('SELECT c.id, c.nom, c.couleur, c.parent_id, p.nom AS parent, p.couleur AS parent_couleur FROM category c LEFT JOIN category p ON p.id = c.parent_id').all() as {
      id: number; nom: string; couleur: string | null; parent_id: number | null; parent: string | null; parent_couleur: string | null;
    }[]).map((c) => [c.id, c]),
  );
  const spent = spentStmt(db, personne);
  const start = `${mois}-01`;
  const end = monthEnd(mois);
  const prevStart = `${addMonths(mois, -3)}-01`;
  const prevEnd = monthEnd(addMonths(mois, -1));

  const lignes: BudgetLine[] = activeBudgets(db, mois, personne)
    .map((b) => {
      const c = cats.get(b.category_id);
      const depense = spent.get(start, end, b.category_id, b.category_id) as number;
      return {
        categoryId: b.category_id,
        nom: c?.nom ?? '?',
        parent: c?.parent ?? null,
        couleur: c?.couleur ?? c?.parent_couleur ?? null,
        budget: b.montant,
        depense,
        reste: b.montant - depense,
        moyenne3: Math.round((spent.get(prevStart, prevEnd, b.category_id, b.category_id) as number) / 3),
        depuis: b.mois_debut,
      };
    })
    .sort((a, b) => (a.parent ?? a.nom).localeCompare(b.parent ?? b.nom, 'fr') || a.nom.localeCompare(b.nom, 'fr'));

  // Dépenses du mois hors budget, par catégorie de niveau 1 : aide à poser les prochains budgets.
  const covered = new Set<number>();
  for (const b of lignes) {
    covered.add(b.categoryId);
    for (const c of cats.values()) if (c.parent_id === b.categoryId) covered.add(c.id);
  }
  const rows = db
    .prepare(
      `SELECT l.category_id AS id, -SUM(l.montant) AS s FROM ligne_budget l LEFT JOIN category c ON c.id = l.category_id
       WHERE l.date_budget BETWEEN ? AND ? AND ${DEPENSE_SQL} AND ${HORS_CHARGES_SQL} AND ${HORS_FINANCES_SQL}${personneDe(db, personne)} GROUP BY l.category_id`,
    )
    .all(start, end) as { id: number | null; s: number }[];
  const hors = new Map<number | null, { categoryId: number | null; nom: string; couleur: string | null; depense: number }>();
  for (const r of rows) {
    if (r.id != null && covered.has(r.id)) continue;
    const c = r.id != null ? cats.get(r.id) : undefined;
    const top = c?.parent_id != null ? cats.get(c.parent_id) : c;
    const key = top?.id ?? null;
    const cur = hors.get(key) ?? { categoryId: key, nom: top?.nom ?? 'Sans catégorie', couleur: top?.couleur ?? null, depense: 0 };
    cur.depense += r.s;
    hors.set(key, cur);
  }

  const budget = lignes.reduce((s, l) => s + l.budget, 0);
  const depense = lignes.reduce((s, l) => s + l.depense, 0);
  return {
    mois,
    personne,
    lignes,
    total: { budget, depense, reste: budget - depense },
    horsBudget: [...hors.values()].filter((h) => h.depense > 0).sort((a, b) => b.depense - a.depense),
  };
}

/** Pose (ou modifie) le budget d'une catégorie à partir d'un mois ; un montant nul l'arrête. */
export function setBudget(db: DB, categoryId: number, moisDebut: string, montant: number, personne = 0): void {
  db.prepare(
    `INSERT INTO main.budget (category_id, personne_id, mois_debut, montant) VALUES (?, ?, ?, ?)
     ON CONFLICT (category_id, personne_id, mois_debut) DO UPDATE SET montant = excluded.montant`,
  ).run(categoryId, personne, moisDebut, Math.max(0, Math.round(montant)));
  // Les lignes postérieures de la même catégorie sont remplacées par ce nouveau montant.
  db.prepare('DELETE FROM main.budget WHERE category_id = ? AND personne_id = ? AND mois_debut > ?').run(categoryId, personne, moisDebut);
}

export function budgetHistory(db: DB, categoryId: number, personne = 0) {
  return db.prepare('SELECT id, mois_debut, montant FROM budget WHERE category_id = ? AND personne_id = ? ORDER BY mois_debut DESC').all(categoryId, personne);
}
