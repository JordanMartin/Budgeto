import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { installerCategoriesParDefaut } from '../src/domain/categories-defaut.js';
import { commitImport } from '../src/domain/importer.js';
import { installerReglesDeBase, reinstallerReglesDeBase, REGLES_BASE } from '../src/domain/regles-base.js';
import { categorize, createRule, listRules, ruleMatches } from '../src/domain/rules.js';
import { affecterMotifs, classerReste, groupesATrier, ignorerMotifs } from '../src/domain/tri.js';
import { connecter, createAccount, csvBrut, memoryDb } from './helpers.js';

const NUM = '00012345678';
const NUM2 = '00087654321';
const ligne = (op: string, lib: string, amount: number, num = NUM) => ({ op, lib, amount, num, compte: 'Banque', solde: 0, cat: '', parent: '' });

function base() {
  const db = memoryDb();
  installerCategoriesParDefaut(db);
  const a1 = createAccount(db, { numero: NUM, nom: 'Courant' });
  const a2 = createAccount(db, { numero: NUM2, nom: 'Joint' });
  commitImport(db, [
    {
      name: 'courant.csv',
      content: csvBrut([
        ligne('2026-11-02', 'CARTE 02/11/26 GRAND FRAIS CB*6565', -4210),
        ligne('2026-11-09', 'CARTE 09/11/26 GRAND FRAIS CB*6565', -3890),
        ligne('2026-11-16', 'CARTE 16/11/26 GRAND FRAIS CB*9211', -5120),
        ligne('2026-11-03', 'CARTE 03/11/26 GASTALDI ORSOLANI', -2500),
        ligne('2026-11-05', 'VIR VIREMENT PAPA', 5000),
        ligne('2026-11-06', 'PRLV SEPA EDF CLIENTS PARTICULIERS', -9000),
        ligne('2026-11-07', '*FRAIS PRLV IMP EDF CLIENTS PARTICUL', -2000),
      ]),
    },
    {
      name: 'joint.csv',
      content: csvBrut([
        ligne('2026-11-04', 'CARTE 04/11/26 GRAND FRAIS CB*1111', -6000, NUM2),
        ligne('2026-11-07', 'VIR SEPA LOYER', -80000, NUM2),
        ligne('2026-11-08', 'VIR SEPA LOYER', -2000, NUM2),
      ]),
    },
  ]);
  const cle = (k: string) => db.prepare('SELECT category_id FROM category_cle WHERE cle = ?').pluck().get(k) as number;
  const cat = (lib: string) => db.prepare('SELECT category_id FROM "transaction" WHERE libelle_brut = ? ORDER BY id').pluck().all(lib) as (number | null)[];
  return { db, cle, cat, a1, a2 };
}

describe('tri des opérations sans catégorie', () => {
  it('regroupe par motif, pas par libellé exact', () => {
    const { db } = base();
    const { groupes, progression } = groupesATrier(db);
    const gf = groupes.find((g) => g.motif === 'GRAND FRAIS')!;
    expect(gf).toMatchObject({ nb: 4, total: -19220, min: 3890, max: 6000, variantes: 4, sens: 'debit' });
    expect(gf.comptes).toHaveLength(2);
    // Par enjeu (montant) par défaut ; par nombre d'opérations sur demande.
    expect(groupes[0].motif).toBe('VIR SEPA LOYER');
    expect(groupesATrier(db, { ordre: 'nombre' }).groupes[0].motif).toBe('GRAND FRAIS');
    expect(progression).toMatchObject({ total: 10, restantes: 10, ignorees: 0 });
  });

  it('filtre par sens, compte, montant et texte', () => {
    const { db, a2 } = base();
    expect(groupesATrier(db, { sens: 'credit' }).groupes.map((g) => g.motif)).toEqual(['VIR VIREMENT PAPA']);
    expect(groupesATrier(db, { accountId: a2 }).groupes.find((g) => g.motif === 'GRAND FRAIS')!.nb).toBe(1);
    const loyer = groupesATrier(db, { montantMin: 50000 }).groupes;
    expect(loyer).toHaveLength(1);
    expect(loyer[0]).toMatchObject({ motif: 'VIR SEPA LOYER', nb: 1 });
    expect(groupesATrier(db, { q: 'gastaldi' }).groupes.map((g) => g.motif)).toEqual(['GASTALDI ORSOLANI']);
    const periode = groupesATrier(db, { from: '2026-11-07', to: '2026-11-09' });
    expect(periode.groupes).toHaveLength(3);
    expect(periode.groupes.map((g) => g.motif)).toEqual(expect.arrayContaining(['GRAND FRAIS', 'VIR SEPA LOYER']));
    expect(periode.filtre.nb).toBe(4);
  });

  it('classer tout le reste : les opérations filtrées reçoivent la catégorie, sans règle', () => {
    const { db, cle, cat } = base();
    const regles = db.prepare('SELECT COUNT(*) FROM rule').pluck().get();
    expect(classerReste(db, { sens: 'debit', montantMax: 3000 }, cle('shopping'))).toBe(3);
    categorize(db);
    expect(cat('CARTE 03/11/26 GASTALDI ORSOLANI')).toEqual([cle('shopping')]);
    expect(cat('VIR SEPA LOYER')).toEqual([null, cle('shopping')]);
    expect(db.prepare('SELECT COUNT(*) FROM rule').pluck().get()).toBe(regles);
    expect(() => classerReste(db, {}, 999999)).toThrow();
  });

  it('affecter crée une règle par motif, appliquée à tout l’historique', () => {
    const { db, cle, cat } = base();
    expect(affecterMotifs(db, [{ motif: 'GRAND FRAIS', categoryId: cle('alimentation.courses') }, { motif: 'GASTALDI ORSOLANI', categoryId: cle('alimentation.commerces') }])).toBe(2);
    categorize(db);
    expect(cat('CARTE 16/11/26 GRAND FRAIS CB*9211')).toEqual([cle('alimentation.courses')]);
    expect(cat('CARTE 04/11/26 GRAND FRAIS CB*1111')).toEqual([cle('alimentation.courses')]);
    expect(cat('CARTE 03/11/26 GASTALDI ORSOLANI')).toEqual([cle('alimentation.commerces')]);
    expect(groupesATrier(db).progression.restantes).toBe(5);
  });

  it('les filtres actifs peuvent restreindre la règle (compte, montant) et elle passe avant la règle générale', () => {
    const { db, cle, cat, a2 } = base();
    affecterMotifs(db, [{ motif: 'VIR SEPA LOYER', categoryId: cle('logement.charges') }]);
    affecterMotifs(db, [{ motif: 'VIR SEPA LOYER', categoryId: cle('logement.loyer') }], { accountId: a2, montantMin: 50000 });
    categorize(db);
    expect(cat('VIR SEPA LOYER')).toEqual([cle('logement.loyer'), cle('logement.charges')]);
  });

  it('ignorer retire un motif de la liste, et peut être annulé', () => {
    const { db } = base();
    ignorerMotifs(db, ['VIR VIREMENT PAPA'], true);
    const r = groupesATrier(db);
    expect(r.groupes.some((g) => g.motif === 'VIR VIREMENT PAPA')).toBe(false);
    expect(r.ignores).toEqual(['VIR VIREMENT PAPA']);
    expect(r.progression).toMatchObject({ restantes: 9, ignorees: 1 });
    ignorerMotifs(db, ['VIR VIREMENT PAPA'], false);
    expect(groupesATrier(db).ignores).toEqual([]);
  });

});

describe('API du tri et catégorie en masse', () => {
  it('affecte, ignore et catégorise une sélection d’opérations', async () => {
    const { db, cle, cat } = base();
    const app = await buildApp(db, loadConfig({ ORIGIN: 'http://localhost:5173' }));
    const alex = await connecter(db, app, 'Alex', 1);
    const get = await app.inject({ method: 'GET', url: '/api/categorisation/tri?sens=debit&min=40&max=10000', cookies: alex.cookies });
    expect(get.statusCode).toBe(200);
    expect(get.json().groupes.map((g: any) => g.motif)).toContain('GRAND FRAIS');
    const post = await app.inject({ method: 'POST', url: '/api/categorisation/tri', payload: { items: [{ motif: 'GRAND FRAIS', categoryId: cle('alimentation.courses') }] }, cookies: alex.cookies });
    expect(post.statusCode).toBe(200);
    expect(post.json().regles).toBe(1);
    expect(cat('CARTE 02/11/26 GRAND FRAIS CB*6565')).toEqual([cle('alimentation.courses')]);
    const bad = await app.inject({ method: 'POST', url: '/api/categorisation/tri', payload: { items: [{ motif: 'X', categoryId: 99999 }] }, cookies: alex.cookies });
    expect(bad.statusCode).toBe(400);
    const ign = await app.inject({ method: 'POST', url: '/api/categorisation/tri/ignorer', payload: { motifs: ['VIR VIREMENT PAPA'] }, cookies: alex.cookies });
    expect(ign.json().ignores).toEqual(['VIR VIREMENT PAPA']);

    const ids = db.prepare("SELECT id FROM \"transaction\" WHERE libelle_brut LIKE '%GASTALDI%' OR libelle_brut LIKE '%EDF%'").pluck().all() as number[];
    const bulk = await app.inject({ method: 'POST', url: '/api/transactions/categorie', payload: { ids, category_id: cle('shopping') }, cookies: alex.cookies });
    expect(bulk.statusCode).toBe(200);
    expect(cat('CARTE 03/11/26 GASTALDI ORSOLANI')).toEqual([cle('shopping')]);
    const auto = await app.inject({ method: 'POST', url: '/api/transactions/categorie', payload: { ids, category_id: 'auto' }, cookies: alex.cookies });
    expect(auto.statusCode).toBe(200);
    expect(cat('CARTE 03/11/26 GASTALDI ORSOLANI')).toEqual([null]);
    expect((await app.inject({ method: 'POST', url: '/api/transactions/categorie', payload: { ids: [999999], category_id: cle('shopping') }, cookies: alex.cookies })).statusCode).toBe(404);
  });
});

describe('règles de base', () => {
  const mot = (valeur: string, lib: string) => ruleMatches({ libelle: { op: 'mot', valeur } }, { libelle_brut: lib, montant: -100, account_id: 1 });

  it('« contient le mot » : mots entiers, variantes séparées par |', () => {
    expect(mot('EDF', 'PRLV SEPA EDF CLIENTS PARTICULIERS')).toBe(true);
    expect(mot('EDF', 'VIR CREDFIN')).toBe(false);
    expect(mot('AUCHAN', 'CARTE 05/06/26 AUCHAN.FR')).toBe(true);
    expect(mot('ESSO', 'CARTE 02/03/26 ESSONNE TRAITEUR')).toBe(false);
    expect(mot('AMAZON | AMZN', 'CARTE 01/02/26 AMZN MKTP FR')).toBe(true);
    expect(mot('grand frais', 'CARTE 20/10/26 GRAND FRAIS')).toBe(true);
    expect(mot('PAIE', 'PAIEMENT CB')).toBe(false);
    expect(ruleMatches({ libelle: { op: 'contient', valeur: 'FRAIS | XYZ' } }, { libelle_brut: 'GRAND FRAIS', montant: -1, account_id: 1 })).toBe(true);
  });

  it('sont installées une fois, catégorisent les commerçants courants et passent après les règles de l’utilisateur', () => {
    const { db, cle, cat } = base();
    const n = installerReglesDeBase(db);
    expect(n).toBe(REGLES_BASE.length);
    expect(installerReglesDeBase(db)).toBe(0);
    // Une règle ajoutée à la liste plus tard arrive au démarrage suivant ; une règle supprimée ne revient pas.
    db.prepare("UPDATE setting SET value = ? WHERE key = 'regles_base_proposees'").run(JSON.stringify(REGLES_BASE.map(([nom]) => nom).filter((x) => x !== 'Lidl')));
    db.exec("DELETE FROM rule WHERE nom = 'Lidl'");
    db.exec("DELETE FROM rule WHERE nom = 'Aldi'");
    expect(installerReglesDeBase(db)).toBe(1);
    expect(db.prepare("SELECT COUNT(*) FROM rule WHERE nom IN ('Lidl', 'Aldi')").pluck().get()).toBe(1);
    expect(listRules(db).every((r) => r.origine === 'base' && r.priorite < 0)).toBe(true);
    categorize(db);
    expect(cat('CARTE 02/11/26 GRAND FRAIS CB*6565')).toEqual([cle('alimentation.courses')]);
    expect(cat('PRLV SEPA EDF CLIENTS PARTICULIERS')).toEqual([cle('logement.energie')]);
    expect(cat('VIR VIREMENT PAPA')).toEqual([null]);
    // Frais d'un prélèvement rejeté : frais bancaires, pas électricité.
    expect(cat('*FRAIS PRLV IMP EDF CLIENTS PARTICUL')).toEqual([cle('banque.frais')]);
    expect(cat('CARTE 03/11/26 GASTALDI ORSOLANI')).toEqual([null]);
    // Une règle de l'utilisateur, plus récente, l'emporte.
    createRule(db, { conditions: { libelle: { op: 'contient', valeur: 'GRAND FRAIS' } }, actions: { categoryId: cle('alimentation.commerces') } });
    categorize(db);
    expect(cat('CARTE 02/11/26 GRAND FRAIS CB*6565')).toEqual([cle('alimentation.commerces')]);
    // Supprimées : pas réinstallées.
    db.exec("DELETE FROM rule WHERE origine = 'base' AND nom IN ('EDF', 'Lidl')");
    expect(installerReglesDeBase(db)).toBe(0);
    expect(reinstallerReglesDeBase(db)).toBe(3);
    expect(reinstallerReglesDeBase(db)).toBe(0);
  });

  it('visent toutes une catégorie par défaut existante', () => {
    const db = memoryDb();
    installerCategoriesParDefaut(db);
    const cles = new Set(db.prepare('SELECT cle FROM category_cle').pluck().all() as string[]);
    expect(REGLES_BASE.filter(([, c]) => !cles.has(c)).map(([n]) => n)).toEqual([]);
  });
});
