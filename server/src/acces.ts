import { AsyncLocalStorage } from 'node:async_hooks';
import type { DB } from './db.js';

/**
 * Visibilité des comptes entre les membres du foyer, appliquée par le serveur.
 *
 * Chaque compte a une visibilité (`account.visibilite`), réglée par ses titulaires :
 *  - `tout`   : solde, totaux et chaque opération visibles par tout le foyer ;
 *  - `totaux` : solde et montants agrégés (par catégorie, par mois) visibles, pas le détail des opérations ;
 *  - `prive`  : invisible pour les autres membres (absent de la vue Foyer, des listes et des totaux).
 * Les titulaires d'un compte le voient toujours en entier ; un compte sans titulaire est visible de tous.
 *
 * Le niveau d'accès de l'utilisateur de la requête en cours est lu par la fonction SQL `acces(account_id)`
 * (2 = tout, 1 = totaux, 0 = rien), que les requêtes de lecture utilisent. Hors requête (import, rapprochement,
 * tâches internes), `acces` vaut toujours 2 : les traitements voient tout.
 */

export const NIVEAU = { tout: 2, totaux: 1, prive: 0 } as const;
export type Visibilite = keyof typeof NIVEAU;
export const VISIBILITES = Object.keys(NIVEAU) as Visibilite[];

interface Portee {
  /** Niveau par compte ; un compte absent vaut 2 (tout). */
  niveaux: Map<number, number> | null;
}

const als = new AsyncLocalStorage<Portee>();

/** Exécute `fn` dans le contexte d'une requête (les niveaux sont posés ensuite par `poserAcces`). */
export function avecPortee(fn: () => void) {
  als.run({ niveaux: null }, fn);
}

/** Niveaux d'accès de chaque compte pour une personne (null : utilisateur sans personne). */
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

/** Pose les niveaux d'accès de l'utilisateur de la requête en cours. */
export function poserAcces(db: DB, personneId: number | null) {
  const p = als.getStore();
  if (p) p.niveaux = niveauxPour(db, personneId);
}

/** Niveau d'accès à un compte dans la requête en cours (2 hors requête). */
export function acces(accountId: number | null | undefined): number {
  if (accountId == null) return 2;
  return als.getStore()?.niveaux?.get(accountId) ?? 2;
}

/** Enregistre la fonction SQL `acces(account_id)` sur la connexion. */
export function registerAccesFunction(db: DB) {
  db.function('acces', { deterministic: false, varargs: false }, (id: unknown) => acces(id == null ? null : Number(id)));
}

/** La requête en cours voit-elle le détail de cette opération ? */
export function voitOperation(db: DB, txId: number): boolean {
  const a = db.prepare('SELECT account_id FROM "transaction" WHERE id = ?').pluck().get(txId) as number | undefined;
  return a !== undefined && acces(a) === 2;
}
