import { AsyncLocalStorage } from 'node:async_hooks';
import type { DB } from './db.js';

/**
 * Portée d'un traitement : l'espace dont il lit et écrit les données, et ce que l'utilisateur y voit.
 *
 * Espaces. Plusieurs espaces (foyers indépendants) partagent la même base. Chaque table de données porte la
 * colonne `espace_id`, et la fonction SQL `espace()` donne l'espace courant :
 *  - les lectures passent par des vues temporaires du même nom que les tables, limitées à l'espace courant
 *    (voir schema-espaces.ts) : une requête ne voit jamais les données d'un autre espace ;
 *  - les écritures visent les tables (`main."x"`) : `espace_id` y prend l'espace courant par défaut, et des
 *    déclencheurs ignorent toute modification ou suppression d'une ligne d'un autre espace.
 * Hors de toute portée, `espace()` lève une erreur : un traitement doit toujours dire pour quel espace il travaille
 * (`avecEspace`). Seules les migrations travaillent sur tous les espaces à la fois (`avecSysteme`).
 *
 * Visibilité des comptes entre les membres d'un espace, appliquée par le serveur.
 *
 * Chaque compte a une visibilité (`account.visibilite`), réglée par ses titulaires :
 *  - `tout`   : solde, totaux et chaque opération visibles par tous les membres ;
 *  - `totaux` : solde et montants agrégés (par catégorie, par mois) visibles, pas le détail des opérations ;
 *  - `prive`  : invisible pour les autres membres (absent de la vue Foyer, des listes et des totaux).
 * Les titulaires d'un compte le voient toujours en entier ; un compte sans titulaire est visible de tous.
 *
 * Le niveau d'accès de l'utilisateur de la requête en cours est lu par la fonction SQL `acces(account_id)`
 * (2 = tout, 1 = totaux, 0 = rien), que les requêtes de lecture utilisent. Hors requête (import, rapprochement,
 * tâches internes), `acces` vaut toujours 2 : les traitements voient tout l'espace.
 */

export const NIVEAU = { tout: 2, totaux: 1, prive: 0 } as const;
export type Visibilite = keyof typeof NIVEAU;
export const VISIBILITES = Object.keys(NIVEAU) as Visibilite[];

interface Portee {
  /** Espace courant ; null tant que la requête ne l'a pas établi. */
  espaceId: number | null;
  /** Migrations : tous les espaces à la fois (`espace()` vaut NULL). */
  systeme: boolean;
  /** Niveau par compte ; un compte absent vaut 2 (tout). */
  niveaux: Map<number, number> | null;
}

const als = new AsyncLocalStorage<Portee>();

/** Espace utilisé hors de toute portée, pour une connexion donnée (tests et outils en ligne de commande). */
const parDefaut = new WeakMap<DB, number>();

export class SansEspaceError extends Error {
  constructor() {
    super('Aucun espace courant : le traitement doit être lancé pour un espace (avecEspace).');
  }
}

/** Exécute `fn` dans le contexte d'une requête (l'espace et les niveaux sont posés ensuite, à l'authentification). */
export function avecPortee(fn: () => void) {
  als.run({ espaceId: null, systeme: false, niveaux: null }, fn);
}

/** Exécute `fn` pour un espace (tâches de fond, démarrage, création d'un espace). */
export function avecEspace<T>(espaceId: number, fn: () => T): T {
  return als.run({ espaceId, systeme: false, niveaux: null }, fn);
}

/** Exécute `fn` sur tous les espaces à la fois : réservé aux migrations. */
export function avecSysteme<T>(fn: () => T): T {
  return als.run({ espaceId: null, systeme: true, niveaux: null }, fn);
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
  p.niveaux = null;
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

/** Espace courant (erreur s'il n'y en a pas). */
/** Premier espace, celui de l'instance (données reprises d'avant les espaces, identifiants bancaires de l'environnement). */
export const ESPACE_INSTANCE = 1;

export function espaceCourant(db: DB): number {
  const e = espacePour(db);
  if (e == null) throw new SansEspaceError();
  return e;
}

/** Niveaux d'accès de chaque compte de l'espace courant pour une personne (null : utilisateur sans personne). */
export function niveauxPour(db: DB, personneId: number | null): Map<number, number> {
  const rows = db
    .prepare(
      `SELECT a.id, a.visibilite,
        EXISTS (SELECT 1 FROM account_titulaire t WHERE t.account_id = a.id) AS a_titulaire,
        EXISTS (SELECT 1 FROM account_titulaire t WHERE t.account_id = a.id AND t.personne_id = ?) AS titulaire
       FROM account a`,
    )
    .all(personneId ?? -1) as { id: number; visibilite: Visibilite; a_titulaire: number; titulaire: number }[];
  const m = new Map<number, number>();
  for (const r of rows) {
    const n = r.titulaire || !r.a_titulaire ? 2 : (NIVEAU[r.visibilite] ?? 2);
    if (n < 2) m.set(r.id, n);
  }
  return m;
}

/** Pose les niveaux d'accès de l'utilisateur de la requête en cours (l'espace doit être posé). */
export function poserAcces(db: DB, personneId: number | null) {
  const p = als.getStore();
  if (p) p.niveaux = niveauxPour(db, personneId);
}

/** Niveau d'accès à un compte dans la requête en cours (2 hors requête). */
export function acces(accountId: number | null | undefined): number {
  if (accountId == null) return 2;
  return als.getStore()?.niveaux?.get(accountId) ?? 2;
}

/** Enregistre les fonctions SQL `acces(account_id)` et `espace()` sur la connexion. */
export function registerAccesFunction(db: DB) {
  db.function('acces', { deterministic: false, varargs: false }, (id: unknown) => acces(id == null ? null : Number(id)));
  db.function('espace', { deterministic: false, varargs: false }, () => espacePour(db));
}

/** La requête en cours voit-elle le détail de cette opération ? */
export function voitOperation(db: DB, txId: number): boolean {
  const a = db.prepare('SELECT account_id FROM "transaction" WHERE id = ?').pluck().get(txId) as number | undefined;
  return a !== undefined && acces(a) === 2;
}
