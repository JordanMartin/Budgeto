-- Comptes touchés par chaque import : l'historique des imports ne montre à chacun que les imports des comptes
-- qu'il voit, et seuls ceux qui en ont le droit les annulent. Gardé après l'annulation (les opérations sont
-- alors supprimées, ce lien reste).
CREATE TABLE import_batch_compte (
  batch_id INTEGER NOT NULL REFERENCES import_batch(id) ON DELETE CASCADE,
  account_id INTEGER NOT NULL REFERENCES account(id) ON DELETE CASCADE,
  PRIMARY KEY (batch_id, account_id)
);
INSERT OR IGNORE INTO import_batch_compte (batch_id, account_id)
  SELECT DISTINCT import_batch_id, account_id FROM "transaction" WHERE import_batch_id IS NOT NULL;
INSERT OR IGNORE INTO import_batch_compte (batch_id, account_id)
  SELECT DISTINCT import_batch_id, account_id FROM balance_snapshot WHERE import_batch_id IS NOT NULL;
