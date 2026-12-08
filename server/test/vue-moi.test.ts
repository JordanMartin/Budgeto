import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { dashboard } from '../src/domain/dashboard.js';
import { commitImport } from '../src/domain/importer.js';
import { frontiereMoi } from '../src/domain/stats.js';
import { budgetsForMonth, setBudget } from '../src/domain/budgets.js';
import { monthBalance } from '../src/domain/balance.js';
import { pilotageMois } from '../src/domain/pilotage.js';
import { matchRecurring } from '../src/domain/recurring.js';
import { connecter, createAccount, csvBrut, memoryDb, personneId } from './helpers.js';

const SAM = '00040000011';
const ALEX = '00040000012';
const JOINT = '00040000013';

/** Foyer « chacun ses comptes » : un compte par personne, un joint alimenté par virements. */
function foyerSepare() {
  const db = memoryDb();
  createAccount(db, { numero: SAM, nom: 'Courant Sam', titulaires: ['Sam'] });
  createAccount(db, { numero: ALEX, nom: 'Courant Alex', titulaires: ['Alex'] });
  createAccount(db, { numero: JOINT, nom: 'Joint', titulaires: ['Alex', 'Sam'] });
  commitImport(db, [
    {
      name: 'sam.csv',
      content: csvBrut([
        { op: '2026-11-01', lib: 'VIR SALAIRE ACME', amount: 265000, num: SAM, compte: 'Banque', solde: 0 },
        { op: '2026-11-03', lib: 'VIR VERS JOINT', amount: -90000, num: SAM, compte: 'Banque', solde: 0 },
        { op: '2026-11-08', lib: 'PRLV SALLE DE SPORT', amount: -4000, num: SAM, compte: 'Banque', solde: 0 },
      ]),
    },
    {
      name: 'alex.csv',
      content: csvBrut([
        { op: '2026-11-03', lib: 'VIR VERS JOINT', amount: -110000, num: ALEX, compte: 'Banque', solde: 0 },
        { op: '2026-11-09', lib: 'PRLV MUTUELLE', amount: -6000, num: ALEX, compte: 'Banque', solde: 0 },
      ]),
    },
    {
      name: 'joint.csv',
      content: csvBrut([
        { op: '2026-11-03', lib: 'VIR DE SAM', amount: 90000, num: JOINT, compte: 'Banque', solde: 0 },
        { op: '2026-11-03', lib: 'VIR DE ALEX', amount: 110000, num: JOINT, compte: 'Banque', solde: 0 },
        { op: '2026-11-05', lib: 'PRLV LOYER', amount: -115000, num: JOINT, compte: 'Banque', solde: 0 },
      ]),
    },
  ]);
  return db;
}

describe('vue Moi', () => {
  it('les virements vers le joint sont « versés au commun », les dépenses du joint à part', () => {
    const db = foyerSepare();
    const sam = personneId(db, 'Sam');
    expect(frontiereMoi(db, sam, '2026-11', '2026-11')).toMatchObject({ verse: 90000, recu: 0, depensesCommunes: 115000 });
    const d = dashboard(db, '2026-11', '2026-12-03', sam);
    expect(d.vue).toBe('moi');
    expect(d.totaux.depenses).toBe(4000);
    expect(d.totaux.revenus).toBe(265000);
    expect(d.commun).toMatchObject({ verse: 90000, depensesCommunes: 115000 });
    expect(d.patrimoine.partages.map((c) => c.nom)).toEqual(['Joint']);
    expect(d.operations.every((o) => (o as { personne_id: number | null }).personne_id === sam)).toBe(true);
    // Vue Foyer : les virements restent neutres, toutes les dépenses comptent.
    const f = dashboard(db, '2026-11', '2026-12-03');
    expect(f.vue).toBe('foyer');
    expect(f.commun).toBeNull();
    expect(f.totaux.depenses).toBe(4000 + 6000 + 115000);
  });

  it('l’accueil suit la vue choisie par l’utilisateur connecté', async () => {
    const db = foyerSepare();
    const app = await buildApp(db, loadConfig({ ORIGIN: 'http://localhost:5173' }));
    const s = await connecter(db, app, 'Sam');
    const get = async () => (await app.inject({ method: 'GET', url: '/api/dashboard?mois=2026-11', cookies: s.cookies })).json();
    expect((await get()).totaux.depenses).toBe(125000);
    await app.inject({ method: 'PATCH', url: '/api/moi', cookies: s.cookies, payload: { vue: 'moi' } });
    const moi = await get();
    expect(moi.vue).toBe('moi');
    expect(moi.totaux.depenses).toBe(4000);
  });

  it('enveloppes : celles du foyer comptent tout, celles d’une personne ses seules dépenses', () => {
    const db = foyerSepare();
    const sam = personneId(db, 'Sam');
    const cat = Number(db.prepare("INSERT INTO main.category (nom) VALUES ('Sport')").run().lastInsertRowid);
    db.prepare("UPDATE main.\"transaction\" SET category_id = ?, category_source = 'manual' WHERE libelle_brut LIKE '%SPORT%' OR libelle_brut LIKE '%MUTUELLE%'").run(cat);
    setBudget(db, cat, '2026-11', 20000);
    setBudget(db, cat, '2026-11', 5000, sam);
    expect(budgetsForMonth(db, '2026-11').lignes[0]).toMatchObject({ budget: 20000, depense: 10000 });
    expect(budgetsForMonth(db, '2026-11', sam).lignes[0]).toMatchObject({ budget: 5000, depense: 4000 });
    // Le loyer est payé par le joint : il n'entre pas dans les charges de Sam, qui y verse 900 € ;
    // sa part selon la répartition (40 %) n'est qu'un repère.
    db.prepare(`INSERT INTO main.recurring (nom, libelle_op, libelle_valeur, account_id, montant_attendu, repartition) VALUES ('Loyer', 'contient', 'LOYER', ?, 115000, '{"Alex":60,"Sam":40}')`).run(
      db.prepare("SELECT id FROM account WHERE nom = 'Joint'").pluck().get(),
    );
    matchRecurring(db);
    const b = monthBalance(db, '2026-11', '2026-12-03', sam);
    expect(b.part).toBe(true);
    expect(b.depenses).toMatchObject({ charges: 0, enveloppes: 5000 });
    const pil = pilotageMois(db, '2026-11', '2026-12-03', sam);
    expect(pil.pots.commun).toEqual({ prevu: 90000, verse: 90000, recu: 0, partTheorique: 46000 });
    expect(monthBalance(db, '2026-11', '2026-12-03').depenses).toMatchObject({ charges: 115000, enveloppes: 20000 });
  });
});
