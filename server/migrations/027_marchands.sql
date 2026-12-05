-- Carnet de marchands : la catégorie d'une opération vient du marchand reconnu dans son libellé.
-- Classer un marchand range toutes ses opérations, passées et à venir. Ce que l'application devine
-- sans l'avoir appris (catégorie de la banque, annuaire d'enseignes, mot du libellé) reste une
-- proposition : category_source vaut alors 'import', 'annuaire' ou 'mot', contre 'manual', 'marchand'
-- ou 'compte' pour une catégorie validée.
CREATE TABLE marchand (
  id INTEGER PRIMARY KEY,
  nom TEXT NOT NULL,
  -- Nom de l'entrée d'annuaire quand le marchand est une enseigne connue : tout libellé où l'annuaire
  -- la reconnaît lui revient, sans attendre que chaque variante ait été vue.
  enseigne TEXT UNIQUE,
  categorie_id INTEGER REFERENCES category(id) ON DELETE SET NULL,
  -- Marchand généraliste : pas de catégorie d'office, chaque opération passe par la revue.
  a_chaque_fois INTEGER NOT NULL DEFAULT 0,
  -- revue, correction (depuis une opération), regle (ancienne règle convertie), manuel
  origine TEXT NOT NULL DEFAULT 'revue',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Libellés nettoyés (clés) qui mènent à un marchand : une clé ne mène qu'à un seul marchand.
CREATE TABLE marchand_alias (
  cle TEXT PRIMARY KEY,
  marchand_id INTEGER NOT NULL REFERENCES marchand(id) ON DELETE CASCADE
);
CREATE INDEX marchand_alias_marchand ON marchand_alias(marchand_id);

-- Exceptions : une autre catégorie selon le sens, le compte ou une tranche de montant (centimes, valeur absolue).
CREATE TABLE marchand_exception (
  id INTEGER PRIMARY KEY,
  marchand_id INTEGER NOT NULL REFERENCES marchand(id) ON DELETE CASCADE,
  sens TEXT CHECK (sens IN ('debit', 'credit')),
  montant_min INTEGER,
  montant_max INTEGER,
  account_id INTEGER REFERENCES account(id) ON DELETE CASCADE,
  categorie_id INTEGER NOT NULL REFERENCES category(id) ON DELETE CASCADE
);
CREATE INDEX marchand_exception_marchand ON marchand_exception(marchand_id);

ALTER TABLE "transaction" ADD COLUMN marchand_id INTEGER REFERENCES marchand(id) ON DELETE SET NULL;
CREATE INDEX tx_marchand ON "transaction"(marchand_id);
