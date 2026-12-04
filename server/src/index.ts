import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { openDb } from './db.js';
import { reconcile } from './domain/reconcile.js';
import { installerCategoriesParDefaut } from './domain/categories-defaut.js';
import { installerReglesDeBase } from './domain/regles-base.js';
import { categorize } from './domain/rules.js';

const config = loadConfig();
const db = openDb(config.dbFile);
// Base neuve : les catégories par défaut, une fois pour toutes.
installerCategoriesParDefaut(db);
// Règles de base (commerçants courants), une fois, dès que les catégories par défaut existent.
if (installerReglesDeBase(db)) categorize(db);
// Les règles de rapprochement évoluent avec le code : on les réapplique à chaque démarrage.
reconcile(db);
const app = await buildApp(db, config);
await app.listen({ port: config.port, host: config.host });
