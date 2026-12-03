import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { memoryDb } from './helpers.js';

async function session() {
  const db = memoryDb();
  db.prepare('INSERT INTO recovery_code (hash) VALUES (?)').run(createHash('sha256').update('abcd1234ef56').digest('hex'));
  const app = await buildApp(db, loadConfig({ ORIGIN: 'http://localhost:5173' }));
  const ok = await app.inject({ method: 'POST', url: '/api/auth/recovery', payload: { code: 'abcd1234ef56' } });
  return { app, cookies: { bg_sid: ok.cookies.find((c) => c.name === 'bg_sid')!.value } };
}

describe('icônes des catégories et des comptes', () => {
  it('enregistre, renvoie dans /api/meta et remet à automatique une icône de catégorie', async () => {
    const { app, cookies } = await session();
    const created = await app.inject({ method: 'POST', url: '/api/categories', cookies, payload: { nom: 'Courses', icone: 'cart' } });
    const id = created.json().id;
    let meta = (await app.inject({ method: 'GET', url: '/api/meta', cookies })).json();
    expect(meta.categories.find((c: { id: number }) => c.id === id).icone).toBe('cart');
    await app.inject({ method: 'PATCH', url: `/api/categories/${id}`, cookies, payload: { icone: '' } });
    meta = (await app.inject({ method: 'GET', url: '/api/meta', cookies })).json();
    expect(meta.categories.find((c: { id: number }) => c.id === id).icone).toBeNull();
  });

  it('refuse un nom d’icône invalide', async () => {
    const { app, cookies } = await session();
    const r = await app.inject({ method: 'POST', url: '/api/categories', cookies, payload: { nom: 'X', icone: '<svg>' } });
    expect(r.statusCode).toBe(400);
    const acc = await app.inject({ method: 'POST', url: '/api/accounts', cookies, payload: { nom: 'Compte', nature: 'external', icone: 'Wallet Icon' } });
    expect(acc.statusCode).toBe(400);
  });

  it('enregistre l’icône d’un compte', async () => {
    const { app, cookies } = await session();
    const { id } = (await app.inject({ method: 'POST', url: '/api/accounts', cookies, payload: { nom: 'Assurance vie', nature: 'external', groupe_360: 'placement', icone: 'shield' } })).json();
    const meta = (await app.inject({ method: 'GET', url: '/api/meta', cookies })).json();
    expect(meta.accounts.find((a: { id: number }) => a.id === id).icone).toBe('shield');
  });
});
