import type { Meta } from './api';

/** Propriétaire réservé d'un compte partagé (ce n'est pas une personne du foyer). */
export const COMMUN = 'Commun';

/** Personnes du foyer définies dans la configuration. */
export const personnesOf = (meta: Meta | null | undefined): string[] => meta?.personnes ?? [];

/** Choix du propriétaire d'un compte : les personnes configurées, « Commun », ou non renseigné. */
export function ownerOptions(personnes: string[], current?: string | null) {
  const opts = [
    { value: '', label: 'Non renseigné' },
    ...personnes.map((p) => ({ value: p, label: p })),
    { value: COMMUN, label: 'Commun (partagé)' },
  ];
  // Valeur historique qui ne correspond plus à une personne : on la montre plutôt que de la perdre.
  if (current && !opts.some((o) => o.value === current)) opts.splice(1, 0, { value: current, label: `${current} (inconnu)` });
  return opts;
}
