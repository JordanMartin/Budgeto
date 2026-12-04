import type { DB } from '../db.js';
import { splitAmount, type Repartition } from './recurring.js';
import { comptesDe, type StatsQuery } from './stats.js';

/**
 * Périmètre de la vue « Moi » : ce qui entre sur les comptes de la personne et ce qui en sort réellement.
 *
 * - La personne a des comptes à elle (seule titulaire) : le périmètre, ce sont ces comptes. Ses revenus, dépenses
 *   et charges fixes sont ceux de ces comptes ; ce qu'elle verse aux comptes partagés (ou aux comptes d'une autre
 *   personne du foyer) sort aussi de chez elle : c'est le « versé au commun » (voir `frontiereMoi`).
 *   Ce qu'elle paie depuis un compte partagé (avec sa carte du compte joint, par exemple) est payé par le commun,
 *   donc déjà couvert par ce qu'elle y verse : il n'est pas compté une seconde fois.
 * - La personne n'a aucun compte à elle (foyer « tout en commun ») : le périmètre, ce sont ses opérations
 *   (porteur de carte…) et sa part des revenus et charges fixes selon leur répartition.
 *
 * Sa part théorique des charges fixes des comptes partagés (selon leur répartition) n'est qu'un indicateur
 * d'équilibre, à comparer au versé au commun : elle n'entre pas dans le reste.
 */
export interface PerimetreMoi {
  personne: number;
  nom: string;
  /** Comptes dont la personne est seule titulaire. */
  comptes: number[];
  /** Comptes partagés dont elle est titulaire. */
  partages: number[];
  /** true : périmètre = ses comptes ; false : ses opérations (elle n'a pas de compte à elle). */
  parComptes: boolean;
}

export function perimetreMoi(db: DB, personne: number): PerimetreMoi {
  const nom = (db.prepare('SELECT nom FROM personne WHERE id = ?').pluck().get(personne) as string | undefined) ?? '';
  const { siens, partages } = comptesDe(db, personne);
  return { personne, nom, comptes: siens, partages, parComptes: siens.length > 0 };
}

/** Filtre SQL ` AND …` d'une table qui a `account_id` et `personne_id` (alias donné), ou '' pour le foyer. */
export function perimetreSql(p: PerimetreMoi | null, alias: string): string {
  if (!p) return '';
  if (p.parComptes) return ` AND ${alias}.account_id IN (${p.comptes.map(Number).join(',')})`;
  return ` AND ${alias}.personne_id = ${Number(p.personne)}`;
}

/** Filtre SQL d'une personne de budget (0 = foyer). */
export function perimetreSqlDe(db: DB, personne: number, alias: string): string {
  return personne ? perimetreSql(perimetreMoi(db, personne), alias) : '';
}

/**
 * Options de `stats` pour le périmètre. Par comptes, les virements vers les comptes partagés restent neutres
 * (ils sont comptés à part, en versé au commun) : la frontière ne s'applique qu'aux comptes privés invisibles.
 */
export function statsPerimetre(p: PerimetreMoi | null): Pick<StatsQuery, 'accounts' | 'perimetre' | 'personnes'> {
  if (!p) return {};
  return p.parComptes ? { accounts: p.comptes, perimetre: null } : { personnes: [p.personne] };
}

/** Part d'une personne dans un montant selon une répartition. */
export function partDe(montant: number, repartition: Repartition | null, nom: string): number {
  return splitAmount(montant, repartition).find((s) => s.personne != null && s.personne.toLowerCase() === nom.toLowerCase())?.montant ?? 0;
}

/**
 * Montant d'une charge ou d'un revenu fixe compté dans le périmètre : entier pour le foyer ; en vue Moi, entier
 * s'il passe par un compte de la personne (quelle que soit sa répartition : c'est bien de son compte qu'il sort),
 * sinon rien. Sans compte à elle : sa part selon la répartition.
 */
export function fixeDansPerimetre(
  c: { account_id: number | null; repartitionEffective: Repartition | null },
  montant: number,
  p: PerimetreMoi | null,
): number {
  if (!p) return montant;
  if (p.parComptes) return c.account_id != null && p.comptes.includes(c.account_id) ? montant : 0;
  return partDe(montant, c.repartitionEffective, p.nom);
}

/** Part théorique de la personne dans une charge payée hors de ses comptes (indicateur d'équilibre). */
export function partTheorique(
  c: { account_id: number | null; repartitionEffective: Repartition | null },
  montant: number,
  p: PerimetreMoi,
): number {
  if (p.parComptes && c.account_id != null && p.comptes.includes(c.account_id)) return 0;
  if (!p.parComptes) return 0;
  return partDe(montant, c.repartitionEffective, p.nom);
}
