import type { DB } from '../db.js';
import { perimetreMoi, statsPerimetre } from './perimetre.js';
import { pilotageMois } from './pilotage.js';
import { positionsValueAt, trackedAccountIds } from './placements.js';
import { accounts360, listTransactions, today } from './queries.js';
import { addMonths, comptesDe, frontiereMoi, monthEnd, stats } from './stats.js';

/**
 * Tableau de bord d'accueil : une seule réponse qui rassemble, pour un mois, les totaux,
 * le budget du mois, ce qui est à traiter, le patrimoine et les dernières opérations.
 * Tout est lu depuis les modules existants (statistiques, pilotage du budget, patrimoine) :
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

/**
 * `moi` : vue « Moi » d'une personne du foyer, sur son périmètre (ses comptes, voir perimetre.ts). Les totaux,
 * catégories et opérations sont ceux de ses comptes ; le patrimoine, ses comptes (les comptes partagés à part) ;
 * ce qu'elle verse aux comptes partagés est donné à part (« versé au commun ») et sort de son solde.
 * Le budget est celui de l'écran Budget (même calcul : pilotageMois), et « à traiter » réunit tout ce qui attend
 * une action : achats ponctuels, enveloppes dépassées, détections, opérations à vérifier.
 */
export function dashboard(db: DB, moisDemande?: string, ref = today(), moi?: number) {
  const mois = moisDemande ?? defaultMonth(ref);
  const p = moi != null ? perimetreMoi(db, moi) : null;
  const scope = statsPerimetre(p);
  const derniereOperation = db.prepare('SELECT MAX(date_op) FROM "transaction"').pluck().get() as string | null;
  const dernierImport = db.prepare("SELECT MAX(importe_le) FROM import_batch WHERE statut <> 'cancelled'").pluck().get() as string | null;

  // Totaux du mois et moyenne des 3 mois précédents, avec les conventions des statistiques.
  const courant = stats(db, { from: mois, to: mois, ...scope });
  const avant = stats(db, { from: addMonths(mois, -3), to: addMonths(mois, -1), ...scope });
  const moyennes = new Map(avant.depenses.map((c) => [c.id, Math.round(c.total / 3)]));
  const top = courant.depenses.slice(0, TOP_CATEGORIES);
  const reste = courant.depenses.slice(TOP_CATEGORIES);
  const categories = top.map((c) => ({ id: c.id, nom: c.nom, couleur: c.couleur, total: c.total, moyenne3: moyennes.get(c.id) ?? null }));
  if (reste.length)
    categories.push({ id: null, nom: plural(reste.length, 'autre catégorie', 'autres catégories'), couleur: null, total: reste.reduce((s, c) => s + c.total, 0), moyenne3: null });

  // Budget : le pilotage du mois de l'écran Budget.
  const budget = pilotageMois(db, mois, ref, moi);

  // Patrimoine : lecture des soldes par groupe, et variation depuis la fin du mois précédant le mois affiché.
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

  const filtreOps = p ? (p.parComptes ? { accounts: p.comptes } : { personnes: [p.personne] }) : {};
  const operations = listTransactions(db, { sort: 'date', dir: 'desc', page: 1, pageSize: NB_OPERATIONS, ...filtreOps }).rows;
  // Opérations marquées « à vérifier », de tous types (un transfert peut l'être aussi).
  const marquees = listTransactions(db, { aVerifier: true, types: ['normal', 'transfert_interne', 'reglement_carte'], sort: 'date', dir: 'desc', page: 1, pageSize: NB_A_VERIFIER });

  // Vue Moi : virements avec le commun, dépenses communes, et ce que la personne a payé elle-même sur les comptes partagés.
  let commun = null;
  if (p) {
    const f = frontiereMoi(db, p.personne, mois, mois);
    const parMoi = p.parComptes && f.partages.length ? stats(db, { from: mois, to: mois, accounts: f.partages, perimetre: null, personnes: [p.personne] }).total.depenses : 0;
    commun = { ...f, parMoi, partTheorique: budget.pots.commun?.partTheorique ?? 0, parComptes: p.parComptes };
  }
  const versementNet = commun && p?.parComptes ? commun.verse - commun.recu : 0;

  return {
    mois,
    ref,
    vue: moi != null ? ('moi' as const) : ('foyer' as const),
    commun,
    moisParDefaut: moisDemande == null,
    rythme: monthProgress(mois, ref),
    derniereOperation,
    dernierImport,
    totaux: {
      ...courant.total,
      /** Solde du mois : revenus − dépenses (− versé au commun en vue Moi). L'épargne n'en sort pas. */
      solde: courant.total.revenus - courant.total.depenses - versementNet,
      objectifEpargne: budget.pots.epargne.objectif,
      depensesMoyenne3: Math.round(avant.total.depenses / 3),
      // Dépenses et revenus par personne (vide ou une seule ligne pour un foyer d'une personne).
      personnes: courant.personnes.map((x) => ({ id: x.id, nom: x.nom, depenses: x.depenses.total, revenus: x.revenus.total })),
    },
    categories,
    budget,
    aTraiter: { ...budget.aTraiter, aVerifier: { total: marquees.total, operations: marquees.rows } },
    patrimoine,
    operations,
  };
}
