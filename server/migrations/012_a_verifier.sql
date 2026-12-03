-- Opération marquée « à vérifier » à la main : un drapeau que l'on pose et retire depuis la fiche de l'opération,
-- pour y revenir plus tard (filtre « À vérifier » dans Transactions).
ALTER TABLE "transaction" ADD COLUMN a_verifier INTEGER NOT NULL DEFAULT 0;
CREATE INDEX idx_transaction_a_verifier ON "transaction"(a_verifier) WHERE a_verifier = 1;
