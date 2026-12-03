-- V3 : charges fixes (récurrentes), rapprochées des transactions réelles, réparties entre les personnes.
--
-- La table recurring existe depuis le MVP (nom, montant_attendu, jour, tolerance, category_id,
-- account_id, repartition). On y ajoute le motif de libellé qui reconnaît ses transactions,
-- la périodicité et la période de validité.
ALTER TABLE recurring ADD COLUMN libelle_op TEXT NOT NULL DEFAULT 'contient';   -- contient, commence, egal
ALTER TABLE recurring ADD COLUMN libelle_valeur TEXT;
ALTER TABLE recurring ADD COLUMN periodicite TEXT NOT NULL DEFAULT 'mensuel';    -- mensuel, trimestriel, semestriel, annuel
ALTER TABLE recurring ADD COLUMN mois_debut TEXT;                               -- AAAA-MM : première échéance attendue
ALTER TABLE recurring ADD COLUMN mois_fin TEXT;                                 -- AAAA-MM : dernière échéance (charge résiliée)
ALTER TABLE recurring ADD COLUMN actif INTEGER NOT NULL DEFAULT 1;
ALTER TABLE recurring ADD COLUMN note TEXT;
ALTER TABLE recurring ADD COLUMN created_at TEXT;

-- Transaction rattachée à une charge fixe : recalculé par motif (recurring_manuel = 0),
-- ou fixé à la main (recurring_manuel = 1, jamais recalculé ; recurring_id NULL = « aucune charge »).
ALTER TABLE "transaction" ADD COLUMN recurring_id INTEGER REFERENCES recurring(id) ON DELETE SET NULL;
ALTER TABLE "transaction" ADD COLUMN recurring_manuel INTEGER NOT NULL DEFAULT 0;
CREATE INDEX tx_recurring ON "transaction"(recurring_id);

-- Charges détectées que l'utilisateur a écartées (clé : compte + motif).
CREATE TABLE recurring_ignore (
  cle TEXT PRIMARY KEY,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
