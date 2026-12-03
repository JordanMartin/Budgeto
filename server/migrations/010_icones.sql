-- Icônes choisies par l'utilisateur (nom d'icône Lucide de l'ensemble proposé par l'interface).
-- NULL : l'interface propose une icône d'après le nom (catégorie, puis parente) ou le type de compte.
ALTER TABLE category ADD COLUMN icone TEXT;
ALTER TABLE account ADD COLUMN icone TEXT;
