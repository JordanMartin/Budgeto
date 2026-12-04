-- Nature de chaque opération (carte, prélèvement, virement, intérêts, règlement de carte…) et carte réglée,
-- renseignées par l'importeur selon les conventions de sa banque : le rapprochement ne lit plus le libellé.
-- Les opérations déjà importées sont complétées au démarrage (voir migrationsDonnees dans db.ts).
ALTER TABLE "transaction" ADD COLUMN nature_op TEXT;
ALTER TABLE "transaction" ADD COLUMN carte_reglee TEXT;
