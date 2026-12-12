import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { installerCategoriesParDefaut } from '../src/domain/categories-defaut.js';
import { ANNUAIRE, entreeAnnuaire } from '../src/domain/annuaire.js';
import { commitImport } from '../src/domain/importer.js';
import { apercuConditions, categorize, cleMarchand, convertirRegles, createMarchand, fusionnerMarchands, listMarchands, updateMarchand } from '../src/domain/marchands.js';
import { annulerRevue, classerReste, groupesARevoir, validerRevue } from '../src/domain/revue.js';
import { connecter, createAccount, csvBrut, memoryDb, type Line } from './helpers.js';

const NUM = '00040000001';
const ligne = (op: string, lib: string, amount: number): Line => ({ op, lib, amount, num: NUM, compte: 'Courant', solde: 0 });

function base(lines: Line[]) {
  const db = memoryDb();
  installerCategoriesParDefaut(db);
  const compte = createAccount(db, { numero: NUM, nom: 'Courant', titulaires: ['Alex'] });
  if (lines.length) commitImport(db, [{ name: 'courant.csv', content: csvBrut(lines) }]);
  const cle = (k: string) => db.prepare('SELECT category_id FROM category_cle WHERE cle = ?').pluck().get(k) as number;
  const tx = (lib: string) => db.prepare('SELECT id, category_id, category_source, marchand_id FROM "transaction" WHERE libelle_brut = ?').get(lib) as { id: number; category_id: number | null; category_source: string | null; marchand_id: number | null };
  return { db, compte, cle, tx };
}

const HISTORIQUE = [
  ligne('2026-09-03', 'CARTE 02/09/26 GRAND FRAIS CB*9211', -5400),
  ligne('2026-10-03', 'CARTE 02/10/26 GRAND FRAIS LOZANNE CB*9211', -4700),
  ligne('2026-10-05', 'PRLV SEPA EAJE LES PETITS LOUPS 004512', -27500),
  ligne('2026-11-05', 'PRLV SEPA EAJE LES PETITS LOUPS 004733', -27500),
  ligne('2026-11-06', 'CARTE 05/11/26 PHARMACIE DU CENTRE CB*9211', -1820),
  ligne('2026-11-07', 'CARTE 06/11/26 MGP*ATELIER DU CUIR 0402593 CB*9211', -8900),
  ligne('2026-11-28', 'VIR SEPA ACME INDUSTRIES SAS', 240000),
];

describe('clé du marchand', () => {
  it('retire le moyen de paiement, les dates, les références et l’intermédiaire', () => {
    expect(cleMarchand('CARTE 30/11/26 MGP*VINTED 0402593 CB*9211')).toBe('VINTED');
    expect(cleMarchand('PRLV SEPA EDF CLIENTS PARTICULIERS 004512')).toBe('EDF CLIENTS PARTICULIERS');
    expect(cleMarchand('VIR INST CAMILLE DURAND')).toBe('CAMILLE DURAND');
    expect(cleMarchand('Carte 12/03/25 Sumup  *Café des Arts')).toBe('CAFE DES ARTS');
    expect(cleMarchand('AVOIR 14/11/25 ARMAND THIERY 2101810')).toBe('ARMAND THIERY');
    // Rien d'autre qu'un préfixe : le libellé reste sa propre clé.
    expect(cleMarchand('CARTE 12345')).toBe('CARTE 12345');
  });

  it('l’annuaire distingue les enseignes des simples mots du libellé', () => {
    expect(entreeAnnuaire('CARTE 02/09/26 GRAND FRAIS LOZANNE')).toMatchObject({ nom: 'Grand Frais', enseigne: true });
    expect(entreeAnnuaire('CARTE 05/11/26 PHARMACIE DU CENTRE')).toMatchObject({ nom: 'Pharmacie', enseigne: false });
    expect(entreeAnnuaire('VIR INST CAMILLE DURAND')).toBeNull();
    expect(new Set(ANNUAIRE.map((e) => e.nom)).size).toBe(ANNUAIRE.length);
  });
});

describe('catégorie proposée ou validée', () => {
  it('sans carnet, l’annuaire et les mots du libellé proposent ; rien n’est validé', () => {
    const { cle, tx } = base(HISTORIQUE);
    expect(tx('CARTE 02/09/26 GRAND FRAIS CB*9211')).toMatchObject({ category_id: cle('alimentation.courses'), category_source: 'annuaire', marchand_id: null });
    expect(tx('CARTE 05/11/26 PHARMACIE DU CENTRE CB*9211')).toMatchObject({ category_id: cle('sante.pharmacie'), category_source: 'mot' });
    expect(tx('PRLV SEPA EAJE LES PETITS LOUPS 004512')).toMatchObject({ category_id: null, category_source: null });
  });

  it('la revue regroupe par marchand, trie par enjeu et porte la proposition', () => {
    const { db, cle } = base(HISTORIQUE);
    const r = groupesARevoir(db);
    expect(r.groupes.map((g) => [g.id, g.nom, g.nb, g.enjeu])).toEqual([
      ['c:ACME INDUSTRIES SAS', 'Acme Industries Sas', 1, 240000],
      ['c:EAJE LES PETITS LOUPS', 'Eaje Les Petits Loups', 2, 55000],
      ['e:Grand Frais', 'Grand Frais', 2, 10100],
      ['c:ATELIER DU CUIR', 'Atelier Du Cuir', 1, 8900],
      ['c:PHARMACIE DU CENTRE', 'Pharmacie Du Centre', 1, 1820],
    ]);
    const gf = r.groupes[2];
    expect(gf).toMatchObject({ enseigne: 'Grand Frais', cles: ['GRAND FRAIS', 'GRAND FRAIS LOZANNE'], proposition: { category_id: cle('alimentation.courses'), origine: 'annuaire' } });
    expect(r.groupes[4].proposition).toEqual({ category_id: cle('sante.pharmacie'), origine: 'mot' });
    expect(r.groupes[1].proposition).toBeNull();
    expect(r.progression).toMatchObject({ total: 7, restantes: 7, proposees: 3, montantTotal: 315820, montantRestant: 315820 });
    expect(groupesARevoir(db, { q: 'petits loups', from: '2026-11-01' }).groupes.map((g) => g.nb)).toEqual([1]);
    // Filtre par compte ou carte d'origine.
    const comptes = db.prepare('SELECT DISTINCT account_id FROM "transaction"').pluck().all() as number[];
    expect(comptes.reduce((n, id) => n + groupesARevoir(db, { account: id }).filtre.nb, 0)).toBe(7);
    expect(groupesARevoir(db, { account: 999999 }).groupes).toEqual([]);
    const cartes = db.prepare('SELECT COUNT(*) FROM "transaction" WHERE card_id IS NOT NULL').pluck().get() as number;
    const parCarte = (db.prepare('SELECT id FROM card').pluck().all() as number[]).reduce((n, id) => n + groupesARevoir(db, { card: id }).filtre.nb, 0);
    expect(parCarte).toBe(cartes);
  });

  it('valider un marchand classe ses opérations passées et à venir ; annuler le retire du carnet', () => {
    const { db, cle, tx } = base(HISTORIQUE);
    const creche = cle('famille.garde');
    const { marchands } = validerRevue(db, [
      { id: 'c:EAJE LES PETITS LOUPS', categoryId: creche, nom: 'Crèche Les Petits Loups' },
      { id: 'e:Grand Frais', categoryId: cle('alimentation.courses') },
    ]);
    categorize(db);
    expect(tx('PRLV SEPA EAJE LES PETITS LOUPS 004512')).toMatchObject({ category_id: creche, category_source: 'marchand', marchand_id: marchands[0] });
    expect(tx('CARTE 02/10/26 GRAND FRAIS LOZANNE CB*9211')).toMatchObject({ category_source: 'marchand', marchand_id: marchands[1] });
    expect(listMarchands(db).map((m) => [m.nom, m.operations, m.alias])).toEqual([
      ['Crèche Les Petits Loups', 2, ['EAJE LES PETITS LOUPS']],
      ['Grand Frais', 2, ['GRAND FRAIS', 'GRAND FRAIS LOZANNE']],
    ]);
    expect(groupesARevoir(db).groupes).toHaveLength(3);

    // Un import suivant : marchand connu classé d'office, y compris une variante de libellé de l'enseigne.
    const r = commitImport(db, [{
      name: 'decembre.csv',
      content: csvBrut([
        ligne('2026-12-05', 'PRLV SEPA EAJE LES PETITS LOUPS 004901', -27500),
        ligne('2026-12-06', 'CARTE 05/12/26 GRAND FRAIS ANSE CB*9211', -3900),
        ligne('2026-12-07', 'CARTE 06/12/26 BOULANGERIE DU PONT CB*9211', -450),
        ligne('2026-12-08', 'CARTE 07/12/26 LES GORGES DU PONT CB*9211', -3600),
      ]),
    }]);
    expect(r.categorisation).toEqual({ operations: 4, carnet: 2, proposees: 1, aClasser: 1 });
    expect(tx('CARTE 05/12/26 GRAND FRAIS ANSE CB*9211')).toMatchObject({ category_source: 'marchand', marchand_id: marchands[1] });
    expect(listMarchands(db)[1].alias).toContain('GRAND FRAIS ANSE');

    annulerRevue(db, { marchands: [marchands[0]] });
    categorize(db);
    expect(tx('PRLV SEPA EAJE LES PETITS LOUPS 004512')).toMatchObject({ category_id: null, category_source: null, marchand_id: null });
  });

  it('un choix à la main n’est jamais recalculé, et une exception passe avant la catégorie du marchand', () => {
    const { db, compte, cle, tx } = base([
      ligne('2026-11-02', 'CARTE 01/11/26 HYPER U CB*9211', -8400),
      ligne('2026-11-09', 'CARTE 08/11/26 HYPER U CB*9211', -6100),
      ligne('2026-11-12', 'CARTE 11/11/26 HYPER U CB*9211', -15000),
    ]);
    const id = createMarchand(db, { alias: ['HYPER U'], categorie_id: cle('alimentation.courses') });
    updateMarchand(db, id, { exceptions: [{ montant_max: 7000, account_id: compte, categorie_id: cle('transports.carburant') }] });
    db.prepare("UPDATE main.\"transaction\" SET category_id = ?, category_source = 'manual' WHERE montant = -15000").run(cle('shopping.maison'));
    categorize(db);
    expect(tx('CARTE 01/11/26 HYPER U CB*9211')).toMatchObject({ category_id: cle('alimentation.courses'), category_source: 'marchand' });
    expect(tx('CARTE 08/11/26 HYPER U CB*9211')).toMatchObject({ category_id: cle('transports.carburant'), category_source: 'marchand' });
    expect(tx('CARTE 11/11/26 HYPER U CB*9211')).toMatchObject({ category_id: cle('shopping.maison'), category_source: 'manual', marchand_id: id });
    expect(() => createMarchand(db, { alias: ['Hyper U'], categorie_id: cle('alimentation.courses') })).toThrow(/appartient déjà/);
  });

  it('un marchand « à chaque fois » envoie chaque opération à la revue, avec ses catégories habituelles', () => {
    const { db, cle, tx } = base([
      ligne('2026-10-02', 'CARTE 01/10/26 AMAZON PAYMENTS CB*9211', -2499),
      ligne('2026-11-09', 'CARTE 08/11/26 AMZN MKTP FR CB*9211', -8990),
    ]);
    expect(groupesARevoir(db).groupes.map((g) => g.id)).toEqual(['e:Amazon']);
    validerRevue(db, [{ id: 'e:Amazon', aChaqueFois: true }]);
    categorize(db);
    expect(tx('CARTE 01/10/26 AMAZON PAYMENTS CB*9211')).toMatchObject({ category_id: null, category_source: null });
    let groupes = groupesARevoir(db).groupes;
    expect(groupes.map((g) => [g.type, g.nom, g.nb])).toEqual([['operation', 'Amazon', 1], ['operation', 'Amazon', 1]]);
    const livres = cle('shopping.livres');
    const { operations } = validerRevue(db, [{ id: groupes[1].id, categoryId: livres }]);
    categorize(db);
    expect(tx('CARTE 01/10/26 AMAZON PAYMENTS CB*9211')).toMatchObject({ category_id: livres, category_source: 'manual' });
    groupes = groupesARevoir(db).groupes;
    expect(groupes).toHaveLength(1);
    expect(groupes[0].raccourcis).toEqual([livres]);
    annulerRevue(db, { operations });
    categorize(db);
    expect(groupesARevoir(db).groupes).toHaveLength(2);
  });

  it('« classer tout le reste » ne touche que les opérations sans aucune catégorie', () => {
    const { db, cle, tx } = base(HISTORIQUE);
    expect(classerReste(db, { from: '2026-11-01' }, cle('shopping.divers') ?? cle('shopping'))).toBe(3);
    categorize(db);
    expect(tx('CARTE 05/11/26 PHARMACIE DU CENTRE CB*9211').category_source).toBe('mot');
    expect(tx('PRLV SEPA EAJE LES PETITS LOUPS 004512').category_source).toBeNull();
    expect(tx('PRLV SEPA EAJE LES PETITS LOUPS 004733').category_source).toBe('manual');
  });
});

describe('règles de libellé d’un tiers', () => {
  const VIREMENTS = [
    ligne('2026-10-01', 'VIR SEPA DUPONT JEAN LOYER OCTOBRE', -85000),
    ligne('2026-11-01', 'VIR SEPA DUPONT JEAN LOYER NOVEMBRE', -85000),
    ligne('2026-11-03', 'VIR SEPA DUPONT JEAN REMBOURSEMENT', -4000),
    ligne('2026-11-04', 'VIR SEPA DUPONT JEAN LOYER REGULARISATION CHARGES', -12000),
    ligne('2026-11-20', 'PRLV SEPA ABONNEMENT SPORT', -2990),
  ];

  it('« contient » et « ne contient pas » combinés classent les opérations passées et à venir', () => {
    const { db, cle, tx } = base(VIREMENTS);
    const loyer = createMarchand(db, {
      nom: 'Loyer',
      categorie_id: cle('logement.loyer'),
      conditions: [[{ op: 'contient', valeur: 'dupont jean loyer' }, { op: 'ne_contient_pas', valeur: 'Régularisation' }]],
    });
    categorize(db);
    expect(tx('VIR SEPA DUPONT JEAN LOYER OCTOBRE')).toMatchObject({ category_id: cle('logement.loyer'), category_source: 'marchand', marchand_id: loyer });
    expect(tx('VIR SEPA DUPONT JEAN LOYER NOVEMBRE')).toMatchObject({ marchand_id: loyer });
    expect(tx('VIR SEPA DUPONT JEAN LOYER REGULARISATION CHARGES').marchand_id).toBeNull();
    expect(tx('VIR SEPA DUPONT JEAN REMBOURSEMENT').marchand_id).toBeNull();
    // Opération suivante.
    commitImport(db, [{ name: 'dec.csv', content: csvBrut([ligne('2026-12-01', 'VIR SEPA DUPONT JEAN LOYER DECEMBRE', -85000)]) }]);
    expect(tx('VIR SEPA DUPONT JEAN LOYER DECEMBRE')).toMatchObject({ category_source: 'marchand', marchand_id: loyer });
    expect(listMarchands(db)[0]).toMatchObject({ nom: 'Loyer', alias: [], operations: 3, conditions: [[{ op: 'contient', valeur: 'DUPONT JEAN LOYER' }, { op: 'ne_contient_pas', valeur: 'REGULARISATION' }]] });
  });

  it('« est exactement » porte sur le libellé entier ; une règle passe avant un libellé appris, la plus précise l’emporte', () => {
    const { db, cle, tx } = base(VIREMENTS);
    const dupont = createMarchand(db, { alias: ['DUPONT JEAN REMBOURSEMENT', 'DUPONT JEAN LOYER REGULARISATION CHARGES'], categorie_id: cle('logement.charges') });
    const large = createMarchand(db, { nom: 'Jean', categorie_id: cle('logement.loyer'), conditions: [[{ op: 'contient', valeur: 'DUPONT' }]] });
    const exact = createMarchand(db, { nom: 'Remboursement', categorie_id: cle('logement.charges'), conditions: [[{ op: 'egal', valeur: 'vir sepa dupont jean remboursement' }], [{ op: 'egal', valeur: 'DUPONT' }]] });
    categorize(db);
    expect(tx('VIR SEPA DUPONT JEAN REMBOURSEMENT').marchand_id).toBe(exact);
    expect(tx('VIR SEPA DUPONT JEAN LOYER REGULARISATION CHARGES').marchand_id).toBe(large);
    expect(tx('VIR SEPA DUPONT JEAN LOYER OCTOBRE').marchand_id).toBe(large);
    expect(tx('PRLV SEPA ABONNEMENT SPORT').marchand_id).toBeNull();
    // L'aperçu dit ce qu'une règle prendrait, à qui, et ce qu'une règle plus précise garde.
    const a = apercuConditions(db, null, [[{ op: 'contient', valeur: 'jean' }, { op: 'contient', valeur: 'sepa' }]]);
    expect(a).toMatchObject({ operations: 3, total: -182000, pris: [{ id: large, operations: 3 }], gardees: [{ id: exact, operations: 1 }] });
    expect(dupont).toBeGreaterThan(0);
    // Fusion : les règles suivent.
    fusionnerMarchands(db, exact, large);
    expect(listMarchands(db).find((m) => m.id === large)!.conditions).toHaveLength(3);
  });

  it('refuse une règle qui ne cherche rien, et un tiers sans libellé ni règle', () => {
    const { db, cle } = base(VIREMENTS);
    expect(() => createMarchand(db, { nom: 'X', categorie_id: cle('logement.loyer'), conditions: [[{ op: 'ne_contient_pas', valeur: 'CAF' }]] })).toThrow(/ne suffit pas seul/);
    expect(() => createMarchand(db, { nom: 'X', categorie_id: cle('logement.loyer'), conditions: [[{ op: 'contient', valeur: '  ' }]] })).toThrow(/au moins un libellé/);
    expect(() => createMarchand(db, { nom: 'X', categorie_id: cle('logement.loyer'), conditions: [[{ op: 'regex' as 'egal', valeur: '.*' }]] })).toThrow(/inconnue/);
    const id = createMarchand(db, { nom: 'Sport', categorie_id: cle('loisirs.sport'), conditions: [[{ op: 'contient', valeur: 'SPORT' }]] });
    expect(() => updateMarchand(db, id, { conditions: [] })).toThrow(/au moins un libellé/);
    updateMarchand(db, id, { conditions: [], alias: ['ABONNEMENT SPORT'] });
    expect(listMarchands(db)[0]).toMatchObject({ conditions: [], alias: ['ABONNEMENT SPORT'] });
  });
});

describe('reprise des anciennes règles', () => {
  it('chaque règle devient un marchand ; les conditions particulières, une exception ; les règles de base sont remplacées par l’annuaire', () => {
    const { db, compte, cle, tx } = base(HISTORIQUE);
    const regle = db.prepare('INSERT INTO main.rule (nom, priorite, actif, origine, conditions, actions) VALUES (?, ?, 1, ?, ?, ?)');
    const creche = cle('famille.garde');
    const salaire = cle('revenus.salaire');
    const cuir = cle('shopping.vetements');
    regle.run(null, 0, 'manual', JSON.stringify({ libelle: { op: 'contient', valeur: 'PETITS LOUPS' } }), JSON.stringify({ categoryId: creche }));
    regle.run(null, 1, 'correction', JSON.stringify({ libelle: { op: 'contient', valeur: 'ACME' }, sens: 'credit', montantMin: 100000 }), JSON.stringify({ categoryId: salaire }));
    regle.run('Grand Frais', -10, 'base', JSON.stringify({ libelle: { op: 'mot', valeur: 'GRAND FRAIS' } }), JSON.stringify({ categoryId: cle('alimentation.courses') }));
    regle.run(null, 0, 'manual', JSON.stringify({ libelle: { op: 'contient', valeur: 'NETFLIX' } }), JSON.stringify({ categoryId: cle('abonnements.streaming') }));
    const seul = Number(regle.run(null, 0, 'manual', JSON.stringify({ accountId: compte, montantMin: 8900, montantMax: 8900 }), JSON.stringify({ categoryId: cuir })).lastInsertRowid);
    db.prepare("UPDATE main.\"transaction\" SET category_id = ?, category_source = 'rule', rule_id = ? WHERE montant = -8900").run(cuir, seul);

    expect(convertirRegles(db)).toBe(3);
    categorize(db);
    expect(db.prepare('SELECT COUNT(*) FROM rule').pluck().get()).toBe(0);
    const carnet = listMarchands(db);
    expect(carnet.map((m) => [m.nom, m.origine, m.categorie_id, m.alias, m.exceptions.length])).toEqual([
      ['Acme Industries Sas', 'regle', null, ['ACME INDUSTRIES SAS'], 1],
      ['Eaje Les Petits Loups', 'regle', creche, ['EAJE LES PETITS LOUPS'], 0],
      ['Netflix', 'regle', cle('abonnements.streaming'), ['NETFLIX'], 0],
    ]);
    expect(carnet[0].exceptions[0]).toMatchObject({ sens: 'credit', montant_min: 100000, categorie_id: salaire });
    expect(tx('VIR SEPA ACME INDUSTRIES SAS')).toMatchObject({ category_id: salaire, category_source: 'marchand' });
    expect(tx('PRLV SEPA EAJE LES PETITS LOUPS 004512')).toMatchObject({ category_id: creche, category_source: 'marchand' });
    // Règle de base : l'enseigne n'est plus que proposée. Règle sans libellé : ses opérations restent classées, à la main.
    expect(tx('CARTE 02/09/26 GRAND FRAIS CB*9211').category_source).toBe('annuaire');
    expect(tx('CARTE 06/11/26 MGP*ATELIER DU CUIR 0402593 CB*9211')).toMatchObject({ category_id: cuir, category_source: 'manual' });
    // Une seconde fois : plus rien à reprendre.
    expect(convertirRegles(db)).toBe(0);
  });
});

describe('API du carnet et de la revue', () => {
  it('revue, validation, annulation, fiche et fusion', async () => {
    const { db, cle } = base(HISTORIQUE);
    const app = await buildApp(db, loadConfig({ ORIGIN: 'http://localhost:5173' }));
    const { cookies } = await connecter(db, app, 'Alex', 1);
    const get = async (url: string) => (await app.inject({ method: 'GET', url, cookies })).json();
    const post = (url: string, payload: unknown) => app.inject({ method: 'POST', url, cookies, payload: payload as object });

    expect((await get('/api/categorisation')).aValider).toEqual({ operations: 7, proposees: 3 });
    const v = await post('/api/revue', { decisions: [{ id: 'e:Grand Frais', categoryId: cle('alimentation.courses') }, { id: 'c:ATELIER DU CUIR', categoryId: cle('shopping.vetements') }] });
    expect(v.statusCode).toBe(200);
    expect(v.json()).toMatchObject({ marchand: 3, annulation: { operations: [] } });
    expect((await get('/api/revue')).progression).toMatchObject({ restantes: 4, montantRestant: 296820 });
    expect((await post('/api/revue', { decisions: [{ id: 'e:Grand Frais', categoryId: 1 }] })).statusCode).toBe(400);

    let carnet = await get('/api/marchands');
    expect(carnet.map((m: { nom: string }) => m.nom)).toEqual(['Atelier Du Cuir', 'Grand Frais']);
    const [cuir, gf] = carnet;
    const p = await app.inject({ method: 'PATCH', url: `/api/marchands/${cuir.id}`, cookies, payload: { nom: 'Atelier du cuir', a_chaque_fois: true } });
    expect(p.statusCode).toBe(200);
    expect((await get('/api/revue')).groupes.some((g: { id: string; type: string }) => g.type === 'operation')).toBe(true);
    expect((await post(`/api/marchands/${cuir.id}/fusion`, { vers: gf.id })).statusCode).toBe(200);
    carnet = await get('/api/marchands');
    expect(carnet).toMatchObject([{ nom: 'Grand Frais', operations: 3, alias: ['ATELIER DU CUIR', 'GRAND FRAIS', 'GRAND FRAIS LOZANNE'] }]);

    await post('/api/revue/annuler', { marchands: [gf.id] });
    expect(await get('/api/marchands')).toEqual([]);
    expect((await get('/api/annuaire')).find((e: { nom: string }) => e.nom === 'Grand Frais')).toMatchObject({ enseigne: true, category_id: cle('alimentation.courses') });
  });

  it('le carnet ne montre pas un marchand qui n’existe que sur le compte privé d’un autre membre', async () => {
    const { db, cle } = base(HISTORIQUE);
    const prive = createAccount(db, { numero: '00040000077', nom: 'Perso Sam', titulaires: ['Sam'] });
    db.prepare("UPDATE main.account SET visibilite = 'prive' WHERE id = ?").run(prive);
    commitImport(db, [{ name: 'sam.csv', content: csvBrut([{ ...ligne('2026-11-10', 'CARTE 09/11/26 BIJOUTERIE SECRETE CB*9211', -45000), num: '00040000077' }]) }]);
    createMarchand(db, { alias: ['BIJOUTERIE SECRETE'], categorie_id: cle('shopping.cadeaux') });
    createMarchand(db, { alias: ['EAJE LES PETITS LOUPS'], categorie_id: cle('famille.garde') });
    categorize(db);
    const app = await buildApp(db, loadConfig({ ORIGIN: 'http://localhost:5173' }));
    const alex = await connecter(db, app, 'Alex', 1);
    const sam = await connecter(db, app, 'Sam', 0);
    const noms = async (cookies: Record<string, string>) => ((await app.inject({ method: 'GET', url: '/api/marchands', cookies })).json() as { nom: string }[]).map((m) => m.nom);
    expect(await noms(alex.cookies)).toEqual(['Eaje Les Petits Loups']);
    expect(await noms(sam.cookies)).toEqual(['Bijouterie Secrete', 'Eaje Les Petits Loups']);
    const secret = db.prepare("SELECT id FROM marchand WHERE nom = 'Bijouterie Secrete'").pluck().get() as number;
    expect((await app.inject({ method: 'DELETE', url: `/api/marchands/${secret}`, cookies: alex.cookies })).statusCode).toBe(404);
    expect(JSON.stringify((await app.inject({ method: 'GET', url: '/api/revue', cookies: alex.cookies })).json())).not.toContain('SECRETE');
  });
});
