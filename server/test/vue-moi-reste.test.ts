import { describe, expect, it } from 'vitest';
import { dashboard } from '../src/domain/dashboard.js';
import { commitImport } from '../src/domain/importer.js';
import { pilotageAnnee, pilotageMois, setObjectifEpargne } from '../src/domain/pilotage.js';
import { createRecurring, recurringOverview } from '../src/domain/recurring.js';
import { createAccount, csvBrut, memoryDb, personneId } from './helpers.js';

const ALEX = '00040000031';
const SAM = '00040000032';
const JOINT = '00040000033';
const REF = '2026-12-03';

/**
 * Alex reçoit son salaire sur son compte, paie sa mutuelle et son forfait mobile, verse 1 200 € au joint et 200 € sur
 * son PEA. Le joint paie le loyer (réparti 50/50) ; Alex y fait aussi une course avec sa carte.
 */
function foyer() {
  const db = memoryDb();
  const alex = createAccount(db, { numero: ALEX, nom: 'Courant Alex', titulaires: ['Alex'] });
  createAccount(db, { numero: SAM, nom: 'Courant Sam', titulaires: ['Sam'] });
  const joint = createAccount(db, { numero: JOINT, nom: 'Joint', titulaires: ['Alex', 'Sam'] });
  createAccount(db, { nom: 'PEA Alex', nature: 'external', groupe: 'placement', type: 'pea', motif: 'VIR PEA ALEX', titulaires: ['Alex'] });
  commitImport(db, [
    {
      name: 'alex.csv',
      content: csvBrut([
        { op: '2026-11-01', lib: 'VIR SALAIRE ACME', amount: 280000, num: ALEX, compte: 'Banque', solde: 0 },
        { op: '2026-11-03', lib: 'VIR VERS JOINT', amount: -120000, num: ALEX, compte: 'Banque', solde: 0 },
        { op: '2026-11-07', lib: 'VIR PEA ALEX', amount: -20000, num: ALEX, compte: 'Banque', solde: 0 },
        { op: '2026-11-09', lib: 'PRLV MUTUELLE', amount: -6000, num: ALEX, compte: 'Banque', solde: 0 },
        { op: '2026-11-12', lib: 'PRLV FREE MOBILE', amount: -1999, num: ALEX, compte: 'Banque', solde: 0 },
      ]),
    },
    {
      name: 'sam.csv',
      content: csvBrut([
        { op: '2026-11-01', lib: 'VIR SALAIRE GLOBEX', amount: 260000, num: SAM, compte: 'Banque', solde: 0 },
        { op: '2026-11-04', lib: 'VIR VERS JOINT', amount: -110000, num: SAM, compte: 'Banque', solde: 0 },
      ]),
    },
    {
      name: 'joint.csv',
      content: csvBrut([
        { op: '2026-11-03', lib: 'VIR DE ALEX', amount: 120000, num: JOINT, compte: 'Banque', solde: 0 },
        { op: '2026-11-04', lib: 'VIR DE SAM', amount: 110000, num: JOINT, compte: 'Banque', solde: 0 },
        { op: '2026-11-05', lib: 'PRLV LOYER', amount: -115200, num: JOINT, compte: 'Banque', solde: 0 },
        { op: '2026-11-14', lib: 'CARREFOUR', amount: -5000, num: JOINT, compte: 'Banque', solde: 0 },
      ]),
    },
  ]);
  const a = personneId(db, 'Alex');
  // Course faite par Alex avec sa carte du joint.
  db.prepare(`UPDATE main."transaction" SET personne_id = ? WHERE libelle_brut = 'CARREFOUR'`).run(a);
  createRecurring(db, { nom: 'Salaire Alex', sens: 'credit', libelle_valeur: 'SALAIRE ACME', account_id: alex, montant_attendu: 280000 });
  createRecurring(db, { nom: 'Mutuelle', libelle_valeur: 'MUTUELLE', account_id: alex, montant_attendu: 6000 });
  createRecurring(db, { nom: 'Free Mobile', libelle_valeur: 'FREE MOBILE', account_id: alex, montant_attendu: 1999 });
  createRecurring(db, { nom: 'Loyer', libelle_valeur: 'LOYER', account_id: joint, montant_attendu: 115200, repartition: { Alex: 50, Sam: 50 } });
  return { db, a };
}

describe('vue Moi : un seul « reste »', () => {
  it('attribue un revenu ou une charge fixe sans répartition au titulaire unique de son compte', () => {
    const { db } = foyer();
    const salaire = recurringOverview(db, '2026-11', REF, 'credit').charges.find((c) => c.nom === 'Salaire Alex')!;
    expect(salaire).toMatchObject({ repartition: null, repartitionEffective: { Alex: 100 }, repartitionParDefaut: true });
    const charges = recurringOverview(db, '2026-11', REF, 'debit');
    expect(charges.personnes.find((p) => p.personne === 'Alex')!.mois).toBe(6000 + 1999 + 57600);
    expect(charges.personnes.find((p) => p.personne === null)).toBeUndefined();
  });

  it('compte ce qui sort réellement des comptes de la personne, versé au commun compris', () => {
    const { db, a } = foyer();
    const p = pilotageMois(db, '2026-11', REF, a);
    // Le salaire est bien le sien : pas d'« autres revenus », pas de budget non couvert.
    expect(p.revenus.sources).toEqual([{ nom: 'Salaire Alex', montant: 280000, recu: true, date: expect.any(String) }]);
    // Ses charges fixes : celles de son compte, Free Mobile compris. Le loyer passe par le joint.
    expect(p.pots.charges).toMatchObject({ prevu: 7999, paye: 7999 });
    expect(p.pots.commun).toEqual({ prevu: 120000, verse: 120000, recu: 0, partTheorique: 57600 });
    // Épargne réelle : le virement vers le PEA.
    expect(p.pots.epargne).toMatchObject({ objectif: 0, realise: 20000, prevu: 20000 });
    // La course faite avec la carte du joint est payée par le commun, déjà couvert par le versé.
    expect(p.resteAVivre.depense).toBe(0);
    expect(p.resteAVivre.montant).toBe(280000 - 7999 - 120000 - 20000);

    const d = dashboard(db, '2026-11', REF, a);
    expect(d.totaux).toMatchObject({ revenus: 280000, depenses: 7999, epargne: 20000 });
    expect(d.totaux.solde).toBe(280000 - 7999 - 120000);
    expect(d.commun).toMatchObject({ verse: 120000, parMoi: 5000, partTheorique: 57600 });
    // Accueil et Budget : le même calcul.
    expect(d.budget).toEqual(p);
  });

  it('réserve l’objectif d’épargne tant que le mois court, puis compte le réel', () => {
    const { db, a } = foyer();
    setObjectifEpargne(db, '2026-11', 50000, a);
    // Novembre en cours : 200 € déjà virés, 500 € visés : 500 € réservés.
    expect(pilotageMois(db, '2026-11', '2026-11-20', a).pots.epargne).toMatchObject({ objectif: 50000, realise: 20000, prevu: 50000 });
    // Novembre terminé : le réel.
    expect(pilotageMois(db, '2026-11', REF, a).pots.epargne).toMatchObject({ objectif: 50000, realise: 20000, prevu: 20000 });
  });

  it('vue Année : le solde de l’année et l’épargne réelle face à l’objectif', () => {
    const { db, a } = foyer();
    setObjectifEpargne(db, '2026-11', 50000, a);
    const y = pilotageAnnee(db, 2026, REF, a);
    const nov = y.mois[10];
    expect(nov).toMatchObject({ revenus: 280000, fixes: 7999, commun: 120000, epargne: 20000, solde: 280000 - 7999 - 120000 });
    // Mois réels : novembre et décembre (en cours).
    expect(y.total).toMatchObject({ epargne: 20000, objectifEpargne: 100000, objectifEpargneAnnee: 100000 });
    // Foyer : les virements au joint sont neutres.
    const f = pilotageAnnee(db, 2026, REF).mois[10];
    expect(f).toMatchObject({ commun: 0, epargne: 20000, revenus: 540000 });
  });
});
