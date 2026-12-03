import type { DB } from '../db.js';
import { budgetsForMonth } from './budgets.js';
import { today } from './queries.js';
import { recurringOverview } from './recurring.js';
import { stats } from './stats.js';

/**
 * Balance du mois entre revenus et dépenses, pour l'écran Budget et l'accueil.
 *
 * Prévu : revenus fixes attendus face aux dépenses prévues (charges fixes attendues + enveloppes).
 * Le montant d'une échéance est le reçu (ou payé) s'il est connu, sinon l'attendu, comme dans les
 * totaux des charges fixes. La marge est ce qui reste des revenus fixes une fois le prévu couvert.
 *
 * Réel : revenus et dépenses du mois selon les conventions des statistiques (mêmes chiffres que
 * l'accueil et l'analyse). Les contributions vers le compte commun venant d'un compte suivi sont
 * neutres ; celles qui viennent d'un compte non suivi sont des revenus.
 */
export function monthBalance(db: DB, mois: string, ref = today()) {
  const revenus = recurringOverview(db, mois, ref, 'credit');
  const charges = recurringOverview(db, mois, ref, 'debit');
  const budgets = budgetsForMonth(db, mois);
  const reel = stats(db, { from: mois, to: mois }).total;
  const nbRevenus = revenus.charges.filter((r) => r.echeance).length;
  const depensesPrevues = charges.total.attendu + budgets.total.budget;
  return {
    mois,
    revenus: {
      /** Revenus fixes du mois : reçus, ou attendus s'ils ne sont pas encore arrivés. */
      attendu: revenus.total.attendu,
      recu: revenus.total.paye,
      aVenir: revenus.total.aVenir,
      nombre: nbRevenus,
      alertes: revenus.total.alertes,
    },
    depenses: {
      charges: charges.total.attendu,
      enveloppes: budgets.total.budget,
      total: depensesPrevues,
    },
    /** Revenus fixes − dépenses prévues : positif, il reste de quoi épargner ou dépenser hors budget. */
    marge: revenus.total.attendu - depensesPrevues,
    reel: {
      revenus: reel.revenus,
      depenses: reel.depenses,
      solde: reel.revenus - reel.depenses,
      /** Revenus du mois qui ne viennent pas d'un revenu fixe (prime, remboursement, vente…). */
      autresRevenus: Math.max(0, reel.revenus - revenus.total.paye),
    },
  };
}

export type MonthBalance = ReturnType<typeof monthBalance>;
