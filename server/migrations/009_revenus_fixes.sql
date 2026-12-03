-- Revenus fixes : un élément récurrent a un sens. « debit » (charge fixe, valeur des lignes existantes)
-- ou « credit » (revenu fixe : salaire, pension, loyer perçu, contribution venant d'un compte non suivi…).
-- Même rapprochement par motif de libellé, mêmes échéances, statuts et répartition entre les personnes.
ALTER TABLE recurring ADD COLUMN sens TEXT NOT NULL DEFAULT 'debit' CHECK (sens IN ('debit', 'credit'));
