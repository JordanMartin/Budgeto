import Database from 'better-sqlite3';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { avecSysteme, registerEspaceFunction } from './acces.js';
import { creerGardesEspace, creerVuesEspace, supprimerVuesEspace } from './schema-espaces.js';

export type DB = Database.Database;

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

/**
 * Une base d'avant la refonte (schéma à budgets, charges fixes, personnes…) n'est pas reprise : elle est mise de côté
 * sous le nom `<fichier>.avant-refonte-<date>` et l'application repart d'une base vide. Renvoie le nom de la copie.
 */
export function ecarterAncienneBase(file: string): string | null {
  if (file === ':memory:' || !existsSync(file)) return null;
  const db = new Database(file);
  let ancienne = false;
  try {
    ancienne = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'schema_migration'").get()
      && !!db.prepare("SELECT 1 FROM schema_migration WHERE version = '001_init.sql'").get();
    if (ancienne) db.pragma('wal_checkpoint(TRUNCATE)');
  } finally {
    db.close();
  }
  if (!ancienne) return null;
  const copie = `${file}.avant-refonte-${new Date().toISOString().slice(0, 10)}`;
  renameSync(file, copie);
  for (const ext of ['-wal', '-shm']) if (existsSync(file + ext)) renameSync(file + ext, copie + ext);
  return copie;
}

/**
 * Ouvre la base SQLite (mode WAL) et applique les migrations versionnées manquantes ; les vues de lecture limitées
 * à l'espace courant sont créées ensuite (voir acces.ts et schema-espaces.ts).
 */
export function openDb(file: string): DB {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const copie = ecarterAncienneBase(file);
  if (copie) console.warn(`Base d'avant la refonte mise de côté : ${copie}. L'application repart d'une base vide.`);
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  migrate(db);
  return db;
}

export function migrate(db: DB): void {
  // Espace courant : fonction utilisée par le schéma, elle doit exister avant.
  registerEspaceFunction(db);
  // Le schéma se modifie sur les tables elles-mêmes, sans les vues de lecture d'une ouverture précédente.
  supprimerVuesEspace(db);
  db.exec('CREATE TABLE IF NOT EXISTS schema_migration (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
  const done = new Set(db.prepare('SELECT version FROM schema_migration').pluck().all() as string[]);
  const files = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();
  // Les migrations portent sur tous les espaces à la fois.
  avecSysteme(() => {
    for (const f of files) {
      if (done.has(f)) continue;
      const sql = readFileSync(join(MIGRATIONS_DIR, f), 'utf8');
      db.transaction(() => {
        db.exec(sql);
        db.prepare("INSERT INTO schema_migration (version, applied_at) VALUES (?, datetime('now'))").run(f);
      })();
    }
    creerGardesEspace(db);
  });
  // Vues de lecture d'après les colonnes à jour.
  creerVuesEspace(db);
}
