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
    expect(status.json()).toEqual({ authenticated: false, setupRequired: true, setupCodeRequired: false, inscriptionLibre: false });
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

describe('API V2', () => {
  async function session() {
    const db = memoryDb();
    const { createHash } = await import('node:crypto');
    db.prepare('INSERT INTO recovery_code (hash) VALUES (?)').run(createHash('sha256').update('abcd1234ef56').digest('hex'));
    const app = await buildApp(db, loadConfig({ ORIGIN: 'http://localhost:5173' }));
    const ok = await app.inject({ method: 'POST', url: '/api/auth/recovery', payload: { code: 'abcd1234ef56' } });
    const cookies = { bg_sid: ok.cookies.find((c) => c.name === 'bg_sid')!.value };
    return { db, app, cookies };
  }

  it('regroupe les opérations par commerçant (libellé affiché) et filtre sur l’un d’eux', async () => {
    const { db, app, cookies } = await session();
    const acc = Number(db.prepare("INSERT INTO main.account (nature, nom) VALUES ('imported', 'Perso')").run().lastInsertRowid);
    const ins = db.prepare('INSERT INTO main."transaction" (account_id, date_op, date_budget, montant, libelle_brut, libelle_suggere, empreinte) VALUES (?, ?, ?, ?, ?, ?, ?)');
    ins.run(acc, '2026-07-01', '2026-07-01', -2000, 'CARTE 01/07/26 AUCHAN CB*1', 'Auchan', 'a');
    ins.run(acc, '2026-07-09', '2026-07-09', -3000, 'CARTE 09/07/26 AUCHAN CB*1', 'AUCHAN', 'b');
    ins.run(acc, '2026-07-03', '2026-07-03', -9000, 'PRLV AMAZON', 'Amazon', 'c');
    ins.run(acc, '2026-07-05', '2026-07-05', 100000, 'VIR SALAIRE', 'Salaire', 'd');
    const g = (await app.inject({ method: 'GET', url: '/api/transactions/groupes?sens=debit&from=2026-07-01&to=2026-07-31', cookies })).json();
    expect(g.total).toBe(2);
    expect(g.groupes.map((x: { libelle: string; nb: number; total: number }) => [x.nb, x.total])).toEqual([[1, -9000], [2, -5000]]);
    expect(g.groupes[1].derniere).toBe('2026-07-09');
    const tx = (await app.inject({ method: 'GET', url: `/api/transactions?libelle=${encodeURIComponent('auchan')}`, cookies })).json();
    expect(tx.total).toBe(2);
  });

  it('une correction « toujours » apprend le marchand : ses autres opérations suivent', async () => {
    const { db, app, cookies } = await session();
    const acc = Number(db.prepare("INSERT INTO main.account (nature, nom) VALUES ('imported', 'Perso')").run().lastInsertRowid);
    const ins = db.prepare('INSERT INTO main."transaction" (account_id, date_op, date_budget, montant, libelle_brut, empreinte) VALUES (?, ?, ?, ?, ?, ?)');
    const a = Number(ins.run(acc, '2026-07-01', '2026-07-01', -2000, 'CARTE 01/07/26 PICARD SURGELES CB*9211', 'a').lastInsertRowid);
    ins.run(acc, '2026-08-01', '2026-08-01', -3000, 'CARTE 01/08/26 PICARD SURGELES CB*9211', 'b');
    const cat = Number(db.prepare("INSERT INTO main.category (nom) VALUES ('Courses')").run().lastInsertRowid);
    const pattern = await app.inject({ method: 'GET', url: `/api/rules/pattern?libelle=${encodeURIComponent('CARTE 01/07/26 PICARD SURGELES CB*9211')}`, cookies });
    expect(pattern.json()).toEqual({ valeur: 'PICARD SURGELES' });
    const r = await app.inject({ method: 'PATCH', url: `/api/transactions/${a}`, cookies, payload: { category_id: cat, apprendre: true } });
    expect(r.statusCode).toBe(200);
    expect(db.prepare('SELECT category_id, category_source FROM "transaction" ORDER BY id').all()).toEqual([
      { category_id: cat, category_source: 'marchand' },
      { category_id: cat, category_source: 'marchand' },
    ]);
    const carnet = (await app.inject({ method: 'GET', url: '/api/marchands', cookies })).json();
    expect(carnet).toMatchObject([{ nom: 'Picard', enseigne: 'Picard', origine: 'correction', operations: 2, alias: ['PICARD SURGELES'] }]);
    // Retirer le marchand du carnet : ses deux opérations ne sont plus que proposées par l'annuaire (sans catégorie par défaut ici : aucune).
    await app.inject({ method: 'DELETE', url: `/api/marchands/${carnet[0].id}`, cookies });
    expect(db.prepare('SELECT COUNT(*) FROM "transaction" WHERE category_id IS NULL').pluck().get()).toBe(2);

    const split = await app.inject({ method: 'PUT', url: `/api/transactions/${a}/splits`, cookies, payload: { parts: [{ montant: -1500, category_id: cat }, { montant: -400, category_id: null }] } });
    expect(split.statusCode).toBe(400);
    const budget = await app.inject({ method: 'PUT', url: '/api/budgets', cookies, payload: { category_id: cat, mois_debut: '2026-07', montant: '150' } });
    expect(budget.statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/budgets?mois=2026-07', cookies })).json().lignes[0]).toMatchObject({ budget: 15000 });
    expect((await app.inject({ method: 'GET', url: '/api/stats?from=2026-07&to=2026-08', cookies })).json().total.depenses).toBe(5000);
    // Plus de catégorisation par IA : la route n'existe plus.
    expect((await app.inject({ method: 'POST', url: '/api/categorisation/llm', cookies, payload: {} })).statusCode).toBe(404);
  });
});
