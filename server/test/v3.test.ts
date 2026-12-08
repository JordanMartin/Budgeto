import { describe, expect, it } from 'vitest';
import { migrate } from '../src/db.js';
import { supprimerVuesEspace } from '../src/schema-espaces.js';
import { commitImport } from '../src/domain/importer.js';
import { anomalies, listTransactions } from '../src/domain/queries.js';
import {
  createRecurring, deleteRecurring, detectRecurring, dueMonths, expectedDate, ignoreDetected, matchRecurring, medianDay, recurringOverview, splitAmount,
  updateRecurring, validateRecurring,
} from '../src/domain/recurring.js';
import { budgetsForMonth, setBudget } from '../src/domain/budgets.js';
import { stats } from '../src/domain/stats.js';
import { createAccount, createCard, csvBrut, memoryDb, type Line } from './helpers.js';

const PERSO = '00040000001';
const tx = (op: string, lib: string, amount: number): Line => ({ op, lib, amount, num: PERSO, compte: 'BoursoBank', solde: 0 });
const carte = (op: string, lib: string, amount: number): Line => ({
  op,
  lib: `CARTE ${op.slice(8, 10)}/${op.slice(5, 7)}/${op.slice(2, 4)} ${lib} CB*9211`,
  amount,
  num: '4810********9211',
  compte: 'ULTIM',
});

/** Mars à novembre 2026 : EDF le 5, Netflix le 12, box le 20 (absente en octobre), assurance trimestrielle, courses chaque semaine. */
function lignes(): Line[] {
  const out: Line[] = [];
  for (let m = 3; m <= 11; m++) {
    const mm = String(m).padStart(2, '0');
    // Le prélèvement EDF de juillet glisse au 1er août (week-end) : il reste l'échéance de juillet.
    out.push(tx(m === 7 ? '2026-07-04' : `2026-${mm}-05`, `PRLV SEPA EDF CLIENTS PARTICULIERS ${100000 + m}`, m === 11 ? -9500 : -8000));
    out.push(carte(`2026-${mm}-12`, 'NETFLIX.COM', -1399));
    if (m !== 10) out.push(tx(`2026-${mm}-20`, `PRLV SEPA FREE TELECOM FREEBOX ${200 + m}`, -3999));
    // Assurance : le 15 à 100 € jusqu'en juillet, puis le 5 à 200 € (nouveau contrat).
    out.push(tx(m <= 7 ? `2026-${mm}-15` : `2026-${mm}-0${m === 9 ? 7 : 5}`, 'PRLV SEPA ASSURANCES MUTUELLES LE CONSERVATEUR', m <= 7 ? -10000 : -20000));
    // Cotisation au même montant chaque mois, mais à date variable.
    out.push(tx(`2026-${mm}-${String([3, 17, 9, 26, 12, 21, 5, 28, 14][m - 3]).padStart(2, '0')}`, 'VIR SEPA CLUB DE SPORT COTISATION', -3500));
    for (const d of [2, 9, 16, 23]) out.push(carte(`2026-${mm}-${String(d).padStart(2, '0')}`, 'CARREFOUR MARKET', -4000 - d * 10 - m));
  }
  for (const m of ['03', '06', '09']) out.push(tx(`2026-${m}-15`, 'PRLV SEPA MAIF ASSURANCE HABITATION', -12000));
  // Virement mensuel vers le livret : transfert interne, jamais une charge.
  out.push(tx('2026-11-28', 'VIR SEPA FIN DE MOIS', -100));
  return out;
}

function setup() {
  const db = memoryDb();
  const acc = createAccount(db, { numero: PERSO, nom: 'Compte perso', titulaires: ['Alex'] });
  createCard(db, acc, '4810********9211', 'immediate');
  commitImport(db, [{ name: 'perso.csv', content: csvBrut(lignes()) }]);
  return { db, acc };
}

describe('outils des charges fixes', () => {
  it('calcule le jour médian en tenant compte du passage de mois', () => {
    expect(medianDay([5, 5, 6, 4])).toBe(5);
    expect(medianDay([30, 31, 1, 2, 31])).toBe(31);
  });

  it('ramène la date prévue au dernier jour des mois courts', () => {
    expect(expectedDate('2026-02', 31)).toBe('2026-02-28');
    expect(expectedDate('2026-04', 15)).toBe('2026-04-15');
  });

  it('liste les échéances selon la périodicité', () => {
    expect(dueMonths({ periodicite: 'trimestriel', mois_fin: null }, '2026-03', '2026-05', '2026-12')).toEqual(['2026-06', '2026-09', '2026-12']);
    expect(dueMonths({ periodicite: 'mensuel', mois_fin: '2026-05' }, '2026-03', '2026-01', '2026-12')).toEqual(['2026-03', '2026-04', '2026-05']);
  });

  it('répartit un montant au centime près', () => {
    expect(splitAmount(1001, { Alex: 50, Sam: 50 }).reduce((s, p) => s + p.montant, 0)).toBe(1001);
    expect(splitAmount(10000, { Alex: 70, Sam: 30 })).toEqual([
      { personne: 'Alex', montant: 7000 },
      { personne: 'Sam', montant: 3000 },
    ]);
    expect(splitAmount(500, null)).toEqual([{ personne: null, montant: 500 }]);
  });

  it('refuse une répartition qui ne fait pas 100 %', () => {
    const base = { nom: 'EDF', libelle_valeur: 'EDF', account_id: 1 };
    expect(validateRecurring({ ...base, repartition: { Alex: 70, Sam: 20 } })).toMatch(/90 %/);
    expect(validateRecurring({ ...base, repartition: { Alex: 70, Sam: 30 } })).toBeNull();
    expect(validateRecurring({ nom: 'EDF', account_id: 1 })).toMatch(/Motif/);
    expect(validateRecurring({ nom: 'Mutuelle', account_id: null })).toMatch(/externe/);
    expect(validateRecurring({ nom: 'Mutuelle', account_id: null, montant_attendu: 4500 })).toBeNull();
    expect(validateRecurring({ ...base, jour: 32 })).toMatch(/jour/);
  });
});

describe('schéma', () => {
  it('ajoute les colonnes de recurring absentes d’une ancienne base', () => {
    const db = memoryDb();
    supprimerVuesEspace(db);
    db.exec('ALTER TABLE main.recurring DROP COLUMN repartition; ALTER TABLE main.recurring DROP COLUMN tolerance');
    migrate(db);
    const id = createRecurring(db, { nom: 'EDF', libelle_valeur: 'EDF', tolerance: 300, repartition: { Alex: 100 } });
    expect(db.prepare('SELECT tolerance, repartition FROM recurring WHERE id = ?').get(id)).toEqual({ tolerance: 300, repartition: '{"Alex":100}' });
  });
});

describe('détection des charges fixes', () => {
  it('propose les prélèvements et abonnements réguliers, pas les courses', () => {
    const { db } = setup();
    const found = detectRecurring(db);
    const by = (motif: string) => found.find((d) => d.motif.includes(motif));
    expect(by('EDF')).toMatchObject({ periodicite: 'mensuel', jour: 5, montant: 8000, motif: 'PRLV SEPA EDF CLIENTS PARTICULIERS' });
    expect(by('NETFLIX')).toMatchObject({ periodicite: 'mensuel', jour: 12, montant: 1399 });
    expect(by('MAIF')).toMatchObject({ periodicite: 'trimestriel', jour: 15, montant: 12000 });
    expect(by('FREEBOX')).toBeDefined();
    expect(by('MUTUELLES')).toMatchObject({ periodicite: 'mensuel', jour: 5, montant: 20000 });
    expect(by('CLUB DE SPORT')).toMatchObject({ periodicite: 'mensuel', montant: 3500 });
    expect(by('CARREFOUR')).toBeUndefined();
    expect(by('FIN DE MOIS')).toBeUndefined();
  });

  it("n'affiche plus une proposition écartée ni une charge déjà suivie", () => {
    const { db, acc } = setup();
    const netflix = detectRecurring(db).find((d) => d.motif.includes('NETFLIX'))!;
    ignoreDetected(db, netflix.cle);
    createRecurring(db, { nom: 'EDF', libelle_valeur: 'EDF CLIENTS', account_id: acc });
    const motifs = detectRecurring(db).map((d) => d.motif);
    expect(motifs.some((m) => m.includes('NETFLIX'))).toBe(false);
    expect(motifs.some((m) => m.includes('EDF'))).toBe(false);
    expect(motifs.some((m) => m.includes('MAIF'))).toBe(true);
  });
});

describe('rapprochement des charges fixes', () => {
  it('rattache les transactions et contrôle le montant de chaque échéance', () => {
    const { db, acc } = setup();
    const id = createRecurring(db, { account_id: acc, nom: 'Électricité', libelle_valeur: 'EDF CLIENTS', montant_attendu: 8000, tolerance: 500, jour: 5 });
    expect(db.prepare('SELECT COUNT(*) FROM "transaction" WHERE recurring_id = ?').pluck().get(id)).toBe(9);

    const nov = recurringOverview(db, '2026-11', '2026-11-30');
    const edf = nov.charges.find((c) => c.id === id)!;
    expect(edf.echeance).toMatchObject({ statut: 'montant_different', paye: 9500, ecart: 1500 });
    // L'échéance de juillet prend le prélèvement du 4/07, pas celui d'août.
    expect(edf.historique.find((e) => e.mois === '2026-07')).toMatchObject({ statut: 'payee', transaction: { date: '2026-07-04' } });
    expect(edf.historique.find((e) => e.mois === '2026-08')).toMatchObject({ statut: 'payee', transaction: { date: '2026-08-05' } });
    expect(edf.historique).toHaveLength(9); // depuis mars, première transaction

    // Filtre des transactions par charge.
    expect(listTransactions(db, { recurring: [id] }).total).toBe(9);
    // L'analyse isole la part des dépenses portée par les charges fixes.
    expect(stats(db, { from: '2026-11', to: '2026-11' }).total.fixes).toBe(9500);
  });

  it("signale une échéance absente, et distingue l'attente et les données pas encore importées", () => {
    const { db, acc } = setup();
    const id = createRecurring(db, { account_id: acc, nom: 'Box', libelle_valeur: 'FREEBOX', montant_attendu: 3999, jour: 20 });
    const at = (mois: string, ref: string) => recurringOverview(db, mois, ref).charges.find((c) => c.id === id)!.echeance?.statut;
    expect(at('2026-10', '2026-11-30')).toBe('absente');
    expect(at('2026-12', '2026-12-03')).toBe('a_venir');
    // Le 20 janvier, la dernière opération importée date du 28/11 : décembre n'est pas encore importé.
    expect(at('2026-12', '2027-01-20')).toBe('non_importee');

    const alerts = anomalies(db, '2026-11-30').filter((a) => a.kind.startsWith('charge_'));
    expect(alerts.map((a) => [a.kind, a.data.nom, a.data.mois])).toEqual([['charge_absente', 'Box', '2026-10']]);
  });

  it("alerte sur un montant changé, et plus sur une charge arrêtée", () => {
    const { db, acc } = setup();
    const id = createRecurring(db, { account_id: acc, nom: 'Électricité', libelle_valeur: 'EDF CLIENTS', montant_attendu: 8000 });
    const kinds = () => anomalies(db, '2026-11-30').filter((a) => a.kind.startsWith('charge_')).map((a) => a.kind);
    expect(kinds()).toEqual(['charge_montant']);
    updateRecurring(db, id, { actif: false });
    expect(kinds()).toEqual([]);
  });

  it("n'attend que les échéances d'une charge trimestrielle", () => {
    const { db, acc } = setup();
    const id = createRecurring(db, { account_id: acc, nom: 'Assurance habitation', libelle_valeur: 'MAIF', periodicite: 'trimestriel', montant_attendu: 12000 });
    const o = (mois: string) => recurringOverview(db, mois, '2026-11-30').charges.find((c) => c.id === id)!;
    expect(o('2026-10').echeance).toBeNull();
    expect(o('2026-09').echeance?.statut).toBe('payee');
    expect(o('2026-10').mensuel).toBe(4000);
    expect(o('2026-12').echeance?.statut).toBe('a_venir');
  });

  it('garde un rattachement manuel et libère les transactions à la suppression', () => {
    const { db, acc } = setup();
    const id = createRecurring(db, { account_id: acc, nom: 'Netflix', libelle_valeur: 'NETFLIX' });
    const one = db.prepare('SELECT id FROM "transaction" WHERE recurring_id = ? ORDER BY date_budget LIMIT 1').pluck().get(id) as number;
    db.prepare('UPDATE main."transaction" SET recurring_id = NULL, recurring_manuel = 1 WHERE id = ?').run(one);
    matchRecurring(db);
    expect(db.prepare('SELECT recurring_id FROM "transaction" WHERE id = ?').pluck().get(one)).toBeNull();
    deleteRecurring(db, id);
    expect(db.prepare('SELECT COUNT(*) FROM "transaction" WHERE recurring_id IS NOT NULL').pluck().get()).toBe(0);
  });

  it("compte une charge externe pour son montant attendu, sans rapprochement ni alerte", () => {
    const { db } = setup();
    const id = createRecurring(db, { nom: 'Mutuelle (compte de Sam)', account_id: null, libelle_valeur: 'EDF', montant_attendu: 4500, mois_debut: '2026-09', repartition: { Sam: 100 } });
    expect(db.prepare('SELECT COUNT(*) FROM "transaction" WHERE recurring_id = ?').pluck().get(id)).toBe(0);
    const o = recurringOverview(db, '2026-11', '2026-11-30');
    expect(o.charges.find((c) => c.id === id)!.echeance).toMatchObject({ statut: 'externe', transaction: null });
    expect(o.personnes.find((p) => p.personne === 'Sam')).toMatchObject({ mois: 4500, mensuel: 4500 });
    expect(anomalies(db, '2026-11-30').filter((a) => a.kind.startsWith('charge_'))).toEqual([]);
  });

  it('montre ce que chaque personne paie', () => {
    const { db, acc } = setup();
    createRecurring(db, { account_id: acc, nom: 'Électricité', libelle_valeur: 'EDF CLIENTS', montant_attendu: 8000, repartition: { Alex: 50, Sam: 50 } });
    createRecurring(db, { account_id: acc, nom: 'Netflix', libelle_valeur: 'NETFLIX', repartition: { Alex: 100 } });
    createRecurring(db, { account_id: acc, nom: 'Assurance', libelle_valeur: 'MAIF', periodicite: 'trimestriel', montant_attendu: 12000, repartition: { Alex: 70, Sam: 30 } });
    createRecurring(db, { account_id: acc, nom: 'Box', libelle_valeur: 'FREEBOX' });
    const o = recurringOverview(db, '2026-11', '2026-11-30');
    const p = Object.fromEntries(o.personnes.map((x) => [x.personne ?? 'non réparti', x]));
    // Novembre : EDF payé 95 €, Netflix 13,99 €, box 39,99 € ; pas d'échéance d'assurance.
    // La box, sans répartition, va au titulaire unique du compte (Alex).
    expect(p.Alex.mois).toBe(4750 + 1399 + 3999);
    expect(p.Sam.mois).toBe(4750);
    expect(p['non réparti']).toBeUndefined();
    // Moyenne mensuelle : EDF 80 € attendu, Netflix 13,99 €, assurance 40 €/mois, box 39,99 €.
    expect(p.Alex.mensuel).toBe(4000 + 1399 + 2800 + 3999);
    expect(p.Sam.mensuel).toBe(4000 + 1200);
    expect(o.total).toMatchObject({ attendu: 9500 + 1399 + 3999, paye: 9500 + 1399 + 3999, aVenir: 0, alertes: 1 });
  });
});

describe('écran Budget : enveloppes et charges fixes', () => {
  it("n'impute pas à une enveloppe les opérations d'une charge fixe active", () => {
    const { db, acc } = setup();
    const energie = Number(db.prepare("INSERT INTO main.category (nom) VALUES ('Énergie')").run().lastInsertRowid);
    const courses = Number(db.prepare("INSERT INTO main.category (nom) VALUES ('Courses')").run().lastInsertRowid);
    db.prepare(`UPDATE main."transaction" SET category_id = ? WHERE libelle_brut LIKE '%EDF%'`).run(energie);
    db.prepare(`UPDATE main."transaction" SET category_id = ? WHERE libelle_brut LIKE '%CARREFOUR%'`).run(courses);
    setBudget(db, energie, '2026-03', 10000);
    const ligne = (mois: string) => budgetsForMonth(db, mois).lignes.find((l) => l.categoryId === energie)!;
    expect(ligne('2026-11').depense).toBe(9500);

    const id = createRecurring(db, { account_id: acc, nom: 'Électricité', libelle_valeur: 'EDF CLIENTS', montant_attendu: 8000, jour: 5 });
    expect(ligne('2026-11')).toMatchObject({ depense: 0, moyenne3: 0 });
    // Ni dans l'enveloppe, ni dans les dépenses hors budget : la charge fixe la suit déjà.
    expect(budgetsForMonth(db, '2026-11').horsBudget.map((h) => h.nom)).not.toContain('Énergie');

    // Une charge arrêtée rend ses opérations aux enveloppes.
    updateRecurring(db, id, { actif: false });
    expect(ligne('2026-11').depense).toBe(9500);
  });
});
