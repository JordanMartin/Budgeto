-- V2 : catégorisation automatique (règles puis LLM), découpage d'une transaction, budgets mensuels.

-- Origine de la catégorie d'une transaction :
--   manual  : choisie à la main (jamais recalculée) ;
--   rule    : posée par une règle (rule_id) ;
--   bourso  : catégorie Bourso du fichier importé ;
--   llm     : suggérée par le LLM pour un libellé inconnu, à vérifier.
ALTER TABLE "transaction" ADD COLUMN category_source TEXT;
ALTER TABLE "transaction" ADD COLUMN rule_id INTEGER REFERENCES rule(id) ON DELETE SET NULL;
-- Existant (MVP) : la catégorie vient de Bourso si elle porte le nom de la catégorie Bourso de la ligne
-- (et de sa parente) ; sinon elle a été choisie à la main et ne doit jamais être recalculée.
UPDATE "transaction" SET category_source = CASE
    WHEN EXISTS (
      SELECT 1 FROM category c LEFT JOIN category p ON p.id = c.parent_id
      WHERE c.id = "transaction".category_id AND c.nom = "transaction".categorie_bourso
        AND (p.nom IS "transaction".categorie_parente_bourso OR (p.id IS NULL AND ("transaction".categorie_parente_bourso IS NULL OR "transaction".categorie_parente_bourso = c.nom)))
    ) THEN 'bourso'
    ELSE 'manual'
  END
WHERE category_id IS NOT NULL;
-- Une catégorie retirée à la main (Bourso en proposait une) reste vide.
UPDATE "transaction" SET category_source = 'manual'
WHERE category_id IS NULL AND categorie_bourso IS NOT NULL AND categorie_bourso <> 'Non catégorisé';

-- Règles : conditions (libellé, montant, compte) → catégorie. Priorité décroissante, puis la plus ancienne.
ALTER TABLE rule ADD COLUMN nom TEXT;
ALTER TABLE rule ADD COLUMN actif INTEGER NOT NULL DEFAULT 1;
ALTER TABLE rule ADD COLUMN origine TEXT NOT NULL DEFAULT 'manual'; -- manual, correction, llm
ALTER TABLE rule ADD COLUMN created_at TEXT;

-- Réponses du LLM, par libellé normalisé : un libellé n'est envoyé qu'une fois.
CREATE TABLE llm_suggestion (
  libelle TEXT PRIMARY KEY,
  category_id INTEGER REFERENCES category(id) ON DELETE CASCADE,  -- null : le LLM n'a pas su
  modele TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Découpage d'une transaction : ses parts remplacent sa catégorie dans les statistiques et budgets.
-- La somme des parts égale le montant de la transaction (vérifié par l'API).
CREATE TABLE transaction_split (
  id INTEGER PRIMARY KEY,
  transaction_id INTEGER NOT NULL REFERENCES "transaction"(id) ON DELETE CASCADE,
  rang INTEGER NOT NULL DEFAULT 0,
  montant INTEGER NOT NULL,
  category_id INTEGER REFERENCES category(id) ON DELETE SET NULL,
  note TEXT
);
CREATE INDEX split_tx ON transaction_split(transaction_id);

-- Une ligne par transaction non découpée, une ligne par part sinon : base des statistiques et budgets.
CREATE VIEW ligne_budget AS
SELECT t.id AS transaction_id, s.id AS split_id, t.account_id, t.card_id, t.date_budget, t.type, t.sous_type, t.contributeur,
  COALESCE(s.montant, t.montant) AS montant,
  CASE WHEN s.id IS NULL THEN t.category_id ELSE s.category_id END AS category_id
FROM "transaction" t LEFT JOIN transaction_split s ON s.transaction_id = t.id;

-- Budgets mensuels par catégorie, historisés : le montant vaut à partir de mois_debut (AAAA-MM)
-- jusqu'à la ligne suivante de la même catégorie. Un montant nul arrête le budget.
CREATE TABLE budget (
  id INTEGER PRIMARY KEY,
  category_id INTEGER NOT NULL REFERENCES category(id) ON DELETE CASCADE,
  mois_debut TEXT NOT NULL,
  montant INTEGER NOT NULL CHECK (montant >= 0),
  UNIQUE (category_id, mois_debut)
);
