import type { Meta } from './api';

/**
 * Personnes du foyer : titulaires des comptes, porteurs des cartes, personne de chaque opération.
 * Facultatif : avec moins de deux personnes, l'interface ne montre ni colonne ni filtre « Personne ».
 */
export type PersonneRef = { id: number; nom: string };

/** Personnes du foyer, dans l'ordre de la configuration. */
export const foyerOf = (meta: Meta | null | undefined): PersonneRef[] => meta?.personnes ?? [];

/** Noms des personnes du foyer (parts des charges fixes). */
export const personnesOf = (meta: Meta | null | undefined): string[] => foyerOf(meta).map((p) => p.nom);

/** Le suivi par personne a un sens à partir de deux personnes. */
export const multiPersonnes = (meta: Meta | null | undefined) => foyerOf(meta).length > 1;

export const nomPersonne = (meta: Meta | null | undefined, id: number | null | undefined) =>
  id == null ? null : (foyerOf(meta).find((p) => p.id === id)?.nom ?? null);

/** « Alex », « Alex et Sam », « Alex, Sam et Camille » ; null sans titulaire. */
export function titulairesLabel(meta: Meta | null | undefined, ids: number[] | undefined): string | null {
  const noms = (ids ?? []).map((id) => nomPersonne(meta, id)).filter((n): n is string => !!n);
  if (!noms.length) return null;
  return noms.length === 1 ? noms[0] : `${noms.slice(0, -1).join(', ')} et ${noms[noms.length - 1]}`;
}

/** Titulaire unique d'un compte, ou null (aucun, ou compte joint). */
export function titulaireUnique(meta: Meta | null | undefined, accountId: number | null | undefined): number | null {
  const t = meta?.accounts.find((a) => a.id === accountId)?.titulaires ?? [];
  return t.length === 1 ? t[0] : null;
}
