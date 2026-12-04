-- Catégories par défaut et correspondances des catégories des sources d'import.
--
-- Les catégories installées par défaut portent une clé stable (alimentation.courses…) : les associations
-- livrées par les importeurs visent une clé, pas un nom, et suivent la catégorie si on la renomme.
-- Fusionner une catégorie fait passer ses clés sur la cible ; la supprimer les supprime.
CREATE TABLE category_cle (
  cle TEXT PRIMARY KEY,
  category_id INTEGER NOT NULL REFERENCES category(id) ON DELETE CASCADE
);
CREATE INDEX category_cle_category ON category_cle(category_id);

-- Catégorie telle que la source l'a donnée (code brut), gardée sur l'opération : la correspondance se
-- recalcule si on la change. categorie_import_id reste la catégorie qui en résulte.
ALTER TABLE "transaction" ADD COLUMN categorie_source TEXT;
ALTER TABLE "transaction" ADD COLUMN categorie_code TEXT;
CREATE INDEX tx_categorie_code ON "transaction"(categorie_source, categorie_code);

-- Associations choisies par l'utilisateur (celles livrées par défaut restent dans le code des importeurs).
-- category_id NULL et ignoree = 0 : à associer (la catégorie choisie a été supprimée).
CREATE TABLE correspondance_categorie (
  source TEXT NOT NULL,
  code TEXT NOT NULL,
  category_id INTEGER REFERENCES category(id) ON DELETE SET NULL,
  ignoree INTEGER NOT NULL DEFAULT 0,
  modifiee_le TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (source, code)
);
