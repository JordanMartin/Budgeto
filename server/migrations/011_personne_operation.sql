-- Personnes : plus de « contributeur » ni de compte « Commun ». Chaque opération est rattachée à une
-- personne, déduite de notions bancaires standard :
--   - les titulaires d'un compte (plusieurs titulaires = compte joint) ;
--   - le porteur d'une carte ;
--   - les comptes non suivis (compte d'un proche, non importé) : leurs virements comptent comme revenus.
-- La personne d'une opération est recalculée à chaque rapprochement, sauf si elle a été choisie à la main.

CREATE TABLE account_titulaire (
  account_id INTEGER NOT NULL REFERENCES account(id) ON DELETE CASCADE,
  personne_id INTEGER NOT NULL REFERENCES personne(id) ON DELETE CASCADE,
  PRIMARY KEY (account_id, personne_id)
);
-- Un propriétaire nommé devient l'unique titulaire ; « Commun » devient toutes les personnes du foyer.
INSERT OR IGNORE INTO account_titulaire (account_id, personne_id)
  SELECT a.id, p.id FROM account a JOIN personne p ON p.nom = trim(a.proprietaire) COLLATE NOCASE;
INSERT OR IGNORE INTO account_titulaire (account_id, personne_id)
  SELECT a.id, p.id FROM account a, personne p WHERE lower(trim(a.proprietaire)) = 'commun';

-- Compte non suivi : compte externe dont on ne connaît que les virements (ni solde, ni patrimoine).
ALTER TABLE account ADD COLUMN non_suivi INTEGER NOT NULL DEFAULT 0;

-- Porteur d'une carte : le titulaire du compte s'il est seul, sinon la personne nommée dans le nom de la carte.
ALTER TABLE card ADD COLUMN porteur_id INTEGER REFERENCES personne(id) ON DELETE SET NULL;
UPDATE card SET porteur_id = (
  SELECT MIN(t.personne_id) FROM account_titulaire t WHERE t.account_id = card.account_id
  HAVING COUNT(*) = 1
);
UPDATE card SET porteur_id = (
  SELECT p.id FROM personne p WHERE instr(lower(card.nom), lower(p.nom)) > 0 ORDER BY length(p.nom) DESC LIMIT 1
) WHERE porteur_id IS NULL;

-- Personne de chaque opération.
ALTER TABLE "transaction" ADD COLUMN personne_id INTEGER REFERENCES personne(id) ON DELETE SET NULL;
ALTER TABLE "transaction" ADD COLUMN personne_manuelle INTEGER NOT NULL DEFAULT 0;
-- Contributeur choisi à la main : il devient la personne choisie à la main.
UPDATE "transaction" SET personne_manuelle = 1,
  personne_id = (SELECT p.id FROM personne p WHERE p.nom = trim("transaction".contributeur) COLLATE NOCASE)
WHERE type_manuel = 1 AND contributeur IS NOT NULL;
-- Le type « contribution » disparaît : un virement entre comptes suivis redevient un transfert interne (neutre),
-- une entrée venant d'un compte non suivi une opération normale (revenu). Les totaux ne changent pas.
UPDATE "transaction" SET type = 'transfert_interne'
WHERE type = 'contribution' AND id IN (SELECT tx_in_id FROM transfer_link WHERE tx_in_id IS NOT NULL);
UPDATE "transaction" SET type = 'normal' WHERE type = 'contribution';

-- Règles de contribution : chacune devient un compte non suivi de la personne, reconnu par le motif de libellé.
INSERT INTO account (nature, type, nom, motif_libelle, groupe_360, actif, non_suivi)
  SELECT 'external', 'autre', 'Compte de ' || r.contributeur || CASE WHEN n.k > 1 THEN ' (' || n.k || ')' ELSE '' END,
    r.motif, 'courant', 0, 1
  FROM contribution_rule r
  JOIN (SELECT r2.id, (SELECT COUNT(*) FROM contribution_rule r3 WHERE r3.contributeur = r2.contributeur AND r3.id <= r2.id) AS k
        FROM contribution_rule r2) n ON n.id = r.id;
INSERT OR IGNORE INTO account_titulaire (account_id, personne_id)
  SELECT a.id, p.id FROM account a JOIN contribution_rule r ON a.motif_libelle = r.motif AND a.non_suivi = 1
  JOIN personne p ON p.nom = trim(r.contributeur) COLLATE NOCASE;

-- Nettoyage.
DROP VIEW ligne_budget;
ALTER TABLE "transaction" DROP COLUMN contributeur;
ALTER TABLE account DROP COLUMN proprietaire;
DROP TABLE contribution_rule;
DELETE FROM setting WHERE key = 'contribution_auto';

CREATE VIEW ligne_budget AS
SELECT t.id AS transaction_id, s.id AS split_id, t.account_id, t.card_id, t.date_budget, t.type, t.sous_type, t.personne_id,
  COALESCE(s.montant, t.montant) AS montant,
  CASE WHEN s.id IS NULL THEN t.category_id ELSE s.category_id END AS category_id
FROM "transaction" t LEFT JOIN transaction_split s ON s.transaction_id = t.id;
CREATE INDEX tx_personne ON "transaction"(personne_id);
