-- Pilotage du mois : projets (argent mis de côté pour un achat ponctuel), financement d'un achat ponctuel
-- et objectif d'épargne mensuel.

-- Projet : un montant visé, une date facultative et une part mise de côté chaque mois (« Noël », « Vélo »…).
-- type « etalement » : achat ponctuel déjà payé, étalé sur quelques mois (le projet part en négatif et se reconstitue).
-- L'argent reste sur les comptes : un projet est une réserve, pas un compte.
-- personne_id : 0 pour les projets du foyer, sinon ceux d'une personne (vue Moi), comme les enveloppes.
CREATE TABLE projet (
  id INTEGER PRIMARY KEY,
  nom TEXT NOT NULL,
  icone TEXT,
  type TEXT NOT NULL DEFAULT 'projet' CHECK (type IN ('projet', 'etalement')),
  montant INTEGER NOT NULL CHECK (montant > 0),
  part INTEGER NOT NULL CHECK (part > 0),
  mois_debut TEXT NOT NULL,
  mois_cible TEXT,
  personne_id INTEGER NOT NULL DEFAULT 0,
  -- Mois de clôture (AAAA-MM) : plus de part mise de côté après ce mois.
  cloture TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Achat ponctuel : l'opération est payée par un projet (projet_id) ou financée autrement.
--   projet  : payée par le projet choisi ;
--   etale   : étalée sur quelques mois (un projet « etalement » est créé et rattaché) ;
--   epargne : prise sur l'épargne du mois ;
--   mois    : gardée dans le mois (choix enregistré pour ne plus la proposer).
-- Une opération payée par un projet ou par l'épargne ne compte ni dans une enveloppe ni dans les dépenses hors budget.
ALTER TABLE "transaction" ADD COLUMN projet_id INTEGER REFERENCES projet(id) ON DELETE SET NULL;
ALTER TABLE "transaction" ADD COLUMN financement TEXT CHECK (financement IN ('projet', 'etale', 'epargne', 'mois'));
CREATE INDEX transaction_projet ON "transaction"(projet_id) WHERE projet_id IS NOT NULL;

-- Objectif d'épargne mensuel, historisé comme les enveloppes : vaut à partir de mois_debut.
CREATE TABLE objectif_epargne (
  id INTEGER PRIMARY KEY,
  personne_id INTEGER NOT NULL DEFAULT 0,
  mois_debut TEXT NOT NULL,
  montant INTEGER NOT NULL CHECK (montant >= 0),
  UNIQUE (personne_id, mois_debut)
);

-- Seuil d'un achat ponctuel (centimes) : une dépense hors enveloppe et hors charge fixe au-delà est proposée dans « À traiter ».
INSERT OR IGNORE INTO setting (key, value) VALUES ('achat_ponctuel_seuil', '20000');
