-- Cartes à débit différé vues par un agrégateur bancaire : certaines banques présentent la carte comme
-- un compte à part. La connexion garde la carte de Budgeto à laquelle chaque « compte carte » correspond
-- (numéro du compte chez la banque → card.id).
ALTER TABLE connexion_bancaire ADD COLUMN cartes TEXT NOT NULL DEFAULT '{}';
