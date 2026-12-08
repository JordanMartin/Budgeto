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
  db.prepare("UPDATE main.account SET visibilite = 'totaux' WHERE id = ?").run(courant);
  db.prepare("UPDATE main.account SET visibilite = 'prive' WHERE id = ?").run(secret);
  const carte = createCard(db, secret, '4810********7311', 'immediate', 'Alex');
  db.prepare("INSERT INTO main.category (nom) VALUES ('Loisirs')").run();
  const line = (num: string, op: string, lib: string, amount: number) => ({ op, lib, amount, num, compte: 'Banque', solde: 0, cat: 'Loisirs', parent: 'Loisirs' });
  commitImport(db, [
    { name: 'a.csv', content: csvBrut([line(ALEX, '2026-11-04', 'PRLV DETAIL-TOTAUX-WYK', -5555)]) },
    { name: 'b.csv', content: csvBrut([line(SECRET, '2026-11-05', 'CARTE 05/11/26 SECRET-PRIVE-XQZ CB*7311', -777777), line(SECRET, '2026-11-06', 'VIR VERS JOINT', -10000)]) },
    { name: 'c.csv', content: csvBrut([line(JOINT, '2026-11-06', 'VIR RECU', 10000), line(JOINT, '2026-11-07', 'PRLV LOYER', -90000)]) },
    { name: 'd.csv', content: csvBrut([line(SAM, '2026-11-08', 'PRLV SPORT', -3000)]) },
  ]);
  db.prepare("INSERT INTO main.recurring (nom, libelle_op, libelle_valeur, account_id) VALUES ('CHARGE-SECRETE-K', 'contient', 'SECRET-PRIVE', ?)").run(secret);
  db.prepare("INSERT INTO main.balance_snapshot (account_id, date, montant, source) VALUES (?, '2026-11-30', 4242424, 'manual')").run(secret);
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
      '/api/foyer/membres', '/api/imports', '/api/instruments', '/api/placements', '/api/marchands', '/api/revue', '/api/anomalies',
      '/api/dashboard?mois=2026-11', '/api/budgets?mois=2026-11', '/api/budget/balance?mois=2026-11', '/api/recurring?mois=2026-11', '/api/recurring?mois=2026-11&sens=credit',
      '/api/recurring/detect', '/api/recurring/detect?sens=credit', '/api/demarrage', '/api/demarrage/comptes', '/api/comptes-exclus',
      '/api/budget/pilotage?mois=2026-11', '/api/budget/annee?annee=2026', '/api/projets?mois=2026-11', '/api/budget/reglages',
      `/api/transactions?${MOIS}&types=normal,transfert_interne,reglement_carte`, `/api/transactions?q=SECRET`, `/api/transactions?accounts=${f.secret}`,
      `/api/transactions/groupes?${MOIS}`, `/api/transactions/export?${MOIS}&types=normal,transfert_interne,reglement_carte`,
      '/api/stats?from=2026-11&to=2026-11', '/api/alimentation?from=2026-11&to=2026-11',
      `/api/accounts/${f.secret}/balances`, `/api/placements/${f.secret}`, `/api/transactions/${f.txSecret}/splits`, `/api/transactions/${f.txTotaux}/splits`,
      '/api/anomalies/diagnostic', '/api/qonto', '/api/enablebanking', `/api/accounts/${f.secret}/suppression`, `/api/accounts/${f.courant}/suppression`,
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

  it('titulaires, visibilité et suppression : réservés aux titulaires et aux membres qui gèrent le foyer', async () => {
    const f = await foyer();
    const s = f.sam.cookies;
    const sam = personneId(f.db, 'Sam');
    const alexP = personneId(f.db, 'Alex');
    const livret = createAccount(f.db, { nom: 'Livret Alex', nature: 'external', titulaires: ['Alex'] });
    const sansTitulaire = createAccount(f.db, { nom: 'Compte commun ancien', nature: 'external' });
    const joint = f.db.prepare("SELECT id FROM account WHERE nom = 'Joint'").pluck().get() as number;
    const patch = (cookies: Record<string, string>, id: number, payload: Record<string, unknown>) =>
      f.app.inject({ method: 'PATCH', url: `/api/accounts/${id}`, cookies, payload });
    // Sam ne peut pas se déclarer titulaire du compte d'Alex, ni le rendre privé, ni le supprimer.
    expect((await patch(s, livret, { titulaires: [sam] })).statusCode).toBe(403);
    expect((await patch(s, livret, { titulaires: [alexP, sam] })).statusCode).toBe(403);
    expect((await patch(s, livret, { visibilite: 'prive' })).statusCode).toBe(403);
    expect((await f.app.inject({ method: 'DELETE', url: `/api/accounts/${livret}`, cookies: s })).statusCode).toBe(403);
    expect((await f.app.inject({ method: 'GET', url: `/api/accounts/${livret}/suppression`, cookies: s })).json().autorise).toBe(false);
    expect(f.db.prepare('SELECT COUNT(*) FROM account_titulaire WHERE account_id = ?').pluck().get(livret)).toBe(1);
    // Les autres champs restent modifiables par qui voit le compte en détail.
    expect((await patch(s, livret, { icone: 'piggy-bank', titulaires: [alexP] })).statusCode).toBe(200);
    // Compte sans titulaire : seul un membre qui gère le foyer en désigne.
    expect((await patch(s, sansTitulaire, { titulaires: [sam] })).statusCode).toBe(403);
    expect((await patch(f.alex.cookies, sansTitulaire, { titulaires: [sam] })).statusCode).toBe(200);
    // Compte joint : Sam ne retire pas Alex, mais peut s'en retirer lui-même.
    expect((await patch(s, joint, { titulaires: [sam] })).statusCode).toBe(403);
    expect((await patch(s, joint, { titulaires: [alexP] })).statusCode).toBe(200);
    // Un membre qui gère le foyer règle titulaires et visibilité d'un compte qu'il voit.
    expect((await patch(f.alex.cookies, joint, { titulaires: [alexP, sam], visibilite: 'tout' })).statusCode).toBe(200);
  });

  it('historique des imports : seulement les comptes visibles ; annulation par qui a importé, les titulaires ou la gestion', async () => {
    const f = await foyer();
    const s = f.sam.cookies;
    const batch = (nom: string) => f.db.prepare('SELECT id FROM import_batch WHERE nom_fichier = ?').pluck().get(nom) as number;
    const list = (await f.app.inject({ method: 'GET', url: '/api/imports', cookies: s })).json() as { id: number; nom_fichier: string; annulable: boolean }[];
    expect(list.map((b) => b.nom_fichier).sort()).toEqual(['a.csv', 'c.csv', 'd.csv']);
    expect(Object.fromEntries(list.map((b) => [b.nom_fichier, b.annulable]))).toEqual({ 'a.csv': false, 'c.csv': true, 'd.csv': true });
    const cancel = (cookies: Record<string, string>, nom: string) => f.app.inject({ method: 'POST', url: `/api/imports/${batch(nom)}/cancel`, cookies });
    expect((await cancel(s, 'b.csv')).statusCode).toBe(404);
    expect((await cancel(s, 'a.csv')).statusCode).toBe(403);
    expect(f.db.prepare('SELECT COUNT(*) FROM "transaction" WHERE import_batch_id IN (?, ?)').pluck().get(batch('a.csv'), batch('b.csv'))).toBe(3);
    expect((await cancel(s, 'd.csv')).statusCode).toBe(200);
    // L'import annulé reste visible (et n'est plus annulable).
    const apres = (await f.app.inject({ method: 'GET', url: '/api/imports', cookies: s })).json() as { nom_fichier: string; annulable: boolean; statut: string }[];
    expect(apres.find((b) => b.nom_fichier === 'd.csv')).toMatchObject({ statut: 'cancelled', annulable: false });
    // Alex (gestion, titulaire) voit et annule tout.
    expect((await f.app.inject({ method: 'GET', url: '/api/imports', cookies: f.alex.cookies })).json()).toHaveLength(4);
    expect((await cancel(f.alex.cookies, 'b.csv')).statusCode).toBe(200);
  });

  it('charges fixes : pas d’écriture sur la charge d’un compte invisible, ni vers ce compte', async () => {
    const f = await foyer();
    const s = f.sam.cookies;
    const secrete = f.db.prepare("SELECT id FROM recurring WHERE nom = 'CHARGE-SECRETE-K'").pluck().get() as number;
    expect((await f.app.inject({ method: 'PATCH', url: `/api/recurring/${secrete}`, cookies: s, payload: { nom: 'x' } })).statusCode).toBe(404);
    expect((await f.app.inject({ method: 'DELETE', url: `/api/recurring/${secrete}`, cookies: s })).statusCode).toBe(404);
    expect(f.db.prepare('SELECT nom FROM recurring WHERE id = ?').pluck().get(secrete)).toBe('CHARGE-SECRETE-K');
    const base = { nom: 'Sport', libelle_op: 'contient', libelle_valeur: 'SPORT' };
    expect((await f.app.inject({ method: 'POST', url: '/api/recurring', cookies: s, payload: { ...base, account_id: f.secret } })).statusCode).toBe(404);
    expect((await f.app.inject({ method: 'POST', url: '/api/recurring', cookies: s, payload: { ...base, account_id: f.courant } })).statusCode).toBe(403);
    const courantSam = f.db.prepare("SELECT id FROM account WHERE nom = 'Courant Sam'").pluck().get() as number;
    const r = await f.app.inject({ method: 'POST', url: '/api/recurring', cookies: s, payload: { ...base, account_id: courantSam } });
    expect(r.statusCode).toBe(200);
    expect((await f.app.inject({ method: 'PATCH', url: `/api/recurring/${r.json().id}`, cookies: s, payload: { account_id: f.secret } })).statusCode).toBe(404);
    expect((await f.app.inject({ method: 'PATCH', url: `/api/recurring/${r.json().id}`, cookies: s, payload: { nom: 'Sport (club)' } })).statusCode).toBe(200);
    // Alex, titulaire, la modifie.
    expect((await f.app.inject({ method: 'PATCH', url: `/api/recurring/${secrete}`, cookies: f.alex.cookies, payload: { nom: 'CHARGE-SECRETE-K2' } })).statusCode).toBe(200);
  });

  it('personnes, seuil d’achat ponctuel, Qonto et Enable Banking : réservés aux membres qui gèrent le foyer', async () => {
    const f = await foyer();
    const s = f.sam.cookies;
    const alexP = personneId(f.db, 'Alex');
    const refus: [string, string, Record<string, unknown>?][] = [
      ['POST', '/api/personnes', { nom: 'Intrus' }],
      ['PATCH', `/api/personnes/${alexP}`, { nom: 'Renommé' }],
      ['DELETE', `/api/personnes/${alexP}`],
      ['PUT', '/api/budget/reglages', { seuil: 1000 }],
      ['PUT', '/api/qonto', { login: 'x', secret: 'y' }],
      ['DELETE', '/api/qonto'],
      ['POST', '/api/qonto/ignores', { iban: 'FR76' }],
      ['DELETE', '/api/qonto/ignores/FR76'],
      ['PUT', '/api/enablebanking/application', { appId: 'x', privateKey: 'y' }],
      ['DELETE', '/api/enablebanking/application'],
      ['GET', '/api/enablebanking/banques?pays=FR'],
      ['POST', '/api/enablebanking/connexions', { banque: 'X', pays: 'FR' }],
      ['POST', '/api/enablebanking/connexions/1/renouveler'],
      ['POST', '/api/enablebanking/retour', { code: 'c', state: 's' }],
      ['DELETE', '/api/enablebanking/connexions/1'],
      ['POST', '/api/enablebanking/connexions/1/ignores', { numero: 'FR76' }],
      ['DELETE', '/api/enablebanking/connexions/1/ignores/FR76'],
      ['PUT', '/api/enablebanking/connexions/1/cartes', { numero: 'X', cardId: 1 }],
    ];
    for (const [method, url, payload] of refus)
      expect((await f.app.inject({ method: method as 'POST', url, cookies: s, payload })).statusCode, `${method} ${url}`).toBe(403);
    expect(f.db.prepare('SELECT nom FROM personne WHERE id = ?').pluck().get(alexP)).toBe('Alex');
    expect((await f.app.inject({ method: 'POST', url: '/api/personnes', cookies: f.alex.cookies, payload: { nom: 'Léo' } })).statusCode).toBe(200);
    expect((await f.app.inject({ method: 'PUT', url: '/api/budget/reglages', cookies: f.alex.cookies, payload: { seuil: 1000 } })).statusCode).toBe(200);
  });

  it('les compteurs ne trahissent pas un compte privé', async () => {
    const f = await foyer();
    f.db.prepare('UPDATE main."transaction" SET a_verifier = 1 WHERE id = ?').run(f.txSecret);
    const personnes = async (cookies: Record<string, string>) =>
      ((await f.app.inject({ method: 'GET', url: '/api/personnes', cookies })).json() as { nom: string; usage: Record<string, number> }[]).find((p) => p.nom === 'Alex')!.usage;
    expect(await personnes(f.sam.cookies)).toMatchObject({ comptes: 2, cartes: 0 });
    expect(await personnes(f.alex.cookies)).toMatchObject({ comptes: 3, cartes: 1 });
    const marquees = async (cookies: Record<string, string>) => (await f.app.inject({ method: 'GET', url: '/api/meta', cookies })).json().marquees;
    expect(await marquees(f.sam.cookies)).toBe(0);
    expect(await marquees(f.alex.cookies)).toBe(1);
  });
});
