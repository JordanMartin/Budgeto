import { describe, expect, it } from 'vitest';
import { commitImport } from '../src/domain/importer.js';
import { listTransactions } from '../src/domain/queries.js';
import { categorize, createRule, ruleMatches, suggestPattern } from '../src/domain/rules.js';
import { maskForLlm, suggestWithLlm, unknownLabels } from '../src/domain/llm.js';
import { setSplits, SplitError } from '../src/domain/splits.js';
import { stats } from '../src/domain/stats.js';
import { budgetsForMonth, setBudget } from '../src/domain/budgets.js';
import { createAccount, createCard, csvBrut, memoryDb, type Line } from './helpers.js';

const PERSO = '00040000001';
const LIVRET = '00040000003';

const tx = (op: string, lib: string, amount: number, extra: Partial<Line> = {}): Line => ({ op, lib, amount, num: PERSO, compte: 'BoursoBank', solde: 0, ...extra });
const carte = (op: string, lib: string, amount: number, extra: Partial<Line> = {}): Line => ({
  op,
  lib: `${amount > 0 ? 'AVOIR' : 'CARTE'} ${op.slice(8, 10)}/${op.slice(5, 7)}/${op.slice(2, 4)} ${lib} CB*9211`,
  amount,
  num: '4810********9211',
  compte: 'ULTIM',
  ...extra,
});

function setup(lines: Line[]) {
  const db = memoryDb();
  const acc = createAccount(db, { numero: PERSO, nom: 'Compte perso', titulaires: ['Alex'] });
  createCard(db, acc, '4810********9211', 'immediate');
  commitImport(db, [{ name: 'perso.csv', content: csvBrut(lines) }]);
  const cat = (parent: string | null, nom: string) => {
    const p = parent ? (db.prepare('SELECT id FROM category WHERE parent_id IS NULL AND nom = ?').pluck().get(parent) as number | undefined) ?? Number(db.prepare('INSERT INTO category (nom) VALUES (?)').run(parent).lastInsertRowid) : null;
    const found = db.prepare('SELECT id FROM category WHERE nom = ? AND parent_id IS ?').pluck().get(nom, p) as number | undefined;
    return found ?? Number(db.prepare('INSERT INTO category (parent_id, nom) VALUES (?, ?)').run(p, nom).lastInsertRowid);
  };
  const of = (q: string) => db.prepare('SELECT * FROM "transaction" WHERE libelle_brut LIKE ?').get(`%${q}%`) as any;
  return { db, acc, cat, of };
}

describe('règles de catégorisation', () => {
  it('propose un motif sans la date, le numéro de carte ni les références', () => {
    expect(suggestPattern('CARTE 30/11/26 CARREFOUR MARKET CB*9211')).toBe('CARREFOUR MARKET');
    expect(suggestPattern('PRLV SEPA EDF CLIENTS PARTICULIERS 004512 ECH/051226')).toBe('PRLV SEPA EDF CLIENTS PARTICULIERS');
    expect(suggestPattern('AVOIR 05/11/26 VINTED CB*6565')).toBe('VINTED');
  });

  it('compare les libellés sans casse, accents ni espaces multiples', () => {
    const t = { libelle_brut: 'CARTE 02/07/26 BOULANGERIE  ÉTIENNE CB*9211', montant: -350, account_id: 1 };
    expect(ruleMatches({ libelle: { op: 'contient', valeur: 'boulangerie etienne' } }, t)).toBe(true);
    expect(ruleMatches({ libelle: { op: 'commence', valeur: 'boulangerie' } }, t)).toBe(false);
    expect(ruleMatches({ libelle: { op: 'contient', valeur: 'boulangerie' }, sens: 'credit' }, t)).toBe(false);
    expect(ruleMatches({ libelle: { op: 'contient', valeur: 'boulangerie' }, montantMax: 300 }, t)).toBe(false);
  });

  it('passe avant la catégorie d’import, respecte la priorité et ne touche pas une catégorie choisie à la main', () => {
    const { db, cat, of } = setup([
      carte('2026-07-02', 'CARREFOUR MARKET', -4500, { cat: 'Supermarché', parent: 'Alimentation' }),
      carte('2026-07-03', 'CARREFOUR CITY', -1200, { cat: 'Supermarché', parent: 'Alimentation' }),
      carte('2026-07-04', 'CARREFOUR ENERGIES', -6000, { cat: 'Supermarché', parent: 'Alimentation' }),
    ]);
    expect(of('CARREFOUR MARKET').category_source).toBe('import');
    const courses = cat('Alimentation', 'Courses');
    const carburant = cat('Transport', 'Carburant');
    createRule(db, { conditions: { libelle: { op: 'contient', valeur: 'carrefour' } }, actions: { categoryId: courses } });
    createRule(db, { priorite: 10, conditions: { libelle: { op: 'contient', valeur: 'carrefour energies' } }, actions: { categoryId: carburant } });
    db.prepare("UPDATE \"transaction\" SET category_id = NULL, category_source = 'manual' WHERE libelle_brut LIKE '%CITY%'").run();
    categorize(db);
    expect(of('CARREFOUR MARKET')).toMatchObject({ category_id: courses, category_source: 'rule' });
    expect(of('CARREFOUR ENERGIES')).toMatchObject({ category_id: carburant, category_source: 'rule' });
    expect(of('CARREFOUR CITY')).toMatchObject({ category_id: null, category_source: 'manual' });
  });

  it('applique les règles existantes aux transactions importées ensuite', () => {
    const { db, cat } = setup([]);
    const abonnements = cat(null, 'Abonnements');
    createRule(db, { conditions: { libelle: { op: 'commence', valeur: 'PRLV SEPA NETFLIX' } }, actions: { categoryId: abonnements } });
    commitImport(db, [{ name: 'b.csv', content: csvBrut([tx('2026-08-05', 'PRLV SEPA NETFLIX INTERNATIONAL', -1399)]) }]);
    expect(db.prepare('SELECT category_id FROM "transaction"').pluck().get()).toBe(abonnements);
  });
});

describe('catégorisation par LLM', () => {
  it('masque numéros et références avant l’envoi', () => {
    expect(maskForLlm('CARTE 30/11/26 SNCF CB*9211')).toBe('CARTE 30/11/26 SNCF CB*XXXX');
    expect(maskForLlm('VIR SEPA FR7630004000031234567890143 REF 123456789')).toBe('VIR SEPA IBAN REF ######');
  });

  it('n’envoie que les libellés inconnus, une seule fois, et marque le résultat à vérifier', async () => {
    const { db, cat, of } = setup([
      tx('2026-07-01', 'PRLV SEPA FREE MOBILE', -1999),
      tx('2026-08-01', 'PRLV SEPA FREE MOBILE', -1999),
      tx('2026-07-10', 'VIR M DUPONT', -5000),
      carte('2026-07-02', 'BOULANGERIE', -350, { cat: 'Boulangerie', parent: 'Alimentation' }),
    ]);
    const tel = cat('Abonnements', 'Téléphone');
    const prompts: string[] = [];
    const r = await suggestWithLlm(db, {
      model: 'test',
      classify: async (prompt) => {
        prompts.push(prompt);
        const lines = prompt.split('Libellés')[1].split('\n').filter((l) => /^\d+\t/.test(l));
        return lines.map((l) => ({ libelle: Number(l.split('\t')[0]), categorie: l.includes('FREE') ? tel : null }));
      },
    });
    expect(r).toMatchObject({ envoyes: 2, classes: 1, restants: 0 });
    expect(prompts[0]).not.toContain('BOULANGERIE');
    expect(prompts[0]).not.toContain('19,99');
    expect(of('FREE MOBILE')).toMatchObject({ category_id: tel, category_source: 'llm' });
    expect(of('DUPONT').category_id).toBeNull();
    // Déjà demandés : rien n'est renvoyé.
    expect(unknownLabels(db)).toHaveLength(0);
  });
});

describe('découpage', () => {
  it('refuse des parts dont la somme diffère du montant', () => {
    const { db, of } = setup([tx('2026-07-01', 'CHEQUE 123', -10000)]);
    expect(() => setSplits(db, of('CHEQUE').id, [{ montant: -6000, category_id: null }, { montant: -3000, category_id: null }])).toThrow(SplitError);
    expect(() => setSplits(db, of('CHEQUE').id, [{ montant: -10000, category_id: null }])).toThrow(SplitError);
  });

  it('compte chaque part dans sa catégorie (filtres, totaux, statistiques)', () => {
    const { db, cat, of } = setup([carte('2026-07-02', 'AMAZON', -10000), carte('2026-07-05', 'FNAC', -2000)]);
    const livres = cat('Loisirs', 'Livres');
    const maison = cat(null, 'Maison');
    const amazon = of('AMAZON').id;
    db.prepare('UPDATE "transaction" SET category_id = ?, category_source = ? WHERE libelle_brut LIKE ?').run(livres, 'manual', '%FNAC%');
    setSplits(db, amazon, [{ montant: -3000, category_id: livres }, { montant: -7000, category_id: maison }]);

    const r = listTransactions(db, { categories: [livres] });
    expect(r.total).toBe(2);
    expect(r.totaux.somme).toBe(-5000);
    expect((r.rows as any[]).find((t) => t.id === amazon).nb_parts).toBe(2);

    const s = stats(db, { from: '2026-07', to: '2026-07' });
    expect(s.depenses.map((c) => [c.nom, c.total])).toEqual([
      ['Maison', 7000],
      ['Loisirs', 5000],
    ]);
    setSplits(db, amazon, []);
    expect(listTransactions(db, { categories: [livres] }).total).toBe(1);
  });

  it('la recherche ne compte que les opérations qui correspondent', () => {
    const { db } = setup([carte('2026-07-02', 'AMAZON', -10000), carte('2026-07-05', 'FNAC', -2000)]);
    expect(stats(db, { from: '2026-07', to: '2026-07' }).total.depenses).toBe(12000);
    expect(stats(db, { from: '2026-07', to: '2026-07', q: 'amaz' }).total.depenses).toBe(10000);
    expect(stats(db, { from: '2026-07', to: '2026-07', q: 'introuvable' }).total.depenses).toBe(0);
  });
});

describe('statistiques et budgets', () => {
  const lines: Line[] = [
    tx('2026-07-01', 'VIR SALAIRE ACME', 300000),
    carte('2026-07-02', 'CARREFOUR', -12000, { cat: 'Supermarché', parent: 'Alimentation' }),
    carte('2026-07-20', 'CARREFOUR', 2000, { cat: 'Supermarché', parent: 'Alimentation' }),
    carte('2026-08-03', 'CARREFOUR', -30000, { cat: 'Supermarché', parent: 'Alimentation' }),
    tx('2026-07-15', 'VIR VERS LIVRET A', -50000),
    { op: '2026-07-15', lib: 'VIR DEPUIS COMPTE', amount: 50000, num: LIVRET, compte: 'LIVRET A', solde: 50000 },
  ];
  function withLivret() {
    const db = memoryDb();
    const acc = createAccount(db, { numero: PERSO, nom: 'Compte perso' });
    createAccount(db, { numero: LIVRET, nom: 'Livret A', groupe: 'epargne', type: 'livret' });
    createCard(db, acc, '4810********9211', 'immediate');
    commitImport(db, [{ name: 'p.csv', content: csvBrut(lines) }]);
    return db;
  }

  it('calcule dépenses (avoirs déduits), revenus et épargne du mois, sans les transferts', () => {
    const s = stats(withLivret(), { from: '2026-07', to: '2026-08' });
    expect(s.totaux).toEqual([
      { mois: '2026-07', depenses: 10000, revenus: 300000, epargne: 50000 },
      { mois: '2026-08', depenses: 30000, revenus: 0, epargne: 0 },
    ]);
    expect(s.depenses[0]).toMatchObject({ nom: 'Alimentation', total: 40000, mois: [10000, 30000] });
  });

  it('détaille un mois par jour et filtre par catégorie (sous-catégories comprises)', () => {
    const db = withLivret();
    const s = stats(db, { from: '2026-07-01', to: '2026-07-31' });
    expect(s.pas).toBe('jour');
    expect(s.mois).toHaveLength(31);
    expect(s.totaux[1]).toMatchObject({ mois: '2026-07-02', depenses: 12000 });
    expect(s.totaux[19]).toMatchObject({ mois: '2026-07-20', depenses: -2000 });
    const alim = db.prepare("SELECT id FROM category WHERE nom = 'Alimentation'").pluck().get() as number;
    const f = stats(db, { from: '2026-07', to: '2026-08', categories: [alim] });
    expect(f.pas).toBe('mois');
    expect(f.total).toMatchObject({ depenses: 40000, revenus: 0 });
    expect(f.depenses.map((c) => [c.nom, c.parent, c.total])).toEqual([['Supermarché', 'Alimentation', 40000]]);
  });

  it('suit un budget historisé et la dépense du mois, sous-catégories comprises', () => {
    const db = withLivret();
    const alim = db.prepare("SELECT id FROM category WHERE nom = 'Alimentation'").pluck().get() as number;
    setBudget(db, alim, '2026-07', 25000);
    setBudget(db, alim, '2026-08', 28000);
    const juillet = budgetsForMonth(db, '2026-07');
    expect(juillet.lignes[0]).toMatchObject({ nom: 'Alimentation', budget: 25000, depense: 10000, reste: 15000 });
    const aout = budgetsForMonth(db, '2026-08');
    expect(aout.lignes[0]).toMatchObject({ budget: 28000, depense: 30000, reste: -2000, moyenne3: Math.round(10000 / 3) });
    setBudget(db, alim, '2026-09', 0);
    expect(budgetsForMonth(db, '2026-09').lignes).toHaveLength(0);
    // Redéfinir juillet remplace les lignes suivantes.
    setBudget(db, alim, '2026-07', 20000);
    expect(budgetsForMonth(db, '2026-09').lignes[0]).toMatchObject({ budget: 20000 });
  });
});

describe('migration 005', () => {
  it('garde comme choisies à la main les catégories du MVP qui diffèrent de celle du fichier, puis oublie la banque (013)', async () => {
    const Database = (await import('better-sqlite3')).default;
    const { readFileSync, readdirSync } = await import('node:fs');
    const { migrate } = await import('../src/db.js');
    const dir = new URL('../migrations/', import.meta.url);
    const db = new Database(':memory:');
    db.exec('CREATE TABLE schema_migration (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
    for (const f of readdirSync(dir).filter((f) => f < '005').sort()) {
      db.exec(readFileSync(new URL(f, dir), 'utf8'));
      db.prepare("INSERT INTO schema_migration VALUES (?, datetime('now'))").run(f);
    }
    db.exec(`INSERT INTO account (id, nature, nom) VALUES (1, 'imported', 'Perso');
      INSERT INTO category (id, parent_id, nom) VALUES (1, NULL, 'Alimentation'), (2, 1, 'Courses'), (3, NULL, 'Loisirs');
      INSERT INTO "transaction" (id, account_id, date_op, date_budget, montant, libelle_brut, categorie_bourso, categorie_parente_bourso, category_id, empreinte) VALUES
        (1, 1, '2026-07-01', '2026-07-01', -100, 'A', 'Courses', 'Alimentation', 2, 'a'),
        (2, 1, '2026-07-01', '2026-07-01', -100, 'B', 'Courses', 'Alimentation', 3, 'b'),
        (3, 1, '2026-07-01', '2026-07-01', -100, 'C', NULL, NULL, 3, 'c'),
        (4, 1, '2026-07-01', '2026-07-01', -100, 'D', 'Courses', 'Alimentation', NULL, 'd'),
        (5, 1, '2026-07-01', '2026-07-01', -100, 'E', NULL, NULL, NULL, 'e');`);
    migrate(db);
    expect(db.prepare('SELECT category_source FROM "transaction" ORDER BY id').pluck().all()).toEqual(['import', 'manual', 'manual', 'manual', null]);
    // La catégorie du fichier devient une catégorie de l'application ; les colonnes de la banque disparaissent.
    expect(db.prepare('SELECT categorie_import_id FROM "transaction" ORDER BY id').pluck().all()).toEqual([2, 2, null, 2, null]);
    const cols = (db.prepare('PRAGMA table_info("transaction")').all() as { name: string }[]).map((c) => c.name);
    expect(cols.filter((c) => c.includes('bourso'))).toEqual([]);
    categorize(db);
    expect(db.prepare('SELECT category_id FROM "transaction" ORDER BY id').pluck().all()).toEqual([2, 3, 3, null, null]);
  });
});
