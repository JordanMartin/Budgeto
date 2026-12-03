import type { DB } from '../db.js';
import { monthBalance } from './balance.js';
import { budgetsForMonth } from './budgets.js';
import { positionsValueAt, trackedAccountIds } from './placements.js';
import { accounts360, anomalies, listTransactions, today } from './queries.js';
import { detectRecurring, recurringOverview } from './recurring.js';
import { addMonths, monthEnd, REVENU_SQL, stats } from './stats.js';

/**
 * Tableau de bord d'accueil : une seule réponse qui rassemble, pour un mois, les totaux,
 * les budgets, les charges fixes, ce qui est à traiter, le patrimoine et les dernières opérations.
 * Tout est lu depuis les modules existants (statistiques, budgets, charges, vue 360, anomalies) :
 * l'accueil n'a pas de règle de calcul propre, il garde ainsi les mêmes chiffres que les autres écrans.
 */

/** Jusqu'à ce jour du mois inclus, l'accueil montre le mois précédent, qui a encore peu de données. */
export const JOUR_BASCULE = 5;

/** Mois affiché par défaut : le mois précédent jusqu'au 5, le mois en cours ensuite. */
export function defaultMonth(ref: string): string {
  const mois = ref.slice(0, 7);
  return Number(ref.slice(8, 10)) <= JOUR_BASCULE ? addMonths(mois, -1) : mois;
}

/** Part du mois écoulée à la date de référence (0 pour un mois futur, 1 pour un mois passé). */
export function monthProgress(mois: string, ref: string): number {
  const cur = ref.slice(0, 7);
  if (mois < cur) return 1;
  if (mois > cur) return 0;
  const jours = Number(monthEnd(mois).slice(8, 10));
  return Number(ref.slice(8, 10)) / jours;
}

const TOP_CATEGORIES = 5;
const NB_OPERATIONS = 5;

export interface TodoItem {
  kind: 'anomalies' | 'charges' | 'a_verifier' | 'detectees' | 'revenus_detectes';
  nombre: number;
  titre: string;
  detail: string;
  tone: 'warning' | 'brand' | 'danger';
  ecran: 'anomalies' | 'budget' | 'configuration';
}

const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;

function todo(db: DB, ref: string): TodoItem[] {
  const items: TodoItem[] = [];
  const list = anomalies(db, ref).filter((a) => a.tone !== 'success');

  const autres = list.filter((a) => a.kind !== 'charge_absente' && a.kind !== 'charge_montant');
  if (autres.length) {
    const count = (k: string) => autres.filter((a) => a.kind === k).length;
    const parts = [
      [count('ecart_solde'), 'écart de solde', 'écarts de solde'],
      [count('reglement_non_rapproche'), 'règlement carte non rapproché', 'règlements carte non rapprochés'],
      [count('transfert_ambigu'), 'transfert à confirmer', 'transferts à confirmer'],
      [count('releve_ancien'), 'relevé de plus de 3 mois', 'relevés de plus de 3 mois'],
    ] as const;
    items.push({
      kind: 'anomalies',
      nombre: autres.length,
      titre: autres.length > 1 ? 'Anomalies' : 'Anomalie',
      detail: parts.filter(([n]) => n > 0).map(([n, one, many]) => plural(n, one, many)).join(', '),
      tone: autres.some((a) => a.tone === 'danger') ? 'danger' : 'warning',
      ecran: 'anomalies',
    });
  }

  const charges = list.filter((a) => a.kind === 'charge_absente' || a.kind === 'charge_montant');
  if (charges.length) {
    const noms = [...new Set(charges.map((a) => String(a.data.nom)))];
    const absentes = charges.filter((a) => a.kind === 'charge_absente').length;
    const revenus = charges.filter((a) => a.data.sens === 'credit').length;
    const quoi = revenus === charges.length ? (charges.length > 1 ? 'Revenus' : 'Revenu') : revenus ? 'Charges et revenus' : charges.length > 1 ? 'Charges' : 'Charge';
    const absent = revenus === charges.length ? (charges.length > 1 ? 'absents' : 'absent') : charges.length > 1 ? 'absentes' : 'absente';
    items.push({
      kind: 'charges',
      nombre: charges.length,
      titre: absentes === charges.length ? `${quoi} ${absent}` : `${quoi} à vérifier`,
      detail: noms.slice(0, 3).join(', ') + (noms.length > 3 ? '…' : ''),
      tone: 'warning',
      ecran: 'anomalies',
    });
  }

  const aVerifier = db.prepare("SELECT COUNT(*) FROM \"transaction\" WHERE category_source = 'llm'").pluck().get() as number;
  if (aVerifier)
    items.push({
      kind: 'a_verifier',
      nombre: aVerifier,
      titre: aVerifier > 1 ? 'Opérations à vérifier' : 'Opération à vérifier',
      detail: 'Catégories proposées automatiquement, en attente de confirmation',
      tone: 'brand',
      ecran: 'configuration',
    });

  const detectees = detectRecurring(db);
  if (detectees.length)
    items.push({
      kind: 'detectees',
      nombre: detectees.length,
      titre: detectees.length > 1 ? 'Charges détectées' : 'Charge détectée',
      detail: detectees.slice(0, 3).map((d) => d.nom).join(', ') + (detectees.length > 3 ? '…' : ''),
      tone: 'brand',
      ecran: 'budget',
    });

  const revenusDetectes = detectRecurring(db, 'credit');
  if (revenusDetectes.length)
    items.push({
      kind: 'revenus_detectes',
      nombre: revenusDetectes.length,
      titre: revenusDetectes.length > 1 ? 'Revenus réguliers détectés' : 'Revenu régulier détecté',
      detail: revenusDetectes.slice(0, 3).map((d) => d.nom).join(', ') + (revenusDetectes.length > 3 ? '…' : ''),
      tone: 'brand',
      ecran: 'budget',
    });
  return items;
}

/**
 * Patrimoine total à une date : dernier relevé connu de chaque compte actif à cette date. Un compte suivi
 * par positions (placements) se valorise aux cours connus à cette date, ses relevés ne comptant plus.
 */
function patrimoineAt(db: DB, date: string, accountIds: number[]): Map<number, number> {
  const tracked = trackedAccountIds(db);
  const stmt = db.prepare("SELECT montant FROM balance_snapshot WHERE account_id = ? AND date <= ? ORDER BY date DESC, source = 'manual' DESC LIMIT 1").pluck();
  const out = new Map<number, number>();
  for (const id of accountIds) {
    const v = tracked.has(id) ? positionsValueAt(db, id, date) ?? undefined : (stmt.get(id, date) as number | undefined);
    if (v !== undefined) out.set(id, v);
  }
  return out;
}

const STATUT_RANG: Record<string, number> = { absente: 0, montant_different: 1, non_importee: 2, a_venir: 3, payee: 4, externe: 5 };

export function dashboard(db: DB, moisDemande?: string, ref = today()) {
  const mois = moisDemande ?? defaultMonth(ref);
  const derniereOperation = db.prepare('SELECT MAX(date_op) FROM "transaction"').pluck().get() as string | null;
  const dernierImport = db.prepare("SELECT MAX(importe_le) FROM import_batch WHERE statut <> 'cancelled'").pluck().get() as string | null;

  // Totaux du mois et moyenne des 3 mois précédents, avec les conventions des statistiques.
  const courant = stats(db, { from: mois, to: mois });
  const avant = stats(db, { from: addMonths(mois, -3), to: addMonths(mois, -1) });
  const moyennes = new Map(avant.depenses.map((c) => [c.id, Math.round(c.total / 3)]));
  const top = courant.depenses.slice(0, TOP_CATEGORIES);
  const reste = courant.depenses.slice(TOP_CATEGORIES);
  const categories = top.map((c) => ({ id: c.id, nom: c.nom, couleur: c.couleur, total: c.total, moyenne3: moyennes.get(c.id) ?? null }));
  if (reste.length)
    categories.push({ id: null, nom: plural(reste.length, 'autre catégorie', 'autres catégories'), couleur: null, total: reste.reduce((s, c) => s + c.total, 0), moyenne3: null });

  // Budgets : les plus consommés d'abord.
  const b = budgetsForMonth(db, mois);
  const budgets = {
    total: b.total,
    lignes: [...b.lignes].sort((x, y) => y.depense / (y.budget || 1) - x.depense / (x.budget || 1)),
  };

  // Charges fixes du mois : problèmes et échéances restantes d'abord.
  const r = recurringOverview(db, mois, ref);
  const echeances = r.charges
    .filter((c) => c.enCours && c.echeance)
    .map((c) => ({
      id: c.id,
      nom: c.nom,
      prevue: c.echeance!.prevue,
      statut: c.echeance!.statut,
      montant: c.echeance!.paye ?? c.montant_attendu ?? c.dernierMontant ?? 0,
    }))
    .sort((x, y) => (STATUT_RANG[x.statut] ?? 9) - (STATUT_RANG[y.statut] ?? 9) || x.prevue.localeCompare(y.prevue));
  const charges = {
    total: r.total,
    nombre: echeances.length,
    payees: echeances.filter((e) => e.statut === 'payee' || e.statut === 'montant_different').length,
    echeances,
    personnes: r.personnes.filter((p) => p.mois > 0),
  };

  // Patrimoine : lecture de la vue 360, et variation depuis la fin du mois précédant le mois affiché.
  const v = accounts360(db, ref);
  const comptes = v.groupes.flatMap((g) => g.comptes);
  const depuis = monthEnd(addMonths(mois, -1));
  const avantSoldes = patrimoineAt(db, depuis, comptes.map((c) => c.id));
  const comparables = comptes.filter((c) => avantSoldes.has(c.id) && c.date);
  const patrimoine = {
    date: v.date,
    total: v.total,
    groupes: v.groupes.map((g) => ({ groupe: g.groupe, total: g.total })),
    enCours: comptes.reduce((s, c) => s + c.enCours, 0),
    variation: comparables.length ? comparables.reduce((s, c) => s + c.solde - avantSoldes.get(c.id)!, 0) : null,
    depuis,
  };

  const operations = listTransactions(db, { sort: 'date', dir: 'desc', page: 1, pageSize: NB_OPERATIONS }).rows;

  return {
    mois,
    ref,
    moisParDefaut: moisDemande == null,
    rythme: monthProgress(mois, ref),
    derniereOperation,
    dernierImport,
    totaux: {
      ...courant.total,
      depensesMoyenne3: Math.round(avant.total.depenses / 3),
      // Contributions comptées dans les revenus : celles qui ne viennent pas d'un compte suivi (perso → joint est neutre).
      contributions: db
        .prepare(
          `SELECT l.contributeur AS contributeur, SUM(l.montant) AS total FROM ligne_budget l
           WHERE l.date_budget BETWEEN ? AND ? AND l.type = 'contribution' AND l.contributeur IS NOT NULL AND ${REVENU_SQL}
           GROUP BY l.contributeur ORDER BY total DESC`,
        )
        .all(`${mois}-01`, monthEnd(mois)) as { contributeur: string; total: number }[],
    },
    categories,
    budgets,
    charges,
    /** Revenus fixes contre dépenses prévues (charges fixes + enveloppes), comme sur l'écran Budget. */
    balance: monthBalance(db, mois, ref),
    aTraiter: todo(db, ref),
    patrimoine,
    operations,
  };
}
