-- Carte expirée ou remplacée : dernière date d'utilisation. L'historique reste rattaché à la
-- carte ; elle disparaît seulement de la vue Comptes et passe en fin de liste dans les filtres.
ALTER TABLE card ADD COLUMN date_fin TEXT;
