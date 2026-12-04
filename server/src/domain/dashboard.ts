import type { DB } from '../db.js';
import { monthBalance } from './balance.js';
import { budgetsForMonth } from './budgets.js';
import { positionsValueAt, trackedAccountIds } from './placements.js';
import { accounts360, listTransactions, today } from './queries.js';
import { recurringOverview } from './recurring.js';
import { addMonths, comptesDe, frontiereMoi, monthEnd, REVENU_SQL, stats } from './stats.js';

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
const NB_A_VERIFIER = 6;

const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;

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

/**
 * `moi` : vue « Moi » d'une personne du foyer. Les totaux, catégories et opérations ne retiennent que ses
 * opérations ; le patrimoine, que ses comptes (les comptes partagés à part) ; les virements entre ses comptes
 * et le commun sont donnés à part (« versé au commun »). Budgets, charges fixes et « à traiter » restent ceux du foyer.
 */
export function dashboard(db: DB, moisDemande?: string, ref = today(), moi?: number) {
  const mois = moisDemande ?? defaultMonth(ref);
  const personnes = moi != null ? [moi] : undefined;
  const derniereOperation = db.prepare('SELECT MAX(date_op) FROM "transaction"').pluck().get() as string | null;
  const dernierImport = db.prepare("SELECT MAX(importe_le) FROM import_batch WHERE statut <> 'cancelled'").pluck().get() as string | null;

  // Totaux du mois et moyenne des 3 mois précédents, avec les conventions des statistiques.
  const courant = stats(db, { from: mois, to: mois, personnes });
  const avant = stats(db, { from: addMonths(mois, -3), to: addMonths(mois, -1), personnes });
  const moyennes = new Map(avant.depenses.map((c) => [c.id, Math.round(c.total / 3)]));
  const top = courant.depenses.slice(0, TOP_CATEGORIES);
  const reste = courant.depenses.slice(TOP_CATEGORIES);
  const categories = top.map((c) => ({ id: c.id, nom: c.nom, couleur: c.couleur, total: c.total, moyenne3: moyennes.get(c.id) ?? null }));
  if (reste.length)
    categories.push({ id: null, nom: plural(reste.length, 'autre catégorie', 'autres catégories'), couleur: null, total: reste.reduce((s, c) => s + c.total, 0), moyenne3: null });

  // Budgets : les plus consommés d'abord.
  const b = budgetsForMonth(db, mois, moi ?? 0);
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
  const mesComptes = moi != null ? comptesDe(db, moi) : null;
  const retenu = (id: number) => !mesComptes || mesComptes.siens.includes(id);
  const tous = v.groupes.flatMap((g) => g.comptes);
  const comptes = tous.filter((c) => retenu(c.id));
  const depuis = monthEnd(addMonths(mois, -1));
  const avantSoldes = patrimoineAt(db, depuis, comptes.map((c) => c.id));
  const comparables = comptes.filter((c) => avantSoldes.has(c.id) && c.date);
  const groupes = v.groupes.map((g) => ({ groupe: g.groupe, total: g.comptes.filter((c) => retenu(c.id)).reduce((s, c) => s + c.solde, 0) }));
  const patrimoine = {
    date: v.date,
    total: mesComptes ? groupes.reduce((s, g) => s + g.total, 0) : v.total,
    groupes,
    /** Vue Moi : comptes partagés dont la personne est titulaire, hors du total. */
    partages: mesComptes ? tous.filter((c) => mesComptes.partages.includes(c.id)).map((c) => ({ id: c.id, nom: c.nom, solde: c.solde, titulaires: c.titulaires })) : [],
    enCours: comptes.reduce((s, c) => s + c.enCours, 0),
    variation: comparables.length ? comparables.reduce((s, c) => s + c.solde - avantSoldes.get(c.id)!, 0) : null,
    depuis,
  };

  const operations = listTransactions(db, { sort: 'date', dir: 'desc', page: 1, pageSize: NB_OPERATIONS, personnes }).rows;
  // Opérations marquées « à vérifier », de tous types (un transfert peut l'être aussi).
  const marquees = listTransactions(db, { aVerifier: true, types: ['normal', 'transfert_interne', 'reglement_carte'], sort: 'date', dir: 'desc', page: 1, pageSize: NB_A_VERIFIER });

  return {
    mois,
    ref,
    vue: moi != null ? ('moi' as const) : ('foyer' as const),
    /** Vue Moi : virements avec le commun et dépenses communes du mois. */
    commun: moi != null ? frontiereMoi(db, moi, mois, mois) : null,
    moisParDefaut: moisDemande == null,
    rythme: monthProgress(mois, ref),
    derniereOperation,
    dernierImport,
    totaux: {
      ...courant.total,
      depensesMoyenne3: Math.round(avant.total.depenses / 3),
      // Dépenses et revenus par personne (vide ou une seule ligne pour un foyer d'une personne).
      personnes: courant.personnes.map((p) => ({ id: p.id, nom: p.nom, depenses: p.depenses.total, revenus: p.revenus.total })),
    },
    categories,
    budgets,
    charges,
    /** Revenus fixes contre dépenses prévues (charges fixes + enveloppes), comme sur l'écran Budget. */
    balance: monthBalance(db, mois, ref, moi),
    aVerifier: { total: marquees.total, operations: marquees.rows },
    patrimoine,
    operations,
  };
}
