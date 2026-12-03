import { useEffect, useRef } from 'react';

/**
 * Historique de navigation : chaque écran écrit son état (filtres, période, volet ouvert…) dans l'URL,
 * une étape d'historique par changement, pour que le bouton « Retour » du navigateur annule le dernier.
 * L'application ne remonte un écran que sur une vraie navigation (retour, avant, lien), pas sur ses propres écritures.
 */
let handledHref = typeof window !== 'undefined' ? window.location.href : '';

/** Vrai si l'URL a changé depuis la dernière navigation traitée (sinon : écriture de l'écran lui-même). */
export function takeNavigation(): boolean {
  if (window.location.href === handledHref) return false;
  handledHref = window.location.href;
  return true;
}

const queryOf = (hash: string) => new URLSearchParams(hash.split('?')[1] ?? '');
const pathOf = (hash: string) => hash.split('?')[0];

/** Les deux adresses ne diffèrent que par des paramètres de saisie (recherche) : on remplace l'étape au lieu d'en ajouter. */
function onlyTyping(a: string, b: string, typing: string[]): boolean {
  if (pathOf(a) !== pathOf(b)) return false;
  const strip = (h: string) => {
    const p = queryOf(h);
    typing.forEach((k) => p.delete(k));
    p.sort();
    return p.toString();
  };
  return strip(a) === strip(b);
}

/**
 * Garde l'URL de l'écran en phase avec son état. Les valeurs vides sont omises.
 * `typing` : paramètres modifiés à la frappe (recherche), qui ne créent pas d'étape à chaque lettre.
 */
export function useUrlState(screen: string, params: Record<string, string | number | null | undefined>, typing: string[] = []) {
  const first = useRef(true);
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  const query = p.toString();
  const typingKey = typing.join(',');
  useEffect(() => {
    const hash = `#/${screen}${query ? '?' + query : ''}`;
    const replace = first.current || onlyTyping(window.location.hash, hash, typingKey ? typingKey.split(',') : []);
    first.current = false;
    if (window.location.hash === hash) return;
    if (replace) history.replaceState(null, '', hash);
    else history.pushState(null, '', hash);
    handledHref = window.location.href;
  }, [screen, query, typingKey]);
}
