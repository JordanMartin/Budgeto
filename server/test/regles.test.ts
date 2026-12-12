import { describe, expect, it } from 'vitest';
import { importerLignes } from '../src/domain/importer.js';
import { cleLibelle } from '../src/domain/libelles.js';
import { apercuRegle, creerRegle, modifierRegle, normaliserConditions, precision, RegleError, regleDe, supprimerRegle, type Regle } from '../src/domain/regles.js';
import { classer, modifierTransactions } from '../src/domain/transactions.js';
import { categorie, ligne, memoryDb } from './helpers.js';

const cible = (libelle: string, montant = -1000, compte_id = 1) => ({ lib: libelle.toUpperCase(), cle: cleLibelle(libelle), montant, compte_id });
const regle = (id: number, conditions: Regle['conditions'], o: Partial<Regle> = {}): Regle => ({ id, conditions, sens: 'tous', compte_id: null, action: 'categorie', category_id: id, created_at: '', ...o });

describe('règles : conditions', () => {
  it('normalise les valeurs et refuse un groupe sans texte cherché', () => {
    expect(normaliserConditions([[{ op: 'contient', valeur: '  Café  crème ' }], []])).toEqual([[{ op: 'contient', valeur: 'CAFE CREME' }]]);
    expect(() => normaliserConditions([[{ op: 'ne_contient_pas', valeur: 'x' }]])).toThrow(RegleError);
    expect(() => normaliserConditions([])).toThrow(RegleError);
    expect(() => normaliserConditions([[{ op: 'autre', valeur: 'x' }]])).toThrow(RegleError);
  });

  it('et dans un groupe, ou entre les groupes ; sens et compte', () => {
    const r = regle(1, [[{ op: 'contient', valeur: 'VIR' }, { op: 'ne_contient_pas', valeur: 'SALAIRE' }], [{ op: 'commence', valeur: 'LIVRET' }]]);
    expect(precision(r, cible('VIR SEPA DUPONT'))).not.toBeNull();
    expect(precision(r, cible('VIR SEPA SALAIRE ACME'))).toBeNull();
    expect(precision(r, cible('LIVRET A VERSEMENT'))).not.toBeNull();
    expect(precision({ ...r, sens: 'credit' }, cible('VIR SEPA DUPONT', -500))).toBeNull();
    expect(precision({ ...r, sens: 'credit' }, cible('VIR SEPA DUPONT', 500))).not.toBeNull();
    expect(precision({ ...r, compte_id: 2 }, cible('VIR SEPA DUPONT'))).toBeNull();
  });

  it('« est exactement » vaut aussi pour le libellé épuré', () => {
    const r = regle(1, [[{ op: 'egal', valeur: 'CARREFOUR MARKET' }]]);
    expect(precision(r, cible('CARTE 30/11/26 CARREFOUR MARKET CB*9211'))).not.toBeNull();
    expect(precision(r, cible('CARTE 30/11/26 CARREFOUR MARKET LYON'))).toBeNull();
  });

  it('la règle la plus précise l’emporte, puis la plus ancienne', () => {
    const large = regle(1, [[{ op: 'contient', valeur: 'AMAZON' }]]);
    const precise = regle(2, [[{ op: 'contient', valeur: 'AMAZON PRIME' }]]);
    const exacte = regle(3, [[{ op: 'egal', valeur: 'AMAZON PRIME VIDEO' }]]);
    const double = regle(4, [[{ op: 'contient', valeur: 'AMAZON' }, { op: 'contient', valeur: 'VIDEO' }]]);
    expect(regleDe([large, precise], cible('AMAZON PRIME FR'))!.id).toBe(2);
    expect(regleDe([large, precise], cible('AMAZON MARKETPLACE'))!.id).toBe(1);
    expect(regleDe([large, precise, exacte, double], cible('AMAZON PRIME VIDEO'))!.id).toBe(3);
    expect(regleDe([large, precise, double], cible('AMAZON PRIME VIDEO'))!.id).toBe(4);
    expect(regleDe([large, regle(5, [[{ op: 'contient', valeur: 'AMAZON' }]])], cible('AMAZON'))!.id).toBe(1);
  });
});

describe('règles : application', () => {
  const base = () => {
    const db = memoryDb();
    importerLignes(db, {
      source: 'csv', nom: 'f.csv', format: 'csv', creerComptes: true,
      rows: [
        ligne({ dateOp: '2026-11-02', libelle: 'CARTE 01/11/26 CARREFOUR MARKET CB*9211', montant: -4250 }),
        ligne({ dateOp: '2026-11-09', libelle: 'CARTE 08/11/26 CARREFOUR MARKET CB*9211', montant: -3100 }),
        ligne({ dateOp: '2026-11-05', libelle: 'VIR SEPA LIVRET A', montant: -20000 }),
        ligne({ dateOp: '2026-11-20', libelle: 'VIR SEPA LIVRET A', montant: 5000 }),
        ligne({ dateOp: '2026-11-28', libelle: 'Relevé différé Carte 4810********6565', montant: -61200 }),
      ],
    });
    const etat = () => db.prepare('SELECT libelle_brut AS l, category_id AS c, ignoree AS i, origine AS o FROM "transaction" ORDER BY id').all() as { l: string; c: number | null; i: number; o: string | null }[];
    return { db, etat };
  };

  it('rien n’est classé ni ignoré d’office', () => {
    const { etat } = base();
    expect(etat().every((t) => t.c === null && t.i === 0 && t.o === null)).toBe(true);
  });

  it('une règle classe les opérations présentes et futures ; la supprimer les rend à classer', () => {
    const { db, etat } = base();
    const courses = categorie(db, 'alimentation.courses');
    const { id, modifiees } = creerRegle(db, { conditions: [[{ op: 'contient', valeur: 'carrefour market' }]], category_id: courses });
    expect(modifiees).toBe(2);
    expect(etat().filter((t) => t.c === courses).length).toBe(2);
    importerLignes(db, { source: 'csv', nom: 'g.csv', format: 'csv', rows: [ligne({ dateOp: '2026-12-01', libelle: 'CARTE 30/11/26 CARREFOUR MARKET CB*9211', montant: -1800 })] });
    expect(etat().filter((t) => t.c === courses && t.o === 'regle').length).toBe(3);
    expect(supprimerRegle(db, id).modifiees).toBe(3);
    expect(etat().every((t) => t.c === null)).toBe(true);
  });

  it('une règle « ignorer » neutralise un relevé de carte ; une règle à deux sens suit l’épargne', () => {
    const { db, etat } = base();
    creerRegle(db, { conditions: [[{ op: 'commence', valeur: 'relevé différé carte' }]], action: 'ignorer' });
    creerRegle(db, { conditions: [[{ op: 'contient', valeur: 'LIVRET A' }]], category_id: categorie(db, 'epargne.livrets') });
    const e = etat();
    expect(e[4]).toMatchObject({ i: 1, c: null, o: 'regle' });
    expect(e[2].c).toBe(categorie(db, 'epargne.livrets'));
    expect(e[3].c).toBe(categorie(db, 'epargne.livrets'));
  });

  it('un choix à la main n’est jamais écrasé ; « automatique » rend la main aux règles', () => {
    const { db, etat } = base();
    const [courses, resto] = [categorie(db, 'alimentation.courses'), categorie(db, 'loisirs.restaurants')];
    modifierTransactions(db, [1], { category_id: resto });
    creerRegle(db, { conditions: [[{ op: 'contient', valeur: 'CARREFOUR' }]], category_id: courses });
    expect(etat().slice(0, 2).map((t) => [t.c, t.o])).toEqual([[resto, 'manuel'], [courses, 'regle']]);
    modifierTransactions(db, [1], { auto: true });
    expect(etat()[0]).toMatchObject({ c: courses, o: 'regle' });
  });

  it('une opération ignorée par règle puis rétablie à la main reste à classer, et suit le choix fait pour son libellé', () => {
    const { db, etat } = base();
    creerRegle(db, { conditions: [[{ op: 'contient', valeur: 'LIVRET A' }]], action: 'ignorer' });
    modifierTransactions(db, [4], { ignoree: false });
    expect(etat()[3]).toMatchObject({ i: 0, c: null, o: 'manuel' });
    const cle = db.prepare('SELECT cle FROM "transaction" WHERE id = 4').pluck().get() as string;
    classer(db, { cles: [cle], category_id: categorie(db, 'epargne.livrets'), regle: true });
    expect(etat()[3]).toMatchObject({ i: 0, c: categorie(db, 'epargne.livrets'), o: 'manuel' });
    expect(etat()[2]).toMatchObject({ i: 0, c: categorie(db, 'epargne.livrets'), o: 'regle' });
  });

  it('modifier une règle la réapplique ; l’aperçu compte ce qu’elle prendrait', () => {
    const { db, etat } = base();
    const { id } = creerRegle(db, { conditions: [[{ op: 'contient', valeur: 'LIVRET A' }]], category_id: categorie(db, 'epargne.livrets') });
    modifierRegle(db, id, { conditions: [[{ op: 'contient', valeur: 'LIVRET A' }]], sens: 'debit', action: 'ignorer' });
    expect(etat().slice(2, 4).map((t) => [t.i, t.c])).toEqual([[1, null], [0, null]]);
    expect(apercuRegle(db, { conditions: [[{ op: 'contient', valeur: 'carrefour' }], [{ op: 'contient', valeur: 'livret' }]] })).toMatchObject({ nb: 4, total: -22350, manuelles: 0 });
  });

  it('une règle de mêmes conditions est remplacée, pas doublée', () => {
    const { db } = base();
    creerRegle(db, { conditions: [[{ op: 'contient', valeur: 'LIVRET A' }]], action: 'ignorer' });
    creerRegle(db, { conditions: [[{ op: 'contient', valeur: 'livret a' }]], category_id: categorie(db, 'epargne') });
    expect(db.prepare('SELECT action, category_id FROM regle').all()).toEqual([{ action: 'categorie', category_id: categorie(db, 'epargne') }]);
  });
});
