import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { memoryDb } from './helpers.js';

describe('API', () => {
  it('refuse toutes les routes métier sans authentification', async () => {
    const app = await buildApp(memoryDb(), loadConfig({ ORIGIN: 'http://localhost:5173' }));
    for (const url of ['/api/transactions', '/api/overview', '/api/anomalies', '/api/meta', '/api/imports', '/api/accounts', '/api/auth/credentials']) {
      const r = await app.inject({ method: 'GET', url });
      expect(r.statusCode, url).toBe(401);
    }
    const post = await app.inject({ method: 'POST', url: '/api/import', payload: { files: [] } });
    expect(post.statusCode).toBe(401);
    const status = await app.inject({ method: 'GET', url: '/api/auth/status' });
    expect(status.json()).toEqual({ authenticated: false, setupRequired: true });
  });

  it('ouvre une session avec un code de récupération valide, une seule fois', async () => {
    const db = memoryDb();
    const { createHash } = await import('node:crypto');
    db.prepare('INSERT INTO recovery_code (hash) VALUES (?)').run(createHash('sha256').update('abcd1234ef56').digest('hex'));
    const app = await buildApp(db, loadConfig({ ORIGIN: 'http://localhost:5173' }));
    const ok = await app.inject({ method: 'POST', url: '/api/auth/recovery', payload: { code: 'ABCD-1234-ef56' } });
    expect(ok.statusCode).toBe(200);
    const cookie = ok.cookies.find((c) => c.name === 'bg_sid')!;
    const r = await app.inject({ method: 'GET', url: '/api/overview', cookies: { bg_sid: cookie.value } });
    expect(r.statusCode).toBe(200);
    const again = await app.inject({ method: 'POST', url: '/api/auth/recovery', payload: { code: 'abcd-1234-ef56' } });
    expect(again.statusCode).toBe(401);
  });
});
