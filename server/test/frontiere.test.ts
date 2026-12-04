import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { commitImport } from '../src/domain/importer.js';
import { categorize } from '../src/domain/rules.js';
import { reconcile } from '../src/domain/reconcile.js';
import { stats } from '../src/domain/stats.js';
import { accounts360, listTransactions } from '../src/domain/queries.js';
import { connecter, createAccount, createCard, csvBrut, memoryDb } from './helpers.js';

const ALEX = '00040000021';
const SAM = '00040000022';
const JOINT = '00040000023';
const LDDS = '00040000024';

/**
 * Foyer type : un compte perso chacun, un joint alimenté par virements, qui envoie de quoi payer le prêt
 * à un compte de passage (non importé) et met de côté sur un livret commun.
 */
function foyer() {
  const db = memoryDb();
  const alex = createAccount(db, { numero: ALEX, nom: 'Courant Alex', titulaires: ['Alex'] });
  const sam = createAccount(db, { numero: SAM, nom: 'Courant Sam', titulaires: ['Sam'] });
  const joint = createAccount(db, { numero: JOINT, nom: 'Joint', titulaires: ['Alex', 'Sam'] });
  const ldds = createAccount(db, { numero: LDDS, nom: 'LDDS', groupe: 'epargne', type: 'livret', titulaires: ['Alex', 'Sam'] });
  const pret = Number(db.prepare("INSERT INTO category (nom) VALUES ('Prêt immobilier')").run().lastInsertRowid);
  const cera = createAccount(db, { nom: 'Prêt CERA', nature: 'external', motif: 'VIR CERA PRET', titulaires: ['Alex', 'Sam'], passage: true });
  db.prepare('UPDATE account SET categorie_id = ? WHERE id = ?').run(pret, cera);
  const pea = createAccount(db, { nom: 'PEA Alex', nature: 'external', groupe: 'placement', type: 'pea', motif: 'VIR PEA ALEX', titulaires: ['Alex'] });
  commitImport(db, [
    {
      name: 'alex.csv',
      content: csvBrut([
        { op: '2026-11-01', lib: 'VIR SALAIRE ACME', amount: 280000, num: ALEX, compte: 'Banque', solde: 0 },
        { op: '2026-11-03', lib: 'VIR VERS JOINT', amount: -120000, num: ALEX, compte: 'Banque', solde: 0 },
        { op: '2026-11-07', lib: 'VIR PEA ALEX', amount: -20000, num: ALEX, compte: 'Banque', solde: 0 },
        { op: '2026-11-09', lib: 'PRLV MUTUELLE', amount: -6000, num: ALEX, compte: 'Banque', solde: 0 },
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
        { op: '2026-11-05', lib: 'VIR CERA PRET', amount: -85000, num: JOINT, compte: 'Banque', solde: 0 },
        { op: '2026-11-06', lib: 'PRLV EDF', amount: -9600, num: JOINT, compte: 'Banque', solde: 0 },
        { op: '2026-11-10', lib: 'VIR EPARGNE', amount: -30000, num: JOINT, compte: 'Banque', solde: 0 },
      ]),
    },
    {
      name: 'ldds.csv',
      content: csvBrut([{ op: '2026-11-10', lib: 'VIR EPARGNE', amount: 30000, num: LDDS, compte: 'Livret', solde: 0 }]),
    },
  ]);
  return { db, alex, sam, joint, ldds, cera, pea, pret };
}

describe('frontière du périmètre', () => {
  it('vue Foyer : un salaire versé au joint ne compte qu’une fois ; le compte de passage est une dépense', () => {
    const { db, cera, pret } = foyer();
    const s = stats(db, { from: '2026-11', to: '2026-11' });
    expect(s.total.revenus).toBe(280000 + 260000);
    expect(s.total.depenses).toBe(6000 + 85000 + 9600);
    // Épargne : le livret et le placement externe, pas le compte de passage.
    expect(s.total.epargne).toBe(30000 + 20000);
    const versCera = db.prepare("SELECT type, contrepartie_id, category_id, category_source FROM \"transaction\" WHERE libelle_brut = 'VIR CERA PRET'").get();
    expect(versCera).toEqual({ type: 'normal', contrepartie_id: cera, category_id: pret, category_source: 'compte' });
    expect(s.depenses.find((c) => c.id === pret)?.total).toBe(85000);
  });

  it('compte joint seul : les virements des comptes perso sont ses revenus, le livret reste de l’épargne', () => {
    const { db, joint } = foyer();
    const s = stats(db, { from: '2026-11', to: '2026-11', accounts: [joint] });
    expect(s.total.revenus).toBe(120000 + 110000);
    expect(s.total.depenses).toBe(85000 + 9600);
    expect(s.total.epargne).toBe(30000);
  });

  it('un compte perso privé : son virement au joint est un apport pour l’autre membre, neutre pour son titulaire', async () => {
    const { db, sam } = foyer();
    db.prepare("UPDATE account SET visibilite = 'prive' WHERE id = ?").run(sam);
    const app = await buildApp(db, loadConfig({ ORIGIN: 'http://localhost:5173' }));
    const a = await connecter(db, app, 'Alex');
    const s = await connecter(db, app, 'Sam');
    const total = async (cookies: Record<string, string>) => (await app.inject({ method: 'GET', url: '/api/stats?from=2026-11&to=2026-11', cookies })).json().total;
    // Alex ne voit pas le salaire de Sam : l'apport de Sam au joint compte, une fois.
    expect((await total(a.cookies)).revenus).toBe(280000 + 110000);
    // Sam voit tout : deux salaires, virements neutres.
    expect((await total(s.cookies)).revenus).toBe(280000 + 260000);
  });

  it('écran Comptes : le compte de passage, sans solde, montre ce qu’il a reçu dans le mois', () => {
    const { db, cera } = foyer();
    const c = accounts360(db, '2026-11-20').groupes.flatMap((g) => g.comptes).find((x) => x.id === cera)!;
    expect(c).toMatchObject({ passage: true, solde: 0, fluxMois: 85000, motif: 'VIR CERA PRET' });
  });

  it('une règle passe avant la catégorie du compte de passage', () => {
    const { db } = foyer();
    const autre = Number(db.prepare("INSERT INTO category (nom) VALUES ('Assurances')").run().lastInsertRowid);
    db.prepare(`INSERT INTO rule (priorite, actif, conditions, actions) VALUES (0, 1, ?, ?)`).run(
      JSON.stringify({ libelle: { op: 'contient', valeur: 'CERA' } }),
      JSON.stringify({ categoryId: autre }),
    );
    reconcile(db);
    categorize(db);
    expect(db.prepare("SELECT category_id, category_source FROM \"transaction\" WHERE libelle_brut = 'VIR CERA PRET'").get()).toEqual({ category_id: autre, category_source: 'rule' });
  });
});

/** Le foyer type, plus un achat carte et son avoir (remboursement partiel) sur le compte d'Alex. */
function foyerAvecAvoir() {
  const f = foyer();
  commitImport(f.db, [
    {
      name: 'alex-cb.csv',
      content: csvBrut([
        { op: '2026-11-12', lib: 'CB SPORT', amount: -5000, num: ALEX, compte: 'Banque', solde: 0 },
        { op: '2026-11-15', lib: 'AVOIR CB SPORT', amount: 1500, num: ALEX, compte: 'Banque', solde: 0 },
      ]),
    },
  ]);
  const carte = createCard(f.db, f.alex, '4970XXXXXXXX1234', 'immediate', 'Alex');
  f.db.prepare("UPDATE \"transaction\" SET card_id = ? WHERE libelle_brut IN ('CB SPORT', 'AVOIR CB SPORT')").run(carte);
  return f;
}

describe('totaux de l’écran Transactions', () => {
  const periode = { from: '2026-11-01', to: '2026-11-30' };

  it('un avoir carte réduit les dépenses au lieu de compter comme revenu, comme dans l’Analyse', () => {
    const { db, alex } = foyerAvecAvoir();
    const t = listTransactions(db, { ...periode, accounts: [alex] }).totaux;
    expect(t.revenus).toBe(280000);
    // Le virement au joint sort du périmètre (dépense) ; celui vers le PEA est de l'épargne, neutre.
    expect(t.depenses).toBe(-(120000 + 6000 + 5000 - 1500));
    expect(t.somme).toBe(t.revenus + t.depenses);
    const s = stats(db, { from: '2026-11', to: '2026-11', accounts: [alex] });
    expect([t.revenus, -t.depenses]).toEqual([s.total.revenus, s.total.depenses]);
  });

  it('mêmes totaux que l’Analyse pour chaque périmètre (foyer, joint seul, un compte perso, perso + joint)', () => {
    const { db, alex, joint } = foyerAvecAvoir();
    for (const accounts of [undefined, [joint], [alex], [alex, joint]]) {
      const t = listTransactions(db, { ...periode, accounts }).totaux;
      const s = stats(db, { from: '2026-11', to: '2026-11', accounts });
      expect({ accounts, revenus: t.revenus, depenses: -t.depenses }).toEqual({ accounts, revenus: s.total.revenus, depenses: s.total.depenses });
    }
  });

  it('compte joint seul : les virements des comptes perso sont listés et comptés comme revenus', () => {
    const { db, joint } = foyer();
    const r = listTransactions(db, { ...periode, accounts: [joint] });
    const apports = (r.rows as { libelle_brut: string; type: string; comptee: number }[]).filter((x) => x.libelle_brut.startsWith('VIR DE'));
    expect(apports).toHaveLength(2);
    expect(apports.every((x) => x.type === 'transfert_interne' && x.comptee === 1)).toBe(true);
    // Le virement vers le livret reste un mouvement neutre, masqué par défaut.
    expect((r.rows as { libelle_brut: string }[]).some((x) => x.libelle_brut === 'VIR EPARGNE')).toBe(false);
    // Vue Foyer : les mêmes virements sont neutres, donc masqués.
    const foyerRows = listTransactions(db, periode).rows as { libelle_brut: string }[];
    expect(foyerRows.some((x) => x.libelle_brut.startsWith('VIR DE') || x.libelle_brut === 'VIR VERS JOINT')).toBe(false);
  });

  it('dépenses et revenus « comptés » (liens depuis l’Analyse) : l’avoir est dans les dépenses', () => {
    const { db, alex } = foyerAvecAvoir();
    const dep = listTransactions(db, { ...periode, accounts: [alex], sens: 'depenses' });
    expect((dep.rows as { libelle_brut: string }[]).map((x) => x.libelle_brut)).toContain('AVOIR CB SPORT');
    expect(dep.totaux.revenus).toBe(0);
    const rev = listTransactions(db, { ...periode, accounts: [alex], sens: 'revenus' });
    expect((rev.rows as { libelle_brut: string }[]).map((x) => x.libelle_brut)).toEqual(['VIR SALAIRE ACME']);
  });

  it('compte perso privé : pour l’autre membre, son apport au joint est un revenu dans Transactions comme dans l’Analyse', async () => {
    const { db, sam } = foyerAvecAvoir();
    db.prepare("UPDATE account SET visibilite = 'prive' WHERE id = ?").run(sam);
    const app = await buildApp(db, loadConfig({ ORIGIN: 'http://localhost:5173' }));
    for (const nom of ['Alex', 'Sam']) {
      const { cookies } = await connecter(db, app, nom);
      const s = (await app.inject({ method: 'GET', url: '/api/stats?from=2026-11&to=2026-11', cookies })).json().total;
      const t = (await app.inject({ method: 'GET', url: '/api/transactions?from=2026-11-01&to=2026-11-30', cookies })).json().totaux;
      expect({ nom, revenus: t.revenus, depenses: -t.depenses }).toEqual({ nom, revenus: s.revenus, depenses: s.depenses });
    }
  });
});
