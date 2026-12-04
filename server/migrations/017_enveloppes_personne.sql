-- Enveloppes par personne : une enveloppe est celle du foyer (personne_id = 0, toutes les dépenses visibles)
-- ou celle d'une personne (ses dépenses seulement, vue Moi). 0 plutôt que NULL : la contrainte d'unicité
-- (catégorie, personne, mois) doit s'appliquer aussi aux enveloppes du foyer.
CREATE TABLE budget_new (
  id INTEGER PRIMARY KEY,
  category_id INTEGER NOT NULL REFERENCES category(id) ON DELETE CASCADE,
  personne_id INTEGER NOT NULL DEFAULT 0,
  mois_debut TEXT NOT NULL,
  montant INTEGER NOT NULL CHECK (montant >= 0),
  UNIQUE (category_id, personne_id, mois_debut)
);
INSERT INTO budget_new (id, category_id, personne_id, mois_debut, montant) SELECT id, category_id, 0, mois_debut, montant FROM budget;
DROP TABLE budget;
ALTER TABLE budget_new RENAME TO budget;

-- Qui a importé un fichier.
ALTER TABLE import_batch ADD COLUMN utilisateur_id INTEGER REFERENCES utilisateur(id) ON DELETE SET NULL;
