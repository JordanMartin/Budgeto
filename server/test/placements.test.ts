import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { accounts360, anomalies } from '../src/domain/queries.js';
import {
  accountPositions, computePosition, createInstrument, createMovement, deleteInstrument, deleteMovement, lastPrice, parseDecimal, placementsOverview,
  PlacementError, setCash, setPrice, updateMovement,
} from '../src/domain/placements.js';
import { createAccount, memoryDb } from './helpers.js';

const REF = '2026-12-03';

function setup() {
  const db = memoryDb();
  const pea = createAccount(db, { nom: 'PEA', nature: 'external', type: 'pea', groupe: 'placement' });
  const cw8 = createInstrument(db, { nom: 'Amundi MSCI World', code: 'cw8', isin: 'lu1681043599', type: 'etf' });
  const btc = createInstrument(db, { nom: 'Bitcoin', code: 'BTC', type: 'crypto' });
  return { db, pea, cw8, btc };
}

describe('PRU et quantité', () => {
  it('fait la moyenne pondérée des achats, frais compris, et garde le PRU après une vente', () => {
    const p = computePosition([
      { date: '2026-01-10', sens: 'achat', quantite: 10, montant: 400000, frais: 200 }, // 10 × 400 € + 2 € de frais
      { date: '2026-03-10', sens: 'achat', quantite: 5, montant: 230000, frais: 100 }, // 5 × 460 € + 1 €
      { date: '2026-06-10', sens: 'vente', quantite: 6, montant: 300000, frais: 150 }, // 6 × 500 € − 1,50 €
    ]);
    // Coût 6 303 € pour 15 titres : PRU 420,20 €. Vente de 6 : part du coût 2 521,20 €, reste 3 781,80 € pour 9 titres.
    expect(p.quantite).toBe(9);
    expect(p.cout).toBe(378180);
    expect(p.pru).toBeCloseTo(420.2, 6);
    expect(p.realise).toBe(300000 - 150 - 252120);
  });

  it('remet le coût à zéro quand la ligne est soldée et accepte les fractions de crypto', () => {
    const p = computePosition([
      { date: '2026-01-01', sens: 'achat', quantite: 0.1, montant: 400000, frais: 0 },
      { date: '2026-01-02', sens: 'achat', quantite: 0.2, montant: 800000, frais: 0 },
      { date: '2026-02-01', sens: 'vente', quantite: 0.3, montant: 1500000, frais: 0 },
    ]);
    expect(p.quantite).toBe(0);
    expect(p.cout).toBe(0);
    expect(p.pru).toBeNull();
    expect(p.realise).toBe(300000);
  });

  it('refuse une vente supérieure à la quantité détenue à sa date', () => {
    expect(() =>
      computePosition([
        { date: '2026-02-01', sens: 'vente', quantite: 1, montant: 100, frais: 0 },
        { date: '2026-03-01', sens: 'achat', quantite: 1, montant: 100, frais: 0 },
      ]),
    ).toThrow(PlacementError);
  });

  it('lit les décimales à la française', () => {
    expect(parseDecimal('1 234,5678')).toBe(1234.5678);
    expect(parseDecimal('0.00012')).toBe(0.00012);
    expect(parseDecimal('abc')).toBeNull();
  });
});

describe('saisie des placements', () => {
  it('normalise le titre et vérifie l’ISIN', () => {
    const { db, cw8 } = setup();
    expect(db.prepare('SELECT code, isin FROM instrument WHERE id = ?').get(cw8)).toEqual({ code: 'CW8', isin: 'LU1681043599' });
    expect(() => createInstrument(db, { nom: 'X', isin: 'FR12' })).toThrow(/ISIN/);
    expect(() => createInstrument(db, { nom: ' ' })).toThrow(/Nom/);
  });

  it('valorise au dernier cours saisi, ou au prix du dernier mouvement s’il est plus récent', () => {
    const { db, pea, cw8 } = setup();
    createMovement(db, { account_id: pea, instrument_id: cw8, date: '2026-01-10', sens: 'achat', quantite: '10', prix: '400', frais: 200 });
    expect(lastPrice(db, cw8)).toEqual({ cours: 400, date: '2026-01-10', source: 'mouvement' });
    setPrice(db, cw8, '2026-11-28', '512,34');
    expect(lastPrice(db, cw8)).toEqual({ cours: 512.34, date: '2026-11-28', source: 'manuel' });
    // Même jour : le cours saisi remplace le précédent.
    setPrice(db, cw8, '2026-11-28', 515);
    const p = accountPositions(db, pea, REF)!;
    expect(p.lignes).toHaveLength(1);
    expect(p.lignes[0].valeur).toBe(515000);
    expect(p.lignes[0].plusValue).toBe(515000 - 400200);
    expect(p.coursAu).toBe('2026-11-28');
    expect(p.ancien).toBe(false);
  });

  it('refuse une vente trop grande et ne garde rien', () => {
    const { db, pea, cw8 } = setup();
    createMovement(db, { account_id: pea, instrument_id: cw8, date: '2026-01-10', sens: 'achat', quantite: 2, prix: 400 });
    expect(() => createMovement(db, { account_id: pea, instrument_id: cw8, date: '2026-02-10', sens: 'vente', quantite: 3, prix: 400 })).toThrow(PlacementError);
    expect(db.prepare('SELECT COUNT(*) FROM position_movement').pluck().get()).toBe(1);
  });

  it('refuse de supprimer un achat dont dépend une vente, ou un titre qui a des mouvements', () => {
    const { db, pea, cw8 } = setup();
    const a = createMovement(db, { account_id: pea, instrument_id: cw8, date: '2026-01-10', sens: 'achat', quantite: 2, prix: 400 });
    createMovement(db, { account_id: pea, instrument_id: cw8, date: '2026-02-10', sens: 'vente', quantite: 1, prix: 450 });
    expect(() => deleteMovement(db, a)).toThrow(PlacementError);
    expect(() => updateMovement(db, a, { quantite: '0,5' })).toThrow(PlacementError);
    updateMovement(db, a, { quantite: 3 });
    expect(accountPositions(db, pea, REF)!.lignes[0].quantite).toBe(2);
    // Sans prix ni montant, la modification garde le montant d'origine.
    expect(db.prepare('SELECT montant FROM position_movement WHERE id = ?').pluck().get(a)).toBe(80000);
    expect(() => deleteInstrument(db, cw8)).toThrow(/mouvements/);
  });
});

describe('vue 360 et anomalies', () => {
  it('remplace le relevé manuel par la valeur des positions et des liquidités', () => {
    const { db, pea, cw8, btc } = setup();
    db.prepare("INSERT INTO balance_snapshot (account_id, date, montant, source) VALUES (?, '2026-01-01', 999999, 'manual')").run(pea);
    createMovement(db, { account_id: pea, instrument_id: cw8, date: '2026-11-01', sens: 'achat', quantite: 10, prix: 500 });
    setPrice(db, cw8, '2026-12-01', 520);
    setCash(db, pea, 12345, '2026-12-01');
    const wallet = createAccount(db, { nom: 'Wallet crypto', nature: 'external', type: 'crypto', groupe: 'placement' });
    createMovement(db, { account_id: wallet, instrument_id: btc, date: '2026-11-15', sens: 'achat', quantite: '0,05', prix: '80000' });

    const o = accounts360(db, REF);
    const placements = o.groupes.find((g) => g.groupe === 'placement')!;
    const peaItem = placements.comptes.find((c) => c.id === pea)!;
    expect(peaItem.solde).toBe(520000 + 12345);
    expect(peaItem.date).toBe('2026-12-01');
    expect(peaItem.manuel).toBe(false);
    expect(peaItem.positions).toEqual({ lignes: 1, plusValue: 20000, cout: 500000 });
    expect(placements.total).toBe(520000 + 12345 + 400000);

    // Le compte suivi par positions n'a plus d'alerte de relevé ancien.
    expect(anomalies(db, REF).filter((a) => a.kind === 'releve_ancien')).toHaveLength(0);
    const ov = placementsOverview(db, REF);
    expect(ov.total).toBe(520000 + 12345 + 400000);
    expect(ov.comptes.every((c) => c.suivi)).toBe(true);
  });

  it('signale un cours de plus de 31 jours sur un titre détenu', () => {
    const { db, pea, cw8, btc } = setup();
    createMovement(db, { account_id: pea, instrument_id: cw8, date: '2026-09-01', sens: 'achat', quantite: 1, prix: 500 });
    createMovement(db, { account_id: pea, instrument_id: btc, date: '2026-11-20', sens: 'achat', quantite: 1, prix: 1 });
    const a = anomalies(db, REF).filter((x) => x.kind === 'cours_ancien');
    expect(a).toHaveLength(1);
    expect(a[0].data).toMatchObject({ instrumentId: cw8, cours: 500 });
    setPrice(db, cw8, '2026-12-02', 510);
    expect(anomalies(db, REF).filter((x) => x.kind === 'cours_ancien')).toHaveLength(0);
  });
});

describe('API placements', () => {
  it('saisit un titre, un achat et des cours groupés, et renvoie 400 sur une saisie invalide', async () => {
    const db = memoryDb();
    db.prepare('INSERT INTO recovery_code (hash) VALUES (?)').run(createHash('sha256').update('abcd1234ef56').digest('hex'));
    const app = await buildApp(db, loadConfig({ ORIGIN: 'http://localhost:5173' }));
    const ok = await app.inject({ method: 'POST', url: '/api/auth/recovery', payload: { code: 'abcd1234ef56' } });
    const cookies = { bg_sid: ok.cookies.find((c) => c.name === 'bg_sid')!.value };
    const pea = createAccount(db, { nom: 'PEA', nature: 'external', type: 'pea', groupe: 'placement' });

    const t = await app.inject({ method: 'POST', url: '/api/instruments', cookies, payload: { nom: 'Air Liquide', code: 'ai', type: 'action' } });
    const id = t.json().id;
    const m = await app.inject({ method: 'POST', url: '/api/mouvements', cookies, payload: { account_id: pea, instrument_id: id, date: '2026-11-01', sens: 'achat', quantite: '3', prix: '170,5', frais: 99 } });
    expect(m.statusCode).toBe(200);
    const bad = await app.inject({ method: 'POST', url: '/api/mouvements', cookies, payload: { account_id: pea, instrument_id: id, date: '2026-11-02', sens: 'vente', quantite: '4', prix: '170' } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error).toMatch(/Vente/);
    const c = await app.inject({ method: 'POST', url: '/api/cours', cookies, payload: { date: '2026-12-01', cours: [{ instrument_id: id, cours: '180' }, { instrument_id: id + 99, cours: '' }] } });
    expect(c.json()).toEqual({ ok: true, nb: 1 });
    const p = (await app.inject({ method: 'GET', url: `/api/placements/${pea}`, cookies })).json();
    expect(p.total).toBe(54000);
    expect(p.lignes[0].cout).toBe(51150 + 99);
  });
});
