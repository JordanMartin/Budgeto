-- Premier lancement guidé (voir src/domain/demarrage.ts).

-- Compte créé automatiquement à l'import : son titulaire est la personne qui l'a importé. Dans un foyer de
-- plusieurs personnes, la liste « Pour bien démarrer » demande de confirmer à qui il est (moi, un autre, commun).
ALTER TABLE account ADD COLUMN titulaires_a_confirmer INTEGER NOT NULL DEFAULT 0;

-- Parcours de premier lancement (foyer, puis première source) : 0 tant que l'utilisateur ne l'a ni fini ni passé.
ALTER TABLE utilisateur ADD COLUMN demarrage_fait INTEGER NOT NULL DEFAULT 0;
-- Liste « Pour bien démarrer » de l'accueil, masquée par l'utilisateur.
ALTER TABLE utilisateur ADD COLUMN liste_masquee INTEGER NOT NULL DEFAULT 0;

-- Installation existante : ses utilisateurs ont déjà démarré.
UPDATE utilisateur SET demarrage_fait = 1;
