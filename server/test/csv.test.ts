import { describe, expect, it } from 'vitest';
import { extractPurchaseDate, fingerprints, parseAmountFr, parseBalance, parseBoursoCsv, parseDate } from '../src/domain/csv.js';
import { csvBrut, csvLivret, type Line } from './helpers.js';

describe('montants', () => {
  it('lit le format français en centimes entiers', () => {
    expect(parseAmountFr('1 200,00')).toBe(120000);
    expect(parseAmountFr('-190')).toBe(-19000);
    expect(parseAmountFr('-29,9')).toBe(-2990);
    expect(parseAmountFr('1 329,80')).toBe(132980);
    expect(parseAmountFr('-1 329,80')).toBe(-132980);
    expect(parseAmountFr('0,05')).toBe(5);
  });
  it('refuse un montant illisible', () => {
    expect(() => parseAmountFr('12.5.3')).toThrow();
    expect(() => parseAmountFr('abc')).toThrow();
  });
  it('lit la colonne solde à point décimal', () => {
    expect(parseBalance('5236.99')).toBe(523699);
    expect(parseBalance('-12.5')).toBe(-1250);
    expect(parseBalance('1200')).toBe(120000);
    expect(parseBalance('')).toBeNull();
  });
});

describe('dates', () => {
  it('accepte les deux formats', () => {
    expect(parseDate('02/12/2026')).toBe('2026-12-02');
    expect(parseDate('2026-12-02')).toBe('2026-12-02');
    expect(() => parseDate('31/02/2026')).toThrow();
  });
  it("extrait la date d'achat d'une opération carte", () => {
    expect(extractPurchaseDate('CARTE 30/11/26 CARREFOUR MARKET CB*6565', '2026-12-01')).toBe('2026-11-30');
    expect(extractPurchaseDate('AVOIR 05/11/26 VINTED CB*6565', '2026-11-06')).toBe('2026-11-05');
    expect(extractPurchaseDate('CARTE 31/12/26 FNAC', '2027-01-02')).toBe('2026-12-31');
    expect(extractPurchaseDate('PRLV SEPA EDF', '2026-12-01')).toBeNull();
  });
});

const JOINT = '00040123456';
const lines: Line[] = [
  { op: '2026-12-01', lib: 'CARTE 30/11/26 CARREFOUR MARKET CB*6565', sugg: 'Carrefour Market', cat: 'Courses', parent: 'Alimentation', amount: -8423, num: '4810********6565', compte: 'BoursoBank (joint)' },
  { op: '2026-12-01', lib: 'Relevé différé Carte 4810********6565', cat: 'Prélèvements cartes débit différé', parent: 'Non catégorisé', amount: -132980, num: JOINT, compte: 'BoursoBank (joint)', solde: 232940 },
  { op: '2026-11-28', val: '2026-11-27', lib: 'VIR Virement depuis CCP BOURSORAMA P', cat: 'Non catégorisé', amount: 90000, num: JOINT, compte: 'BoursoBank (joint)', solde: 365920 },
  { op: '2026-07-06', lib: 'VIR SEPA ACHAT APPART', amount: -400000, num: JOINT, compte: 'BoursoBank (joint)', solde: 100000 },
  { op: '2026-07-06', lib: 'VIR SEPA ACHAT APPART', amount: -400000, num: JOINT, compte: 'BoursoBank (joint)', solde: 100000 },
];

describe('parseBoursoCsv', () => {
  it('lit un export brut (BOM, CRLF, lignes vides finales)', () => {
    const r = parseBoursoCsv(csvBrut(lines));
    expect(r.errors).toEqual([]);
    expect(r.format).toBe('brut');
    expect(r.rows).toHaveLength(5);
    const [card, settle, vir] = r.rows;
    expect(card.isCard).toBe(true);
    expect(card.last4).toBe('6565');
    expect(card.dateAchat).toBe('2026-11-30');
    expect(card.solde).toBeNull();
    expect(settle.isCard).toBe(false);
    expect(settle.montant).toBe(-132980);
    expect(settle.solde).toBe(232940);
    expect(settle.categorieParente).toBeNull();
    expect(vir.categorie).toBeNull();
    expect(vir.dateValeur).toBe('2026-11-27');
  });

  it("donne exactement les mêmes transactions qu'en variante livret (guillemets, ISO, LF)", () => {
    const a = parseBoursoCsv(csvBrut(lines));
    const b = parseBoursoCsv(csvLivret(lines));
    expect(b.format).toBe('livret');
    const strip = (rows: typeof a.rows) => rows.map(({ line, pointage, ...rest }) => rest);
    expect(strip(b.rows)).toEqual(strip(a.rows));
    expect(fingerprints(b.rows)).toEqual(fingerprints(a.rows));
  });

  it('garde les doublons légitimes distincts par rang d’occurrence', () => {
    const fp = fingerprints(parseBoursoCsv(csvBrut(lines)).rows);
    expect(new Set(fp).size).toBe(5);
    expect(fp[3]).not.toBe(fp[4]);
  });

  it('signale une ligne illisible sans bloquer les autres', () => {
    const csv = csvBrut(lines).replace('-8423'.replace(/(\d+)(\d\d)$/, '$1,$2'), '-84x23');
    const r = parseBoursoCsv(csv);
    expect(r.errors).toHaveLength(1);
    expect(r.rows).toHaveLength(4);
  });
});
