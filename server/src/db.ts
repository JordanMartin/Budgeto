import Database from 'better-sqlite3';
import { readdirSync, readFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { registerAccesFunction } from './acces.js';
import { completerNatureOperations } from './domain/csv.js';

export type DB = Database.Database;

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

/** Ouvre la base SQLite (mode WAL) et applique les migrations versionnées manquantes. */
export function openDb(file: string): DB {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  migrate(db);
  return db;
}

export function migrate(db: DB): void {
  // Visibilité des comptes : utilisée par des vues, la fonction doit exister avant les migrations.
  registerAccesFunction(db);
  db.exec('CREATE TABLE IF NOT EXISTS schema_migration (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
  const done = new Set(db.prepare('SELECT version FROM schema_migration').pluck().all() as string[]);
  const files = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();
  for (const f of files) {
    if (done.has(f)) continue;
    // Les migrations récentes lisent des colonnes que de vieilles bases de travail n'ont pas encore.
    repairSchema(db);
    const sql = readFileSync(join(MIGRATIONS_DIR, f), 'utf8');
    db.transaction(() => {
      db.exec(sql);
      APRES_MIGRATION[f]?.(db);
      db.prepare("INSERT INTO schema_migration (version, applied_at) VALUES (?, datetime('now'))").run(f);
    })();
  }
  repairSchema(db);
}

/** Reprise des données à faire dans la même transaction qu'une migration SQL (code TypeScript). */
const APRES_MIGRATION: Record<string, (db: DB) => void> = {
  // Les opérations importées avant cette migration l'ont toutes été depuis des libellés au format Bourso
  // (l'import Qonto en reprenait les préfixes) : on leur applique les règles de l'importeur Bourso.
  '022_nature_operation.sql': completerNatureOperations,
};

/**
 * Colonnes que des bases créées avec une version de travail de 001_init.sql peuvent ne pas avoir :
 * la migration avait été modifiée avant sa fusion. Ajoutées si absentes (idempotent).
 */
const EXPECTED_COLUMNS: Record<string, [string, string][]> = {
  recurring: [
    ['montant_attendu', 'INTEGER'],
    ['jour', 'INTEGER'],
    ['tolerance', 'INTEGER'],
    ['category_id', 'INTEGER REFERENCES category(id)'],
    ['account_id', 'INTEGER REFERENCES account(id)'],
    ['repartition', 'TEXT'],
  ],
};

export function repairSchema(db: DB): void {
  for (const [table, cols] of Object.entries(EXPECTED_COLUMNS)) {
    const have = new Set((db.prepare(`PRAGMA table_info("${table}")`).all() as { name: string }[]).map((c) => c.name));
    if (!have.size) continue;
    for (const [name, decl] of cols) if (!have.has(name)) db.exec(`ALTER TABLE "${table}" ADD COLUMN ${name} ${decl}`);
  }
}
