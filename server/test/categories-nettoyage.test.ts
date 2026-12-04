import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { bankCategory } from '../src/domain/csv.js';
import { commitImport } from '../src/domain/importer.js';
import { categorize, createRule } from '../src/domain/rules.js';
import { categoriesDesLignes, connecter, createAccount, csvBrut, memoryDb } from './helpers.js';

const NUM = '00040000001';
const noms = (db: ReturnType<typeof memoryDb>) => (db.prepare('SELECT nom FROM category ORDER BY nom').pluck().all() as string[]);
const cat = (db: ReturnType<typeof memoryDb>, nom: string, parent: number | null = null) =>
  Number(db.prepare('INSERT INTO category (nom, parent_id) VALUES (?, ?)').run(nom, parent).lastInsertRowid);
const catDe = (db: ReturnType<typeof memoryDb>, lib: string) => db.prepare('SELECT category_id, category_source FROM "transaction" WHERE libelle_brut = ?').get(lib) as { category_id: number | null; category_source: string | null };

describe('catégories techniques de la banque', () => {
  it('écarte les catégories du fonctionnement du compte', () => {
    expect(bankCategory('Prélèvements cartes débit différé', 'Non catégorisé')).toEqual({ categorie: null, categorieParente: null });
    expect(bankCategory('Crédit Carte', 'Non catégorisé')).toEqual({ categorie: null, categorieParente: null });
    expect(bankCategory('Virements reçus', 'Virements')).toEqual({ categorie: null, categorieParente: null });
    expect(bankCategory('Mouvements internes débiteurs', 'Mouvements internes')).toEqual({ categorie: null, categorieParente: null });
    expect(bankCategory('Loyer', 'Logement')).toEqual({ categorie: 'Loyer', categorieParente: 'Logement' });
    expect(bankCategory('Remboursements', 'Virements')).toEqual({ categorie: 'Remboursements', categorieParente: null });
  });

  it('ne garde pas ces catégories à l’import (et l’import ne crée plus de catégorie)', () => {
    const db = memoryDb();
    createAccount(db, { numero: NUM, nom: 'Courant' });
    commitImport(db, [{
      name: 'courant.csv',
      content: csvBrut([
        { op: '2026-11-01', lib: 'Relevé différé Carte 4810********6565', cat: 'Prélèvements cartes débit différé', parent: 'Non catégorisé', amount: -10000, num: NUM, compte: 'Banque', solde: 0 },
        { op: '2026-11-02', lib: 'VIR Virement depuis CCP', cat: 'Virements reçus', parent: 'Virements', amount: 90000, num: NUM, compte: 'Banque', solde: 0 },
        { op: '2026-11-05', lib: 'PRLV FONCIA', cat: 'Loyer', parent: 'Logement', amount: -96000, num: NUM, compte: 'Banque', solde: 0 },
      ]),
    }]);
    expect(noms(db)).toEqual([]);
    expect(db.prepare('SELECT categorie_code FROM "transaction" ORDER BY date_op').pluck().all()).toEqual([null, null, 'Logement › Loyer']);
  });
});

describe('supprimer et fusionner une catégorie', () => {
  function base() {
    const db = memoryDb();
    createAccount(db, { numero: NUM, nom: 'Courant' });
    categoriesDesLignes(db, [{ cat: 'Supermarché', parent: 'Courses' }]);
    commitImport(db, [{
      name: 'courant.csv',
      content: csvBrut([
        { op: '2026-11-10', lib: 'CB CARREFOUR', cat: 'Supermarché', parent: 'Courses', amount: -5000, num: NUM, compte: 'Banque', solde: 0 },
        { op: '2026-11-11', lib: 'CB MONOPRIX', amount: -3000, num: NUM, compte: 'Banque', solde: 0 },
        { op: '2026-11-12', lib: 'CB BOULANGERIE', amount: -500, num: NUM, compte: 'Banque', solde: 0 },
      ]),
    }]);
    return db;
  }

  it('fusionne : opérations, catégorie d’import, règles, enveloppes et sous-catégories passent sur la cible', async () => {
    const db = base();
    const courses = db.prepare("SELECT id FROM category WHERE nom = 'Courses'").pluck().get() as number;
    const supermarche = db.prepare("SELECT id FROM category WHERE nom = 'Supermarché'").pluck().get() as number;
    const alim = cat(db, 'Alimentation');
    const supermarche2 = cat(db, 'Supermarché', alim);
    createRule(db, { conditions: { libelle: { op: 'contient', valeur: 'MONOPRIX' } }, actions: { categoryId: courses } });
    db.prepare("UPDATE \"transaction\" SET category_id = ?, category_source = 'manual' WHERE libelle_brut = 'CB BOULANGERIE'").run(courses);
    db.prepare("INSERT INTO budget (category_id, personne_id, mois_debut, montant) VALUES (?, 0, '2026-01', 30000), (?, 0, '2026-01', 20000)").run(courses, alim);
    categorize(db);

    const app = await buildApp(db, loadConfig({ ORIGIN: 'http://localhost:5173' }));
    const { cookies } = await connecter(db, app, 'Alex', 1);
    const usage = (await app.inject({ method: 'GET', url: `/api/categories/${courses}/usage`, cookies })).json();
    expect(usage).toMatchObject({ operations: 2, regles: 1, enveloppes: 1, sousCategories: 1 });

    const r = await app.inject({ method: 'DELETE', url: `/api/categories/${courses}?vers=${alim}`, cookies });
    expect(r.statusCode).toBe(200);
    expect(noms(db)).toEqual(['Alimentation', 'Supermarché']);
    // La sous-catégorie du même nom est réunie avec celle de la cible.
    expect(db.prepare('SELECT COUNT(*) FROM category WHERE id = ?').pluck().get(supermarche)).toBe(0);
    expect(catDe(db, 'CB CARREFOUR')).toEqual({ category_id: supermarche2, category_source: 'import' });
    expect(catDe(db, 'CB MONOPRIX')).toMatchObject({ category_id: alim, category_source: 'rule' });
    expect(catDe(db, 'CB BOULANGERIE')).toEqual({ category_id: alim, category_source: 'manual' });
    expect(db.prepare('SELECT montant FROM budget WHERE category_id = ?').pluck().all(alim)).toEqual([50000]);
  });

  it('supprime : les opérations repartent en catégorie automatique, les règles qui la posaient disparaissent', async () => {
    const db = base();
    const autres = cat(db, 'Divers');
    createRule(db, { conditions: { libelle: { op: 'contient', valeur: 'MONOPRIX' } }, actions: { categoryId: autres } });
    db.prepare("UPDATE \"transaction\" SET category_id = ?, category_source = 'manual' WHERE libelle_brut = 'CB CARREFOUR'").run(autres);
    const supermarche = db.prepare("SELECT id FROM category WHERE nom = 'Supermarché'").pluck().get() as number;

    const app = await buildApp(db, loadConfig({ ORIGIN: 'http://localhost:5173' }));
    const { cookies } = await connecter(db, app, 'Alex', 1);
    const r = await app.inject({ method: 'DELETE', url: `/api/categories/${autres}`, cookies });
    expect(r.statusCode).toBe(200);
    expect(db.prepare('SELECT COUNT(*) FROM rule').pluck().get()).toBe(0);
    expect(catDe(db, 'CB MONOPRIX')).toEqual({ category_id: null, category_source: null });
    // Le choix à la main disparaît : la catégorie d'import reprend.
    expect(catDe(db, 'CB CARREFOUR')).toEqual({ category_id: supermarche, category_source: 'import' });

    const courses = db.prepare("SELECT id FROM category WHERE nom = 'Courses'").pluck().get() as number;
    const refus = await app.inject({ method: 'DELETE', url: `/api/categories/${courses}`, cookies });
    expect(refus.statusCode).toBe(400);
  });

  it('réserve la suppression aux membres qui gèrent le foyer', async () => {
    const db = base();
    const autres = cat(db, 'Divers');
    const app = await buildApp(db, loadConfig({ ORIGIN: 'http://localhost:5173' }));
    const { cookies } = await connecter(db, app, 'Sam', 0);
    const r = await app.inject({ method: 'DELETE', url: `/api/categories/${autres}`, cookies });
    expect(r.statusCode).toBe(403);
    const fusion = await app.inject({ method: 'DELETE', url: `/api/categories/${autres}?vers=${autres}`, cookies });
    expect(fusion.statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: `/api/categories/${autres}/usage`, cookies })).statusCode).toBe(403);
  });
});
