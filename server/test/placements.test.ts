import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { accounts360, anomalies } from '../src/domain/queries.js';
import {
  accountPositions, createInstrument, deleteInstrument, lastPrice, listInstruments, parseDecimal, placementsOverview, PlacementError, setCash, setPosition, setPrice, stopTracking,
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

describe('saisie des placements', () => {
  it('lit les décimales à la française', () => {
    expect(parseDecimal('1 234,5678')).toBe(1234.5678);
    expect(parseDecimal('0.00012')).toBe(0.00012);
    expect(parseDecimal('abc')).toBeNull();
  });

  it('normalise le titre et vérifie l’ISIN', () => {
    const { db, cw8 } = setup();
    expect(db.prepare('SELECT code, isin FROM instrument WHERE id = ?').get(cw8)).toEqual({ code: 'CW8', isin: 'LU1681043599' });
    expect(() => createInstrument(db, { nom: 'X', isin: 'FR12' })).toThrow(/ISIN/);
    expect(() => createInstrument(db, { nom: ' ' })).toThrow(/Nom/);
  });

  it('met à jour la quantité d’une ligne existante au lieu d’en créer une seconde', () => {
    const { db, pea, cw8 } = setup();
    const a = setPosition(db, { account_id: pea, instrument_id: cw8, quantite: '10', date: '2026-11-01' });
    const b = setPosition(db, { account_id: pea, instrument_id: cw8, quantite: '12,5', date: '2026-12-01' });
    expect(b).toBe(a);
    expect(db.prepare('SELECT quantite, date FROM position').all()).toEqual([{ quantite: 12.5, date: '2026-12-01' }]);
    expect(() => setPosition(db, { account_id: pea, instrument_id: cw8, quantite: '-1', date: '2026-12-01' })).toThrow(PlacementError);
    expect(() => deleteInstrument(db, cw8)).toThrow(/détenu/);
  });

  it('valorise au dernier cours saisi ; un cours du même jour remplace le précédent', () => {
    const { db, pea, cw8 } = setup();
    setPosition(db, { account_id: pea, instrument_id: cw8, quantite: 10, date: '2026-11-01' });
    expect(accountPositions(db, pea, REF)!.lignes[0]).toMatchObject({ cours: null, valeur: 0, ancien: true });
    setPrice(db, cw8, '2026-11-20', '500');
    setPrice(db, cw8, '2026-11-28', '512,34');
    setPrice(db, cw8, '2026-11-28', 515);
    expect(lastPrice(db, cw8)).toMatchObject({ cours: 515, date: '2026-11-28' });
    const p = accountPositions(db, pea, REF)!;
    expect(p.lignes[0].valeur).toBe(515000);
    expect(p.coursAu).toBe('2026-11-28');
    expect(p.ancien).toBe(false);
  });

  it('additionne les quantités d’un titre détenu sur plusieurs comptes', () => {
    const { db, pea, btc } = setup();
    const wallet = createAccount(db, { nom: 'Wallet', nature: 'external', type: 'crypto', groupe: 'placement' });
    setPosition(db, { account_id: pea, instrument_id: btc, quantite: '0,1', date: REF });
    setPosition(db, { account_id: wallet, instrument_id: btc, quantite: '0,2', date: REF });
    expect(listInstruments(db, REF).find((i) => i.id === btc)).toMatchObject({ quantite: 0.3, nbComptes: 2 });
    expect(listInstruments(db, REF).find((i) => i.id === btc)!.comptes.map((c) => c.nom)).toEqual(['PEA', 'Wallet']);
  });

  it('arrête le suivi par positions d’un compte sans toucher aux actifs ni à leurs cours', () => {
    const { db, pea, cw8 } = setup();
    db.prepare("INSERT INTO main.balance_snapshot (account_id, date, montant, source) VALUES (?, '2026-01-01', 999999, 'manual')").run(pea);
    setPosition(db, { account_id: pea, instrument_id: cw8, quantite: 10, date: '2026-11-01' });
    setPrice(db, cw8, '2026-12-01', 520);
    setCash(db, pea, 12345, '2026-12-01');
    expect(stopTracking(db, pea)).toBe(1);
    expect(placementsOverview(db, REF).comptes.find((c) => c.accountId === pea)).toMatchObject({ suivi: false, liquidites: 0, lignes: [] });
    expect(lastPrice(db, cw8)).toMatchObject({ cours: 520 });
    // Le compte revient à son relevé manuel.
    const item = accounts360(db, REF).groupes.flatMap((g) => g.comptes).find((c) => c.id === pea)!;
    expect(item).toMatchObject({ solde: 999999, manuel: true, positions: null });
  });
});

describe('vue 360 et anomalies', () => {
  it('remplace le relevé manuel par la valeur des positions et des liquidités', () => {
    const { db, pea, cw8, btc } = setup();
    db.prepare("INSERT INTO main.balance_snapshot (account_id, date, montant, source) VALUES (?, '2026-01-01', 999999, 'manual')").run(pea);
    setPosition(db, { account_id: pea, instrument_id: cw8, quantite: 10, date: '2026-11-01' });
    setPrice(db, cw8, '2026-12-01', 520);
    setCash(db, pea, 12345, '2026-12-01');
    const wallet = createAccount(db, { nom: 'Wallet crypto', nature: 'external', type: 'crypto', groupe: 'placement' });
    setPosition(db, { account_id: wallet, instrument_id: btc, quantite: '0,05', date: '2026-11-15' });
    setPrice(db, btc, '2026-12-02', '80000');

    const placements = accounts360(db, REF).groupes.find((g) => g.groupe === 'placement')!;
    const peaItem = placements.comptes.find((c) => c.id === pea)!;
    expect(peaItem.solde).toBe(520000 + 12345);
    expect(peaItem.date).toBe('2026-12-01');
    expect(peaItem.manuel).toBe(false);
    expect(peaItem.positions).toBe(1);
    expect(placements.total).toBe(520000 + 12345 + 400000);

    // Le compte suivi par positions n'a plus d'alerte de relevé ancien.
    expect(anomalies(db, REF).filter((a) => a.kind === 'releve_ancien')).toHaveLength(0);
    const ov = placementsOverview(db, REF);
    expect(ov.total).toBe(520000 + 12345 + 400000);
    expect(ov.comptes.every((c) => c.suivi)).toBe(true);
  });

  it('signale un titre détenu sans cours ou avec un cours de plus de 31 jours', () => {
    const { db, pea, cw8, btc } = setup();
    setPosition(db, { account_id: pea, instrument_id: cw8, quantite: 1, date: '2026-09-01' });
    setPrice(db, cw8, '2026-09-01', 500);
    setPosition(db, { account_id: pea, instrument_id: btc, quantite: 1, date: '2026-11-20' });
    expect(anomalies(db, REF).filter((x) => x.kind === 'cours_ancien').map((a) => a.data)).toEqual([
      expect.objectContaining({ instrumentId: cw8, cours: 500 }),
      expect.objectContaining({ instrumentId: btc, cours: null }),
    ]);
    setPrice(db, cw8, '2026-12-02', 510);
    setPrice(db, btc, '2026-12-02', 80000);
    expect(anomalies(db, REF).filter((x) => x.kind === 'cours_ancien')).toHaveLength(0);
    // Une ligne à quantité zéro ne réclame pas de cours.
    setPosition(db, { account_id: pea, instrument_id: btc, quantite: 0, date: REF });
    db.prepare('DELETE FROM main.price_quote WHERE instrument_id = ?').run(btc);
    expect(anomalies(db, REF).filter((x) => x.kind === 'cours_ancien')).toHaveLength(0);
  });
});

describe('API placements', () => {
  it('saisit un titre, une quantité avec son cours, des cours groupés, et renvoie 400 sur une saisie invalide', async () => {
    const db = memoryDb();
    db.prepare('INSERT INTO recovery_code (hash) VALUES (?)').run(createHash('sha256').update('abcd1234ef56').digest('hex'));
    const app = await buildApp(db, loadConfig({ ORIGIN: 'http://localhost:5173' }));
    const ok = await app.inject({ method: 'POST', url: '/api/auth/recovery', payload: { code: 'abcd1234ef56' } });
    const cookies = { bg_sid: ok.cookies.find((c) => c.name === 'bg_sid')!.value };
    const pea = createAccount(db, { nom: 'PEA', nature: 'external', type: 'pea', groupe: 'placement' });

    const id = (await app.inject({ method: 'POST', url: '/api/instruments', cookies, payload: { nom: 'Air Liquide', code: 'ai', type: 'action' } })).json().id;
    const p = await app.inject({ method: 'PUT', url: '/api/positions', cookies, payload: { account_id: pea, instrument_id: id, quantite: '3', date: '2026-11-01', cours: '170,5' } });
    expect(p.statusCode).toBe(200);
    const bad = await app.inject({ method: 'PUT', url: '/api/positions', cookies, payload: { account_id: pea, instrument_id: id, quantite: 'trois', date: '2026-11-02' } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error).toMatch(/Quantité/);
    const c = await app.inject({ method: 'POST', url: '/api/cours', cookies, payload: { date: '2026-12-01', cours: [{ instrument_id: id, cours: '180' }, { instrument_id: id + 99, cours: '' }] } });
    expect(c.json()).toEqual({ ok: true, nb: 1 });
    const r = (await app.inject({ method: 'GET', url: `/api/placements/${pea}`, cookies })).json();
    expect(r.total).toBe(54000);
    expect((await app.inject({ method: 'GET', url: `/api/instruments/${id}/cours`, cookies })).json()).toHaveLength(2);
  });
});
