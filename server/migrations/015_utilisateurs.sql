-- Plusieurs utilisateurs dans un même foyer : chaque connexion (passkeys, sessions, codes de récupération)
-- appartient à un utilisateur, lui-même rattaché à une personne du foyer.

CREATE TABLE utilisateur (
  id INTEGER PRIMARY KEY,
  -- Personne du foyer que représente cet utilisateur (vue « Moi »). Vide tant qu'il ne l'a pas choisie.
  personne_id INTEGER UNIQUE REFERENCES personne(id) ON DELETE SET NULL,
  -- Peut inviter, retirer un membre et donner ce rôle.
  gestion INTEGER NOT NULL DEFAULT 0,
  -- Dernière vue utilisée, rouverte à la connexion.
  vue TEXT NOT NULL DEFAULT 'foyer' CHECK (vue IN ('moi', 'foyer')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Invitation : lien à usage unique qui permet à une personne du foyer de créer sa passkey.
CREATE TABLE invitation (
  id INTEGER PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  personne_id INTEGER NOT NULL REFERENCES personne(id) ON DELETE CASCADE,
  cree_par INTEGER REFERENCES utilisateur(id) ON DELETE SET NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT
);

ALTER TABLE credential ADD COLUMN utilisateur_id INTEGER REFERENCES utilisateur(id) ON DELETE CASCADE;
ALTER TABLE recovery_code ADD COLUMN utilisateur_id INTEGER REFERENCES utilisateur(id) ON DELETE CASCADE;
ALTER TABLE session ADD COLUMN utilisateur_id INTEGER REFERENCES utilisateur(id) ON DELETE CASCADE;

-- Reprise : l'installation existante (mono-utilisateur) devient le premier utilisateur, gestionnaire.
-- Rattaché d'office à la personne du foyer s'il n'y en a qu'une ; sinon il la choisit dans la configuration.
INSERT INTO utilisateur (id, gestion, personne_id)
  SELECT 1, 1, (SELECT MIN(id) FROM personne HAVING COUNT(*) = 1)
  WHERE EXISTS (SELECT 1 FROM credential) OR EXISTS (SELECT 1 FROM recovery_code);
UPDATE credential SET utilisateur_id = 1 WHERE EXISTS (SELECT 1 FROM utilisateur WHERE id = 1);
UPDATE recovery_code SET utilisateur_id = 1 WHERE EXISTS (SELECT 1 FROM utilisateur WHERE id = 1);
UPDATE session SET utilisateur_id = 1 WHERE EXISTS (SELECT 1 FROM utilisateur WHERE id = 1);
DELETE FROM session WHERE utilisateur_id IS NULL;
