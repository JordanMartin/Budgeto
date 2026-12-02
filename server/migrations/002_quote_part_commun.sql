-- La quote-part ne se règle plus par compte : un seul réglage s'applique aux comptes
-- communs (propriétaire « Commun »), surchargeable par catégorie puis par transaction.
INSERT INTO setting (key, value)
  VALUES ('quote_part_commun', COALESCE((SELECT CAST(quote_part_defaut AS TEXT) FROM account WHERE proprietaire = 'Commun' AND quote_part_defaut IS NOT NULL LIMIT 1), '70'))
  ON CONFLICT (key) DO NOTHING;
ALTER TABLE account DROP COLUMN quote_part_defaut;
