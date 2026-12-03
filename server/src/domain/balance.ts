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
 * l'accueil et l'analyse). Un virement entre comptes suivis (ex. perso → joint) est neutre ;
 * un virement venant d'un compte non suivi est un revenu.
 *
 * Vue Moi (`moi`) : la part de la personne dans les revenus et charges fixes (selon leur répartition),
 * ses enveloppes et ses seules opérations.
 */
export function monthBalance(db: DB, mois: string, ref = today(), moi?: number) {
  const revenus = recurringOverview(db, mois, ref, 'credit');
  const charges = recurringOverview(db, mois, ref, 'debit');
  const budgets = budgetsForMonth(db, mois, moi ?? 0);
  const reel = stats(db, { from: mois, to: mois, personnes: moi != null ? [moi] : undefined }).total;
  const nbRevenus = revenus.charges.filter((r) => r.echeance).length;
  const nom = moi != null ? ((db.prepare('SELECT nom FROM personne WHERE id = ?').pluck().get(moi) as string | undefined) ?? null) : null;
  const partDe = (o: ReturnType<typeof recurringOverview>) => o.personnes.find((p) => nom != null && p.personne?.toLowerCase() === nom.toLowerCase())?.mois ?? 0;
  // Part de la personne : la répartition s'applique aussi à ce qui est déjà reçu.
  const ratio = (o: ReturnType<typeof recurringOverview>) => (o.total.attendu ? partDe(o) / o.total.attendu : 0);
  const rev = moi != null
    ? { attendu: partDe(revenus), recu: Math.round(revenus.total.paye * ratio(revenus)), aVenir: Math.round(revenus.total.aVenir * ratio(revenus)) }
    : { attendu: revenus.total.attendu, recu: revenus.total.paye, aVenir: revenus.total.aVenir };
  const chargesAttendues = moi != null ? partDe(charges) : charges.total.attendu;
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
