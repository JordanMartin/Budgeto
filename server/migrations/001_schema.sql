-- Schéma de Budgeto (refonte « importer et classer »).
-- Tables globales : comptes de connexion et espaces. Tables d'espace : toutes portent espace_id (voir acces.ts) ;
-- leurs déclencheurs de garde et les vues de lecture sont créés par le code (schema-espaces.ts).

-- ---------------------------------------------------------------- Global

CREATE TABLE espace (
  id INTEGER PRIMARY KEY,
  nom TEXT NOT NULL,
  -- Jeu de catégories installé à la création : personnel ou pro.
  jeu TEXT NOT NULL DEFAULT 'personnel',
  cree_par INTEGER REFERENCES utilisateur(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE utilisateur (
  id INTEGER PRIMARY KEY,
  nom TEXT,
  -- Dernier espace ouvert.
  espace_id INTEGER REFERENCES espace(id) ON DELETE SET NULL,
  -- Administrateur de l'instance (premier compte créé).
  admin INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE membre (
  espace_id INTEGER NOT NULL REFERENCES espace(id) ON DELETE CASCADE,
  utilisateur_id INTEGER NOT NULL REFERENCES utilisateur(id) ON DELETE CASCADE,
  -- edition : tout faire dans l'espace ; consultation : lecture seule.
  role TEXT NOT NULL DEFAULT 'edition' CHECK (role IN ('edition', 'consultation')),
  -- Démarrage rapide masqué sur l'Accueil.
  demarrage_masque INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (espace_id, utilisateur_id)
);
CREATE INDEX membre_utilisateur ON membre(utilisateur_id);

CREATE TABLE credential (
  id TEXT PRIMARY KEY,                           -- credential ID WebAuthn (base64url)
  public_key BLOB NOT NULL,
  counter INTEGER NOT NULL DEFAULT 0,
  transports TEXT,
  nom TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  utilisateur_id INTEGER REFERENCES utilisateur(id) ON DELETE CASCADE
);

CREATE TABLE recovery_code (
  id INTEGER PRIMARY KEY,
  hash TEXT NOT NULL UNIQUE,
  used_at TEXT,
  utilisateur_id INTEGER REFERENCES utilisateur(id) ON DELETE CASCADE
);

CREATE TABLE session (
  id TEXT PRIMARY KEY,
  expires_at TEXT NOT NULL,
  utilisateur_id INTEGER REFERENCES utilisateur(id) ON DELETE CASCADE,
  espace_id INTEGER REFERENCES espace(id) ON DELETE SET NULL
);

-- Lien d'inscription émis par l'administrateur de l'instance (nouveau compte, nouvel espace).
CREATE TABLE inscription (
  id INTEGER PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  note TEXT,
  cree_par INTEGER REFERENCES utilisateur(id) ON DELETE SET NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  utilisateur_id INTEGER REFERENCES utilisateur(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ---------------------------------------------------------------- Par espace

-- Invitation à rejoindre un espace, avec un rôle.
CREATE TABLE invitation (
  id INTEGER PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL DEFAULT 'edition' CHECK (role IN ('edition', 'consultation')),
  note TEXT,
  cree_par INTEGER REFERENCES utilisateur(id) ON DELETE SET NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  espace_id INTEGER NOT NULL DEFAULT (espace()) REFERENCES espace(id) ON DELETE CASCADE
);

CREATE TABLE setting (
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  espace_id INTEGER NOT NULL DEFAULT (espace()) REFERENCES espace(id) ON DELETE CASCADE,
  PRIMARY KEY (espace_id, key)
);

-- Catégories sur deux niveaux. La famille (dépense, revenu, épargne) est portée par le niveau 1.
CREATE TABLE category (
  id INTEGER PRIMARY KEY,
  parent_id INTEGER REFERENCES category(id) ON DELETE CASCADE,
  nom TEXT NOT NULL,
  famille TEXT NOT NULL DEFAULT 'depense' CHECK (famille IN ('depense', 'revenu', 'epargne')),
  couleur TEXT,
  icone TEXT,
  ordre INTEGER NOT NULL DEFAULT 0,
  espace_id INTEGER NOT NULL DEFAULT (espace()) REFERENCES espace(id) ON DELETE CASCADE
);
CREATE INDEX category_parent ON category(parent_id);

-- Clé stable d'une catégorie installée par défaut : les propositions (banque, annuaire) visent ces clés.
CREATE TABLE category_cle (
  cle TEXT NOT NULL,
  category_id INTEGER NOT NULL REFERENCES category(id) ON DELETE CASCADE,
  espace_id INTEGER NOT NULL DEFAULT (espace()) REFERENCES espace(id) ON DELETE CASCADE,
  PRIMARY KEY (espace_id, cle)
);

-- Connexion à une banque (Enable Banking) : un consentement, ses comptes.
CREATE TABLE connexion_bancaire (
  id INTEGER PRIMARY KEY,
  fournisseur TEXT NOT NULL DEFAULT 'enablebanking',
  banque TEXT NOT NULL,
  pays TEXT NOT NULL,
  psu_type TEXT NOT NULL DEFAULT 'personal',
  etat TEXT NOT NULL DEFAULT 'en_attente',
  session_id TEXT,
  valide_jusqu_au TEXT,
  -- Comptes donnés par la banque (JSON, voir EbAccountRef).
  comptes TEXT NOT NULL DEFAULT '[]',
  jeton_retour TEXT UNIQUE,
  jeton_expire_le TEXT,
  utilisateur_id INTEGER REFERENCES utilisateur(id) ON DELETE SET NULL,
  cree_le TEXT NOT NULL DEFAULT (datetime('now')),
  derniere_synchro TEXT,
  derniere_erreur TEXT,
  espace_id INTEGER NOT NULL DEFAULT (espace()) REFERENCES espace(id) ON DELETE CASCADE
);

-- Un compte par identifiant donné par la source (compte courant, livret, carte à débit différé…).
CREATE TABLE compte (
  id INTEGER PRIMARY KEY,
  nom TEXT NOT NULL,
  -- Identifiant du compte chez sa source (IBAN, numéro, numéro de carte masqué).
  numero TEXT NOT NULL,
  institution TEXT,
  source TEXT NOT NULL DEFAULT 'csv' CHECK (source IN ('eb', 'qonto', 'csv')),
  connexion_id INTEGER REFERENCES connexion_bancaire(id) ON DELETE SET NULL,
  -- 1 : encours d'une carte (pas un compte de dépôt).
  carte INTEGER NOT NULL DEFAULT 0,
  -- 0 : compte connu mais non suivi (aucune opération importée).
  suivi INTEGER NOT NULL DEFAULT 1,
  solde INTEGER,
  solde_date TEXT,
  -- 1 : solde saisi à la main.
  solde_manuel INTEGER NOT NULL DEFAULT 0,
  derniere_synchro TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  espace_id INTEGER NOT NULL DEFAULT (espace()) REFERENCES espace(id) ON DELETE CASCADE,
  UNIQUE (espace_id, numero)
);

CREATE TABLE import_lot (
  id INTEGER PRIMARY KEY,
  -- eb, qonto ou csv.
  source TEXT NOT NULL,
  nom TEXT NOT NULL,
  importe_le TEXT NOT NULL DEFAULT (datetime('now')),
  periode_min TEXT,
  periode_max TEXT,
  nb_nouvelles INTEGER NOT NULL DEFAULT 0,
  nb_doublons INTEGER NOT NULL DEFAULT 0,
  utilisateur_id INTEGER REFERENCES utilisateur(id) ON DELETE SET NULL,
  espace_id INTEGER NOT NULL DEFAULT (espace()) REFERENCES espace(id) ON DELETE CASCADE
);

-- Règle de libellé : donne une catégorie ou fait ignorer l'opération.
CREATE TABLE regle (
  id INTEGER PRIMARY KEY,
  -- JSON : liste de groupes (l'un suffit), chacun une liste de conditions {op, valeur} (toutes valent).
  conditions TEXT NOT NULL,
  sens TEXT NOT NULL DEFAULT 'tous' CHECK (sens IN ('tous', 'debit', 'credit')),
  compte_id INTEGER REFERENCES compte(id) ON DELETE CASCADE,
  action TEXT NOT NULL DEFAULT 'categorie' CHECK (action IN ('categorie', 'ignorer')),
  category_id INTEGER REFERENCES category(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  espace_id INTEGER NOT NULL DEFAULT (espace()) REFERENCES espace(id) ON DELETE CASCADE,
  CHECK ((action = 'ignorer') OR category_id IS NOT NULL)
);

CREATE TABLE "transaction" (
  id INTEGER PRIMARY KEY,
  compte_id INTEGER NOT NULL REFERENCES compte(id) ON DELETE CASCADE,
  import_lot_id INTEGER REFERENCES import_lot(id) ON DELETE SET NULL,
  -- Date comptée : celle de l'achat quand la source la donne (carte), sinon celle de l'opération.
  date TEXT NOT NULL,
  date_op TEXT NOT NULL,
  -- Centimes ; négatif = sortie d'argent.
  montant INTEGER NOT NULL,
  libelle_brut TEXT NOT NULL,
  libelle_suggere TEXT,
  libelle_perso TEXT,
  note TEXT,
  -- Nature donnée par la source (carte, virement, prelevement…), informative.
  nature TEXT,
  -- Libellé épuré (sans dates, numéros ni moyen de paiement) : regroupe les opérations d'un même tiers.
  cle TEXT NOT NULL,
  -- Texte normalisé pour la recherche (libellés, note).
  recherche TEXT NOT NULL DEFAULT '',
  category_id INTEGER REFERENCES category(id) ON DELETE SET NULL,
  -- 1 : opération ignorée (mouvement interne…) : hors de l'analyse et du budget.
  ignoree INTEGER NOT NULL DEFAULT 0,
  -- D'où viennent la catégorie ou l'état ignoré : manuel (jamais écrasé), regle, ou NULL (rien).
  origine TEXT CHECK (origine IN ('manuel', 'regle')),
  regle_id INTEGER REFERENCES regle(id) ON DELETE SET NULL,
  -- Catégorie proposée (jamais appliquée seule) et son origine : banque ou annuaire.
  proposition_id INTEGER REFERENCES category(id) ON DELETE SET NULL,
  proposition_origine TEXT,
  -- Catégorie telle que la source la donne (affichée dans le détail).
  categorie_source TEXT,
  -- Format de la source (dédoublonnage entre sources).
  format TEXT,
  empreinte TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  espace_id INTEGER NOT NULL DEFAULT (espace()) REFERENCES espace(id) ON DELETE CASCADE,
  UNIQUE (espace_id, empreinte)
);
CREATE INDEX transaction_date ON "transaction"(espace_id, date);
CREATE INDEX transaction_compte ON "transaction"(compte_id, date);
CREATE INDEX transaction_category ON "transaction"(category_id);
CREATE INDEX transaction_cle ON "transaction"(espace_id, cle);
CREATE INDEX transaction_lot ON "transaction"(import_lot_id);
