import { describe, expect, it, vi } from 'vitest';

// WebAuthn simulé : toute réponse de passkey est acceptée, avec un identifiant unique par appel.
let n = 0;
vi.mock('@simplewebauthn/server', async (orig) => ({
  ...(await orig<typeof import('@simplewebauthn/server')>()),
  verifyRegistrationResponse: async () => ({
    verified: true,
    registrationInfo: { credential: { id: `cred-${++n}`, publicKey: new Uint8Array([1]), counter: 0, transports: [] } },
  }),
}));

const { buildApp } = await import('../src/app.js');
const { loadConfig } = await import('../src/config.js');
const { saveQontoCredentials } = await import('../src/domain/qonto.js');
const { connecter, createAccount, memoryDb } = await import('./helpers.js');

async function instance(env: Record<string, string> = {}) {
  const db = memoryDb();
  const app = await buildApp(db, loadConfig({ ORIGIN: 'http://localhost:5173', ...env }));
  const admin = await connecter(db, app, 'Alex', 1, 1);
  db.prepare('UPDATE utilisateur SET admin = 1 WHERE id = ?').run(admin.uid);
  db.prepare("INSERT INTO main.credential (id, public_key, utilisateur_id) VALUES ('admin', x'01', ?)").run(admin.uid);
  return { db, app, admin };
}

/** Inscription complète (options puis vérification), comme le navigateur ; renvoie le cookie de session. */
async function inscrire(app: Awaited<ReturnType<typeof instance>>['app'], body: Record<string, string>) {
  const opt = await app.inject({ method: 'POST', url: '/api/auth/register/options', payload: body });
  if (opt.statusCode !== 200) return { status: opt.statusCode, body: opt.json() };
  const challenge = opt.cookies.find((c) => c.name === 'bg_chal')!;
  const res = await app.inject({ method: 'POST', url: '/api/auth/register/verify', cookies: { [challenge.name]: challenge.value }, payload: { response: {}, ...body } });
  const session = res.cookies.find((c) => c.name === 'bg_sid');
  return { status: res.statusCode, body: res.json(), cookies: session ? { [session.name]: session.value } : {} };
}

describe('inscription et administration de l’instance', () => {
  it('sans lien ni inscription libre, personne ne crée de compte', async () => {
    const { app } = await instance();
    expect((await app.inject({ method: 'GET', url: '/api/auth/status' })).json()).toMatchObject({ inscriptionLibre: false });
    expect((await inscrire(app, { inscription: 'libre', prenom: 'Zoé' })).status).toBe(401);
    expect((await inscrire(app, { inscription: 'faux', prenom: 'Zoé' })).status).toBe(401);
  });

  it('un lien de l’administrateur crée un compte et son propre espace, une seule fois', async () => {
    const { db, app, admin } = await instance();
    const lien = await app.inject({ method: 'POST', url: '/api/admin/inscriptions', cookies: admin.cookies, payload: { note: 'pour Zoé' } });
    const token = (lien.json().lien as string).split('/').pop()!;
    expect((await app.inject({ method: 'GET', url: `/api/auth/inscription/${token}` })).statusCode).toBe(200);
    expect((await inscrire(app, { inscription: token })).status).toBe(400); // prénom obligatoire
    const r = await inscrire(app, { inscription: token, prenom: 'Zoé', espace: 'Comptes de Zoé' });
    expect(r.status).toBe(200);
    expect(r.body.recoveryCodes).toHaveLength(10);
    const moi = (await app.inject({ method: 'GET', url: '/api/moi', cookies: r.cookies })).json();
    expect(moi).toMatchObject({ espace: { nom: 'Comptes de Zoé' }, personne: 'Zoé', gestion: 1, admin: 0 });
    expect(moi.espace.id).not.toBe(1);
    // Son espace est vide de données, avec les catégories par défaut.
    const meta = (await app.inject({ method: 'GET', url: '/api/meta', cookies: r.cookies })).json();
    expect(meta.accounts).toEqual([]);
    expect(meta.categories.length).toBeGreaterThan(50);
    // Le lien ne sert qu'une fois.
    expect((await inscrire(app, { inscription: token, prenom: 'Autre' })).status).toBe(401);
    const liste = (await app.inject({ method: 'GET', url: '/api/admin/inscriptions', cookies: admin.cookies })).json();
    expect(liste[0]).toMatchObject({ note: 'pour Zoé', etat: 'utilise', inscrit: 'Zoé' });
    expect(db.prepare('SELECT COUNT(*) FROM utilisateur').pluck().get()).toBe(2);
  });

  it('l’inscription libre s’active par INSCRIPTION_LIBRE, avec une limite par adresse', async () => {
    const { app } = await instance({ INSCRIPTION_LIBRE: '1' });
    expect((await app.inject({ method: 'GET', url: '/api/auth/status' })).json()).toMatchObject({ inscriptionLibre: true });
    for (let i = 0; i < 5; i++) expect((await inscrire(app, { inscription: 'libre', prenom: `P${i}` })).status).toBe(200);
    expect((await inscrire(app, { inscription: 'libre', prenom: 'P6' })).status).toBe(429);
  });

  it('seul l’administrateur voit les espaces et en supprime un, avec toutes ses données', async () => {
    const { db, app, admin } = await instance();
    const bob = await connecter(db, app, 'Bob', 1, 1);
    expect((await app.inject({ method: 'GET', url: '/api/admin/espaces', cookies: bob.cookies })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: '/api/admin/inscriptions', cookies: bob.cookies })).statusCode).toBe(403);
    // Un second espace, avec des données.
    const cree = await app.inject({ method: 'POST', url: '/api/espaces', cookies: bob.cookies, payload: { nom: 'À supprimer' } });
    const id = cree.json().id as number;
    createAccount(db, { numero: '123', nom: 'Compte' });
    const { avecEspace } = await import('../src/acces.js');
    avecEspace(id, () => createAccount(db, { numero: '456', nom: 'Compte B' }));
    const espaces = (await app.inject({ method: 'GET', url: '/api/admin/espaces', cookies: admin.cookies })).json().espaces;
    expect(espaces.map((e: { nom: string }) => e.nom)).toEqual(['Mon espace', 'À supprimer']);
    const suppr = (confirmation: string) => app.inject({ method: 'DELETE', url: `/api/admin/espaces/${id}`, cookies: admin.cookies, payload: { confirmation } });
    expect((await suppr('autre')).statusCode).toBe(400);
    expect((await suppr('À supprimer')).statusCode).toBe(200);
    expect(db.prepare('SELECT COUNT(*) FROM main.account WHERE espace_id = ?').pluck().get(id)).toBe(0);
    expect(db.prepare('SELECT COUNT(*) FROM main.category WHERE espace_id = ?').pluck().get(id)).toBe(0);
    expect(db.prepare('SELECT COUNT(*) FROM main.account WHERE espace_id = 1').pluck().get()).toBe(1);
    // Bob, qui y était, retombe dans l'espace qui lui reste.
    expect((await app.inject({ method: 'GET', url: '/api/moi', cookies: bob.cookies })).json().espace.id).toBe(1);
  });

  it('l’export de l’espace contient toutes ses données, sans les secrets bancaires', async () => {
    const { db, app, admin } = await instance();
    createAccount(db, { numero: '123', nom: 'Compte privé', visibilite: 'prive' } as never);
    saveQontoCredentials(db, { login: 'org', secret: 'tres-secret' });
    const res = await app.inject({ method: 'GET', url: '/api/espaces/courant/export', cookies: admin.cookies });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-disposition']).toMatch(/attachment; filename="budgeto-mon-espace-/);
    expect(res.json().tables.account).toHaveLength(1);
    expect(res.body).not.toContain('qonto_secret');
    expect(res.body).toContain('qonto_login');
    const bob = await connecter(db, app, 'Bob', 0, 1);
    expect((await app.inject({ method: 'GET', url: '/api/espaces/courant/export', cookies: bob.cookies })).statusCode).toBe(403);
  });
});
