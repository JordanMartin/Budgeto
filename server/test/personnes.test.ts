import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { migrate } from '../src/db.js';
import { commitImport } from '../src/domain/importer.js';
import { createPersonne, deletePersonne, listPersonnes, personneNames, renamePersonne, setContributionAuto } from '../src/domain/personnes.js';
import { reconcile } from '../src/domain/reconcile.js';
import { createAccount, csvBrut, memoryDb } from './helpers.js';

const PERSO = '00040000001';
const JOINT = '00040000002';

describe('personnes du foyer', () => {
  it('une installation neuve ne contient aucune personne ni règle de contribution', () => {
    const db = memoryDb();
    expect(personneNames(db)).toEqual([]);
    expect(db.prepare('SELECT COUNT(*) FROM contribution_rule').pluck().get()).toBe(0);
    expect(db.prepare("SELECT value FROM setting WHERE key = 'contribution_auto'").pluck().get()).toBe('1');
  });

  it('la migration reprend les noms déjà utilisés comme personnes configurées', () => {
    const db = memoryDb();
    // Base dans l'état d'avant la migration 008.
    db.exec("DROP TABLE personne; DELETE FROM schema_migration WHERE version = '008_personnes.sql'; DELETE FROM setting;");
    const acc = createAccount(db, { numero: PERSO, nom: 'Perso', proprietaire: 'Alex' });
    createAccount(db, { numero: JOINT, nom: 'Joint', proprietaire: 'Commun' });
    db.prepare("INSERT INTO contribution_rule (account_id, motif, contributeur) VALUES (NULL, 'VIR DEPUIS', 'Sam')").run();
    db.prepare("INSERT INTO recurring (nom, libelle_op, libelle_valeur, account_id, repartition) VALUES ('EDF', 'contient', 'EDF', ?, '{\"Alex\":50,\"Camille\":50}')").run(acc);
    migrate(db);
    expect(personneNames(db)).toEqual(['Alex', 'Sam', 'Camille']);
    expect(db.prepare("SELECT value FROM setting WHERE key = 'contribution_auto'").pluck().get()).toBe('1');
  });

  it('refuse un nom vide, en double ou « Commun »', () => {
    const db = memoryDb();
    expect(createPersonne(db, 'Alex')).toBeTypeOf('number');
    expect(createPersonne(db, 'alex')).toEqual({ error: '« alex » existe déjà.' });
    expect(createPersonne(db, '  ')).toMatchObject({ error: expect.any(String) });
    expect(createPersonne(db, 'commun')).toMatchObject({ error: expect.stringMatching(/réservé/) });
  });

  it('un renommage met à jour comptes, règles, contributions et répartitions', () => {
    const db = memoryDb();
    const id = createPersonne(db, 'Alex') as number;
    createPersonne(db, 'Sam');
    const acc = createAccount(db, { numero: PERSO, nom: 'Perso', proprietaire: 'Alex' });
    db.prepare("INSERT INTO contribution_rule (motif, contributeur) VALUES ('VIR DEPUIS', 'Alex')").run();
    db.prepare("INSERT INTO recurring (nom, libelle_op, libelle_valeur, account_id, repartition) VALUES ('EDF', 'contient', 'EDF', ?, '{\"Alex\":70,\"Sam\":30}')").run(acc);
    expect(renamePersonne(db, id, 'Alexandra')).toEqual({ ok: true });
    expect(db.prepare('SELECT proprietaire FROM account').pluck().get()).toBe('Alexandra');
    expect(db.prepare('SELECT contributeur FROM contribution_rule').pluck().get()).toBe('Alexandra');
    expect(JSON.parse(db.prepare('SELECT repartition FROM recurring').pluck().get() as string)).toEqual({ Alexandra: 70, Sam: 30 });
    expect(renamePersonne(db, id, 'Sam')).toMatchObject({ error: expect.any(String) });
  });

  it('ne supprime une personne que si plus rien ne la référence', () => {
    const db = memoryDb();
    const id = createPersonne(db, 'Alex') as number;
    const acc = createAccount(db, { numero: PERSO, nom: 'Perso', proprietaire: 'Alex' });
    expect(deletePersonne(db, id)).toMatchObject({ error: expect.stringMatching(/1 compte/) });
    expect(listPersonnes(db)[0].usage.comptes).toBe(1);
    db.prepare('UPDATE account SET proprietaire = NULL WHERE id = ?').run(acc);
    expect(deletePersonne(db, id)).toEqual({ ok: true });
    expect(personneNames(db)).toEqual([]);
  });

  it('la règle automatique perso → commun se désactive', () => {
    const db = memoryDb();
    createPersonne(db, 'Alex');
    createAccount(db, { numero: PERSO, nom: 'Perso', proprietaire: 'Alex' });
    createAccount(db, { numero: JOINT, nom: 'Joint', proprietaire: 'Commun' });
    commitImport(db, [
      { name: 'perso.csv', content: csvBrut([{ op: '2026-11-28', lib: 'VIR Vers joint', amount: -120000, num: PERSO, compte: 'Banque', solde: 0 }]) },
      { name: 'joint.csv', content: csvBrut([{ op: '2026-11-28', lib: 'VIR Depuis perso', amount: 120000, num: JOINT, compte: 'Banque', solde: 0 }]) },
    ]);
    const credit = () => db.prepare('SELECT type, contributeur FROM "transaction" WHERE montant > 0').get();
    expect(credit()).toEqual({ type: 'contribution', contributeur: 'Alex' });
    setContributionAuto(db, false);
    reconcile(db);
    expect(credit()).toEqual({ type: 'transfert_interne', contributeur: null });
  });
});

describe('API personnes', () => {
  async function session() {
    const db = memoryDb();
    const { createHash } = await import('node:crypto');
    db.prepare('INSERT INTO recovery_code (hash) VALUES (?)').run(createHash('sha256').update('abcd1234ef56').digest('hex'));
    const app = await buildApp(db, loadConfig({ ORIGIN: 'http://localhost:5173' }));
    const ok = await app.inject({ method: 'POST', url: '/api/auth/recovery', payload: { code: 'abcd1234ef56' } });
    return { db, app, cookies: { bg_sid: ok.cookies.find((c) => c.name === 'bg_sid')!.value } };
  }

  it('n’accepte que des personnes configurées comme propriétaire, contributeur ou part de charge', async () => {
    const { app, cookies } = await session();
    const post = (url: string, payload: object) => app.inject({ method: 'POST', url, cookies, payload });
    expect((await post('/api/accounts', { nature: 'imported', nom: 'Perso', proprietaire: 'Alex' })).statusCode).toBe(400);
    expect((await post('/api/contribution-rules', { motif: 'VIR', contributeur: 'Alex' })).statusCode).toBe(400);
    expect((await post('/api/personnes', { nom: 'Alex' })).statusCode).toBe(200);
    expect((await post('/api/accounts', { nature: 'imported', nom: 'Perso', proprietaire: 'alex' })).statusCode).toBe(200);
    expect((await post('/api/accounts', { nature: 'imported', nom: 'Joint', proprietaire: 'Commun' })).statusCode).toBe(200);
    expect((await post('/api/contribution-rules', { motif: 'VIR', contributeur: 'Alex' })).statusCode).toBe(200);
    const charge = await post('/api/recurring', { nom: 'EDF', libelle_valeur: 'EDF', repartition: { Alex: 50, Sam: 50 } });
    expect(charge.statusCode).toBe(400);
    expect(charge.json().error).toMatch(/Sam/);
    const meta = (await app.inject({ method: 'GET', url: '/api/meta', cookies })).json();
    expect(meta.personnes).toEqual(['Alex']);
    const conf = (await app.inject({ method: 'GET', url: '/api/contributions/config', cookies })).json();
    expect(conf).toMatchObject({ auto: true, liens: [{ depuis: { nom: 'Perso' }, vers: { nom: 'Joint' }, personne: 'Alex' }] });
  });
});
