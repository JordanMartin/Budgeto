import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { openDb } from './db.js';
import { reconcile } from './domain/reconcile.js';

const config = loadConfig();
const db = openDb(config.dbFile);
// Les règles de rapprochement évoluent avec le code : on les réapplique à chaque démarrage.
reconcile(db);
const app = await buildApp(db, config);
await app.listen({ port: config.port, host: config.host });
