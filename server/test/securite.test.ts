import { describe, expect, it } from 'vitest';
import { buildApp, masquerJetons } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { Limiteur } from '../src/limiteur.js';
import { memoryDb } from './helpers.js';

describe('sécurité de l’authentification', () => {
  it('un vrai domaine exige un code d’installation pour créer le premier compte', async () => {
    expect(loadConfig({ ORIGIN: 'http://localhost:8080' }).setupToken).toBeNull();
    expect(loadConfig({ ORIGIN: 'https://budgeto.exemple.fr' }).setupToken).toMatch(/^[\w-]{12}$/);
    const app = await buildApp(memoryDb(), loadConfig({ ORIGIN: 'https://budgeto.exemple.fr', SETUP_TOKEN: 'secret-install' }));
    expect((await app.inject({ method: 'GET', url: '/api/auth/status' })).json()).toMatchObject({ setupRequired: true, setupCodeRequired: true });
    const sans = await app.inject({ method: 'POST', url: '/api/auth/register/options', payload: {} });
    expect(sans.statusCode).toBe(401);
    expect(sans.json().error).toMatch(/installation/);
    expect((await app.inject({ method: 'POST', url: '/api/auth/register/options', payload: { setupCode: 'faux' } })).statusCode).toBe(401);
    const ok = await app.inject({ method: 'POST', url: '/api/auth/register/options', payload: { setupCode: 'secret-install' } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().authenticatorSelection.userVerification).toBe('required');
  });

  it('localhost garde le premier lancement sans code', async () => {
    const app = await buildApp(memoryDb(), loadConfig({ ORIGIN: 'http://localhost:5173' }));
    expect((await app.inject({ method: 'GET', url: '/api/auth/status' })).json().setupCodeRequired).toBe(false);
    expect((await app.inject({ method: 'POST', url: '/api/auth/register/options', payload: {} })).statusCode).toBe(200);
  });

  it('les échecs répétés de code de récupération sont bloqués (429)', async () => {
    const app = await buildApp(memoryDb(), loadConfig({ ORIGIN: 'http://localhost:5173' }));
    const essai = () => app.inject({ method: 'POST', url: '/api/auth/recovery', payload: { code: 'aaaa-bbbb-cccc' }, headers: { 'x-forwarded-for': '203.0.113.7' } });
    for (let i = 0; i < 10; i++) expect((await essai()).statusCode).toBe(401);
    expect((await essai()).statusCode).toBe(429);
    // Une autre adresse a encore ses essais.
    const autre = await app.inject({ method: 'POST', url: '/api/auth/recovery', payload: { code: 'x' }, headers: { 'x-forwarded-for': '198.51.100.2' } });
    expect(autre.statusCode).toBe(401);
  });

  it('le limiteur tient aussi au total et oublie après la fenêtre', () => {
    let t = 0;
    const l = new Limiteur(3, 5, 1000, () => t);
    for (let i = 0; i < 5; i++) l.echec(`ip${i}`);
    expect(l.bloque('nouvelle')).toBe(true);
    t = 1001;
    expect(l.bloque('nouvelle')).toBe(false);
    for (let i = 0; i < 3; i++) l.echec('a');
    expect(l.bloque('a')).toBe(true);
    expect(l.bloque('b')).toBe(false);
  });

  it('les jetons d’invitation sont masqués dans les logs', () => {
    expect(masquerJetons('/api/auth/invitation/AbC-123_xyz')).toBe('/api/auth/invitation/***');
    expect(masquerJetons('/api/transactions?mois=2026-12')).toBe('/api/transactions?mois=2026-12');
  });
});
