-- Connexions à des banques par un agrégateur DSP2 (Enable Banking) : une ligne par banque connectée.
-- Le consentement donné à la banque a une durée limitée (valide_jusqu_au) : il se renouvelle sur la même ligne.
CREATE TABLE connexion_bancaire (
  id INTEGER PRIMARY KEY,
  fournisseur TEXT NOT NULL DEFAULT 'enablebanking',
  banque TEXT NOT NULL,
  pays TEXT NOT NULL,
  psu_type TEXT NOT NULL DEFAULT 'personal',
  -- en_attente : l'utilisateur est parti s'identifier chez sa banque ; active ; expiree ; revoquee.
  etat TEXT NOT NULL DEFAULT 'en_attente',
  session_id TEXT,
  valide_jusqu_au TEXT,
  -- Comptes autorisés : [{ uid, numero, iban, nom, devise, hash }] (uid change à chaque consentement).
  comptes TEXT NOT NULL DEFAULT '[]',
  -- Numéros des comptes que la synchronisation laisse de côté.
  comptes_ignores TEXT NOT NULL DEFAULT '[]',
  -- Jeton du retour de la banque, tant qu'une autorisation est en cours.
  jeton_retour TEXT UNIQUE,
  jeton_expire_le TEXT,
  utilisateur_id INTEGER REFERENCES utilisateur(id) ON DELETE SET NULL,
  cree_le TEXT NOT NULL DEFAULT (datetime('now')),
  derniere_synchro TEXT,
  derniere_erreur TEXT
);
