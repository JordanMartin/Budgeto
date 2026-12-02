/**
 * Sauvegarde cohérente de la base (équivalent de `sqlite3 .backup`, sûr en mode WAL) :
 *   node dist/cli/backup.js [dossier] [nombre à garder]
 * À lancer chaque jour (tâche planifiée Coolify sur le service api), puis sortir le dossier du serveur.
 */
import Database from 'better-sqlite3';
import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig } from '../config.js';

const config = loadConfig();
const dir = process.argv[2] ?? join(config.dbFile, '..', 'backups');
const keep = Number(process.argv[3] ?? 14);
mkdirSync(dir, { recursive: true });

const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const target = join(dir, `budgeto-${stamp}.db`);
const db = new Database(config.dbFile, { readonly: true, fileMustExist: true });
await db.backup(target);
db.close();

const files = readdirSync(dir).filter((f) => /^budgeto-.*\.db$/.test(f)).sort();
for (const f of files.slice(0, Math.max(0, files.length - keep))) rmSync(join(dir, f));
console.log(`Sauvegarde écrite : ${target} (${Math.min(files.length, keep)} conservées)`);
