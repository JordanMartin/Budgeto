import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { openDb } from './db.js';
import { avecSysteme } from './acces.js';
import { chargerCleSecrets, chiffrerSecretsEnClair } from './secrets.js';

const config = loadConfig();
const db = openDb(config.dbFile);
// Secrets bancaires chiffrés en base ; ceux d'une base antérieure le sont au premier démarrage.
const origineCle = chargerCleSecrets(config.dbFile);
const chiffres = avecSysteme(() => chiffrerSecretsEnClair(db));
if (origineCle === 'fichier') console.warn('Clé des secrets bancaires lue dans un fichier à côté de la base : définissez SECRETS_KEY pour la garder hors des sauvegardes.');
if (chiffres) console.log(`${chiffres} secret(s) bancaire(s) chiffré(s) en base.`);
const app = await buildApp(db, config);
await app.listen({ port: config.port, host: config.host });
