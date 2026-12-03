import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { commitImport } from '../src/domain/importer.js';
import { createAccount, csvBrut, memoryDb } from './helpers.js';

const NUM = '00040000001';

describe('opérations à vérifier', () => {
  it('se marquent, se filtrent et se comptent', async () => {
    const db = memoryDb();
    createAccount(db, { numero: NUM, nom: 'Courant' });
    commitImport(db, [
      {
        name: 'courant.csv',
        content: csvBrut([
          { op: '2026-11-10', lib: 'CB BOULANGERIE', amount: -450, num: NUM, compte: 'Banque', solde: 0 },
          { op: '2026-11-12', lib: 'CB LIBRAIRIE', amount: -2390, num: NUM, compte: 'Banque', solde: 0 },
        ]),
      },
    ]);
    db.prepare('INSERT INTO recovery_code (hash) VALUES (?)').run(createHash('sha256').update('abcd1234ef56').digest('hex'));
    const app = await buildApp(db, loadConfig({ ORIGIN: 'http://localhost:5173' }));
    const ok = await app.inject({ method: 'POST', url: '/api/auth/recovery', payload: { code: 'abcd1234ef56' } });
    const cookies = { bg_sid: ok.cookies.find((c) => c.name === 'bg_sid')!.value };
    const get = async (url: string) => (await app.inject({ method: 'GET', url, cookies })).json();

    const id = db.prepare("SELECT id FROM \"transaction\" WHERE libelle_brut = 'CB LIBRAIRIE'").pluck().get() as number;
    const patch = (body: object) => app.inject({ method: 'PATCH', url: `/api/transactions/${id}`, cookies, payload: body });
    expect((await patch({ a_verifier: true })).json().a_verifier).toBe(1);
    const flagged = await get('/api/transactions?verifier=1');
    expect(flagged.rows.map((r: { id: number }) => r.id)).toEqual([id]);
    expect((await get('/api/transactions')).total).toBe(2);
    expect((await get('/api/meta')).marquees).toBe(1);

    // Une autre modification ne retire pas le drapeau ; on le retire explicitement.
    expect((await patch({ note: 'Ticket à retrouver' })).json().a_verifier).toBe(1);
    expect((await patch({ a_verifier: false })).json().a_verifier).toBe(0);
    expect((await get('/api/transactions?verifier=1')).total).toBe(0);
  });
});
