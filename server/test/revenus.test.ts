import { describe, expect, it } from 'vitest';
import { monthBalance } from '../src/domain/balance.js';
import { setBudget } from '../src/domain/budgets.js';
import { pilotageMois } from '../src/domain/pilotage.js';
import { dashboard } from '../src/domain/dashboard.js';
import { commitImport } from '../src/domain/importer.js';
import { anomalies } from '../src/domain/queries.js';
import { createRecurring, detectRecurring, previewRecurring, recurringOverview, validateRecurring } from '../src/domain/recurring.js';
import { createAccount, createCard, csvBrut, memoryDb, type Line } from './helpers.js';

const PERSO = '00040000001';
const JOINT = '00040000002';
const p = (op: string, lib: string, amount: number): Line => ({ op, lib, amount, num: PERSO, compte: 'BoursoBank', solde: 0 });
const j = (op: string, lib: string, amount: number): Line => ({ op, lib, amount, num: JOINT, compte: 'BoursoBank (joint)', solde: 0 });

/**
 * Mai à novembre 2026.
 * Compte perso (Alex) : salaire vers le 28 (montant variable), remboursement carte, virement vers le joint.
 * Compte joint : arrivée du virement d'Alex (transfert interne, neutre), virement de Sam depuis un compte de passage
 * (revenu), allocation CAF le 5 (absente en octobre), loyer le 3.
 */
function lignes(): { perso: Line[]; joint: Line[] } {
  const perso: Line[] = [];
  const joint: Line[] = [];
  for (let m = 5; m <= 11; m++) {
    const mm = String(m).padStart(2, '0');
    perso.push(p(`2026-${mm}-${m === 8 ? '27' : '28'}`, 'VIR SEPA RECU ACME SALAIRE', 250000 + m * 1000));
    perso.push(p(`2026-${mm}-02`, 'VIR Vers joint', -100000));
    joint.push(j(`2026-${mm}-02`, 'VIR Regularisation du compte BoursoB', 100000));
    joint.push(j(`2026-${mm}-03`, 'VIR Virement depuis CCP', 90000));
    if (m !== 10) joint.push(j(`2026-${mm}-05`, 'VIR CAF ALLOCATIONS', 15000));
    joint.push(j(`2026-${mm}-03`, 'PRLV SEPA LOYER AGENCE', -120000));
    perso.push({ op: `2026-${mm}-15`, lib: `CARTE 15/${mm}/26 REMBOURSEMENT DECATHLON CB*9211`, amount: 2000, num: '4810********9211', compte: 'ULTIM' });
  }
  return { perso, joint };
}

function setup() {
  const db = memoryDb();
  db.prepare("INSERT INTO main.personne (nom, ordre) VALUES ('Alex', 1), ('Sam', 2)").run();
  const perso = createAccount(db, { numero: PERSO, nom: 'Compte perso', titulaires: ['Alex'] });
  const joint = createAccount(db, { numero: JOINT, nom: 'Compte joint', titulaires: ['Alex', 'Sam'] });
  createCard(db, perso, '4810********9211', 'immediate');
  createAccount(db, { nom: 'Compte de Sam', nature: 'external', motif: 'VIR Virement depuis CCP', titulaires: ['Sam'], passage: true });
  const l = lignes();
  commitImport(db, [
    { name: 'perso.csv', content: csvBrut(l.perso) },
    { name: 'joint.csv', content: csvBrut(l.joint) },
  ]);
  return { db, perso, joint };
}

const REF = '2026-11-30';

describe('revenus fixes', () => {
  it('détecte les crédits réguliers qui sont des revenus, sans les virements venant d’un compte suivi', () => {
    const { db, joint } = setup();
    const d = detectRecurring(db, 'credit');
    const noms = d.map((x) => x.motif);
    expect(noms.some((m) => m.includes('ACME'))).toBe(true);
    expect(noms.some((m) => m.includes('CAF'))).toBe(true);
    // Virement de Sam depuis un compte de passage : revenu du foyer suivi.
    expect(d.some((x) => x.accountId === joint && x.motif.includes('CCP'))).toBe(true);
    // Arrivée du virement d'Alex (compte suivi) : neutre. Avoir carte : jamais un revenu.
    expect(noms.some((m) => m.includes('REGULARISATION'))).toBe(false);
    expect(noms.some((m) => m.includes('DECATHLON'))).toBe(false);
    expect(d.every((x) => x.sens === 'credit' && x.cle.startsWith('+'))).toBe(true);
    // Les charges fixes, elles, ne proposent pas les crédits.
    expect(detectRecurring(db, 'debit').some((x) => x.motif.includes('ACME'))).toBe(false);
    const salaire = d.find((x) => x.motif.includes('ACME'))!;
    expect(salaire.jour).toBe(28);
    expect(salaire.dernierMontant).toBe(261000);
  });

  it('rapproche les crédits, calcule statuts et totaux du mois, sans toucher aux charges', () => {
    const { db, perso, joint } = setup();
    createRecurring(db, { nom: 'Salaire Alex', sens: 'credit', libelle_valeur: 'ACME SALAIRE', account_id: perso, montant_attendu: 260000, tolerance: 5000, repartition: { Alex: 100 } });
    createRecurring(db, { nom: 'CAF', sens: 'credit', libelle_valeur: 'CAF ALLOCATIONS', account_id: joint, montant_attendu: 15000, jour: 5 });
    createRecurring(db, { nom: 'Loyer', libelle_valeur: 'LOYER AGENCE', account_id: joint, montant_attendu: 120000 });

    const nov = recurringOverview(db, '2026-11', REF, 'credit');
    expect(nov.sens).toBe('credit');
    expect(nov.charges.map((c) => c.nom).sort()).toEqual(['CAF', 'Salaire Alex']);
    const sal = nov.charges.find((c) => c.nom === 'Salaire Alex')!;
    expect(sal.echeance).toMatchObject({ statut: 'payee', paye: 261000 });
    expect(nov.total).toMatchObject({ attendu: 276000, paye: 276000 });
    expect(nov.personnes.find((x) => x.personne === 'Alex')?.mois).toBe(261000);

    const oct = recurringOverview(db, '2026-10', REF, 'credit');
    expect(oct.charges.find((c) => c.nom === 'CAF')!.echeance!.statut).toBe('absente');
    // L'avoir carte n'est jamais rattaché à un revenu.
    expect(db.prepare("SELECT COUNT(*) FROM \"transaction\" WHERE libelle_brut LIKE '%DECATHLON%' AND recurring_id IS NOT NULL").pluck().get()).toBe(0);

    const charges = recurringOverview(db, '2026-11', REF);
    expect(charges.charges.map((c) => c.nom)).toEqual(['Loyer']);

    // Alerte : un revenu absent apparaît dans les anomalies, avec son sens.
    const a = anomalies(db, REF).filter((x) => x.kind === 'charge_absente');
    expect(a.map((x) => [x.data.nom, x.data.sens])).toEqual([['CAF', 'credit']]);
  });

  it('un revenu fixe ne reconnaît ni les débits ni les virements venant d’un compte suivi', () => {
    const { db, joint } = setup();
    const pv = previewRecurring(db, { libelle_op: 'contient', libelle_valeur: 'VIR', account_id: joint, sens: 'credit' });
    // Sur le joint : 7 virements de Sam + 6 CAF ; pas les 7 arrivées du virement d'Alex.
    expect(pv.total).toBe(13);
    expect(pv.montant).toBeGreaterThan(0);
  });

  it('valide le sens et demande un montant pour un revenu externe', () => {
    expect(validateRecurring({ nom: 'Pension', sens: 'credit', account_id: null })).toMatch(/revenu externe/);
    expect(validateRecurring({ nom: 'X', sens: 'autre' as never, account_id: null, montant_attendu: 1 })).toMatch(/Sens/);
  });

  it('équilibre revenus fixes et dépenses prévues (charges fixes + enveloppes)', () => {
    const { db, perso, joint } = setup();
    createRecurring(db, { nom: 'Salaire Alex', sens: 'credit', libelle_valeur: 'ACME SALAIRE', account_id: perso, montant_attendu: 260000 });
    createRecurring(db, { nom: 'Pension externe', sens: 'credit', account_id: null, montant_attendu: 40000, mois_debut: '2026-05' });
    createRecurring(db, { nom: 'Loyer', libelle_valeur: 'LOYER AGENCE', account_id: joint, montant_attendu: 120000 });
    const cat = Number(db.prepare("INSERT INTO main.category (nom) VALUES ('Courses')").run().lastInsertRowid);
    setBudget(db, cat, '2026-01', 50000);

    const b = monthBalance(db, '2026-11', REF);
    expect(b.revenus).toMatchObject({ attendu: 261000 + 40000, recu: 261000, nombre: 2 });
    expect(b.depenses).toEqual({ charges: 120000, enveloppes: 50000, total: 170000 });
    expect(b.marge).toBe(301000 - 170000);
    // Réel : salaire + virement de Sam (compte de passage) + CAF + avoir non compté.
    expect(b.reel.revenus).toBe(261000 + 90000 + 15000);
    expect(b.reel.autresRevenus).toBe(90000 + 15000);

    const d = dashboard(db, '2026-11', REF);
    // L'accueil reprend le pilotage de l'écran Budget.
    expect(d.budget).toEqual(pilotageMois(db, '2026-11', REF));
    expect(detectRecurring(db, 'credit').length).toBeGreaterThan(0);
  });
});

describe('revenu versé en plusieurs lignes dans le mois', () => {
  /** Salaire en deux virements (fixe le 28, variable le 30) et deux allocations le 5 sous le même libellé. */
  function setupMulti() {
    const db = memoryDb();
    db.prepare("INSERT INTO main.personne (nom, ordre) VALUES ('Alex', 1)").run();
    const perso = createAccount(db, { numero: PERSO, nom: 'Compte perso', titulaires: ['Alex'] });
    const out: Line[] = [];
    for (let m = 5; m <= 11; m++) {
      const mm = String(m).padStart(2, '0');
      out.push(p(`2026-${mm}-28`, 'VIR SEPA RECU ACME SALAIRE', 200000));
      out.push(p(`2026-${mm}-30`, 'VIR SEPA RECU ACME SALAIRE', 50000 + m * 100));
      out.push(p(`2026-${mm}-05`, 'VIR CAF ALLOCATIONS', 13000));
      out.push(p(`2026-${mm}-05`, 'VIR CAF ALLOCATIONS', 4000));
    }
    commitImport(db, [{ name: 'perso.csv', content: csvBrut(out) }]);
    return { db, perso };
  }

  it('compte toutes les lignes de l’échéance, quel que soit le mois affiché', () => {
    const { db, perso } = setupMulti();
    createRecurring(db, { nom: 'Salaire', sens: 'credit', libelle_valeur: 'ACME SALAIRE', account_id: perso, montant_attendu: 250000, tolerance: 5000 });
    createRecurring(db, { nom: 'CAF', sens: 'credit', libelle_valeur: 'CAF ALLOCATIONS', account_id: perso, montant_attendu: 17000 });
    for (let m = 6; m <= 11; m++) {
      const mois = `2026-${String(m).padStart(2, '0')}`;
      const o = recurringOverview(db, mois, REF, 'credit');
      const sal = o.charges.find((c) => c.nom === 'Salaire')!.echeance!;
      const caf = o.charges.find((c) => c.nom === 'CAF')!.echeance!;
      expect(sal.transactions).toHaveLength(2);
      expect(sal).toMatchObject({ statut: 'payee', paye: 250000 + m * 100 });
      expect(caf).toMatchObject({ statut: 'payee', paye: 17000 });
      expect(o.total.paye).toBe(250000 + m * 100 + 17000);
    }
    const nov = recurringOverview(db, '2026-11', REF, 'credit');
    expect(nov.charges.find((c) => c.nom === 'Salaire')!.dernierMontant).toBe(251100);
  });

  it('détecte un revenu en plusieurs lignes avec son montant mensuel', () => {
    const { db } = setupMulti();
    const d = detectRecurring(db, 'credit');
    const sal = d.find((x) => x.motif.includes('ACME'));
    const caf = d.find((x) => x.motif.includes('CAF'));
    expect(sal).toMatchObject({ periodicite: 'mensuel', nb: 7, dernierMontant: 251100 });
    expect(caf).toMatchObject({ montant: 17000 });
    expect(previewRecurring(db, { libelle_op: 'contient', libelle_valeur: 'CAF ALLOCATIONS', account_id: 1, sens: 'credit' }).montant).toBe(17000);
  });
});
