import { beforeEach, describe, expect, it } from 'vitest';
import { createVerify, generateKeyPairSync } from 'node:crypto';
import {
  carteDe, clearEbCache, comptesConnexion, setCarteLiee, completeAuthorization, getConnexion, removeAllConnexions, removeConnexion, EbClient, ebJwt, listConnexions, natureEb, previewConnexion, startAuthorization, syncConnexion, toRows,
  type EbAccountRef, type EbTransaction, type Fetcher,
} from '../src/domain/enablebanking.js';
import { cancelImport, commitImport } from '../src/domain/importer.js';
import { accounts360 } from '../src/domain/queries.js';
import { createAccount, createCard, csvBrut, memoryDb } from './helpers.js';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const APP = { appId: 'app-123', privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString() };
const IBAN = 'FR7630004000031234567890143';
const ACC: EbAccountRef = { uid: 'uid-1', numero: IBAN, iban: IBAN, nom: 'Compte de chèques', devise: 'EUR', hash: 'h1' };

const tx = (ref: string, o: Partial<EbTransaction>): EbTransaction => ({
  entry_reference: ref, transaction_amount: { amount: '10.00', currency: 'EUR' }, credit_debit_indicator: 'DBIT', status: 'BOOK',
  booking_date: '2026-12-02', value_date: '2026-12-02', remittance_information: ['X'], ...o,
});

const TXS: EbTransaction[] = [
  tx('r1', { transaction_amount: { amount: '2500.00', currency: 'EUR' }, credit_debit_indicator: 'CRDT', booking_date: '2026-12-01', value_date: '2026-12-01',
    debtor: { name: 'ACME SAS' }, remittance_information: ['VIR SEPA ACME SAS SALAIRE NOV'], bank_transaction_code: { code: 'RCDT', sub_code: 'ESCT' },
    balance_after_transaction: { amount: '5200.00', currency: 'EUR' } }),
  tx('r2', { transaction_amount: { amount: '42.90', currency: 'EUR' }, transaction_date: '2026-11-30', creditor: { name: 'CARREFOUR' },
    remittance_information: ['CB CARREFOUR MARKET 30/11'], merchant_category_code: '5411' }),
  tx('r3', { transaction_amount: { amount: '61.20', currency: 'EUR' }, remittance_information: ['PRLV SEPA EDF'], bank_transaction_code: { code: 'PMNT', sub_code: 'RDDT' },
    balance_after_transaction: { amount: '5095.90', currency: 'EUR' } }),
  tx('r4', { transaction_amount: { amount: '320.15', currency: 'EUR' }, remittance_information: ['RELEVE DIFFERE CARTE 4974XXXXXXXX1234'] }),
  // En attente : pas encore importée.
  tx('p1', { status: 'PDNG', booking_date: null, transaction_date: '2026-12-03' }),
];

/** Faux Enable Banking : vérifie le JWT, rend une session, des opérations paginées et des soldes. */
function fakeEb(txs: EbTransaction[], calls: { method: string; url: string; body?: any; headers: Record<string, string> }[] = []): Fetcher {
  return async (url, init) => {
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ method: init.method ?? 'GET', url, body, headers: init.headers });
    const json = (b: unknown, status = 200) => ({ ok: status < 400, status, json: async () => b, text: async () => JSON.stringify(b) });
    const [h, p, s] = init.headers.Authorization.replace('Bearer ', '').split('.');
    const ok = createVerify('RSA-SHA256').update(`${h}.${p}`).verify(publicKey, Buffer.from(s, 'base64url'));
    if (!ok || JSON.parse(Buffer.from(h, 'base64url').toString()).kid !== 'app-123') return json({ message: 'Bad JWT' }, 401);
    const u = new URL(url);
    if (u.pathname === '/aspsps') return json({ aspsps: [{ name: 'Banque Test', country: 'FR', maximum_consent_validity: 7_776_000, psu_types: ['personal'] }] });
    if (u.pathname === '/auth') return json({ url: `https://bank.example/auth?state=${body.state}`, authorization_id: 'a1' });
    if (u.pathname === '/sessions' && init.method === 'POST')
      return json({ session_id: 'sess-1', access: { valid_until: '2027-03-04T00:00:00Z' }, accounts: [{ uid: 'uid-1', account_id: { iban: 'FR76 3000 4000 0312 3456 7890 143' }, name: 'Compte de chèques', currency: 'EUR', identification_hash: 'h1' }] });
    if (u.pathname === '/accounts/uid-1/transactions') {
      const from = u.searchParams.get('date_from');
      const list = txs.filter((t) => !from || (t.booking_date ?? t.transaction_date)! >= from);
      const page = Number(u.searchParams.get('continuation_key') ?? 0);
      return json({ transactions: list.slice(page * 2, page * 2 + 2), continuation_key: page * 2 + 2 < list.length ? String(page + 1) : null });
    }
    if (u.pathname === '/accounts/uid-1/balances')
      return json({ balances: [{ balance_type: 'ITAV', balance_amount: { amount: '6000.00', currency: 'EUR' } }, { balance_type: 'CLBD', balance_amount: { amount: '4775.75', currency: 'EUR' }, reference_date: '2026-12-02' }] });
    return json({ message: 'Not found' }, 404);
  };
}

beforeEach(() => clearEbCache());

describe('Enable Banking : conversion', () => {
  it('JWT RS256 signé de la clé de l’application', () => {
    const [h, p, s] = ebJwt(APP, 1_700_000_000_000).split('.');
    expect(JSON.parse(Buffer.from(h, 'base64url').toString())).toEqual({ typ: 'JWT', alg: 'RS256', kid: 'app-123' });
    expect(JSON.parse(Buffer.from(p, 'base64url').toString())).toEqual({ iss: 'enablebanking.com', aud: 'api.enablebanking.com', iat: 1_700_000_000, exp: 1_700_003_600 });
    expect(createVerify('RSA-SHA256').update(`${h}.${p}`).verify(publicKey, Buffer.from(s, 'base64url'))).toBe(true);
  });

  it('lignes ordinaires : signe, libellé, nature, date d’achat, solde de fin de journée, opérations en attente écartées', () => {
    const rows = toRows(ACC, TXS);
    expect(rows.map((r) => [r.dateOp, r.montant, r.libelle, r.nature])).toEqual([
      ['2026-12-01', 250000, 'VIR SEPA ACME SAS SALAIRE NOV', 'virement'],
      ['2026-12-02', -4290, 'CB CARREFOUR MARKET 30/11', 'carte'],
      ['2026-12-02', -6120, 'PRLV SEPA EDF', 'prelevement'],
      ['2026-12-02', -32015, 'RELEVE DIFFERE CARTE 4974XXXXXXXX1234', 'reglement_carte'],
    ]);
    expect(rows[0]).toMatchObject({ libelleSuggere: 'ACME SAS', idExterne: 'eb:h1:r1', numero: IBAN, categorie: null, solde: 520000 });
    expect(rows[1]).toMatchObject({ dateAchat: '2026-11-30', libelleSuggere: 'CARREFOUR', solde: null });
    expect(rows[3].carteReglee).toBe('1234');
    // Seule la dernière opération du jour porte un solde ; ici la banque n'en donne pas.
    expect(rows[3].solde).toBeNull();
  });

  it('nature : code ISO 20022, puis code commerçant, puis préfixe de libellé', () => {
    const n = (o: Partial<EbTransaction>, lib = 'X') => natureEb(tx('x', o), lib).nature;
    expect(n({ bank_transaction_code: { code: 'CCRD', sub_code: 'CWDL' } })).toBe('retrait');
    expect(n({ bank_transaction_code: { code: 'CCRD', sub_code: 'POSD' }, credit_debit_indicator: 'CRDT' })).toBe('avoir_carte');
    expect(n({ bank_transaction_code: { code: 'PMNT', sub_code: 'ICDT' } })).toBe('virement');
    expect(n({ merchant_category_code: '5812' })).toBe('carte');
    expect(n({}, 'PRELEVEMENT FREE MOBILE')).toBe('prelevement');
    expect(n({ credit_debit_indicator: 'CRDT' }, 'REMISE CHEQUE 123')).toBe('remise_cheque');
    expect(n({}, 'Achat chez un ami')).toBeNull();
  });
});

describe('Enable Banking : connexion et synchronisation', () => {
  it('connecte une banque, demande de configurer le compte, importe puis n’ajoute que les nouveautés', async () => {
    const db = memoryDb();
    const calls: Parameters<typeof fakeEb>[1] = [];
    const client = new EbClient(APP, fakeEb(TXS, calls), { ip: '203.0.113.5', userAgent: 'test' });

    const { url, connexionId } = await startAuthorization(db, client, { banque: 'Banque Test', pays: 'fr', redirectUrl: 'https://budgeto.example/retour-banque' });
    const state = new URL(url).searchParams.get('state')!;
    const auth = calls.find((c) => c.url.endsWith('/auth'))!;
    expect(auth.body).toMatchObject({ aspsp: { name: 'Banque Test', country: 'FR' }, redirect_url: 'https://budgeto.example/retour-banque', psu_type: 'personal' });
    expect(auth.headers['Psu-Ip-Address']).toBe('203.0.113.5');
    // Une autorisation en cours n'est pas encore une connexion.
    expect(listConnexions(db)).toEqual([]);
    await expect(completeAuthorization(db, client, { code: 'c', state: 'mauvais' })).rejects.toThrow(/inattendu/);

    const c = await completeAuthorization(db, client, { code: 'code-1', state });
    expect(c).toMatchObject({ id: connexionId, etat: 'active', session_id: 'sess-1', banque: 'Banque Test' });
    expect(c.comptes).toEqual([{ uid: 'uid-1', numero: IBAN, iban: IBAN, nom: 'Compte de chèques', devise: 'EUR', hash: 'h1', carte: null }]);
    // Le jeton ne sert qu'une fois.
    await expect(completeAuthorization(db, client, { code: 'code-1', state })).rejects.toThrow(/inattendu/);

    const p = await previewConnexion(db, client, connexionId);
    expect(p.pret).toBe(false);
    expect(p.comptesInconnus).toEqual([{ numero: IBAN, libelleCompte: 'Compte de chèques', fichier: 'Banque Test · Compte de chèques', institution: 'Banque Test' }]);

    const acc = createAccount(db, { nom: 'Courant', iban: 'FR76 3000 4000 0312 3456 7890 143' });
    calls.length = 0;
    const first = await syncConnexion(db, client, connexionId);
    expect(first.nouvelles).toBe(4);
    const n = db.prepare('SELECT COUNT(*) FROM "transaction" WHERE account_id = ?').pluck();
    expect(n.get(acc)).toBe(4);
    expect(db.prepare('SELECT nature_op, carte_reglee FROM "transaction" WHERE empreinte = ?').get('id|eb:h1:r4')).toEqual({ nature_op: 'reglement_carte', carte_reglee: '1234' });
    expect(db.prepare('SELECT date_budget FROM "transaction" WHERE empreinte = ?').pluck().get('id|eb:h1:r2')).toBe('2026-11-30');
    // Solde comptable donné par la banque, à sa date.
    expect(db.prepare("SELECT montant FROM balance_snapshot WHERE account_id = ? AND date = '2026-12-02'").pluck().get(acc)).toBe(477575);
    expect(accounts360(db, '2026-12-03').groupes.flatMap((g) => g.comptes).find((x) => x.id === acc)!.solde).toBe(477575);
    expect(listConnexions(db)[0].derniere_synchro).not.toBeNull();

    // Deuxième passage : à partir de la dernière opération moins 10 jours, rien en double.
    const more = [...TXS, tx('r5', { transaction_amount: { amount: '15.00', currency: 'EUR' }, booking_date: '2026-12-03', remittance_information: ['CB UBER'] })];
    calls.length = 0;
    const second = await syncConnexion(db, new EbClient(APP, fakeEb(more, calls)), connexionId);
    expect(second.nouvelles).toBe(1);
    expect(calls.find((c) => c.url.includes('/transactions'))!.url).toContain('date_from=2026-11-22');
    expect(n.get(acc)).toBe(5);
    cancelImport(db, second.batches[0]);
    expect(n.get(acc)).toBe(4);
  });

  /** Le faux Enable Banking, avec la banque qui échoue (ASPSP_ERROR) sur les appels choisis. */
  const enPanne = (f: Fetcher, panne: (u: URL) => boolean): Fetcher => async (url, init) =>
    panne(new URL(url))
      ? { ok: false, status: 400, json: async () => ({}), text: async () => JSON.stringify({ message: 'Error interacting with ASPSP', error: 'ASPSP_ERROR' }) }
      : f(url, init);
  const connecter = async (client: EbClient) => {
    const db = memoryDb();
    const { url, connexionId } = await startAuthorization(db, client, { banque: 'Banque Test', pays: 'FR', redirectUrl: 'https://x/retour-banque' });
    await completeAuthorization(db, client, { code: 'c', state: new URL(url).searchParams.get('state')! });
    return { db, connexionId };
  };

  it('historique le plus long refusé par la banque : repris sur les 90 derniers jours', async () => {
    const calls: Parameters<typeof fakeEb>[1] = [];
    const client = new EbClient(APP, enPanne(fakeEb(TXS, calls), (u) => u.searchParams.get('strategy') === 'longest'));
    const { db, connexionId } = await connecter(client);
    createAccount(db, { nom: 'Courant', iban: IBAN });
    const r = await syncConnexion(db, client, connexionId);
    expect(r.nouvelles).toBe(4);
    expect(r.avertissement).toBeNull();
    expect(calls.filter((c) => c.url.includes('/transactions')).at(-1)!.url).toMatch(/date_from=\d{4}-\d{2}-\d{2}/);
  });

  it('banque en panne : message actionnable, les autres comptes sont tout de même importés', async () => {
    const IBAN2 = 'FR7630004000039876543210143';
    const base = fakeEb(TXS);
    // Second compte de la même banque, servi comme le premier.
    const deux: Fetcher = (url, init) => base(url.replace('/accounts/uid-2/', '/accounts/uid-1/'), init);
    const client = new EbClient(APP, enPanne(deux, (u) => u.pathname.startsWith('/accounts/uid-2/transactions')));
    const { db, connexionId } = await connecter(client);
    const c = getConnexion(db, connexionId)!;
    db.prepare('UPDATE main.connexion_bancaire SET comptes = ? WHERE id = ?')
      .run(JSON.stringify([...c.comptes, { uid: 'uid-2', numero: IBAN2, iban: IBAN2, nom: 'Compte joint', devise: 'EUR', hash: 'h2', carte: null }]), connexionId);
    const acc = createAccount(db, { nom: 'Courant', iban: IBAN });
    createAccount(db, { nom: 'Joint', iban: IBAN2 });
    const r = await syncConnexion(db, client, connexionId);
    expect(r.nouvelles).toBe(4);
    expect(db.prepare('SELECT COUNT(*) FROM "transaction" WHERE account_id = ?').pluck().get(acc)).toBe(4);
    expect(r.avertissement).toMatch(/Compte joint.*réessayez/);
    expect(listConnexions(db)[0].derniere_erreur).toBe(r.avertissement);

    // Aucun compte servi : l'erreur, en clair, et la connexion reste active.
    clearEbCache();
    const panne = new EbClient(APP, enPanne(deux, (u) => u.pathname.includes('/transactions')));
    await expect(syncConnexion(db, panne, connexionId)).rejects.toThrow(/n’a pas répondu correctement.*réessayez/);
    expect(listConnexions(db)[0].etat).toBe('active');
  });

  it('consentement échu : renouveler avant de synchroniser', async () => {
    const db = memoryDb();
    const client = new EbClient(APP, fakeEb(TXS));
    const { url, connexionId } = await startAuthorization(db, client, { banque: 'Banque Test', pays: 'FR', redirectUrl: 'https://x/retour-banque' });
    await completeAuthorization(db, client, { code: 'c', state: new URL(url).searchParams.get('state')! });
    db.prepare("UPDATE main.connexion_bancaire SET valide_jusqu_au = '2020-01-01T00:00:00Z' WHERE id = ?").run(connexionId);
    expect(listConnexions(db)[0].etat).toBe('expiree');
    await expect(previewConnexion(db, client, connexionId)).rejects.toThrow(/expiré/);
    // Renouvellement sur la même connexion.
    const again = await startAuthorization(db, client, { banque: 'Banque Test', pays: 'FR', redirectUrl: 'https://x/retour-banque', connexionId });
    expect(again.connexionId).toBe(connexionId);
    await completeAuthorization(db, client, { code: 'c2', state: new URL(again.url).searchParams.get('state')! });
    expect(listConnexions(db)).toHaveLength(1);
    expect(listConnexions(db)[0].etat).toBe('active');
  });

  it('retirer une connexion : garde les opérations, ou annule ses imports sur demande', async () => {
    const db = memoryDb();
    const calls: Parameters<typeof fakeEb>[1] = [];
    const client = new EbClient(APP, fakeEb(TXS, calls));
    const connect = async () => {
      const { url, connexionId } = await startAuthorization(db, client, { banque: 'Banque Test', pays: 'FR', redirectUrl: 'https://x/retour-banque' });
      await completeAuthorization(db, client, { code: 'c', state: new URL(url).searchParams.get('state')! });
      return connexionId;
    };
    const acc = createAccount(db, { nom: 'Courant', iban: IBAN });
    const n = db.prepare('SELECT COUNT(*) FROM "transaction" WHERE account_id = ?').pluck();
    const id = await connect();
    await syncConnexion(db, client, id);
    expect(n.get(acc)).toBe(4);

    calls.length = 0;
    expect(await removeConnexion(db, client, id)).toEqual({ importsAnnules: 0 });
    expect(calls.map((c) => [c.method, new URL(c.url).pathname])).toEqual([['DELETE', '/sessions/sess-1']]);
    expect(listConnexions(db)).toEqual([]);
    expect(n.get(acc)).toBe(4);

    clearEbCache();
    const id2 = await connect();
    db.prepare('DELETE FROM main."transaction"').run();
    db.prepare("UPDATE main.import_batch SET statut = 'cancelled'").run();
    await syncConnexion(db, client, id2);
    expect(n.get(acc)).toBe(4);
    expect(await removeAllConnexions(db, client, { supprimerOperations: true })).toEqual({ connexions: 1, importsAnnules: 1 });
    expect(n.get(acc)).toBe(0);
    expect(listConnexions(db)).toEqual([]);
  });

  it('compte d’abord importé par fichier puis rattaché : comptes à configurer, pas de doublon', async () => {
    const db = memoryDb();
    const client = new EbClient(APP, fakeEb(TXS));
    // Compte importé par fichier, sous son numéro de compte (pas l'IBAN).
    const acc = createAccount(db, { nom: 'Courant', numero: '00040000099' });
    commitImport(db, [{ name: 'a.csv', content: csvBrut([
      { op: '2026-12-01', lib: 'VIR ACME SALAIRE', amount: 250000, num: '00040000099', compte: 'X' },
      { op: '2026-12-03', lib: 'CARTE 30/11/26 CARREFOUR', amount: -4290, num: '00040000099', compte: 'X' },
    ]) }]);
    const { url, connexionId } = await startAuthorization(db, client, { banque: 'Banque Test', pays: 'FR', redirectUrl: 'https://x/retour-banque' });
    await completeAuthorization(db, client, { code: 'c', state: new URL(url).searchParams.get('state')! });
    expect(comptesConnexion(db, getConnexion(db, connexionId)!)).toEqual([{ numero: IBAN, nom: 'Compte de chèques', accountId: null, ignore: false, carte: false, last4: null, cardId: null, carteCompteId: null }]);

    // Rattachement : le compte reçoit l'IBAN.
    db.prepare('UPDATE main.account SET iban = ? WHERE id = ?').run(IBAN, acc);
    expect(comptesConnexion(db, getConnexion(db, connexionId)!)[0].accountId).toBe(acc);
    const r = await syncConnexion(db, client, connexionId);
    // Salaire (même jour) et Carrefour (un jour d'écart) déjà là : seuls l'EDF et le relevé différé arrivent.
    expect(r.nouvelles).toBe(2);
    expect(db.prepare('SELECT COUNT(*) FROM "transaction" WHERE account_id = ?').pluck().get(acc)).toBe(4);
  });

  it('carte à débit différé présentée comme un compte : rattachée à la carte de Budgeto', async () => {
    expect(carteDe({ cash_account_type: 'CARD', name: 'Visa Premier' })).toEqual({ last4: null });
    expect(carteDe({ account_id: { other: { identification: '4974 XXXX XXXX 1234', scheme_name: 'CPAN' } } })).toEqual({ last4: '1234' });
    expect(carteDe({ account_id: { other: { identification: '00040000099', scheme_name: 'BBAN' } }, cash_account_type: 'CACC' })).toBeNull();

    const CARTE = { uid: 'uid-carte', account_id: { other: { identification: '4974XXXXXXXX1234', scheme_name: 'CPAN' } }, cash_account_type: 'CARD', name: 'Visa Premier', currency: 'EUR', identification_hash: 'hc' };
    const AUTRE = { uid: 'uid-carte2', account_id: { other: { identification: '5132XXXXXXXX7777', scheme_name: 'CPAN' } }, cash_account_type: 'CARD', name: 'Mastercard Sam', currency: 'EUR', identification_hash: 'hc2' };
    const achats: EbTransaction[] = [
      tx('c1', { transaction_amount: { amount: '19.99', currency: 'EUR' }, transaction_date: '2026-11-28', booking_date: '2026-11-29', remittance_information: ['FNAC'] }),
      tx('c2', { transaction_amount: { amount: '42.50', currency: 'XXX' }, transaction_date: '2026-12-01', booking_date: '2026-12-02', remittance_information: ['SNCF CONNECT'] }),
      tx('c3', { transaction_amount: { amount: '5.00', currency: 'EUR' }, credit_debit_indicator: 'CRDT', transaction_date: '2026-12-01', booking_date: '2026-12-02', remittance_information: ['AVOIR DECATHLON'] }),
      // Remboursement mensuel au crédit de la carte : déjà sur le compte courant.
      tx('c4', { transaction_amount: { amount: '320.15', currency: 'EUR' }, credit_debit_indicator: 'CRDT', booking_date: '2026-11-30', remittance_information: ['PRELEVEMENT DEBIT DIFFERE'] }),
    ];
    const base = fakeEb(TXS);
    const fetcher: Fetcher = async (url, init) => {
      const u = new URL(url);
      const json = (b: unknown) => ({ ok: true, status: 200, json: async () => b, text: async () => JSON.stringify(b) });
      if (u.pathname === '/sessions' && init.method === 'POST')
        return json({ session_id: 'sess-1', access: { valid_until: '2027-03-04T00:00:00Z' }, accounts: [
          { uid: 'uid-1', account_id: { iban: IBAN }, name: 'Compte de chèques', currency: 'EUR', identification_hash: 'h1' }, CARTE, AUTRE] });
      if (u.pathname === '/accounts/uid-carte/transactions') return json({ transactions: achats });
      if (u.pathname === '/accounts/uid-carte2/transactions') return json({ transactions: [tx('d1', { transaction_amount: { amount: '8.00', currency: 'EUR' }, transaction_date: '2026-12-01' })] });
      return base(url, init);
    };
    const client = new EbClient(APP, fetcher);
    const db = memoryDb();
    const acc = createAccount(db, { nom: 'Courant', iban: IBAN });
    // Carte connue par le fichier Bourso, avec un achat déjà importé.
    const card = createCard(db, acc, '4974********1234');
    commitImport(db, [{ name: 'carte.csv', content: csvBrut([{ op: '2026-11-30', lib: 'CARTE 28/11/26 FNAC', amount: -1999, num: '4974********1234', compte: 'X' }]) }]);

    const { url, connexionId } = await startAuthorization(db, client, { banque: 'Banque Test', pays: 'FR', redirectUrl: 'https://x/retour-banque' });
    await completeAuthorization(db, client, { code: 'c', state: new URL(url).searchParams.get('state')! });
    const comptes = comptesConnexion(db, getConnexion(db, connexionId)!);
    expect(comptes.map((a) => [a.nom, a.carte, a.last4, a.accountId, a.cardId])).toEqual([
      ['Compte de chèques', false, null, acc, null],
      // Même fin de numéro qu'une carte de Budgeto : rattachée d'office.
      ['Visa Premier', true, '1234', null, card],
      ['Mastercard Sam', true, '7777', null, null],
    ]);
    const p = await previewConnexion(db, client, connexionId);
    expect(p.pret).toBe(false);
    // La carte à régler n'empêche pas d'importer le compte et l'autre carte.
    expect((await syncConnexion(db, client, connexionId)).nouvelles).toBe(4 + 2);

    // Seconde carte : nouvelle carte de Budgeto sur le compte courant.
    const sam = createCard(db, acc, '5132XXXXXXXX7777');
    setCarteLiee(db, connexionId, '5132XXXXXXXX7777', sam);
    const r = await syncConnexion(db, client, connexionId);
    const surCarte = db.prepare('SELECT libelle_brut, montant, date_achat, nature_op, account_id FROM "transaction" WHERE card_id = ? ORDER BY id');
    // FNAC déjà importée par le fichier ; le remboursement n'est pas un avoir.
    expect(surCarte.all(card)).toEqual([
      { libelle_brut: 'CARTE 28/11/26 FNAC', montant: -1999, date_achat: '2026-11-28', nature_op: 'carte', account_id: acc },
      { libelle_brut: 'SNCF CONNECT', montant: -4250, date_achat: '2026-12-01', nature_op: 'carte', account_id: acc },
      { libelle_brut: 'AVOIR DECATHLON', montant: 500, date_achat: '2026-12-01', nature_op: 'avoir_carte', account_id: acc },
    ]);
    expect(surCarte.all(sam)).toHaveLength(1);
    // Une fois réglée, la carte arrive avec tout son historique.
    expect(r.nouvelles).toBe(1);
    // Pas de solde de compte tiré de l'encours d'une carte.
    expect(db.prepare("SELECT COUNT(*) FROM account WHERE nom LIKE '%Visa%'").pluck().get()).toBe(0);
  });
});
