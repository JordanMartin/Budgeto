import { describe, expect, it } from 'vitest';
import { fetchTransactions, localDate, previewQonto, qontoCredentials, saveQontoCredentials, syncQonto, toRows, type Fetcher, type QontoTransaction } from '../src/domain/qonto.js';
import { cancelImport } from '../src/domain/importer.js';
import { accounts360, anomalies } from '../src/domain/queries.js';
import { createAccount, memoryDb } from './helpers.js';

const IBAN = 'FR7616958000010000000000001';
const ACCOUNT = { id: 'acc-1', slug: 'acme-bank-account-1', iban: 'FR76 1695 8000 0100 0000 0000 001', name: 'Compte principal', currency: 'EUR', balance_cents: 512345, status: 'active' as const };

const tx = (id: string, o: Partial<QontoTransaction>): QontoTransaction => ({
  id, amount_cents: 1000, settled_balance_cents: null, side: 'debit', operation_type: 'card', currency: 'EUR', label: 'X', clean_counterparty_name: null,
  settled_at: '2026-12-02T08:00:00.000Z', emitted_at: '2026-12-02T08:00:00.000Z', status: 'completed', note: null, reference: null, category: null, ...o,
});

const TXS: QontoTransaction[] = [
  tx('t1', { amount_cents: 250000, side: 'credit', operation_type: 'income', label: 'ACME SAS', reference: 'SALAIRE NOV', settled_at: '2026-12-01T09:00:00.000Z', emitted_at: '2026-12-01T09:00:00.000Z', settled_balance_cents: 520000 }),
  tx('t2', { amount_cents: 4290, label: 'CARREFOUR MARKET 1234', clean_counterparty_name: 'Carrefour Market', settled_at: '2026-12-02T07:00:00.000Z', emitted_at: '2026-11-30T18:42:00.000Z', settled_balance_cents: 515710, cashflow_category: { name: 'Courses' } }),
  tx('t3', { amount_cents: 6120, operation_type: 'direct_debit', label: 'EDF', reference: 'FACTURE 123', settled_at: '2026-12-02T10:00:00.000Z', emitted_at: '2026-12-02T10:00:00.000Z', settled_balance_cents: 509590, category: 'utility' }),
  tx('t4', { amount_cents: 900, operation_type: 'qonto_fee', label: 'Qonto', settled_at: '2026-12-02T23:30:00.000Z', emitted_at: '2026-12-02T23:30:00.000Z', settled_balance_cents: 508690, category: 'other_expense' }),
];

/** Faux serveur Qonto : vérifie l'en-tête d'authentification, pagine par 2. */
function fakeQonto(txs: QontoTransaction[], calls: string[] = []): Fetcher {
  return async (url, init) => {
    calls.push(url);
    const u = new URL(url);
    const json = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });
    if (init.headers.Authorization !== 'acme-1234:s3cret') return json({ errors: [] }, 401);
    // Solde du compte : celui de la dernière opération réglée.
    const balance = [...txs].sort((a, b) => a.settled_at!.localeCompare(b.settled_at!)).at(-1)?.settled_balance_cents ?? 0;
    if (u.pathname === '/v2/organization') return json({ organization: { slug: 'acme', bank_accounts: [{ ...ACCOUNT, balance_cents: balance }] } });
    if (u.pathname === '/v2/transactions') {
      expect(u.searchParams.get('bank_account_id')).toBe('acc-1');
      expect(u.searchParams.getAll('status[]')).toEqual(['completed']);
      const from = u.searchParams.get('settled_at_from');
      const list = txs.filter((t) => !from || t.settled_at! >= from).sort((a, b) => a.settled_at!.localeCompare(b.settled_at!));
      const page = Number(u.searchParams.get('page') ?? 1);
      const total = Math.max(1, Math.ceil(list.length / 2));
      return json({ transactions: list.slice((page - 1) * 2, page * 2), meta: { current_page: page, next_page: page < total ? page + 1 : null, total_pages: total, per_page: 2 } });
    }
    return json({}, 404);
  };
}

describe('conversion des opérations Qonto', () => {
  it('date du jour dans le fuseau du foyer', () => {
    expect(localDate('2026-12-02T23:30:00.000Z', 'Europe/Paris')).toBe('2026-12-03');
    expect(localDate('2026-12-02T22:30:00.000Z', 'Europe/Paris')).toBe('2026-12-02');
  });

  it('donne des lignes ordinaires : signe, libellé, catégorie, date d’achat, solde de fin de journée', () => {
    const rows = toRows(ACCOUNT, TXS, 'Europe/Paris');
    expect(rows.map((r) => [r.dateOp, r.montant, r.libelle])).toEqual([
      ['2026-12-01', 250000, 'VIR ACME SAS SALAIRE NOV'],
      ['2026-12-02', -4290, 'CARTE CARREFOUR MARKET 1234'],
      ['2026-12-02', -6120, 'PRLV EDF FACTURE 123'],
      ['2026-12-03', -900, 'FRAIS Qonto'],
    ]);
    expect(rows[1]).toMatchObject({ libelleSuggere: 'Carrefour Market', categorie: 'Courses', dateAchat: '2026-11-30', numero: IBAN, libelleCompte: 'Compte principal', idExterne: 'qonto:t2', isCard: false });
    // Nature d'après le type d'opération Qonto, pas d'après le libellé.
    expect(rows.map((r) => r.nature)).toEqual(['virement', 'carte', 'prelevement', 'frais']);
    expect(rows.every((r) => r.carteReglee === null)).toBe(true);
    expect(rows[2]).toMatchObject({ categorie: 'utility', sourceCategorie: 'qonto' });
    expect(rows[3].categorie).toBe('other_expense');
    // Le solde n'est gardé que sur la dernière opération de la journée.
    expect(rows.map((r) => r.solde)).toEqual([520000, null, 509590, 508690]);
  });

  it('lit toutes les pages', async () => {
    const calls: string[] = [];
    const all = await fetchTransactions(fakeQonto(TXS, calls), { login: 'acme-1234', secret: 's3cret' }, 'acc-1', null);
    expect(all.map((t) => t.id)).toEqual(['t1', 't2', 't3', 't4']);
    expect(calls).toHaveLength(2);
  });
});

describe('synchronisation Qonto', () => {
  it('refuse une clé invalide', async () => {
    const db = memoryDb();
    saveQontoCredentials(db, { login: 'acme-1234', secret: 'faux' });
    await expect(previewQonto(db, fakeQonto(TXS))).rejects.toThrow(/refusés/);
  });

  it('demande de configurer le compte, importe, puis n’ajoute que les nouveautés', async () => {
    const db = memoryDb();
    expect(qontoCredentials(db, {})).toBeNull();
    saveQontoCredentials(db, { login: ' acme-1234 ', secret: 's3cret' });
    expect(qontoCredentials(db, {})).toMatchObject({ login: 'acme-1234', source: 'config' });

    const p = await previewQonto(db, fakeQonto(TXS));
    expect(p.pret).toBe(false);
    expect(p.comptesInconnus).toEqual([{ numero: IBAN, libelleCompte: 'Compte principal', fichier: 'Qonto · Compte principal', institution: 'Qonto' }]);

    // Compte créé avec son IBAN (saisi avec espaces) : il est reconnu.
    const acc = createAccount(db, { nom: 'Pro', iban: ACCOUNT.iban });
    const first = await syncQonto(db, fakeQonto(TXS), '2026-12-03');
    expect(first.nouvelles).toBe(4);
    const n = db.prepare('SELECT COUNT(*) FROM "transaction" WHERE account_id = ?').pluck();
    expect(n.get(acc)).toBe(4);
    const carte = db.prepare('SELECT date_op, date_budget, montant, libelle_suggere FROM "transaction" WHERE empreinte = ?').get('id|qonto:t2');
    expect(carte).toEqual({ date_op: '2026-12-02', date_budget: '2026-11-30', montant: -4290, libelle_suggere: 'Carrefour Market' });
    // Solde : celui de Qonto à la date de synchronisation.
    const item = accounts360(db, '2026-12-03').groupes.flatMap((g) => g.comptes).find((c) => c.id === acc)!;
    expect(item.solde).toBe(508690);
    // Les soldes de Qonto collent aux opérations : aucune anomalie de solde.
    expect(anomalies(db, '2026-12-03').filter((a) => /solde/.test(a.kind))).toEqual([]);

    // Deuxième passage : une seule nouvelle opération, rien en double, pas de lot vide dans l'historique.
    const calls: string[] = [];
    const more = [...TXS, tx('t5', { amount_cents: 1500, label: 'UBER', settled_at: '2026-12-03T12:00:00.000Z', settled_balance_cents: 507190 })];
    const second = await syncQonto(db, fakeQonto(more, calls), '2026-12-03');
    expect(second.nouvelles).toBe(1);
    expect(n.get(acc)).toBe(5);
    expect(calls.find((c) => c.includes('/v2/transactions'))).toContain('settled_at_from=2026-11-23');
    const third = await syncQonto(db, fakeQonto(more), '2026-12-03');
    expect(third.nouvelles).toBe(0);
    expect(db.prepare("SELECT COUNT(*) FROM import_batch WHERE format = 'qonto-api'").pluck().get()).toBe(2);

    // Une synchronisation s'annule comme un import.
    cancelImport(db, second.batches[0]);
    expect(n.get(acc)).toBe(4);
  });
});
