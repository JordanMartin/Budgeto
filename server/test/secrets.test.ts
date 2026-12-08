import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { avecSysteme } from '../src/acces.js';
import { qontoCredentials, saveQontoCredentials } from '../src/domain/qonto.js';
import { chargerCleSecrets, chiffrer, chiffrerSecretsEnClair, dechiffrer, definirCleSecrets } from '../src/secrets.js';
import { memoryDb } from './helpers.js';

describe('secrets bancaires chiffrés', () => {
  it('enregistre la clé Qonto chiffrée et la relit en clair', () => {
    const db = memoryDb();
    saveQontoCredentials(db, { login: 'org-1', secret: 'tres-secret' });
    const brut = db.prepare("SELECT value FROM setting WHERE key = 'qonto_secret'").pluck().get() as string;
    expect(brut).toMatch(/^enc:v1:/);
    expect(brut).not.toContain('tres-secret');
    expect(qontoCredentials(db, {})).toMatchObject({ login: 'org-1', secret: 'tres-secret', source: 'config' });
  });

  it('chiffre au démarrage les secrets d’une base antérieure, tous espaces confondus', () => {
    const db = memoryDb();
    db.prepare("INSERT INTO main.setting (key, value) VALUES ('qonto_login', 'org'), ('qonto_secret', 'ancien'), ('enablebanking_private_key', 'PEM')").run();
    expect(avecSysteme(() => chiffrerSecretsEnClair(db))).toBe(2);
    expect(avecSysteme(() => chiffrerSecretsEnClair(db))).toBe(0);
    expect(db.prepare("SELECT value FROM setting WHERE key = 'qonto_login'").pluck().get()).toBe('org');
    expect(qontoCredentials(db, {})?.secret).toBe('ancien');
  });

  it('refuse un secret chiffré avec une autre clé, avec un message clair', () => {
    definirCleSecrets(Buffer.alloc(32, 1));
    const v = chiffrer('x');
    definirCleSecrets(Buffer.alloc(32, 2));
    expect(() => dechiffrer(v)).toThrow(/SECRETS_KEY/);
    definirCleSecrets(null);
  });

  it('prend la clé dans SECRETS_KEY, sinon dans un fichier créé une fois', () => {
    expect(chargerCleSecrets('/nulle-part/db', { SECRETS_KEY: Buffer.alloc(32, 7).toString('base64') })).toBe('env');
    expect(() => chargerCleSecrets('/nulle-part/db', { SECRETS_KEY: 'court' })).toThrow(/32 octets/);
    const dir = mkdtempSync(join(tmpdir(), 'budgeto-'));
    expect(chargerCleSecrets(join(dir, 'b.db'), {})).toBe('fichier');
    const cle = readFileSync(join(dir, 'secrets.key'), 'utf8');
    const v = chiffrer('y');
    chargerCleSecrets(join(dir, 'b.db'), {});
    expect(readFileSync(join(dir, 'secrets.key'), 'utf8')).toBe(cle);
    expect(dechiffrer(v)).toBe('y');
    definirCleSecrets(null);
  });
});
