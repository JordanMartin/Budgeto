-- Comptes externes : placement ou compte de passage, et frontière du périmètre dans les totaux.
--
-- Un compte externe (opérations non importées) est soit un placement (solde saisi à la main, ce qu'on y verse
-- est de l'épargne), soit un compte de passage (aucun solde, ce qu'on y verse est une dépense : un compte qui
-- sert à payer un prêt, par exemple). L'ancien « compte non suivi » devient un compte de passage ; il n'est plus
-- masqué de l'écran Comptes.
ALTER TABLE account RENAME COLUMN non_suivi TO passage;
UPDATE account SET actif = 1 WHERE passage = 1;
-- Catégorie donnée par défaut aux opérations vers ou depuis un compte de passage (après les règles).
ALTER TABLE account ADD COLUMN categorie_id INTEGER REFERENCES category(id) ON DELETE SET NULL;

-- Contrepartie d'une opération, calculée par le rapprochement : l'autre compte d'un transfert interne,
-- le placement externe, ou le compte de passage reconnu dans le libellé. Sert à la frontière des totaux.
ALTER TABLE "transaction" ADD COLUMN contrepartie_id INTEGER;

-- `frontiere` : transfert entre deux comptes courants importés. Neutre quand ses deux côtés sont dans le
-- périmètre regardé ; revenu ou dépense quand l'autre côté en sort (compte non retenu par un filtre, compte
-- privé invisible). Les mouvements d'épargne (livrets, placements) restent neutres dans tous les cas.
DROP VIEW ligne_budget;
CREATE VIEW ligne_budget AS
SELECT t.id AS transaction_id, s.id AS split_id, t.account_id, t.card_id, t.date_budget, t.type, t.sous_type, t.personne_id,
  COALESCE(s.montant, t.montant) AS montant,
  CASE WHEN s.id IS NULL THEN t.category_id ELSE s.category_id END AS category_id,
  t.contrepartie_id,
  CASE WHEN t.type = 'transfert_interne' AND a.groupe_360 = 'courant' AND ca.nature = 'imported' AND ca.groupe_360 = 'courant' THEN 1 ELSE 0 END AS frontiere
FROM "transaction" t
  JOIN account a ON a.id = t.account_id
  LEFT JOIN account ca ON ca.id = t.contrepartie_id
  LEFT JOIN transaction_split s ON s.transaction_id = t.id
WHERE acces(t.account_id) >= 1;
