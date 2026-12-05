import type { DB } from '../db.js';
import { aValider } from './revue.js';

/** Vue d'ensemble de l'écran Catégories : origine des catégories, taille du carnet et opérations à valider (revue.ts). */
export function categorisationOverview(db: DB) {
  const counts = Object.fromEntries(
    (db.prepare("SELECT COALESCE(category_source, 'aucune') AS s, COUNT(*) AS n FROM \"transaction\" WHERE type NOT IN ('transfert_interne', 'reglement_carte') AND acces(account_id) >= 1 GROUP BY s").all() as {
      s: string; n: number;
    }[]).map((r) => [r.s, r.n]),
  );
  return {
    compteurs: counts,
    marchands: db.prepare('SELECT COUNT(*) FROM marchand').pluck().get() as number,
    aValider: aValider(db),
  };
}
