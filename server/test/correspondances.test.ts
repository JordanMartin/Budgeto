import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { CATEGORIES_DEFAUT, CATEGORIES_PRO, installerCategoriesParDefaut } from '../src/domain/categories-defaut.js';
import { deleteCategory, mergeCategory } from '../src/domain/categories.js';
import { definirCorrespondance, dictionnaire, listerCorrespondances, resoudre, retablirCorrespondance } from '../src/domain/correspondances.js';
import { toRows } from '../src/domain/enablebanking.js';
import { commitImport, commitSources } from '../src/domain/importer.js';
import { mccDefaut } from '../src/domain/mcc.js';
import { QONTO_CATEGORIES } from '../src/domain/qonto.js';
import { categorize, createMarchand } from '../src/domain/marchands.js';
import { connecter, createAccount, csvBrut, memoryDb } from './helpers.js';

const NUM = '00012345678';
const ligne = (op: string, lib: string, amount: number, cat = '', parent = '') => ({ op, lib, amount, num: NUM, compte: 'Banque', solde: 0, cat, parent });

function base() {
  const db = memoryDb();
  installerCategoriesParDefaut(db);
  createAccount(db, { numero: NUM, nom: 'Courant' });
  commitImport(db, [{
    name: 'courant.csv',
    content: csvBrut([
      ligne('2026-11-02', 'CB LE PETIT BISTROT', -3850, 'Restaurants', 'Loisirs'),
      ligne('2026-11-03', 'CB CARREFOUR', -5000, 'Courses', 'Alimentation'),
      ligne('2026-11-04', 'VIR LIVRET A', -10000, 'Livrets', 'Épargne'),
      ligne('2026-11-05', 'CB SUMUP MARCHE', -1200, 'Autres', 'Divers'),
      ligne('2026-11-06', 'CB SUMUP BROCANTE', -800, 'Autres', 'Divers'),
    ]),
  }]);
  const cle = (k: string) => db.prepare('SELECT category_id FROM category_cle WHERE cle = ?').pluck().get(k) as number;
  const tx = (lib: string) => db.prepare('SELECT category_id, category_source, categorie_import_id, categorie_source, categorie_code FROM "transaction" WHERE libelle_brut = ?').get(lib) as any;
  return { db, cle, tx };
}

describe('catégories par défaut', () => {
  it('sont installées une seule fois, dans une base neuve, avec leurs clés', () => {
    const db = memoryDb();
    const attendu = CATEGORIES_DEFAUT.reduce((n, p) => n + 1 + (p.enfants?.length ?? 0), 0);
    expect(installerCategoriesParDefaut(db)).toBe(attendu);
    expect(db.prepare('SELECT COUNT(*) FROM category').pluck().get()).toBe(attendu);
    expect(db.prepare('SELECT COUNT(*) FROM category_cle').pluck().get()).toBe(attendu);
    const resto = db.prepare("SELECT c.nom, p.nom AS parent, c.icone FROM category_cle k JOIN category c ON c.id = k.category_id JOIN category p ON p.id = c.parent_id WHERE k.cle = 'loisirs.restaurants'").get();
    expect(resto).toEqual({ nom: 'Restaurants', parent: 'Loisirs et sorties', icone: 'utensils' });
    // Tout supprimé ensuite : pas de réinstallation.
    db.exec('DELETE FROM main.category_cle; DELETE FROM main.category');
    expect(installerCategoriesParDefaut(db)).toBe(0);
  });

  it('ne sont pas installées dans une base qui a déjà des données', () => {
    const db = memoryDb();
    db.prepare("INSERT INTO main.category (nom) VALUES ('Maison')").run();
    expect(installerCategoriesParDefaut(db)).toBe(0);
    expect(db.prepare('SELECT COUNT(*) FROM category').pluck().get()).toBe(1);
  });
});

describe('correspondances des catégories d’import', () => {
  it('traduit à l’import la catégorie de la banque, sans en créer, et garde le code brut', () => {
    const { db, cle, tx } = base();
    expect(tx('CB LE PETIT BISTROT')).toMatchObject({ category_id: cle('loisirs.restaurants'), category_source: 'import', categorie_source: 'bourso', categorie_code: 'Loisirs › Restaurants' });
    expect(tx('CB CARREFOUR').category_id).toBe(cle('alimentation.courses'));
    // L'épargne est un transfert, pas une catégorie : ignorée.
    expect(tx('VIR LIVRET A')).toMatchObject({ category_id: null, categorie_import_id: null });
    // Inconnu : à associer ; seul un mot du libellé propose encore une catégorie.
    expect(tx('CB SUMUP MARCHE').category_source).toBe('mot');
    const n = CATEGORIES_DEFAUT.reduce((s, p) => s + 1 + (p.enfants?.length ?? 0), 0);
    expect(db.prepare('SELECT COUNT(*) FROM category').pluck().get()).toBe(n);
  });

  it('liste les codes vus par source, ceux à associer d’abord, avec une suggestion', () => {
    const { db, cle } = base();
    const { sources, aAssocier } = listerCorrespondances(db);
    expect(aAssocier).toBe(1);
    expect(sources.map((s) => s.libelle)).toEqual(['BoursoBank']);
    const [first, ...rest] = sources[0].lignes;
    expect(first).toMatchObject({ code: 'Divers › Autres', etat: 'a_associer', operations: 2, choisie: false });
    expect(rest.find((l) => l.code === 'Loisirs › Restaurants')).toMatchObject({ etat: 'defaut', categoryId: cle('loisirs.restaurants') });
    expect(rest.find((l) => l.code === 'Épargne › Livrets')).toMatchObject({ etat: 'ignoree' });
    expect(first.suggestion).toBeNull();
  });

  it('applique un choix aux opérations déjà importées, puis le rétablit', () => {
    const { db, cle, tx } = base();
    const marche = cle('alimentation.commerces');
    definirCorrespondance(db, 'bourso', 'Divers › Autres', { categoryId: marche });
    categorize(db);
    expect(tx('CB SUMUP MARCHE').category_id).toBe(marche);
    expect(tx('CB SUMUP BROCANTE').category_id).toBe(marche);
    expect(resoudre(db, 'bourso', 'Divers › Autres')).toEqual({ categoryId: marche, etat: 'modifiee' });

    definirCorrespondance(db, 'bourso', 'Loisirs › Restaurants', { ignoree: true });
    categorize(db);
    expect(tx('CB LE PETIT BISTROT').category_source).toBe('mot');
    retablirCorrespondance(db, 'bourso', 'Loisirs › Restaurants');
    categorize(db);
    expect(tx('CB LE PETIT BISTROT').category_id).toBe(cle('loisirs.restaurants'));
  });

  it('« Créer la catégorie » crée une catégorie au nom du code', () => {
    const { db, tx } = base();
    const { categoryId } = definirCorrespondance(db, 'bourso', 'Divers › Autres', { creer: true });
    categorize(db);
    expect(db.prepare('SELECT nom, parent_id FROM category WHERE id = ?').get(categoryId)).toEqual({ nom: 'Autres', parent_id: null });
    expect(tx('CB SUMUP MARCHE').category_id).toBe(categoryId);
  });

  it('un marchand du carnet passe avant la correspondance', () => {
    const { db, cle, tx } = base();
    createMarchand(db, { alias: ['CB LE PETIT BISTROT'], categorie_id: cle('alimentation.cantine') });
    categorize(db);
    expect(tx('CB LE PETIT BISTROT')).toMatchObject({ category_id: cle('alimentation.cantine'), category_source: 'marchand' });
  });

  it('suit la catégorie renommée, fusionnée ou supprimée', () => {
    const { db, cle, tx } = base();
    const resto = cle('loisirs.restaurants');
    db.prepare("UPDATE main.category SET nom = 'Restos' WHERE id = ?").run(resto);
    expect(resoudre(db, 'bourso', 'Loisirs › Restaurants')).toEqual({ categoryId: resto, etat: 'defaut' });

    const bars = cle('loisirs.bars');
    mergeCategory(db, resto, bars);
    expect(resoudre(db, 'bourso', 'Loisirs › Restaurants').categoryId).toBe(bars);
    categorize(db);
    expect(tx('CB LE PETIT BISTROT').category_id).toBe(bars);

    // Supprimée : la catégorie parente de la clé prend le relais.
    deleteCategory(db, bars);
    expect(resoudre(db, 'bourso', 'Loisirs › Restaurants').categoryId).toBe(cle('loisirs'));

    // Un choix dont la catégorie est supprimée redevient « à associer ».
    const commerces = cle('alimentation.commerces');
    definirCorrespondance(db, 'bourso', 'Divers › Autres', { categoryId: commerces });
    deleteCategory(db, commerces);
    expect(resoudre(db, 'bourso', 'Divers › Autres')).toEqual({ categoryId: null, etat: 'a_associer' });
  });

  it('sans catégories par défaut, retrouve une catégorie du même nom', () => {
    const db = memoryDb();
    const p = Number(db.prepare("INSERT INTO main.category (nom) VALUES ('Vie quotidienne')").run().lastInsertRowid);
    const animaux = Number(db.prepare("INSERT INTO main.category (parent_id, nom) VALUES (?, 'Animaux')").run(p).lastInsertRowid);
    expect(resoudre(db, 'bourso', 'Vie quotidienne › Animaux')).toEqual({ categoryId: animaux, etat: 'nom' });
  });

  it('associe par défaut les codes Qonto et les codes commerçant', () => {
    const db = memoryDb();
    installerCategoriesParDefaut(db);
    const cle = (k: string) => db.prepare('SELECT category_id FROM category_cle WHERE cle = ?').pluck().get(k);
    expect(resoudre(db, 'qonto', 'restaurant_and_bar').categoryId).toBe(cle('loisirs.restaurants'));
    expect(resoudre(db, 'qonto', 'marketing').categoryId).toBe(cle('pro.marketing'));
    expect(resoudre(db, 'qonto', 'sales').categoryId).toBe(cle('revenus.chiffre-affaires'));
    expect(resoudre(db, 'mcc', '5411').categoryId).toBe(cle('alimentation.courses'));
    expect(resoudre(db, 'mcc', '6011').categoryId).toBe(cle('banque.especes'));
    expect(mccDefaut('5812')).toBe('loisirs.restaurants');
    expect(mccDefaut('0000')).toBeNull();
  });

  it('jeu professionnel : chaque code Qonto trouve sa catégorie pro', () => {
    const db = memoryDb();
    const attendu = CATEGORIES_PRO.reduce((n, p) => n + 1 + (p.enfants?.length ?? 0), 0);
    expect(installerCategoriesParDefaut(db, 'pro')).toBe(attendu);
    const cle = (k: string) => db.prepare('SELECT category_id FROM category_cle WHERE cle = ?').pluck().get(k);
    expect(cle('loisirs.restaurants')).toBeUndefined();
    expect(resoudre(db, 'qonto', 'restaurant_and_bar').categoryId).toBe(cle('deplacements.restaurants'));
    expect(resoudre(db, 'qonto', 'sales').categoryId).toBe(cle('ca.ventes'));
    expect(resoudre(db, 'qonto', 'tax').categoryId).toBe(cle('fiscal'));
    expect(resoudre(db, 'qonto', 'other_expense').categoryId).toBe(cle('autres'));
    for (const code of Object.keys(QONTO_CATEGORIES)) expect(resoudre(db, 'qonto', code).etat, code).toBe('defaut');
    // Sous-catégorie supprimée : la parente prend le relais.
    db.prepare('DELETE FROM main.category WHERE id = ?').run(cle('deplacements.restaurants'));
    expect(resoudre(db, 'qonto', 'restaurant_and_bar').categoryId).toBe(cle('deplacements'));
  });

  it('reprend le code commerçant d’une synchronisation Enable Banking', () => {
    const db = memoryDb();
    installerCategoriesParDefaut(db);
    const IBAN = 'FR7612345000010000000000001';
    createAccount(db, { numero: IBAN, iban: IBAN, nom: 'Courant' });
    const rows = toRows({ uid: 'u', numero: IBAN, nom: 'Courant', hash: 'h' } as any, [
      { entry_reference: 'r1', transaction_amount: { amount: '12.50', currency: 'EUR' }, credit_debit_indicator: 'DBIT', status: 'BOOK', booking_date: '2026-11-03', remittance_information: ['CB PHARMACIE DU CENTRE'], merchant_category_code: '5912' },
    ] as any);
    expect(rows[0]).toMatchObject({ categorie: '5912', sourceCategorie: 'mcc' });
    commitSources(db, [{ name: 'eb', banque: 'Banque', parsed: { rows, errors: [], format: 'enablebanking-api' } }]);
    const pharmacie = db.prepare("SELECT category_id FROM category_cle WHERE cle = 'sante.pharmacie'").pluck().get();
    expect(db.prepare('SELECT category_id FROM "transaction"').pluck().get()).toBe(pharmacie);
  });

  it('dictionnaire : la catégorie d’abord, puis la parente', () => {
    expect(dictionnaire('Loisirs › Restaurants')).toBe('loisirs.restaurants');
    expect(dictionnaire('Logement › Électricité')).toBe('logement.energie');
    expect(dictionnaire('Shopping › Multimédia')).toBe('shopping.high-tech');
    expect(dictionnaire('Revenus › Salaires')).toBe('revenus.salaire');
    expect(dictionnaire('Abonnements › Téléphone')).toBe('abonnements.mobile');
    expect(dictionnaire('Vie quotidienne › Zzz')).toBeNull();
    expect(dictionnaire('Santé › Zzz')).toBe('sante');
  });

  it('seuls les membres qui gèrent le foyer modifient les correspondances', async () => {
    const { db, cle } = base();
    const app = await buildApp(db, loadConfig({ ORIGIN: 'http://localhost:5173' }));
    const sam = await connecter(db, app, 'Sam', 0);
    const liste = (await app.inject({ method: 'GET', url: '/api/correspondances', cookies: sam.cookies })).json();
    expect(liste.aAssocier).toBe(1);
    const payload = { source: 'bourso', code: 'Divers › Autres', category_id: cle('alimentation.commerces') };
    expect((await app.inject({ method: 'PUT', url: '/api/correspondances', payload, cookies: sam.cookies })).statusCode).toBe(403);
    const alex = await connecter(db, app, 'Alex', 1);
    const r = await app.inject({ method: 'PUT', url: '/api/correspondances', payload, cookies: alex.cookies });
    expect(r.statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/correspondances', cookies: alex.cookies })).json().aAssocier).toBe(0);
    const d = await app.inject({ method: 'DELETE', url: `/api/correspondances?source=bourso&code=${encodeURIComponent('Divers › Autres')}`, cookies: alex.cookies });
    expect(d.statusCode).toBe(200);
    expect(resoudre(db, 'bourso', 'Divers › Autres').etat).toBe('a_associer');
  });
});
