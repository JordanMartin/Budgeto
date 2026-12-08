import { describe, expect, it } from 'vitest';
import { commitImport } from '../src/domain/importer.js';
import { setBudget } from '../src/domain/budgets.js';
import { dashboard, defaultMonth, monthProgress } from '../src/domain/dashboard.js';
import { accounts360 } from '../src/domain/queries.js';
import { stats } from '../src/domain/stats.js';
import { createInstrument, setCash, setPosition, setPrice } from '../src/domain/placements.js';
import { categoriesDesLignes, createAccount, createCard, csvBrut, memoryDb, type Line } from './helpers.js';

const PERSO = '00040000001';
const tx = (op: string, lib: string, amount: number, cat?: string, parent?: string, solde?: number): Line => ({
  op, lib, amount, cat, parent, num: PERSO, compte: 'BoursoBank', solde,
});

/** Septembre à novembre 2026 : salaire, loyer, courses, restaurants, et une box chaque mois. */
function lignes(): Line[] {
  const out: Line[] = [];
  let solde = 500000;
  for (const [mm, courses, resto] of [['09', 40000, 6000], ['10', 45000, 9000], ['11', 51240, 13800]] as const) {
    const push = (l: Line) => {
      solde += l.amount;
      out.push({ ...l, solde });
    };
    push(tx(`2026-${mm}-01`, 'VIR SEPA SALAIRE ACME', 300000, 'Salaires', 'Revenus'));
    push(tx(`2026-${mm}-04`, 'PRLV SEPA FONCIA GESTION', -96000, 'Loyer', 'Logement'));
    push(tx(`2026-${mm}-10`, 'CARREFOUR MARKET', -courses, 'Courses', 'Alimentation'));
    push(tx(`2026-${mm}-15`, 'LE COMPTOIR', -resto, 'Restaurants', 'Loisirs'));
    push(tx(`2026-${mm}-20`, `PRLV SEPA FREE TELECOM FREEBOX ${mm}`, -3999, 'Internet', 'Abonnements'));
  }
  return out;
}

function setup() {
  const db = memoryDb();
  const acc = createAccount(db, { numero: PERSO, nom: 'Compte perso', titulaires: ['Alex'] });
  createCard(db, acc, '4810********9211', 'immediate');
  categoriesDesLignes(db, lignes());
  commitImport(db, [{ name: 'perso.csv', content: csvBrut(lignes()) }]);
  const cat = (nom: string) => db.prepare('SELECT id FROM category WHERE nom = ?').pluck().get(nom) as number;
  return { db, acc, cat };
}

describe('mois affiché par défaut', () => {
  it('montre le mois précédent jusqu’au 5 inclus', () => {
    expect(defaultMonth('2026-12-03')).toBe('2026-11');
    expect(defaultMonth('2026-12-05')).toBe('2026-11');
    expect(defaultMonth('2026-12-06')).toBe('2026-12');
    expect(defaultMonth('2027-01-02')).toBe('2026-12');
  });

  it('mesure la part du mois écoulée', () => {
    expect(monthProgress('2026-11', '2026-11-15')).toBeCloseTo(0.5);
    expect(monthProgress('2026-10', '2026-11-15')).toBe(1);
    expect(monthProgress('2026-12', '2026-11-15')).toBe(0);
  });
});

describe('tableau de bord', () => {
  it('reprend les totaux des statistiques et la moyenne des 3 mois précédents', () => {
    const { db } = setup();
    const d = dashboard(db, undefined, '2026-12-03');
    expect(d.mois).toBe('2026-11');
    expect(d.moisParDefaut).toBe(true);
    expect(d.rythme).toBe(1);
    const s = stats(db, { from: '2026-11', to: '2026-11' });
    expect(d.totaux.depenses).toBe(s.total.depenses);
    expect(d.totaux.revenus).toBe(300000);
    expect(d.totaux.depenses).toBe(96000 + 51240 + 13800 + 3999);
    // Seuls septembre et octobre ont des données : la moyenne est sur 3 mois, comme dans Budgets.
    expect(d.totaux.depensesMoyenne3).toBe(Math.round((96000 * 2 + 40000 + 45000 + 6000 + 9000 + 3999 * 2) / 3));
    expect(d.derniereOperation).toBe('2026-11-20');
  });

  it('classe les catégories et regroupe le reste', () => {
    const { db } = setup();
    const d = dashboard(db, '2026-11', '2026-12-03');
    expect(d.moisParDefaut).toBe(false);
    expect(d.categories.map((c) => c.nom)).toEqual(['Logement', 'Alimentation', 'Loisirs', 'Abonnements']);
    expect(d.categories[1].moyenne3).toBe(Math.round((40000 + 45000) / 3));
  });

  it('reprend les enveloppes du budget et leurs dépassements', () => {
    const { db, cat } = setup();
    setBudget(db, cat('Alimentation'), '2026-09', 60000);
    setBudget(db, cat('Loisirs'), '2026-09', 12000);
    const d = dashboard(db, '2026-11', '2026-11-20');
    expect(d.budget.pots.enveloppes).toMatchObject({ prevu: 72000, depense: 51240 + 13800, depassement: 1800 });
    expect(d.aTraiter.depassees.map((l) => l.nom)).toEqual(['Loisirs']);
    expect(d.rythme).toBeCloseTo(20 / 30);
  });

  it('lit le patrimoine de la vue 360 et sa variation sur le mois', () => {
    const { db } = setup();
    const d = dashboard(db, '2026-11', '2026-12-03');
    expect(d.patrimoine.total).toBe(accounts360(db, '2026-12-03').total);
    expect(d.patrimoine.depuis).toBe('2026-10-31');
    expect(d.patrimoine.variation).toBe(300000 - 96000 - 51240 - 13800 - 3999);
  });

  it('valorise un compte de placement suivi par positions, aux cours de chaque date', () => {
    const { db } = setup();
    const before = dashboard(db, '2026-11', '2026-12-03').patrimoine;
    const pea = createAccount(db, { nom: 'PEA', nature: 'external', type: 'pea', groupe: 'placement' });
    // Un vieux relevé manuel ne compte plus dès qu'il y a une ligne.
    db.prepare("INSERT INTO main.balance_snapshot (account_id, date, montant, source) VALUES (?, '2026-10-01', 999999, 'manual')").run(pea);
    const cw8 = createInstrument(db, { nom: 'Amundi MSCI World', code: 'CW8', type: 'etf' });
    setPosition(db, { account_id: pea, instrument_id: cw8, quantite: 10, date: '2026-11-01' });
    setPrice(db, cw8, '2026-10-30', 500);
    setPrice(db, cw8, '2026-12-01', 520);
    setCash(db, pea, 10000, '2026-12-01');
    const d = dashboard(db, '2026-11', '2026-12-03').patrimoine;
    expect(d.total).toBe(before.total + 520000 + 10000);
    expect(d.groupes.find((g) => g.groupe === 'placement')!.total).toBe(530000);
    // Variation du PEA : 10 × (520 − 500), les liquidités n'étant pas historisées.
    expect(d.variation).toBe(before.variation! + 20000);
  });

  it('liste les opérations à vérifier et les dernières opérations', () => {
    const { db } = setup();
    expect(dashboard(db, '2026-11', '2026-12-03').aTraiter.aVerifier).toEqual({ total: 0, operations: [] });
    const id = db.prepare('SELECT id FROM "transaction" ORDER BY id LIMIT 1').pluck().get() as number;
    db.prepare('UPDATE main."transaction" SET a_verifier = 1 WHERE id = ?').run(id);
    const d = dashboard(db, '2026-11', '2026-12-03');
    expect(d.aTraiter.aVerifier.total).toBe(1);
    expect((d.aTraiter.aVerifier.operations[0] as { id: number }).id).toBe(id);
    expect(d.operations).toHaveLength(5);
    expect((d.operations[0] as { date_op: string }).date_op).toBe('2026-11-20');
  });
});
