-- Espaces : plusieurs foyers indépendants dans une même base.
--
-- Un espace regroupe des comptes, leurs opérations et toute leur organisation (catégories, carnet de marchands,
-- budget, charges fixes, personnes, réglages, connexions bancaires). Un utilisateur a une seule connexion
-- (passkeys, codes de récupération) et peut être membre de plusieurs espaces ; il passe de l'un à l'autre.
--
-- Les tables de données reçoivent `espace_id` dans la reprise TypeScript qui suit ce fichier
-- (schema-espaces.ts : passerEnEspaces) ; les données existantes forment l'espace 1.

CREATE TABLE espace (
  id INTEGER PRIMARY KEY,
  nom TEXT NOT NULL,
  cree_par INTEGER REFERENCES utilisateur(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- L'installation existante (ou neuve) a son premier espace.
INSERT INTO espace (id, nom) VALUES (1, 'Mon espace');

-- Appartenance d'un utilisateur à un espace : la personne qu'il y représente (vue Moi), son rôle, sa vue.
CREATE TABLE membre (
  espace_id INTEGER NOT NULL REFERENCES espace(id) ON DELETE CASCADE,
  utilisateur_id INTEGER NOT NULL REFERENCES utilisateur(id) ON DELETE CASCADE,
  personne_id INTEGER REFERENCES personne(id) ON DELETE SET NULL,
  -- Peut inviter, retirer un membre, donner ce rôle et régler l'espace.
  gestion INTEGER NOT NULL DEFAULT 0,
  -- Dernière vue utilisée dans cet espace.
  vue TEXT NOT NULL DEFAULT 'foyer' CHECK (vue IN ('moi', 'foyer')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (espace_id, utilisateur_id),
  UNIQUE (espace_id, personne_id)
);
CREATE INDEX membre_utilisateur ON membre(utilisateur_id);

INSERT INTO membre (espace_id, utilisateur_id, personne_id, gestion, vue, created_at)
  SELECT 1, id, personne_id, gestion, vue, created_at FROM utilisateur;

-- Nom de l'utilisateur, repris pour la personne qui le représente dans un nouvel espace.
ALTER TABLE utilisateur ADD COLUMN nom TEXT;
UPDATE utilisateur SET nom = (SELECT p.nom FROM personne p WHERE p.id = utilisateur.personne_id);
-- Dernier espace utilisé, rouvert à la connexion.
ALTER TABLE utilisateur ADD COLUMN espace_id INTEGER REFERENCES espace(id) ON DELETE SET NULL;
UPDATE utilisateur SET espace_id = 1;

-- Espace ouvert dans chaque session (une session par appareil).
ALTER TABLE session ADD COLUMN espace_id INTEGER REFERENCES espace(id) ON DELETE SET NULL;
UPDATE session SET espace_id = 1;

