-- Données brutes du fichier conservées pour le diagnostic des anomalies.
ALTER TABLE "transaction" ADD COLUMN solde_csv INTEGER;   -- colonne solde de la ligne (comptes uniquement)
ALTER TABLE "transaction" ADD COLUMN rang_fichier INTEGER; -- position de la ligne dans le fichier importé (0 = première)
