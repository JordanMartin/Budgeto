-- Rôle « consultation » : un membre invité qui voit les comptes partagés avec lui sans rien pouvoir modifier.
-- La configuration de ces comptes (catégories, carnet de marchands, budget, enveloppes) reste celle de l'espace qui
-- les partage ; l'invité la consulte seulement.
ALTER TABLE membre ADD COLUMN consultation INTEGER NOT NULL DEFAULT 0;
-- Rôle donné par l'invitation à la personne qui l'accepte.
ALTER TABLE main.invitation ADD COLUMN consultation INTEGER NOT NULL DEFAULT 0;
