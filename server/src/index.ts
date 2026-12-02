import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { openDb } from './db.js';

const config = loadConfig();
const db = openDb(config.dbFile);
const app = await buildApp(db, config);
await app.listen({ port: config.port, host: config.host });
