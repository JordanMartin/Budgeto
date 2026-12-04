import type { DB } from '../db.js';
import { suggestPattern } from './rules.js';

/** Vue d'ensemble de l'écran Catégories : origine des catégories et libellés encore sans catégorie. */
export function categorisationOverview(db: DB) {
  const counts = Object.fromEntries(
    (db.prepare("SELECT COALESCE(category_source, 'aucune') AS s, COUNT(*) AS n FROM \"transaction\" WHERE type NOT IN ('transfert_interne', 'reglement_carte') AND acces(account_id) >= 1 GROUP BY s").all() as {
      s: string; n: number;
    }[]).map((r) => [r.s, r.n]),
  );
  // Libellés sans catégorie, les plus fréquents d'abord.
  const sansCategorie = db
    .prepare(
      `SELECT t.libelle_brut, COUNT(*) AS nb, SUM(t.montant) AS total, MAX(t.date_budget) AS derniere
       FROM "transaction" t WHERE t.category_id IS NULL AND t.type NOT IN ('transfert_interne', 'reglement_carte') AND acces(t.account_id) = 2
         AND NOT EXISTS (SELECT 1 FROM transaction_split s WHERE s.transaction_id = t.id)
       GROUP BY t.libelle_brut ORDER BY nb DESC, ABS(total) DESC LIMIT 200`,
    )
    .all() as { libelle_brut: string }[];
  return {
    compteurs: counts,
    sansCategorie: sansCategorie.map((r) => ({ ...r, motif: suggestPattern(r.libelle_brut) })),
  };
}
