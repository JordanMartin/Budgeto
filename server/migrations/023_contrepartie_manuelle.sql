-- Autre compte d'une opération choisi à la main (« Autre compte » dans le détail d'une transaction).
-- NULL : calculé par le rapprochement (contrepartie_id) ; 0 : aucun, l'opération est avec l'extérieur
-- (jamais appariée en transfert interne) ; sinon l'identifiant du compte, importé ou externe.
ALTER TABLE "transaction" ADD COLUMN contrepartie_manuelle INTEGER;
