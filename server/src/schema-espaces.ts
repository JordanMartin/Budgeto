import type { DB } from './db.js';

/**
 * Séparation des espaces dans une base unique (voir acces.ts pour le principe).
 *
 * Toutes les tables de données portent `espace_id`. Les tables globales (comptes de connexion) n'en ont pas :
 * espace, membre, utilisateur, credential, session, recovery_code, inscription, schema_migration.
 */
export const TABLES_ESPACE = ['invitation', 'setting', 'category', 'category_cle', 'connexion_bancaire', 'compte', 'import_lot', 'regle', 'transaction'] as const;

const colonnesDe = (db: DB, table: string) => (db.prepare(`PRAGMA main.table_info("${table}")`).all() as { name: string }[]).map((c) => c.name);

/** Déclencheurs qui empêchent d'écrire dans un autre espace que l'espace courant (créés une fois, à l'ouverture). */
export function creerGardesEspace(db: DB): void {
  for (const table of TABLES_ESPACE) {
    const q = `"${table}"`;
    db.exec(`
CREATE INDEX IF NOT EXISTS main."${table}__espace" ON ${q}(espace_id);
CREATE TRIGGER IF NOT EXISTS main."${table}__espace_ins" BEFORE INSERT ON ${q}
  WHEN espace() IS NOT NULL AND NEW.espace_id IS NOT espace() BEGIN SELECT RAISE(ABORT, 'Écriture hors de l''espace courant.'); END;
CREATE TRIGGER IF NOT EXISTS main."${table}__espace_upd" BEFORE UPDATE ON ${q}
  WHEN espace() IS NOT NULL AND OLD.espace_id IS NOT espace() BEGIN SELECT RAISE(IGNORE); END;
CREATE TRIGGER IF NOT EXISTS main."${table}__espace_move" BEFORE UPDATE OF espace_id ON ${q}
  WHEN espace() IS NOT NULL AND NEW.espace_id IS NOT OLD.espace_id BEGIN SELECT RAISE(ABORT, 'Une ligne ne change pas d''espace.'); END;
CREATE TRIGGER IF NOT EXISTS main."${table}__espace_del" BEFORE DELETE ON ${q}
  WHEN espace() IS NOT NULL AND OLD.espace_id IS NOT espace() BEGIN SELECT RAISE(IGNORE); END;`);
  }
}

/**
 * Vues de lecture de la connexion : une vue temporaire par table d'espace, du même nom, limitée à l'espace courant.
 * Les noms sans préfixe désignent d'abord le schéma temporaire : toute lecture passe par elles. Les écritures
 * visent `main."table"` (une vue ne s'écrit pas : l'oubli du préfixe lève une erreur au lieu d'écrire ailleurs).
 */
export function creerVuesEspace(db: DB): void {
  supprimerVuesEspace(db);
  for (const table of TABLES_ESPACE) {
    const colonnes = colonnesDe(db, table).filter((c) => c !== 'espace_id');
    if (!colonnes.length) continue;
    db.exec(`CREATE TEMP VIEW "${table}" AS SELECT ${colonnes.map((c) => `"${c}"`).join(', ')} FROM main."${table}" WHERE espace_id = espace()`);
  }
}

/**
 * Retire les vues de lecture de la connexion. À faire avant de modifier le schéma (migrations) : SQLite relit
 * alors tout le schéma, et un nom de table masqué par une vue temporaire y serait mal résolu.
 */
export function supprimerVuesEspace(db: DB): void {
  const vues = db.prepare("SELECT name FROM temp.sqlite_master WHERE type = 'view'").pluck().all() as string[];
  for (const v of vues) db.exec(`DROP VIEW temp."${v}"`);
}
