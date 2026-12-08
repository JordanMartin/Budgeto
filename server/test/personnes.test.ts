import Database from 'better-sqlite3';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { migrate } from '../src/db.js';
import { definirEspaceParDefaut } from '../src/acces.js';
import { commitImport } from '../src/domain/importer.js';
import { createPersonne, deletePersonne, listPersonnes, personneNames, renamePersonne } from '../src/domain/personnes.js';
import { stats } from '../src/domain/stats.js';
import { createAccount, csvBrut, memoryDb, personneId } from './helpers.js';

const PERSO = '00040000001';
const JOINT = '00040000002';
const MIGRATIONS = join(import.meta.dirname, '..', 'migrations');

/** Base dans l'état d'avant une migration donnée (exclue). */
function dbBefore(version: string) {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  db.exec('CREATE TABLE schema_migration (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
  for (const f of readdirSync(MIGRATIONS).filter((x) => x.endsWith('.sql')).sort()) {
    if (f >= version) break;
    db.exec(readFileSync(join(MIGRATIONS, f), 'utf8'));
    db.prepare("INSERT INTO schema_migration VALUES (?, datetime('now'))").run(f);
  }
  return db;
}

describe('personnes du foyer', () => {
  it('une installation neuve ne contient aucune personne', () => {
    const db = memoryDb();
    expect(personneNames(db)).toEqual([]);
    expect(db.prepare('SELECT COUNT(*) FROM account_titulaire').pluck().get()).toBe(0);
  });

  it('la migration transforme propriétaires, contributeurs et règles de contribution', () => {
    const db = dbBefore('008_personnes.sql');
    const acc = (nom: string, numero: string, proprietaire: string | null) =>
      Number(db.prepare("INSERT INTO main.account (nature, nom, numero, proprietaire) VALUES ('imported', ?, ?, ?)").run(nom, numero, proprietaire).lastInsertRowid);
    const perso = acc('Perso', PERSO, 'Alex');
    const joint = acc('Joint', JOINT, 'Commun');
    db.prepare("INSERT INTO main.card (account_id, last4, numero_masque, nom) VALUES (?, '9211', '4810********9211', 'Carte perso')").run(perso);
    db.prepare("INSERT INTO main.card (account_id, last4, numero_masque, nom) VALUES (?, '6465', '4810********6465', 'Carte joint Sam')").run(joint);
    db.prepare("INSERT INTO contribution_rule (account_id, motif, contributeur) VALUES (NULL, 'VIR DEPUIS CCP', 'Sam')").run();
    db.prepare("INSERT INTO main.recurring (nom, libelle_op, libelle_valeur, account_id, repartition) VALUES ('EDF', 'contient', 'EDF', ?, '{\"Alex\":50,\"Camille\":50}')").run(perso);
    const tx = (lib: string, montant: number, type: string, contributeur: string | null, manuel = 0) =>
      Number(
        db
          .prepare(
            `INSERT INTO main."transaction" (account_id, date_op, date_budget, montant, libelle_brut, type, contributeur, type_manuel, empreinte)
             VALUES (?, '2026-11-02', '2026-11-02', ?, ?, ?, ?, ?, ?)`,
          )
          .run(joint, montant, lib, type, contributeur, manuel, lib).lastInsertRowid,
      );
    const out = Number(
      db
        .prepare(`INSERT INTO main."transaction" (account_id, date_op, date_budget, montant, libelle_brut, type, empreinte) VALUES (?, '2026-11-02', '2026-11-02', -100000, 'VIR Vers joint', 'transfert_interne', 'o')`)
        .run(perso).lastInsertRowid,
    );
    const lie = tx('VIR Regularisation', 100000, 'contribution', 'Alex');
    db.prepare('INSERT INTO main.transfer_link (tx_out_id, tx_in_id, confirme) VALUES (?, ?, 0)').run(out, lie);
    const externe = tx('VIR DEPUIS CCP', 90000, 'contribution', 'Sam');
    const manuelle = tx('VIR Cadeau', 5000, 'contribution', 'Camille', 1);
    tx('PRLV EDF', -8000, 'normal', null);
    // Totaux avant : mêmes conventions que les statistiques d'alors.
    migrate(db);
    definirEspaceParDefaut(db, 1);

    expect(personneNames(db)).toEqual(['Alex', 'Sam', 'Camille']);
    const titulaires = (id: number) =>
      db.prepare('SELECT p.nom FROM account_titulaire t JOIN personne p ON p.id = t.personne_id WHERE t.account_id = ? ORDER BY p.id').pluck().all(id);
    expect(titulaires(perso)).toEqual(['Alex']);
    expect(titulaires(joint)).toEqual(['Alex', 'Sam', 'Camille']);
    expect(db.prepare('SELECT p.nom FROM card c LEFT JOIN personne p ON p.id = c.porteur_id ORDER BY c.id').pluck().all()).toEqual(['Alex', 'Sam']);
    const row = (id: number) =>
      db.prepare('SELECT t.type, t.type_manuel, p.nom AS p, t.personne_manuelle AS pm FROM "transaction" t LEFT JOIN personne p ON p.id = t.personne_id WHERE t.id = ?').get(id);
    expect(row(lie)).toMatchObject({ type: 'transfert_interne' });
    expect(row(externe)).toMatchObject({ type: 'normal' });
    expect(row(manuelle)).toEqual({ type: 'normal', type_manuel: 1, p: 'Camille', pm: 1 });
    // La règle de contribution devient un compte non suivi de Sam (compte de passage depuis la migration 019, visible).
    const ns = db.prepare('SELECT id, nom, motif_libelle, passage, actif FROM account WHERE passage = 1').all() as any[];
    expect(ns).toEqual([{ id: expect.any(Number), nom: 'Compte de Sam', motif_libelle: 'VIR DEPUIS CCP', passage: 1, actif: 1 }]);
    expect(titulaires(ns[0].id)).toEqual(['Sam']);
    expect(db.prepare("SELECT COUNT(*) FROM sqlite_master WHERE name = 'contribution_rule'").pluck().get()).toBe(0);
    // Totaux inchangés : le virement suivi reste neutre, les deux autres entrées restent des revenus.
    const s = stats(db, { from: '2026-11', to: '2026-11' });
    expect(s.total).toMatchObject({ depenses: 8000, revenus: 95000 });
  });

  it('refuse un nom vide ou en double', () => {
    const db = memoryDb();
    expect(createPersonne(db, 'Alex')).toBeTypeOf('number');
    expect(createPersonne(db, 'alex')).toEqual({ error: '« alex » existe déjà.' });
    expect(createPersonne(db, '  ')).toMatchObject({ error: expect.any(String) });
  });

  it('un renommage garde titulaires et opérations, et met à jour les répartitions', () => {
    const db = memoryDb();
    const id = createPersonne(db, 'Alex') as number;
    createPersonne(db, 'Sam');
    const acc = createAccount(db, { numero: PERSO, nom: 'Perso', titulaires: ['Alex'] });
    db.prepare("INSERT INTO main.recurring (nom, libelle_op, libelle_valeur, account_id, repartition) VALUES ('EDF', 'contient', 'EDF', ?, '{\"Alex\":70,\"Sam\":30}')").run(acc);
    expect(renamePersonne(db, id, 'Alexandra')).toEqual({ ok: true });
    expect(db.prepare('SELECT p.nom FROM account_titulaire t JOIN personne p ON p.id = t.personne_id').pluck().get()).toBe('Alexandra');
    expect(JSON.parse(db.prepare('SELECT repartition FROM recurring').pluck().get() as string)).toEqual({ Alexandra: 70, Sam: 30 });
    expect(renamePersonne(db, id, 'Sam')).toMatchObject({ error: expect.any(String) });
  });

  it('ne supprime une personne que si elle n’est plus titulaire, porteur ni partie d’une charge', () => {
    const db = memoryDb();
    const id = createPersonne(db, 'Alex') as number;
    const acc = createAccount(db, { numero: PERSO, nom: 'Perso', titulaires: ['Alex'] });
    expect(deletePersonne(db, id)).toMatchObject({ error: expect.stringMatching(/titulaire de 1 compte/) });
    expect(listPersonnes(db)[0].usage.comptes).toBe(1);
    db.prepare('DELETE FROM main.account_titulaire WHERE account_id = ?').run(acc);
    expect(deletePersonne(db, id)).toEqual({ ok: true });
    expect(personneNames(db)).toEqual([]);
  });

  it('statistiques par personne et filtre sur une personne', () => {
    const db = memoryDb();
    createAccount(db, { numero: PERSO, nom: 'Perso', titulaires: ['Alex'] });
    createAccount(db, { numero: JOINT, nom: 'Joint', titulaires: ['Alex', 'Sam'] });
    commitImport(db, [
      { name: 'perso.csv', content: csvBrut([{ op: '2026-11-10', lib: 'PRLV SPORT', amount: -3000, num: PERSO, compte: 'Banque', solde: 0 }]) },
      { name: 'joint.csv', content: csvBrut([{ op: '2026-11-12', lib: 'PRLV LOYER', amount: -90000, num: JOINT, compte: 'Banque', solde: 0 }]) },
    ]);
    const s = stats(db, { from: '2026-11', to: '2026-11' });
    expect(s.personnes.map((p) => [p.nom, p.depenses.total])).toEqual([['Alex', 3000], ['Partagées', 90000]]);
    const alex = personneId(db, 'Alex');
    expect(stats(db, { from: '2026-11', to: '2026-11', personnes: [alex] }).total.depenses).toBe(3000);
    expect(stats(db, { from: '2026-11', to: '2026-11', personnes: [null] }).total.depenses).toBe(90000);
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

  it('n’accepte que des personnes configurées comme titulaire, porteur, personne d’une opération ou part de charge', async () => {
    const { app, cookies } = await session();
    const post = (url: string, payload: object) => app.inject({ method: 'POST', url, cookies, payload });
    expect((await post('/api/accounts', { nature: 'imported', nom: 'Perso', titulaires: [1] })).statusCode).toBe(400);
    const alex = (await post('/api/personnes', { nom: 'Alex' })).json().id;
    const sam = (await post('/api/personnes', { nom: 'Sam' })).json().id;
    expect((await post('/api/accounts', { nature: 'imported', nom: 'Perso', titulaires: [alex] })).statusCode).toBe(200);
    const joint = (await post('/api/accounts', { nature: 'imported', nom: 'Joint', titulaires: [alex, sam] })).json().id;
    expect((await post('/api/accounts', { nature: 'imported', nom: 'Proche', passage: true })).statusCode).toBe(400);
    expect((await post('/api/accounts', { nature: 'external', nom: 'Compte de Sam', passage: true, motif_libelle: 'VIR CCP', titulaires: [sam] })).statusCode).toBe(200);
    expect((await post('/api/cards', { account_id: joint, numero_masque: '4810********6465', porteur_id: 99 })).statusCode).toBe(400);
    expect((await post('/api/cards', { account_id: joint, numero_masque: '4810********6465', porteur_id: sam })).statusCode).toBe(200);
    const charge = await post('/api/recurring', { nom: 'EDF', libelle_valeur: 'EDF', repartition: { Alex: 50, Camille: 50 } });
    expect(charge.statusCode).toBe(400);
    expect(charge.json().error).toMatch(/Camille/);
    const meta = (await app.inject({ method: 'GET', url: '/api/meta', cookies })).json();
    expect(meta.personnes).toEqual([{ id: alex, nom: 'Alex' }, { id: sam, nom: 'Sam' }]);
    expect(meta.accounts.find((a: any) => a.id === joint).titulaires).toEqual([alex, sam]);
    // Un compte de passage apparaît dans les comptes, sans solde : il n'entre pas dans le patrimoine.
    const overview = (await app.inject({ method: 'GET', url: '/api/overview', cookies })).json();
    const passage = overview.groupes.flatMap((g: any) => g.comptes).find((c: any) => c.nom === 'Compte de Sam');
    expect(passage).toMatchObject({ passage: true, solde: 0, date: null, motif: 'VIR CCP' });
  });
});
