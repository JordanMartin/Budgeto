import { describe, expect, it } from 'vitest';
import { commitImport } from '../src/domain/importer.js';
import { listTransactions } from '../src/domain/queries.js';
import { createAccount, csvBrut, memoryDb } from './helpers.js';

const NUM = '00040000001';

describe('catégorie parente sans ses sous-catégories', () => {
  it('ne garde que les opérations posées sur la parente elle-même', () => {
    const db = memoryDb();
    createAccount(db, { numero: NUM, nom: 'Courant' });
    commitImport(db, [
      {
        name: 'courant.csv',
        content: csvBrut([
          { op: '2026-11-10', lib: 'CB CINEMA', amount: -1000, num: NUM, compte: 'Banque', solde: 0 },
          { op: '2026-11-12', lib: 'CB RESTAURANT', amount: -4000, num: NUM, compte: 'Banque', solde: 0 },
        ]),
      },
    ]);
    const parent = Number(db.prepare("INSERT INTO main.category (nom) VALUES ('Sorties')").run().lastInsertRowid);
    const enfant = Number(db.prepare("INSERT INTO main.category (nom, parent_id) VALUES ('Restaurants', ?)").run(parent).lastInsertRowid);
    db.prepare("UPDATE main.\"transaction\" SET category_id = ?, category_source = 'manual' WHERE libelle_brut = 'CB CINEMA'").run(parent);
    db.prepare("UPDATE main.\"transaction\" SET category_id = ?, category_source = 'manual' WHERE libelle_brut = 'CB RESTAURANT'").run(enfant);

    expect(listTransactions(db, { categories: [parent] }).totaux.depenses).toBe(-5000);
    const seule = listTransactions(db, { categories: [parent], exact: true });
    expect(seule.total).toBe(1);
    expect(seule.totaux.depenses).toBe(-1000);
  });
});
