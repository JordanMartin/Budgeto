/**
 * Faux Enable Banking pour essayer l'écran Import sans compte chez Enable Banking :
 *   npx tsx scripts/fake-enablebanking.ts [port=4010] [retour=http://localhost:5173/retour-banque]
 * puis lancer le serveur avec ENABLE_BANKING_API_URL=http://127.0.0.1:4010 et renseigner
 * n'importe quel identifiant d'application avec une clé RSA (openssl genrsa 2048).
 * Le JWT n'est pas vérifié. L'identification à la banque renvoie aussitôt vers l'adresse de retour.
 */
import { createServer } from 'node:http';

const port = Number(process.argv[2] ?? 4010);
const retour = process.argv[3] ?? 'http://localhost:5173/retour-banque';

const BANQUES = ['BNP Paribas', 'Boursorama', 'Caisse d’Épargne', 'Crédit Agricole', 'Crédit Mutuel', 'Fortuneo', 'La Banque Postale', 'LCL', 'Revolut', 'Société Générale'];
const COMPTES = [
  { uid: 'uid-courant', account_id: { iban: 'FR7630006000011234567890189' }, name: 'Compte de dépôt', currency: 'EUR', identification_hash: 'hash-courant' },
  { uid: 'uid-livret', account_id: { iban: 'FR7630006000019876543210012' }, name: 'Livret A', currency: 'EUR', identification_hash: 'hash-livret' },
  // Carte à débit différé présentée comme un compte, comme le font certaines banques.
  { uid: 'uid-carte', account_id: { other: { identification: process.env.FAKE_CARTE ?? '4810XXXXXXXX6565', scheme_name: 'CPAN' } }, cash_account_type: 'CARD', name: 'Visa Premier', currency: 'EUR', identification_hash: 'hash-carte' },
];

function operations(uid: string) {
  if (uid === 'uid-carte')
    return [
      ['2026-11-26', 'FNAC PARIS', -59.9], ['2026-11-28', 'SNCF CONNECT', -42.5], ['2026-12-01', 'PICARD SURGELES', -31.2], ['2026-11-30', 'PRELEVEMENT DEBIT DIFFERE', 412.35],
    ].map(([date, lib, amount], i) => ({
      entry_reference: `k${i}`, transaction_amount: { amount: Math.abs(amount as number).toFixed(2), currency: 'EUR' }, credit_debit_indicator: (amount as number) < 0 ? 'DBIT' : 'CRDT',
      status: 'BOOK', booking_date: date, value_date: date, transaction_date: date, remittance_information: [lib], bank_transaction_code: { code: 'CCRD' },
    }));
  if (uid === 'uid-livret')
    return [{ entry_reference: 'l1', transaction_amount: { amount: '200.00', currency: 'EUR' }, credit_debit_indicator: 'CRDT', status: 'BOOK', booking_date: '2026-11-10', value_date: '2026-11-10', remittance_information: ['VIR EPARGNE MENSUELLE'], bank_transaction_code: { code: 'RCDT' } }];
  const out = [];
  const libs: [string, number, string, string?][] = [
    ['CB CARREFOUR MARKET', -84.2, 'CCRD'], ['PRLV SEPA EDF', -96, 'RDDT'], ['CB SNCF CONNECT', -42.5, 'CCRD'], ['VIR SEPA SALAIRE ACME', 2800, 'RCDT'],
    ['CB BOULANGERIE DU PORT', -7.4, 'CCRD'], ['PRLV SEPA FREE MOBILE', -19.99, 'RDDT'], ['RETRAIT DAB', -40, 'CWDL'], ['CB PHARMACIE CENTRALE', -18.3, 'CCRD'],
  ];
  for (let d = 0; d < 40; d++) {
    const [lib, amount, code] = libs[d % libs.length];
    const date = new Date(Date.UTC(2026, 9, 25 + d)).toISOString().slice(0, 10);
    out.push({
      entry_reference: `c${d}`, transaction_amount: { amount: Math.abs(amount).toFixed(2), currency: 'EUR' }, credit_debit_indicator: amount < 0 ? 'DBIT' : 'CRDT',
      status: 'BOOK', booking_date: date, value_date: date, transaction_date: date, remittance_information: [lib], bank_transaction_code: { code },
    });
  }
  return out;
}

createServer((req, res) => {
  const u = new URL(req.url ?? '/', `http://127.0.0.1:${port}`);
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    const body = raw ? JSON.parse(raw) : {};
    const json = (b: unknown, status = 200) => (res.writeHead(status, { 'content-type': 'application/json' }), res.end(JSON.stringify(b)));
    if (u.pathname === '/application') return json({ name: 'Budgeto (maison)', environment: 'PRODUCTION', redirect_urls: [retour], active: true });
    if (u.pathname === '/aspsps') return json({ aspsps: BANQUES.map((name) => ({ name, country: u.searchParams.get('country') ?? 'FR', maximum_consent_validity: 15_552_000, psu_types: ['personal', 'business'] })) });
    if (u.pathname === '/auth') return json({ url: `http://127.0.0.1:${port}/banque?state=${encodeURIComponent(body.state)}`, authorization_id: 'auth-1' });
    if (u.pathname === '/banque') {
      res.writeHead(302, { location: `${retour}?code=code-demo&state=${encodeURIComponent(u.searchParams.get('state') ?? '')}` });
      return res.end();
    }
    if (u.pathname === '/sessions' && req.method === 'POST')
      return json({ session_id: `sess-${Date.now()}`, access: { valid_until: new Date(Date.now() + 180 * 86_400_000).toISOString() }, accounts: COMPTES });
    if (u.pathname.startsWith('/sessions/') && req.method === 'DELETE') return json({ message: 'OK' });
    const m = /^\/accounts\/([^/]+)\/(transactions|balances)$/.exec(u.pathname);
    if (m && m[2] === 'transactions') return json({ transactions: operations(m[1]), continuation_key: null });
    if (m) return json({ balances: [{ balance_type: 'CLBD', balance_amount: { amount: m[1] === 'uid-livret' ? '8200.00' : '2431.18', currency: 'EUR' } }] });
    json({ message: 'Not found' }, 404);
  });
}).listen(port, () => console.log(`Faux Enable Banking sur http://127.0.0.1:${port}, retour ${retour}`));
