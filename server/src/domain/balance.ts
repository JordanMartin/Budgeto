import type { DB } from '../db.js';
import { budgetsForMonth } from './budgets.js';
import { today } from './queries.js';
import { recurringOverview } from './recurring.js';
import { fixeDansPerimetre, perimetreMoi, statsPerimetre } from './perimetre.js';
import { stats } from './stats.js';

/**
 * Balance du mois entre revenus et dépenses, pour l'écran Budget et l'accueil.
 *
 * Prévu : revenus fixes attendus face aux dépenses prévues (charges fixes attendues + enveloppes).
 * Le montant d'une échéance est le reçu (ou payé) s'il est connu, sinon l'attendu, comme dans les
 * totaux des charges fixes. La marge est ce qui reste des revenus fixes une fois le prévu couvert.
 *
 * Réel : revenus et dépenses du mois selon les conventions des statistiques (mêmes chiffres que
 * l'accueil et l'analyse). Un virement entre comptes suivis (ex. perso → joint) est neutre ;
 * un virement venant d'un compte de passage est un revenu.
 *
 * Vue Moi (`moi`) : le périmètre de la personne (ses comptes, voir perimetre.ts) : revenus et charges fixes de
 * ses comptes, ses enveloppes et les opérations de ses comptes.
 */
export function monthBalance(db: DB, mois: string, ref = today(), moi?: number) {
  const p = moi != null ? perimetreMoi(db, moi) : null;
  const revenus = recurringOverview(db, mois, ref, 'credit');
  const charges = recurringOverview(db, mois, ref, 'debit');
  const budgets = budgetsForMonth(db, mois, moi ?? 0);
  const reel = stats(db, { from: mois, to: mois, ...statsPerimetre(p) }).total;
  const nbRevenus = revenus.charges.filter((r) => r.echeance).length;
  // Montants fixes du périmètre : tout pour le foyer, ce qui passe par ses comptes en vue Moi (voir perimetre.ts).
  const dues = (o: ReturnType<typeof recurringOverview>) => o.charges.filter((c) => c.enCours && c.echeance);
  const montant = (c: ReturnType<typeof recurringOverview>['charges'][number]) => c.echeance?.paye ?? c.montant_attendu ?? c.dernierMontant ?? 0;
  const somme = (o: ReturnType<typeof recurringOverview>, f: (c: ReturnType<typeof recurringOverview>['charges'][number]) => number) =>
    dues(o).reduce((s, c) => s + fixeDansPerimetre(c, f(c), p), 0);
  const enAttente = (c: ReturnType<typeof recurringOverview>['charges'][number]) => c.echeance?.statut === 'a_venir' || c.echeance?.statut === 'non_importee';
  const rev = { attendu: somme(revenus, montant), recu: somme(revenus, (c) => c.echeance?.paye ?? 0), aVenir: somme(revenus, (c) => (enAttente(c) ? montant(c) : 0)) };
  const chargesAttendues = somme(charges, montant);
  const depensesPrevues = chargesAttendues + budgets.total.budget;
  return {
    mois,
    /** Vue Moi : montants fixes = part de la personne. */
    part: moi != null,
    revenus: {
      /** Revenus fixes du mois : reçus, ou attendus s'ils ne sont pas encore arrivés. */
      ...rev,
      nombre: nbRevenus,
      alertes: revenus.total.alertes,
    },
    depenses: {
      charges: chargesAttendues,
      enveloppes: budgets.total.budget,
      total: depensesPrevues,
    },
    /** Revenus fixes − dépenses prévues : positif, il reste de quoi épargner ou dépenser hors budget. */
    marge: rev.attendu - depensesPrevues,
    reel: {
      revenus: reel.revenus,
      depenses: reel.depenses,
      solde: reel.revenus - reel.depenses,
      /** Revenus du mois qui ne viennent pas d'un revenu fixe (prime, remboursement, vente…). */
      autresRevenus: Math.max(0, reel.revenus - rev.recu),
    },
  };
}

export type MonthBalance = ReturnType<typeof monthBalance>;
