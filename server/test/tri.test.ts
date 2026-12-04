import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { installerCategoriesParDefaut } from '../src/domain/categories-defaut.js';
import { commitImport } from '../src/domain/importer.js';
import { marchand } from '../src/domain/marchands.js';
import { categorize } from '../src/domain/rules.js';
import { affecterMotifs, groupesATrier, ignorerMotifs } from '../src/domain/tri.js';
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
  it('regroupe par motif, pas par libellé exact, et suggère le commerçant connu', () => {
    const { db, cle } = base();
    const { groupes, progression } = groupesATrier(db);
    const gf = groupes.find((g) => g.motif === 'GRAND FRAIS')!;
    expect(gf).toMatchObject({ nb: 4, total: -19220, min: 3890, max: 6000, variantes: 4, sens: 'debit' });
    expect(gf.comptes).toHaveLength(2);
    expect(gf.suggestion).toEqual({ categoryId: cle('alimentation.courses'), marchand: 'Grand Frais' });
    expect(groupes[0].motif).toBe('GRAND FRAIS');
    expect(groupes.find((g) => g.motif.includes('EDF'))!.suggestion?.categoryId).toBe(cle('logement.energie'));
    // Inconnu ou virement d'un proche : pas de suggestion.
    expect(groupes.find((g) => g.motif === 'GASTALDI ORSOLANI')!.suggestion).toBeNull();
    expect(groupes.find((g) => g.motif === 'VIR VIREMENT PAPA')!.suggestion).toBeNull();
    expect(progression).toMatchObject({ total: 9, restantes: 9, ignorees: 0 });
  });

  it('filtre par sens, compte, montant et texte', () => {
    const { db, a2 } = base();
    expect(groupesATrier(db, { sens: 'credit' }).groupes.map((g) => g.motif)).toEqual(['VIR VIREMENT PAPA']);
    expect(groupesATrier(db, { accountId: a2 }).groupes.find((g) => g.motif === 'GRAND FRAIS')!.nb).toBe(1);
    const loyer = groupesATrier(db, { montantMin: 50000 }).groupes;
    expect(loyer).toHaveLength(1);
    expect(loyer[0]).toMatchObject({ motif: 'VIR SEPA LOYER', nb: 1 });
    expect(groupesATrier(db, { q: 'gastaldi' }).groupes.map((g) => g.motif)).toEqual(['GASTALDI ORSOLANI']);
  });

  it('affecter crée une règle par motif, appliquée à tout l’historique', () => {
    const { db, cle, cat } = base();
    expect(affecterMotifs(db, [{ motif: 'GRAND FRAIS', categoryId: cle('alimentation.courses') }, { motif: 'GASTALDI ORSOLANI', categoryId: cle('alimentation.commerces') }])).toBe(2);
    categorize(db);
    expect(cat('CARTE 16/11/26 GRAND FRAIS CB*9211')).toEqual([cle('alimentation.courses')]);
    expect(cat('CARTE 04/11/26 GRAND FRAIS CB*1111')).toEqual([cle('alimentation.courses')]);
    expect(cat('CARTE 03/11/26 GASTALDI ORSOLANI')).toEqual([cle('alimentation.commerces')]);
    expect(groupesATrier(db).progression.restantes).toBe(4);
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
    expect(r.progression).toMatchObject({ restantes: 8, ignorees: 1 });
    ignorerMotifs(db, ['VIR VIREMENT PAPA'], false);
    expect(groupesATrier(db).ignores).toEqual([]);
  });

  it('reconnaît les commerçants courants sans confondre les prénoms', () => {
    expect(marchand('CARTE 05/06/26 AUCHAN.FR')?.cle).toBe('alimentation.courses');
    expect(marchand('AMAZON PAYMENTS')?.nom).toBe('Amazon');
    expect(marchand('PRLV SEPA MAIF NIORT CEDEX')?.cle).toBe('banque.assurances');
    expect(marchand('PRLV SEPA DIRECTION GENERALE DES FINANCES')?.cle).toBe('impots');
    expect(marchand('VIR SEPA PAUL MARTIN')).toBeNull();
    expect(marchand('VIR M JULES ACTION')).toBeNull();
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
