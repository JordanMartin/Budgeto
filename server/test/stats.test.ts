import { describe, expect, it } from 'vitest';
import { importerLignes } from '../src/domain/importer.js';
import { creerRegle } from '../src/domain/regles.js';
import { stats } from '../src/domain/stats.js';
import { classer, groupesAClasser, listerTransactions, modifierTransactions } from '../src/domain/transactions.js';
import { categorie, ligne, memoryDb } from './helpers.js';

function base() {
  const db = memoryDb();
  importerLignes(db, {
    source: 'csv', nom: 'f.csv', format: 'csv', creerComptes: true,
    rows: [
      ligne({ dateOp: '2026-10-28', libelle: 'VIR SEPA ACME SALAIRE', montant: 250000 }),
      ligne({ dateOp: '2026-11-02', libelle: 'CARTE 01/11/26 CARREFOUR MARKET CB*9211', montant: -4250 }),
      ligne({ dateOp: '2026-11-12', libelle: 'AVOIR 11/11/26 CARREFOUR MARKET CB*9211', montant: 1250 }),
      ligne({ dateOp: '2026-11-05', libelle: 'VIR SEPA LIVRET A', montant: -30000 }),
      ligne({ dateOp: '2026-11-20', libelle: 'VIR SEPA LIVRET A', montant: 10000 }),
      ligne({ dateOp: '2026-11-25', libelle: 'VIR SEPA COMPTE JOINT', montant: -50000 }),
      ligne({ dateOp: '2026-11-27', libelle: 'PRLV SEPA INCONNU', montant: -990 }),
      ligne({ dateOp: '2026-12-03', libelle: 'VIR SEPA LIVRET A', montant: 40000 }),
    ],
  });
  creerRegle(db, { conditions: [[{ op: 'contient', valeur: 'ACME' }]], category_id: categorie(db, 'revenus.salaire') });
  creerRegle(db, { conditions: [[{ op: 'contient', valeur: 'CARREFOUR MARKET' }]], category_id: categorie(db, 'alimentation.courses') });
  creerRegle(db, { conditions: [[{ op: 'contient', valeur: 'LIVRET A' }]], category_id: categorie(db, 'epargne.livrets') });
  creerRegle(db, { conditions: [[{ op: 'contient', valeur: 'COMPTE JOINT' }]], action: 'ignorer' });
  return db;
}

describe('statistiques', () => {
  it('un remboursement réduit la dépense de sa catégorie ; l’épargne est nette ; l’ignoré ne compte pas', () => {
    const s = stats(base(), { from: '2026-11', to: '2026-11' });
    expect(s.total).toEqual({ depenses: 3990, revenus: 0, epargne: 20000, reste: -23990 });
    expect(s.depenses.map((d) => [d.nom, d.total])).toEqual([['Alimentation', 3000], ['Sans catégorie', 990]]);
    expect(s.epargne.map((d) => [d.nom, d.total])).toEqual([['Épargne', 20000]]);
    expect(s.revenus).toEqual([]);
  });

  it('un retrait d’épargne n’est jamais un revenu : l’épargne devient négative', () => {
    const s = stats(base(), { from: '2026-12', to: '2026-12' });
    expect(s.total).toMatchObject({ revenus: 0, epargne: -40000, reste: 40000 });
  });

  it('par mois sur plusieurs mois, détail par sous-catégorie quand une catégorie est choisie', () => {
    const db = base();
    const s = stats(db, { from: '2026-10', to: '2026-12' });
    expect(s.pas).toBe('mois');
    expect(s.totaux.map((t) => [t.mois, t.revenus, t.depenses, t.epargne])).toEqual([['2026-10', 250000, 0, 0], ['2026-11', 0, 3990, 20000], ['2026-12', 0, 0, -40000]]);
    const d = stats(db, { from: '2026-10', to: '2026-12', categories: [categorie(db, 'alimentation')] });
    expect(d.depenses.map((x) => [x.nom, x.parent, x.total])).toEqual([['Courses', 'Alimentation', 3000]]);
    expect(d.total.revenus).toBe(0);
  });

  it('sans catégorie, une entrée est un revenu et une sortie une dépense, même le même jour', () => {
    const db = memoryDb();
    importerLignes(db, {
      source: 'csv', nom: 'f.csv', format: 'csv', creerComptes: true,
      rows: [ligne({ dateOp: '2026-11-05', libelle: 'VIR RECU INCONNU', montant: 12000 }), ligne({ dateOp: '2026-11-05', libelle: 'PRLV INCONNU', montant: -5000 })],
    });
    const s = stats(db, { from: '2026-11', to: '2026-11' });
    expect(s.total).toEqual({ depenses: 5000, revenus: 12000, epargne: 0, reste: 7000 });
    expect(s.revenus.map((d) => [d.nom, d.total])).toEqual([['Sans catégorie', 12000]]);
  });

  it('changer la famille d’une catégorie déplace ses opérations', () => {
    const db = base();
    db.prepare("UPDATE main.category SET famille = 'depense' WHERE id IN (?, ?)").run(categorie(db, 'epargne'), categorie(db, 'epargne.livrets'));
    expect(stats(db, { from: '2026-11', to: '2026-11' }).total).toMatchObject({ depenses: 23990, epargne: 0 });
  });
});

describe('à classer', () => {
  it('regroupe par libellé épuré, les plus gros volumes d’abord', () => {
    const db = base();
    db.prepare('DELETE FROM main.regle').run();
    modifierTransactions(db, [1, 2, 3, 4, 5, 6, 7, 8], { auto: true });
    const { groupes, nb } = groupesAClasser(db);
    expect(nb).toBe(8);
    expect(groupes.map((g) => [g.cle, g.nb, g.total, g.debits, g.credits])).toEqual([
      ['ACME SALAIRE', 1, 250000, 0, 1],
      ['LIVRET A', 3, 20000, 1, 2],
      ['COMPTE JOINT', 1, -50000, 1, 0],
      ['CARREFOUR MARKET', 2, -3000, 1, 1],
      ['INCONNU', 1, -990, 1, 0],
    ]);
  });

  it('classer un groupe avec règle, des lignes à la main, ou ignorer', () => {
    const db = base();
    expect(groupesAClasser(db).groupes.map((g) => g.cle)).toEqual(['INCONNU']);
    const r = classer(db, { cles: ['INCONNU'], category_id: categorie(db, 'abonnements'), regle: true });
    expect(r).toEqual({ operations: 1, regles: 1 });
    expect(groupesAClasser(db).nb).toBe(0);
    expect(classer(db, { ids: [7], ignorer: true })).toEqual({ operations: 1, regles: 0 });
    expect(db.prepare('SELECT ignoree, origine FROM "transaction" WHERE id = 7').get()).toEqual({ ignoree: 1, origine: 'manuel' });
    expect(() => classer(db, { cles: ['X'] })).toThrow();
  });

  it('liste : filtres, recherche et totaux hors opérations ignorées', () => {
    const db = base();
    const tout = listerTransactions(db, {});
    expect(tout).toMatchObject({ nb: 8, entrees: 301250, sorties: -35240, ignorees: 1 });
    expect(listerTransactions(db, { q: 'livret' }).nb).toBe(3);
    expect(listerTransactions(db, { q: '100%' }).nb).toBe(0);
    expect(listerTransactions(db, { etat: 'ignorees' }).nb).toBe(1);
    expect(listerTransactions(db, { categories: [categorie(db, 'epargne')], sens: 'credit' }).nb).toBe(2);
    expect(listerTransactions(db, { famille: 'depense', etat: 'comptees', du: '2026-11-01', au: '2026-11-30' }).nb).toBe(3);
  });
});
