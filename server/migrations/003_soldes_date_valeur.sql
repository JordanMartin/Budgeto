-- Les soldes CSV étaient enregistrés à la date d'opération de la ligne, alors que Bourso
-- donne le solde à sa date de valeur. On les reconstruit depuis le solde conservé sur
-- chaque ligne importée (migration 002) ; les comptes importés avant 002 restent tels quels.
DELETE FROM balance_snapshot
WHERE source = 'csv' AND account_id IN (SELECT DISTINCT account_id FROM "transaction" WHERE solde_csv IS NOT NULL);

INSERT OR IGNORE INTO balance_snapshot (account_id, date, montant, source, import_batch_id)
SELECT account_id, COALESCE(date_valeur, date_op), solde_csv, 'csv', import_batch_id
FROM "transaction"
WHERE solde_csv IS NOT NULL AND card_id IS NULL
ORDER BY import_batch_id, rang_fichier;
