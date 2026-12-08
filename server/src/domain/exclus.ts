import type { DB } from '../db.js';

/**
 * Comptes exclus : comptes (et leurs cartes) qu'une personne a choisi de ne pas suivre. Toutes les sources
 * (fichiers, Qonto, banques) passent par l'analyse d'import, qui laisse de côté leurs lignes : ils ne reviennent
 * pas comme « comptes inconnus » au prochain import.
 */

const CLE = 'comptes_exclus';

export interface CompteExclu {
  /** Numéro (IBAN ou numéro de compte) ou numéro masqué d'une carte, tel que la source le donne. */
  numero: string;
  nom: string;
  carte?: boolean;
}

export const normNumero = (s: string | null | undefined) => (s ?? '').replace(/\s/g, '').toUpperCase();

export function comptesExclus(db: DB): CompteExclu[] {
  const v = db.prepare('SELECT value FROM setting WHERE key = ?').pluck().get(CLE) as string | undefined;
  try {
    const list = v ? JSON.parse(v) : [];
    return Array.isArray(list) ? list.filter((x) => x && typeof x.numero === 'string') : [];
  } catch {
    return [];
  }
}

function ecrire(db: DB, list: CompteExclu[]) {
  if (list.length) db.prepare('INSERT INTO main.setting (key, value) VALUES (?, ?) ON CONFLICT (espace_id, key) DO UPDATE SET value = excluded.value').run(CLE, JSON.stringify(list));
  else db.prepare('DELETE FROM main.setting WHERE key = ?').run(CLE);
}

export function ajouterExclus(db: DB, items: CompteExclu[]) {
  const list = comptesExclus(db);
  const vus = new Set(list.map((x) => normNumero(x.numero)));
  for (const it of items) {
    const n = normNumero(it.numero);
    if (!n || vus.has(n)) continue;
    vus.add(n);
    list.push({ ...it, numero: it.numero.trim() });
  }
  ecrire(db, list);
}

/** Retire un numéro (et, pour un compte, ce qui a été exclu avec lui sous le même nom n'est pas touché). */
export function retirerExclu(db: DB, numero: string) {
  const n = normNumero(numero);
  ecrire(db, comptesExclus(db).filter((x) => normNumero(x.numero) !== n));
}

/** Ensemble normalisé, pour filtrer les lignes d'import. */
export function numerosExclus(db: DB): Set<string> {
  return new Set(comptesExclus(db).map((x) => normNumero(x.numero)));
}
