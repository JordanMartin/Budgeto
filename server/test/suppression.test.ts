import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { commitImport } from '../src/domain/importer.js';
import { previewQonto, saveQontoCredentials, syncQonto, type Fetcher } from '../src/domain/qonto.js';
import { impactSuppression, qontoIgnores, supprimerCompte } from '../src/domain/suppression.js';
import { connecter, createAccount, createCard, csvBrut, memoryDb } from './helpers.js';

const COURANT = '00040000031';
const TEST = '00040000032';
const line = (num: string, op: string, lib: string, amount: number, solde = 0) => ({ op, lib, amount, num, compte: 'Banque', solde });

function base() {
  const db = memoryDb();
  const courant = createAccount(db, { numero: COURANT, nom: 'Courant', titulaires: ['Alex'] });
  const test = createAccount(db, { numero: TEST, nom: 'Compte de test', titulaires: ['Alex'], iban: 'FR76 0000 0000 0000 0000 0000 032' });
  createCard(db, test, '4810********9999', 'immediate', 'Alex');
  commitImport(db, [
    { name: 'a.csv', content: csvBrut([line(COURANT, '2026-11-04', 'VIR VERS TEST', -10000, 90000), line(COURANT, '2026-11-05', 'PRLV EDF', -5000, 85000)]) },
    { name: 'b.csv', content: csvBrut([line(TEST, '2026-11-04', 'VIR RECU DE COURANT', 10000, 10000), line(TEST, '2026-11-06', 'CARTE 06/11/26 CAFE CB*9999', -350, 9650)]) },
  ]);
  db.prepare("INSERT INTO rule (conditions, actions) VALUES (?, '{}')").run(JSON.stringify({ accountId: test }));
  db.prepare("INSERT INTO rule (conditions, actions) VALUES (?, '{}')").run(JSON.stringify({ accountId: test, libelle: { op: 'contient', valeur: 'CAFE' } }));
  db.prepare("INSERT INTO recurring (nom, libelle_op, libelle_valeur, account_id) VALUES ('Abonnement', 'contient', 'CAFE', ?)").run(test);
  db.prepare("INSERT INTO balance_snapshot (account_id, date, montant, source) VALUES (?, '2026-11-30', 9650, 'manual')").run(test);
  return { db, courant, test };
}

describe('suppression d’un compte', () => {
  it('annonce puis retire ses données, sans toucher aux autres comptes', () => {
    const { db, courant, test } = base();
    const vir = db.prepare("SELECT type FROM \"transaction\" WHERE libelle_brut = 'VIR VERS TEST'").pluck();
    expect(vir.get()).toBe('transfert_interne');

    const impact = impactSuppression(db, test)!;
    expect(impact).toMatchObject({ operations: 2, cartes: 1, reglesSupprimees: 1, reglesElargies: 1, chargesFixes: 1, imports: 1, virementsLies: 1, qonto: null });
    expect(impact.releves).toBeGreaterThanOrEqual(2);

    supprimerCompte(db, test);
    const count = (sql: string, ...p: unknown[]) => db.prepare(sql).pluck().get(...p);
    expect(count('SELECT COUNT(*) FROM account WHERE id = ?', test)).toBe(0);
    expect(count('SELECT COUNT(*) FROM "transaction" WHERE account_id = ?', test)).toBe(0);
    expect(count('SELECT COUNT(*) FROM card')).toBe(0);
    expect(count('SELECT COUNT(*) FROM balance_snapshot WHERE account_id = ?', test)).toBe(0);
    expect(count('SELECT COUNT(*) FROM account_titulaire WHERE account_id = ?', test)).toBe(0);
    expect(count('SELECT COUNT(*) FROM import_batch')).toBe(1);
    // Règle sur le compte seul : supprimée ; règle sur libellé + compte : vaut désormais pour tous.
    expect(db.prepare('SELECT conditions FROM rule').pluck().all()).toEqual([JSON.stringify({ libelle: { op: 'contient', valeur: 'CAFE' } })]);
    expect(count('SELECT account_id FROM recurring')).toBeNull();
    // Le virement du compte courant redevient une opération ordinaire.
    expect(count('SELECT COUNT(*) FROM "transaction" WHERE account_id = ?', courant)).toBe(2);
    expect(vir.get()).toBe('normal');
    expect(db.pragma('foreign_key_check')).toEqual([]);
  });

  it('droits : gestionnaire ou titulaire, et jamais un compte qu’on ne voit pas en entier', async () => {
    const { db, test, courant } = base();
    const sam = createAccount(db, { numero: '00040000033', nom: 'Sam', titulaires: ['Sam'] });
    db.prepare("UPDATE account SET visibilite = 'prive' WHERE id = ?").run(test);
    const app = await buildApp(db, loadConfig({ ORIGIN: 'http://localhost:5173' }));
    const alex = await connecter(db, app, 'Alex', 1);
    const s = await connecter(db, app, 'Sam');
    const del = (id: number, cookies: Record<string, string>) => app.inject({ method: 'DELETE', url: `/api/accounts/${id}`, cookies });
    expect((await del(test, s.cookies)).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: `/api/accounts/${test}/suppression`, cookies: s.cookies })).statusCode).toBe(404);
    // Courant d'Alex, visible de Sam mais pas à lui, et Sam ne gère pas le foyer.
    const imp = (await app.inject({ method: 'GET', url: `/api/accounts/${courant}/suppression`, cookies: s.cookies })).json();
    expect(imp).toMatchObject({ operations: 2, autorise: false });
    expect((await del(courant, s.cookies)).statusCode).toBe(403);
    // Son propre compte : oui.
    expect((await del(sam, s.cookies)).statusCode).toBe(200);
    // Le gestionnaire : oui.
    const r = await del(test, alex.cookies);
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ ok: true, operations: 2 });
    expect(db.prepare('SELECT COUNT(*) FROM account').pluck().get()).toBe(1);
  });
});

const ACC = (id: string, iban: string, name: string) => ({ id, slug: id, iban, name, currency: 'EUR', balance_cents: 1000, status: 'active' });
function fakeQonto(): Fetcher {
  return async (url) => {
    const u = new URL(url);
    const json = (body: unknown) => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) });
    if (u.pathname === '/v2/organization')
      return json({ organization: { slug: 'acme', bank_accounts: [ACC('a1', 'FR7600000000000000000000001', 'Principal'), ACC('a2', 'FR7600000000000000000000002', 'Test')] } });
    const id = u.searchParams.get('bank_account_id');
    const t = { id: `t-${id}`, amount_cents: 1000, settled_balance_cents: 1000, side: 'credit', operation_type: 'income', currency: 'EUR', label: `DEPOT ${id}`, clean_counterparty_name: null, settled_at: '2026-12-01T09:00:00.000Z', emitted_at: '2026-12-01T09:00:00.000Z', status: 'completed', note: null, reference: null, category: null };
    return json({ transactions: [t], meta: { current_page: 1, next_page: null, total_pages: 1, per_page: 100 } });
  };
}

describe('compte Qonto supprimé', () => {
  it('écarté de la synchronisation, sinon redemandé à la configuration', async () => {
    const db = memoryDb();
    saveQontoCredentials(db, { login: 'x', secret: 'y' });
    createAccount(db, { nom: 'Principal', iban: 'FR7600000000000000000000001' });
    const test = createAccount(db, { nom: 'Test', iban: 'FR7600000000000000000000002' });
    await syncQonto(db, fakeQonto(), '2026-12-02');
    expect(impactSuppression(db, test)!.qonto).toBe('FR7600000000000000000000002');

    // Sans l'écarter : la synchronisation le redemande comme compte inconnu (rien n'est recréé en silence).
    const db2 = memoryDb();
    saveQontoCredentials(db2, { login: 'x', secret: 'y' });
    createAccount(db2, { nom: 'Principal', iban: 'FR7600000000000000000000001' });
    const t2 = createAccount(db2, { nom: 'Test', iban: 'FR7600000000000000000000002' });
    await syncQonto(db2, fakeQonto(), '2026-12-02');
    supprimerCompte(db2, t2);
    expect((await previewQonto(db2, fakeQonto())).comptesInconnus.map((c) => c.numero)).toEqual(['FR7600000000000000000000002']);
    await expect(syncQonto(db2, fakeQonto(), '2026-12-03')).rejects.toThrow(/pas encore configurés/);

    // En l'écartant : la synchronisation continue sans lui.
    supprimerCompte(db, test, { ignorerQonto: true });
    expect(qontoIgnores(db)).toEqual(['FR7600000000000000000000002']);
    const p = await previewQonto(db, fakeQonto());
    expect(p.pret).toBe(true);
    expect(p.fichiers.map((f) => f.name)).toEqual(['Qonto · Principal']);
    await syncQonto(db, fakeQonto(), '2026-12-03');
    expect(db.prepare('SELECT COUNT(*) FROM account').pluck().get()).toBe(1);
  });
});
