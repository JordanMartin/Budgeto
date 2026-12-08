-- Premier lancement guidé (voir src/domain/demarrage.ts).

-- Compte créé automatiquement à l'import : son titulaire est la personne qui l'a importé. Dans un foyer de
-- plusieurs personnes, la liste « Pour bien démarrer » demande de confirmer à qui il est (moi, un autre, commun).
ALTER TABLE account ADD COLUMN titulaires_a_confirmer INTEGER NOT NULL DEFAULT 0;

-- Parcours de premier lancement (foyer, puis première source), par membre d'un espace : 0 tant qu'il ne l'a ni
-- fini ni passé.
ALTER TABLE membre ADD COLUMN demarrage_fait INTEGER NOT NULL DEFAULT 0;
-- Liste « Pour bien démarrer » de l'accueil, masquée par le membre.
ALTER TABLE membre ADD COLUMN liste_masquee INTEGER NOT NULL DEFAULT 0;

-- Espaces existants : leurs membres ont déjà démarré, sauf dans un espace encore vide (aucun compte).
UPDATE membre SET demarrage_fait = 1 WHERE EXISTS (SELECT 1 FROM main.account a WHERE a.espace_id = membre.espace_id);
