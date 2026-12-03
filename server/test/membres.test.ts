import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import type { DB } from '../src/db.js';
import { memoryDb, personneId } from './helpers.js';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

/** Crée un utilisateur rattaché à une personne et ouvre sa session (par un code de récupération). */
export async function connecter(db: DB, app: Awaited<ReturnType<typeof buildApp>>, nom: string | null, gestion = 0) {
  const pid = nom ? personneId(db, nom) : null;
  const uid = Number(db.prepare('INSERT INTO utilisateur (personne_id, gestion) VALUES (?, ?)').run(pid, gestion).lastInsertRowid);
  const code = `code${uid}${Math.random().toString(16).slice(2, 10)}`;
  db.prepare('INSERT INTO recovery_code (hash, utilisateur_id) VALUES (?, ?)').run(sha(code), uid);
  const r = await app.inject({ method: 'POST', url: '/api/auth/recovery', payload: { code } });
  expect(r.statusCode).toBe(200);
  return { uid, pid, cookies: { bg_sid: r.cookies.find((c) => c.name === 'bg_sid')!.value } };
}

async function foyer() {
  const db = memoryDb();
  const app = await buildApp(db, loadConfig({ ORIGIN: 'http://localhost:5173' }));
  const alex = await connecter(db, app, 'Alex', 1);
  const sam = await connecter(db, app, 'Sam', 0);
  return { db, app, alex, sam };
}

describe('Membres du foyer', () => {
  it('chaque utilisateur voit son identité et retrouve sa dernière vue', async () => {
    const { app, alex, sam } = await foyer();
    expect((await app.inject({ method: 'GET', url: '/api/moi', cookies: alex.cookies })).json()).toMatchObject({ personne: 'Alex', gestion: 1, vue: 'foyer' });
    await app.inject({ method: 'PATCH', url: '/api/moi', cookies: sam.cookies, payload: { vue: 'moi' } });
    expect((await app.inject({ method: 'GET', url: '/api/moi', cookies: sam.cookies })).json()).toMatchObject({ personne: 'Sam', gestion: 0, vue: 'moi' });
    expect((await app.inject({ method: 'GET', url: '/api/moi', cookies: alex.cookies })).json().vue).toBe('foyer');
  });

  it('seul un membre « gestion » invite ; le lien donne le prénom et ne sert qu’une personne sans connexion', async () => {
    const { db, app, alex, sam } = await foyer();
    const lea = personneId(db, 'Léa');
    expect((await app.inject({ method: 'POST', url: '/api/foyer/invitations', cookies: sam.cookies, payload: { personne_id: lea } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: '/api/foyer/invitations', cookies: alex.cookies, payload: { personne_id: sam.pid } })).statusCode).toBe(400);
    const inv = (await app.inject({ method: 'POST', url: '/api/foyer/invitations', cookies: alex.cookies, payload: { personne_id: lea } })).json();
    expect(inv.lien).toMatch(/^http:\/\/localhost:5173\/#\/invitation\/[\w-]{20,}$/);
    const token = inv.lien.split('/').pop();
    expect((await app.inject({ method: 'GET', url: `/api/auth/invitation/${token}` })).json()).toMatchObject({ personne: 'Léa' });
    expect((await app.inject({ method: 'GET', url: '/api/auth/invitation/inconnu' })).statusCode).toBe(404);
    // Sans session, seule une invitation valide permet de créer une passkey (une fois le foyer créé).
    db.prepare("INSERT INTO credential (id, public_key, nom, utilisateur_id) VALUES ('a1', x'00', 'Mac', ?)").run(alex.uid);
    expect((await app.inject({ method: 'POST', url: '/api/auth/register/options', payload: {} })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/api/auth/register/options', payload: { invitation: token } })).statusCode).toBe(200);
    const membres = (await app.inject({ method: 'GET', url: '/api/foyer/membres', cookies: sam.cookies })).json().membres;
    expect(membres.map((m: { nom: string; utilisateur: unknown; invitation: unknown }) => [m.nom, !!m.utilisateur, !!m.invitation])).toEqual([
      ['Alex', true, false],
      ['Sam', true, false],
      ['Léa', false, true],
    ]);
    // Une nouvelle invitation remplace la précédente.
    await app.inject({ method: 'POST', url: '/api/foyer/invitations', cookies: alex.cookies, payload: { personne_id: lea } });
    expect((await app.inject({ method: 'GET', url: `/api/auth/invitation/${token}` })).statusCode).toBe(404);
  });

  it('retirer un membre coupe ses sessions ; on ne retire ni soi-même ni le dernier gestionnaire', async () => {
    const { app, alex, sam } = await foyer();
    expect((await app.inject({ method: 'DELETE', url: `/api/foyer/membres/${alex.uid}`, cookies: alex.cookies })).statusCode).toBe(400);
    expect((await app.inject({ method: 'PATCH', url: `/api/foyer/membres/${alex.uid}`, cookies: alex.cookies, payload: { gestion: false } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'PATCH', url: `/api/foyer/membres/${sam.uid}`, cookies: alex.cookies, payload: { gestion: true } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'PATCH', url: `/api/foyer/membres/${alex.uid}`, cookies: alex.cookies, payload: { gestion: false } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'DELETE', url: `/api/foyer/membres/${alex.uid}`, cookies: sam.cookies })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/meta', cookies: alex.cookies })).statusCode).toBe(401);
  });

  it('passkeys et codes de récupération sont propres à chaque utilisateur', async () => {
    const { db, app, alex, sam } = await foyer();
    db.prepare("INSERT INTO credential (id, public_key, nom, utilisateur_id) VALUES ('a1', x'00', 'Mac', ?), ('a2', x'00', 'Tél', ?), ('s1', x'00', 'Sam', ?)").run(alex.uid, alex.uid, sam.uid);
    const mine = (await app.inject({ method: 'GET', url: '/api/auth/credentials', cookies: sam.cookies })).json();
    expect(mine.credentials.map((c: { id: string }) => c.id)).toEqual(['s1']);
    expect((await app.inject({ method: 'DELETE', url: '/api/auth/credentials/s1', cookies: sam.cookies })).statusCode).toBe(400);
    // Sam ne peut pas retirer une passkey d'Alex.
    await app.inject({ method: 'DELETE', url: '/api/auth/credentials/a1', cookies: sam.cookies });
    expect(db.prepare('SELECT COUNT(*) FROM credential WHERE utilisateur_id = ?').pluck().get(alex.uid)).toBe(2);
    await app.inject({ method: 'POST', url: '/api/auth/recovery-codes', cookies: sam.cookies });
    expect(db.prepare('SELECT COUNT(*) FROM recovery_code WHERE utilisateur_id = ? AND used_at IS NULL').pluck().get(sam.uid)).toBe(10);
    expect(db.prepare('SELECT COUNT(*) FROM recovery_code WHERE utilisateur_id = ?').pluck().get(alex.uid)).toBe(1);
  });

  it('un utilisateur sans personne choisit une personne libre avant la vue Moi', async () => {
    const { db, app } = await foyer();
    const lea = personneId(db, 'Léa');
    const anon = await connecter(db, app, null, 0);
    const moi = (await app.inject({ method: 'GET', url: '/api/moi', cookies: anon.cookies })).json();
    expect(moi.libres.map((p: { nom: string }) => p.nom)).toEqual(['Léa']);
    expect((await app.inject({ method: 'PATCH', url: '/api/moi', cookies: anon.cookies, payload: { vue: 'moi' } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'PATCH', url: '/api/moi', cookies: anon.cookies, payload: { personne_id: personneId(db, 'Alex') } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'PATCH', url: '/api/moi', cookies: anon.cookies, payload: { personne_id: lea, vue: 'moi' } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/moi', cookies: anon.cookies })).json()).toMatchObject({ personne: 'Léa', vue: 'moi' });
  });
});
