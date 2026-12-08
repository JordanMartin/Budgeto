import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { DB } from './db.js';

/**
 * Secrets bancaires (clé secrète Qonto, clé privée Enable Banking) chiffrés en base : AES-256-GCM, valeur stockée
 * sous la forme « enc:v1:<iv>:<tag>:<chiffré> » (base64url). Une sauvegarde de la base seule ne les livre pas.
 *
 * La clé vient de SECRETS_KEY (32 octets en base64 ou 64 caractères hexadécimaux), sinon d'un fichier (SECRETS_KEY_FILE,
 * par défaut à côté de la base) créé au premier démarrage. Pour que les sauvegardes de la base restent inutiles sans
 * la clé, la garder hors du dossier sauvegardé (variable d'environnement de préférence).
 */

const PREFIXE = 'enc:v1:';
/** Réglages qui contiennent un secret. */
export const REGLAGES_SECRETS = ['qonto_secret', 'enablebanking_private_key'] as const;

let cle: Buffer | null = null;

function lireCle(texte: string): Buffer {
  const t = texte.trim();
  const b = /^[0-9a-f]{64}$/i.test(t) ? Buffer.from(t, 'hex') : Buffer.from(t, 'base64');
  if (b.length !== 32) throw new Error('SECRETS_KEY doit faire 32 octets (base64 ou 64 caractères hexadécimaux).');
  return b;
}

/** Clé de chiffrement : variable d'environnement, sinon fichier (créé au besoin). Renvoie d'où elle vient. */
export function chargerCleSecrets(dbFile: string, env = process.env): 'env' | 'fichier' {
  if (env.SECRETS_KEY?.trim()) {
    cle = lireCle(env.SECRETS_KEY);
    return 'env';
  }
  const fichier = env.SECRETS_KEY_FILE || `${dirname(dbFile)}/secrets.key`;
  if (!existsSync(fichier)) {
    mkdirSync(dirname(fichier), { recursive: true });
    writeFileSync(fichier, randomBytes(32).toString('base64') + '\n', { mode: 0o600 });
  }
  cle = lireCle(readFileSync(fichier, 'utf8'));
  return 'fichier';
}

/** Tests et outils : une clé fixe (ou tirée au hasard si aucune n'a été chargée). */
export function definirCleSecrets(c: Buffer | null) {
  cle = c;
}

function cleCourante(): Buffer {
  cle ??= randomBytes(32);
  return cle;
}

export const estChiffre = (v: string) => v.startsWith(PREFIXE);

export function chiffrer(clair: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', cleCourante(), iv);
  const chiffre = Buffer.concat([c.update(clair, 'utf8'), c.final()]);
  return PREFIXE + [iv, c.getAuthTag(), chiffre].map((b) => b.toString('base64url')).join(':');
}

/** Valeur en clair ; une valeur encore en clair (base antérieure) est rendue telle quelle. */
export function dechiffrer(v: string): string {
  if (!estChiffre(v)) return v;
  const [iv, tag, chiffre] = v.slice(PREFIXE.length).split(':').map((p) => Buffer.from(p, 'base64url'));
  const d = createDecipheriv('aes-256-gcm', cleCourante(), iv);
  d.setAuthTag(tag);
  try {
    return Buffer.concat([d.update(chiffre), d.final()]).toString('utf8');
  } catch {
    throw new Error('Secret illisible : la clé de chiffrement (SECRETS_KEY) a changé depuis son enregistrement. Ressaisissez-le.');
  }
}

/** Chiffre les secrets encore en clair, tous espaces confondus (au démarrage). Renvoie le nombre chiffré. */
export function chiffrerSecretsEnClair(db: DB): number {
  const lignes = db
    .prepare(`SELECT espace_id, key, value FROM main.setting WHERE key IN (${REGLAGES_SECRETS.map(() => '?').join(',')}) AND value NOT LIKE '${PREFIXE}%'`)
    .all(...REGLAGES_SECRETS) as { espace_id: number; key: string; value: string }[];
  // Hors portée d'espace (garde-fous désactivés) : chaque ligne est désignée par son espace.
  const maj = db.prepare('UPDATE main.setting SET value = ? WHERE espace_id = ? AND key = ?');
  db.transaction(() => {
    for (const l of lignes) maj.run(chiffrer(l.value), l.espace_id, l.key);
  })();
  return lignes.length;
}
