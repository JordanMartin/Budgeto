import Database from 'better-sqlite3';
import { readdirSync, readFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { avecSysteme, registerAccesFunction } from './acces.js';
import { completerNatureOperations } from './domain/csv.js';
import { creerVuesEspace, passerEnEspaces, supprimerVuesEspace } from './schema-espaces.js';

export type DB = Database.Database;

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

/**
 * Ouvre la base SQLite (mode WAL) et applique les migrations versionnées manquantes ; les vues de lecture limitées
 * à l'espace courant sont créées ensuite (voir acces.ts et schema-espaces.ts).
 */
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
  // Visibilité des comptes et espace courant : fonctions utilisées par le schéma, elles doivent exister avant.
  registerAccesFunction(db);
  // Le schéma se modifie sur les tables elles-mêmes, sans les vues de lecture d'une ouverture précédente.
  supprimerVuesEspace(db);
  db.exec('CREATE TABLE IF NOT EXISTS schema_migration (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
  const done = new Set(db.prepare('SELECT version FROM schema_migration').pluck().all() as string[]);
  const files = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();
  // Les migrations portent sur tous les espaces à la fois.
  avecSysteme(() => {
    for (const f of files) {
      if (done.has(f)) continue;
      // Les migrations récentes lisent des colonnes que de vieilles bases de travail n'ont pas encore.
      repairSchema(db);
      const sql = readFileSync(join(MIGRATIONS_DIR, f), 'utf8');
      // Reconstruire une table référencée supprimerait en cascade : clés étrangères coupées le temps de la migration.
      const sansCles = SANS_CLES_ETRANGERES.has(f);
      if (sansCles) db.pragma('foreign_keys = OFF');
      try {
        db.transaction(() => {
          db.exec(sql);
          APRES_MIGRATION[f]?.(db);
          if (sansCles) {
            const ko = db.pragma('foreign_key_check') as unknown[];
            if (ko.length) throw new Error(`Migration ${f} : ${ko.length} référence(s) cassée(s) : ${JSON.stringify(ko.slice(0, 5))}`);
          }
          db.prepare("INSERT INTO schema_migration (version, applied_at) VALUES (?, datetime('now'))").run(f);
        })();
      } finally {
        if (sansCles) db.pragma('foreign_keys = ON');
      }
    }
    repairSchema(db);
  });
  // Vues de lecture d'après les colonnes à jour.
  creerVuesEspace(db);
}

/** Migrations qui reconstruisent des tables référencées par d'autres. */
const SANS_CLES_ETRANGERES = new Set(['029_espaces.sql']);

/** Reprise des données à faire dans la même transaction qu'une migration SQL (code TypeScript). */
const APRES_MIGRATION: Record<string, (db: DB) => void> = {
  // Les opérations importées avant cette migration l'ont toutes été depuis des libellés au format Bourso
  // (l'import Qonto en reprenait les préfixes) : on leur applique les règles de l'importeur Bourso.
  '022_nature_operation.sql': completerNatureOperations,
  '029_espaces.sql': passerEnEspaces,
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
    const have = new Set((db.prepare(`PRAGMA main.table_info("${table}")`).all() as { name: string }[]).map((c) => c.name));
    if (!have.size) continue;
    for (const [name, decl] of cols) if (!have.has(name)) db.exec(`ALTER TABLE main."${table}" ADD COLUMN ${name} ${decl}`);
  }
}
