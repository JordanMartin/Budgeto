import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { openDb } from './db.js';
import { preparerEspace } from './espaces.js';

const config = loadConfig();
const db = openDb(config.dbFile);
// Chaque espace : catégories par défaut s'il est neuf, carnet de marchands, catégories, rapprochement.
for (const id of db.prepare('SELECT id FROM espace ORDER BY id').pluck().all() as number[]) preparerEspace(db, id);
const app = await buildApp(db, config);
await app.listen({ port: config.port, host: config.host });
