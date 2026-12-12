import { AsyncLocalStorage } from 'node:async_hooks';
import type { DB } from './db.js';

/**
 * Portée d'un traitement : l'espace dont il lit et écrit les données.
 *
 * Plusieurs espaces indépendants partagent la même base. Chaque table de données porte la colonne `espace_id`,
 * et la fonction SQL `espace()` donne l'espace courant :
 *  - les lectures passent par des vues temporaires du même nom que les tables, limitées à l'espace courant
 *    (voir schema-espaces.ts) : une requête ne voit jamais les données d'un autre espace ;
 *  - les écritures visent les tables (`main."x"`) : `espace_id` y prend l'espace courant par défaut, et des
 *    déclencheurs ignorent toute modification ou suppression d'une ligne d'un autre espace.
 * Hors de toute portée, `espace()` lève une erreur : un traitement doit toujours dire pour quel espace il travaille
 * (`avecEspace`). Seules les migrations travaillent sur tous les espaces à la fois (`avecSysteme`).
 */

interface Portee {
  /** Espace courant ; null tant que la requête ne l'a pas établi. */
  espaceId: number | null;
  /** Migrations : tous les espaces à la fois (`espace()` vaut NULL). */
  systeme: boolean;
}

const als = new AsyncLocalStorage<Portee>();

/** Espace utilisé hors de toute portée, pour une connexion donnée (tests et outils en ligne de commande). */
const parDefaut = new WeakMap<DB, number>();

export class SansEspaceError extends Error {
  constructor() {
    super('Aucun espace courant : le traitement doit être lancé pour un espace (avecEspace).');
  }
}

/** Exécute `fn` dans le contexte d'une requête (l'espace est posé ensuite, à l'authentification). */
export function avecPortee(fn: () => void) {
  als.run({ espaceId: null, systeme: false }, fn);
}

/** Exécute `fn` pour un espace (tâches de fond, démarrage, création d'un espace). */
export function avecEspace<T>(espaceId: number, fn: () => T): T {
  return als.run({ espaceId, systeme: false }, fn);
}

/** Exécute `fn` sur tous les espaces à la fois : réservé aux migrations. */
export function avecSysteme<T>(fn: () => T): T {
  return als.run({ espaceId: null, systeme: true }, fn);
}

/** Espace utilisé par cette connexion hors de toute portée (tests, ligne de commande). */
export function definirEspaceParDefaut(db: DB, espaceId: number | null) {
  if (espaceId == null) parDefaut.delete(db);
  else parDefaut.set(db, espaceId);
}

/** Pose l'espace de la requête en cours (après l'authentification). */
export function poserEspace(espaceId: number) {
  const p = als.getStore();
  if (!p) throw new SansEspaceError();
  p.espaceId = espaceId;
}

/** Espace courant, ou null en mode système ; lève une erreur hors de toute portée. */
function espacePour(db: DB): number | null {
  const p = als.getStore();
  if (p) {
    if (p.systeme) return null;
    if (p.espaceId == null) throw new SansEspaceError();
    return p.espaceId;
  }
  const d = parDefaut.get(db);
  if (d == null) throw new SansEspaceError();
  return d;
}

/** Premier espace, celui de l'instance (identifiants bancaires de l'environnement). */
export const ESPACE_INSTANCE = 1;

/** Espace courant (erreur s'il n'y en a pas). */
export function espaceCourant(db: DB): number {
  const e = espacePour(db);
  if (e == null) throw new SansEspaceError();
  return e;
}

/** Enregistre la fonction SQL `espace()` sur la connexion. */
export function registerEspaceFunction(db: DB) {
  db.function('espace', { deterministic: false, varargs: false }, () => espacePour(db));
}
