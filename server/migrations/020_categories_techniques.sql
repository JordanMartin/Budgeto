-- Les catégories techniques que la banque donnait au fonctionnement du compte (règlement du débit
-- différé, crédit carte, virements reçus ou émis, mouvements internes, « Non catégorisé ») ne sont plus
-- reprises à l'import. Celles déjà créées sont retirées si rien d'autre que l'import ne s'en sert :
-- aucune règle, enveloppe, charge fixe, compte, part, choix à la main ni sous-catégorie restante.
CREATE TEMP TABLE categorie_technique AS
SELECT c.id FROM category c
WHERE lower(c.nom) IN (
    'prélèvements cartes débit différé', 'crédit carte', 'virements reçus', 'virements émis', 'virements',
    'virements reçus de comptes à comptes', 'virements émis de comptes à comptes',
    'mouvements internes', 'mouvements internes débiteurs', 'mouvements internes créditeurs', 'non catégorisé')
  AND NOT EXISTS (SELECT 1 FROM rule r WHERE json_extract(r.actions, '$.categoryId') = c.id)
  AND NOT EXISTS (SELECT 1 FROM budget b WHERE b.category_id = c.id)
  AND NOT EXISTS (SELECT 1 FROM recurring x WHERE x.category_id = c.id)
  AND NOT EXISTS (SELECT 1 FROM account a WHERE a.categorie_id = c.id)
  AND NOT EXISTS (SELECT 1 FROM transaction_split s WHERE s.category_id = c.id)
  AND NOT EXISTS (SELECT 1 FROM "transaction" t WHERE t.category_id = c.id AND t.category_source NOT IN ('import', 'compte'))
  -- Une sous-catégorie qui n'est pas elle-même technique garde sa parente.
  AND NOT EXISTS (
    SELECT 1 FROM category e WHERE e.parent_id = c.id AND lower(e.nom) NOT IN (
      'prélèvements cartes débit différé', 'crédit carte', 'virements reçus', 'virements émis',
      'virements reçus de comptes à comptes', 'virements émis de comptes à comptes',
      'mouvements internes débiteurs', 'mouvements internes créditeurs'));

-- Une sous-catégorie technique gardée (utilisée ailleurs) garde aussi sa parente.
DELETE FROM categorie_technique WHERE id IN (
  SELECT c.parent_id FROM category c WHERE c.parent_id IS NOT NULL AND c.id NOT IN (SELECT id FROM categorie_technique));

UPDATE "transaction" SET categorie_import_id = NULL WHERE categorie_import_id IN (SELECT id FROM categorie_technique);
UPDATE "transaction" SET category_id = NULL, category_source = NULL
  WHERE category_source IN ('import', 'compte') AND category_id IN (SELECT id FROM categorie_technique);
DELETE FROM category WHERE parent_id IN (SELECT id FROM categorie_technique);
DELETE FROM category WHERE id IN (SELECT id FROM categorie_technique);
DROP TABLE categorie_technique;
