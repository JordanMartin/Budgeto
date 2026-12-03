-- Visibilité d'un compte pour les membres du foyer qui n'en sont pas titulaires (voir src/acces.ts) :
-- tout (détail des opérations), totaux (solde et montants agrégés) ou prive (invisible).
ALTER TABLE account ADD COLUMN visibilite TEXT NOT NULL DEFAULT 'tout' CHECK (visibilite IN ('tout', 'totaux', 'prive'));

-- Organisation du foyer : règle la visibilité proposée pour un nouveau compte personnel
-- (« commun » : tout ; « separe » : totaux seulement).
INSERT OR IGNORE INTO setting (key, value) VALUES ('organisation_foyer', 'commun');

-- Les totaux (statistiques, budgets) ne retiennent que les comptes visibles au moins en totaux.
DROP VIEW ligne_budget;
CREATE VIEW ligne_budget AS
SELECT t.id AS transaction_id, s.id AS split_id, t.account_id, t.card_id, t.date_budget, t.type, t.sous_type, t.personne_id,
  COALESCE(s.montant, t.montant) AS montant,
  CASE WHEN s.id IS NULL THEN t.category_id ELSE s.category_id END AS category_id
FROM "transaction" t LEFT JOIN transaction_split s ON s.transaction_id = t.id
WHERE acces(t.account_id) >= 1;
