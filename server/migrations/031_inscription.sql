-- Administration de l'instance et inscription.
--
-- L'administrateur (le premier utilisateur) crée des liens d'inscription à usage unique, voit les espaces de
-- l'instance et peut en supprimer un. L'inscription libre (sans lien) s'active par INSCRIPTION_LIBRE=1.
-- Chaque nouvel inscrit reçoit son propre espace, vide.
ALTER TABLE utilisateur ADD COLUMN admin INTEGER NOT NULL DEFAULT 0;
UPDATE utilisateur SET admin = 1 WHERE id = (
  SELECT utilisateur_id FROM membre WHERE gestion = 1 ORDER BY espace_id, created_at, utilisateur_id LIMIT 1
);

CREATE TABLE inscription (
  id INTEGER PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  -- Note de l'administrateur (« pour Camille ») ; jamais montrée à l'inscrit.
  note TEXT,
  cree_par INTEGER REFERENCES utilisateur(id) ON DELETE SET NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  utilisateur_id INTEGER REFERENCES utilisateur(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
