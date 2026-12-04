import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { commitImport } from '../src/domain/importer.js';
import { connecter, createAccount, createCard, csvBrut, memoryDb, personneId } from './helpers.js';

const ALEX = '00040000021';
const SECRET = '00040000022';
const JOINT = '00040000023';
const SAM = '00040000024';

/**
 * Foyer « chacun ses comptes » : Alex partage les totaux de son courant, garde un compte privé ;
 * Sam ne doit jamais voir le détail du premier ni rien du second.
 */
async function foyer() {
  const db = memoryDb();
  const courant = createAccount(db, { numero: ALEX, nom: 'Courant Alex', titulaires: ['Alex'] });
  const secret = createAccount(db, { numero: SECRET, nom: 'Coffre-XQZ', titulaires: ['Alex'] });
  createAccount(db, { numero: JOINT, nom: 'Joint', titulaires: ['Alex', 'Sam'] });
  createAccount(db, { numero: SAM, nom: 'Courant Sam', titulaires: ['Sam'] });
  db.prepare("UPDATE account SET visibilite = 'totaux' WHERE id = ?").run(courant);
  db.prepare("UPDATE account SET visibilite = 'prive' WHERE id = ?").run(secret);
  const carte = createCard(db, secret, '4810********7311', 'immediate', 'Alex');
  db.prepare("INSERT INTO category (nom) VALUES ('Loisirs')").run();
  const line = (num: string, op: string, lib: string, amount: number) => ({ op, lib, amount, num, compte: 'Banque', solde: 0, cat: 'Loisirs', parent: 'Loisirs' });
  commitImport(db, [
    { name: 'a.csv', content: csvBrut([line(ALEX, '2026-11-04', 'PRLV DETAIL-TOTAUX-WYK', -5555)]) },
    { name: 'b.csv', content: csvBrut([line(SECRET, '2026-11-05', 'CARTE 05/11/26 SECRET-PRIVE-XQZ CB*7311', -777777), line(SECRET, '2026-11-06', 'VIR VERS JOINT', -10000)]) },
    { name: 'c.csv', content: csvBrut([line(JOINT, '2026-11-06', 'VIR RECU', 10000), line(JOINT, '2026-11-07', 'PRLV LOYER', -90000)]) },
    { name: 'd.csv', content: csvBrut([line(SAM, '2026-11-08', 'PRLV SPORT', -3000)]) },
  ]);
  db.prepare("INSERT INTO recurring (nom, libelle_op, libelle_valeur, account_id) VALUES ('CHARGE-SECRETE-K', 'contient', 'SECRET-PRIVE', ?)").run(secret);
  db.prepare("INSERT INTO balance_snapshot (account_id, date, montant, source) VALUES (?, '2026-11-30', 4242424, 'manual')").run(secret);
  const app = await buildApp(db, loadConfig({ ORIGIN: 'http://localhost:5173' }));
  const alex = await connecter(db, app, 'Alex', 1);
  const sam = await connecter(db, app, 'Sam');
  const tx = (lib: string) => db.prepare('SELECT id FROM "transaction" WHERE libelle_brut LIKE ?').pluck().get(`%${lib}%`) as number;
  return { db, app, alex, sam, courant, secret, carte, txSecret: tx('SECRET-PRIVE'), txTotaux: tx('DETAIL-TOTAUX') };
}

const MOIS = 'from=2026-11-01&to=2026-11-30';

describe('visibilité des comptes', () => {
  it('aucune route ne laisse passer un compte privé, ni le détail d’un compte « totaux »', async () => {
    const f = await foyer();
    const urls = [
      '/api/meta', '/api/moi', '/api/accounts', '/api/overview', '/api/cards', '/api/categories', '/api/categorisation', '/api/personnes',
      '/api/foyer/membres', '/api/imports', '/api/instruments', '/api/placements', '/api/rules', '/api/anomalies',
      '/api/dashboard?mois=2026-11', '/api/budgets?mois=2026-11', '/api/budget/balance?mois=2026-11', '/api/recurring?mois=2026-11', '/api/recurring?mois=2026-11&sens=credit',
      '/api/recurring/detect', '/api/recurring/detect?sens=credit',
      '/api/budget/pilotage?mois=2026-11', '/api/budget/annee?annee=2026', '/api/projets?mois=2026-11', '/api/budget/reglages',
      `/api/transactions?${MOIS}&types=normal,transfert_interne,reglement_carte`, `/api/transactions?q=SECRET`, `/api/transactions?accounts=${f.secret}`,
      `/api/transactions/groupes?${MOIS}`, `/api/transactions/export?${MOIS}&types=normal,transfert_interne,reglement_carte`,
      '/api/stats?from=2026-11&to=2026-11', '/api/alimentation?from=2026-11&to=2026-11',
      `/api/accounts/${f.secret}/balances`, `/api/placements/${f.secret}`, `/api/transactions/${f.txSecret}/splits`, `/api/transactions/${f.txTotaux}/splits`,
      '/api/anomalies/diagnostic', `/api/accounts/${f.secret}/suppression`, `/api/accounts/${f.courant}/suppression`,
    ];
    for (const vue of ['foyer', 'moi']) {
      await f.app.inject({ method: 'PATCH', url: '/api/moi', cookies: f.sam.cookies, payload: { vue } });
      for (const url of urls) {
        const r = await f.app.inject({ method: 'GET', url, cookies: f.sam.cookies });
        expect(r.statusCode, url).toBeLessThan(500);
        for (const secret of ['SECRET-PRIVE', 'Coffre-XQZ', 'CHARGE-SECRETE', '777777', '7777,77', '42424', '7311', 'DETAIL-TOTAUX'])
          expect(r.body.includes(secret), `${url} (${vue}) contient ${secret}`).toBe(false);
      }
    }
    // Alex voit tout.
    const all = await f.app.inject({ method: 'GET', url: `/api/transactions?${MOIS}`, cookies: f.alex.cookies });
    expect(all.body).toContain('SECRET-PRIVE');
    expect(all.body).toContain('DETAIL-TOTAUX');
  });

  it('les totaux comptent le compte « totaux » mais pas le compte privé', async () => {
    const f = await foyer();
    const stats = async (cookies: Record<string, string>) => (await f.app.inject({ method: 'GET', url: '/api/stats?from=2026-11&to=2026-11', cookies })).json().total.depenses;
    expect(await stats(f.sam.cookies)).toBe(5555 + 90000 + 3000);
    expect(await stats(f.alex.cookies)).toBe(5555 + 777777 + 90000 + 3000);
    const meta = (await f.app.inject({ method: 'GET', url: '/api/meta', cookies: f.sam.cookies })).json();
    expect(meta.accounts.find((a: { id: number }) => a.id === f.courant)).toMatchObject({ acces: 1, visibilite: 'totaux' });
  });

  it('écritures refusées hors du détail ; la visibilité se règle par les titulaires', async () => {
    const f = await foyer();
    const s = f.sam.cookies;
    expect((await f.app.inject({ method: 'PATCH', url: `/api/transactions/${f.txSecret}`, cookies: s, payload: { note: 'x' } })).statusCode).toBe(404);
    expect((await f.app.inject({ method: 'PATCH', url: `/api/transactions/${f.txTotaux}`, cookies: s, payload: { note: 'x' } })).statusCode).toBe(404);
    expect((await f.app.inject({ method: 'PATCH', url: `/api/accounts/${f.secret}`, cookies: s, payload: { visibilite: 'tout' } })).statusCode).toBe(404);
    expect((await f.app.inject({ method: 'PATCH', url: `/api/accounts/${f.courant}`, cookies: s, payload: { visibilite: 'tout' } })).statusCode).toBe(403);
    expect((await f.app.inject({ method: 'PATCH', url: `/api/cards/${f.carte}`, cookies: s, payload: { nom: 'x' } })).statusCode).toBe(404);
    expect((await f.app.inject({ method: 'POST', url: `/api/accounts/${f.secret}/balances`, cookies: s, payload: { date: '2026-11-30', montant: 1 } })).statusCode).toBe(404);
    // Alex rend son compte visible : Sam le voit.
    expect((await f.app.inject({ method: 'PATCH', url: `/api/accounts/${f.secret}`, cookies: f.alex.cookies, payload: { visibilite: 'tout' } })).statusCode).toBe(200);
    expect((await f.app.inject({ method: 'GET', url: `/api/transactions?q=SECRET`, cookies: s })).json().total).toBe(1);
  });

  it('foyer « chacun ses comptes » : un nouveau compte ne partage que ses totaux', async () => {
    const f = await foyer();
    expect((await f.app.inject({ method: 'PUT', url: '/api/foyer/organisation', cookies: f.sam.cookies, payload: { organisation: 'separe' } })).statusCode).toBe(403);
    await f.app.inject({ method: 'PUT', url: '/api/foyer/organisation', cookies: f.alex.cookies, payload: { organisation: 'separe' } });
    const r = (await f.app.inject({ method: 'POST', url: '/api/accounts', cookies: f.sam.cookies, payload: { nom: 'Livret Sam', nature: 'external', titulaires: [personneId(f.db, 'Sam')] } })).json();
    expect(f.db.prepare('SELECT visibilite FROM account WHERE id = ?').pluck().get(r.id)).toBe('totaux');
  });
});
