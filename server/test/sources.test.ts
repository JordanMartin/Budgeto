import { describe, expect, it } from 'vitest';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { openDb } from '../src/db.js';
import type { EbTransaction, Fetcher } from '../src/domain/enablebanking.js';
import { definirCleSecrets } from '../src/secrets.js';
import { appDeTest, connecter, csv, memoryDb } from './helpers.js';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const PEM = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const IBAN = 'FR7630004000031234567890143';

const tx = (ref: string, o: Partial<EbTransaction>): EbTransaction => ({
  entry_reference: ref, transaction_amount: { amount: '10.00', currency: 'EUR' }, credit_debit_indicator: 'DBIT', status: 'BOOK',
  booking_date: '2026-12-02', value_date: '2026-12-02', remittance_information: ['X'], ...o,
});
const COURANT = [
  tx('r1', { transaction_amount: { amount: '2500.00', currency: 'EUR' }, credit_debit_indicator: 'CRDT', booking_date: '2026-12-01', remittance_information: ['VIR SEPA ACME SAS SALAIRE NOV'] }),
  tx('r2', { transaction_amount: { amount: '42.50', currency: 'EUR' }, remittance_information: ['CB CARREFOUR MARKET 30/11'], merchant_category_code: '5411' }),
  tx('r3', { transaction_amount: { amount: '320.15', currency: 'EUR' }, remittance_information: ['RELEVE DIFFERE CARTE 4974XXXXXXXX1234'] }),
  tx('p1', { status: 'PDNG', booking_date: null, transaction_date: '2026-12-03' }),
];
const CARTE = [
  tx('c1', { transaction_amount: { amount: '61.00', currency: 'EUR' }, transaction_date: '2026-11-20', booking_date: '2026-11-30', remittance_information: ['SNCF INTERNET'] }),
  tx('c2', { transaction_amount: { amount: '320.15', currency: 'EUR' }, credit_debit_indicator: 'CRDT', remittance_information: ['PRELEVEMENT MENSUEL'] }),
];

/** Fausses API Enable Banking et Qonto. */
function fausseBanque(): Fetcher {
  return (async (url: string, init: any) => {
    const json = (b: unknown, status = 200) => ({ ok: status < 400, status, json: async () => b, text: async () => JSON.stringify(b) });
    const u = new URL(url);
    if (u.hostname.includes('qonto')) {
      if (init.headers.Authorization !== 'acme:secret') return json({}, 401);
      if (u.pathname === '/v2/organization') return json({ organization: { bank_accounts: [{ id: 'q1', slug: 'acme-1', iban: 'FR76 1695 8000 0112 3456 7890 155', name: 'Compte principal', balance_cents: 812345, currency: 'EUR', status: 'active' }] } });
      if (u.pathname === '/v2/transactions')
        return json({
          transactions: [{ id: 't1', amount_cents: 12000, side: 'debit', operation_type: 'card', currency: 'EUR', label: 'OVH', settled_at: '2026-12-02T10:00:00Z', emitted_at: '2026-12-01T10:00:00Z', status: 'completed', category: 'online_service', settled_balance_cents: 812345 }],
          meta: { next_page: null },
        });
      return json({}, 404);
    }
    const body = init.body ? JSON.parse(init.body) : undefined;
    if (u.pathname === '/application') return json({ name: 'Budgeto', environment: 'PRODUCTION', redirect_urls: ['http://localhost:5173/retour-banque'], active: true });
    if (u.pathname === '/aspsps') return json({ aspsps: [{ name: 'Banque Test', country: 'FR', maximum_consent_validity: 7_776_000, psu_types: ['personal'] }] });
    if (u.pathname === '/auth') return json({ url: `https://bank.example/auth?state=${body.state}` });
    if (u.pathname === '/sessions' && init.method === 'POST')
      return json({
        session_id: 'sess-1', access: { valid_until: '2099-03-04T00:00:00Z' },
        accounts: [
          { uid: 'uid-1', account_id: { iban: IBAN }, name: 'Compte de chèques', currency: 'EUR', identification_hash: 'h1' },
          { uid: 'uid-2', account_id: { other: { identification: '4974XXXXXXXX1234', scheme_name: 'CPAN' } }, name: 'Carte Visa', cash_account_type: 'CARD', identification_hash: 'h2' },
          { uid: 'uid-3', account_id: { iban: 'FR7630004000039999999999999' }, name: 'Compte joint', currency: 'EUR', identification_hash: 'h3' },
        ],
      });
    if (u.pathname.startsWith('/sessions/')) return json({});
    const m = /^\/accounts\/(uid-\d)\/(transactions|balances)$/.exec(u.pathname);
    if (m?.[2] === 'transactions') {
      const from = u.searchParams.get('date_from');
      const txs = m[1] === 'uid-1' ? COURANT : m[1] === 'uid-2' ? CARTE : [tx('j1', {})];
      return json({ transactions: txs.filter((t) => !from || (t.booking_date ?? t.transaction_date)! >= from) });
    }
    if (m?.[2] === 'balances') return json({ balances: [{ balance_type: 'CLBD', balance_amount: { amount: '4775.75', currency: 'EUR' }, reference_date: '2026-12-02' }] });
    return json({ message: 'Not found' }, 404);
  }) as unknown as Fetcher;
}

async function contexte() {
  definirCleSecrets(Buffer.alloc(32, 7));
  const db = memoryDb();
  const app = await appDeTest(db, fausseBanque());
  const moi = await connecter(db, app);
  const appel = (method: string, url: string, payload?: unknown) => app.inject({ method: method as 'GET', url, payload: payload as object, cookies: moi.cookies });
  return { db, app, appel };
}

async function connecterBanque(appel: Awaited<ReturnType<typeof contexte>>['appel']) {
  expect((await appel('PUT', '/api/enablebanking/application', { appId: 'app-123', privateKey: PEM })).json()).toMatchObject({ ok: true, retourDeclare: true });
  const { url } = (await appel('POST', '/api/enablebanking/connexions', { banque: 'Banque Test', pays: 'FR' })).json();
  return (await appel('POST', '/api/enablebanking/retour', { code: 'c', state: new URL(url).searchParams.get('state') })).json();
}

describe('banque connectée', () => {
  it('les comptes donnés par la banque ne sont suivis qu’une fois choisis', async () => {
    const { appel } = await contexte();
    expect(await connecterBanque(appel)).toMatchObject({ banque: 'Banque Test', etat: 'active', aChoisir: 3 });
    let { comptes, eb } = (await appel('GET', '/api/comptes')).json();
    expect(eb).toMatchObject({ configure: true, appId: 'app-123' });
    expect(comptes.map((c: any) => [c.nom, c.carte, c.suivi])).toEqual([['Compte de chèques', 0, 0], ['Compte joint', 0, 0], ['Carte Visa', 1, 0]]);
    expect((await appel('POST', '/api/synchroniser')).json()).toEqual({ sources: [], nouvelles: 0 });
    await appel('POST', '/api/comptes/suivi', { suivre: [comptes[0].id, comptes[2].id] });
    const s = (await appel('POST', '/api/synchroniser')).json();
    expect(s).toMatchObject({ nouvelles: 4, sources: [{ nom: 'Banque Test', resultat: { nouvelles: 4, doublons: 0 }, avertissement: null }] });
    ({ comptes } = (await appel('GET', '/api/comptes')).json());
    expect(comptes.map((c: any) => [c.nom, c.suivi, c.solde, c.operations])).toEqual([['Compte de chèques', 1, 477575, 3], ['Carte Visa', 1, null, 1], ['Compte joint', 0, null, 0]]);
    // Rien n'est neutralisé d'office : le relevé de carte attend une règle ; l'achat par carte porte sa date d'achat.
    const { lignes } = (await appel('GET', '/api/transactions?tri=date_asc')).json();
    expect(lignes.map((t: any) => [t.date, t.libelle_brut, t.montant, t.ignoree, t.category_id])).toEqual([
      ['2026-11-20', 'SNCF INTERNET', -6100, 0, null],
      ['2026-12-01', 'VIR SEPA ACME SAS SALAIRE NOV', 250000, 0, null],
      ['2026-12-02', 'CB CARREFOUR MARKET 30/11', -4250, 0, null],
      ['2026-12-02', 'RELEVE DIFFERE CARTE 4974XXXXXXXX1234', -32015, 0, null],
    ]);
    expect(lignes[2]).toMatchObject({ proposition_origine: 'banque', categorie_source: 'Code commerçant 5411' });
    expect((await appel('POST', '/api/synchroniser')).json().nouvelles).toBe(0);
  });

  it('une opération déjà importée par fichier n’est pas doublée par la banque', async () => {
    const { appel } = await contexte();
    await appel('POST', '/api/import/csv', {
      fichiers: [{ nom: 'f.csv', contenu: csv([{ op: '2026-12-01', lib: 'VIR SEPA ACME SAS SALAIRE NOV', montant: '2500,00', num: IBAN, compte: 'Compte de chèques' }]) }],
    });
    await connecterBanque(appel);
    const { comptes } = (await appel('GET', '/api/comptes')).json();
    expect(comptes[0]).toMatchObject({ nom: 'Compte de chèques', source: 'eb', suivi: 1, operations: 1 });
    expect((await appel('POST', '/api/synchroniser')).json().sources[0].resultat).toMatchObject({ nouvelles: 2, doublons: 1 });
  });

  it('retirer la banque garde les comptes suivis, ou les supprime sur demande', async () => {
    const { db, appel } = await contexte();
    const c = await connecterBanque(appel);
    await appel('POST', '/api/comptes/suivi', { suivre: [1] });
    await appel('POST', '/api/synchroniser');
    expect((await appel('DELETE', '/api/comptes/1')).statusCode).toBe(409);
    await appel('DELETE', `/api/enablebanking/connexions/${c.id}`);
    expect(db.prepare('SELECT nom, connexion_id FROM compte').all()).toEqual([{ nom: 'Compte de chèques', connexion_id: null }]);
    expect((await appel('GET', '/api/transactions')).json().nb).toBe(3);
    expect((await appel('DELETE', '/api/comptes/1')).statusCode).toBe(200);
    expect((await appel('GET', '/api/transactions')).json().nb).toBe(0);
    // La clé privée est chiffrée en base.
    expect(db.prepare("SELECT value FROM setting WHERE key = 'enablebanking_private_key'").pluck().get()).not.toContain('PRIVATE KEY');
  });
});

describe('Qonto', () => {
  it('identifiants vérifiés, comptes à choisir, synchronisation et solde', async () => {
    const { appel } = await contexte();
    expect((await appel('PUT', '/api/qonto/identifiants', { login: 'acme', secret: 'faux' })).statusCode).toBe(502);
    expect((await appel('PUT', '/api/qonto/identifiants', { login: 'acme', secret: 'secret' })).json()).toMatchObject({ ok: true, comptes: 1 });
    const { comptes, qonto } = (await appel('GET', '/api/comptes')).json();
    expect(qonto).toMatchObject({ configure: true, login: 'acme' });
    expect(comptes).toMatchObject([{ nom: 'Compte principal', source: 'qonto', suivi: 0 }]);
    await appel('POST', '/api/comptes/suivi', { suivre: [comptes[0].id] });
    expect((await appel('POST', '/api/synchroniser')).json()).toMatchObject({ nouvelles: 1, sources: [{ nom: 'Qonto' }] });
    expect((await appel('GET', '/api/comptes')).json().comptes[0]).toMatchObject({ solde: 812345, operations: 1 });
    expect((await appel('GET', '/api/transactions')).json().lignes[0]).toMatchObject({ date: '2026-12-01', date_op: '2026-12-02', montant: -12000, categorie_source: 'Online service' });
    await appel('DELETE', '/api/qonto/identifiants?supprimer_comptes=1');
    expect((await appel('GET', '/api/comptes')).json()).toMatchObject({ comptes: [], qonto: { configure: false } });
  });
});

describe('base', () => {
  it('une base d’avant la refonte est mise de côté, l’application repart d’une base vide', () => {
    const dir = mkdtempSync(join(tmpdir(), 'budgeto-'));
    const file = join(dir, 'budgeto.db');
    const ancienne = new Database(file);
    ancienne.exec("CREATE TABLE schema_migration (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL); INSERT INTO schema_migration VALUES ('001_init.sql', 'x'); CREATE TABLE budget (id INTEGER)");
    ancienne.close();
    const db = openDb(file);
    expect(db.prepare("SELECT name FROM main.sqlite_master WHERE name IN ('budget', 'compte')").pluck().all()).toEqual(['compte']);
    db.close();
    expect(readdirSync(dir).some((f) => f.startsWith('budgeto.db.avant-refonte-'))).toBe(true);
    // Une base au nouveau schéma est rouverte telle quelle.
    const encore = openDb(file);
    expect(encore.prepare('SELECT COUNT(*) FROM schema_migration').pluck().get()).toBe(1);
    encore.close();
    expect(readdirSync(dir).filter((f) => f.includes('avant-refonte'))).toHaveLength(1);
  });
});
