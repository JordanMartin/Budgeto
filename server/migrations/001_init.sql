-- Schéma initial du MVP. Montants en centimes entiers, dates ISO (YYYY-MM-DD).
-- Les tables V2 (rule) et V3 (recurring) sont créées dès maintenant.

CREATE TABLE account (
  id INTEGER PRIMARY KEY,
  nature TEXT NOT NULL CHECK (nature IN ('imported', 'external')),
  type TEXT NOT NULL DEFAULT 'courant',          -- courant, livret, pea, assurance_vie, cto, crypto, per, autre
  nom TEXT NOT NULL,
  institution TEXT,
  numero TEXT UNIQUE,                            -- colonne 9 du CSV pour un compte importé
  libelle_compte TEXT,                           -- colonne 10 du CSV
  iban TEXT,
  motif_libelle TEXT,                            -- motif pour reconnaître les virements vers ce compte
  proprietaire TEXT,                             -- nom d'une personne du foyer (table personne) ou Commun
  groupe_360 TEXT NOT NULL DEFAULT 'courant' CHECK (groupe_360 IN ('courant', 'epargne', 'placement')),
  actif INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE card (
  id INTEGER PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES account(id),
  last4 TEXT NOT NULL,
  numero_masque TEXT NOT NULL UNIQUE,
  nom TEXT NOT NULL,
  libelle_compte TEXT,
  motif_reglement TEXT
);

CREATE TABLE card_mode (
  id INTEGER PRIMARY KEY,
  card_id INTEGER NOT NULL REFERENCES card(id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN ('deferred', 'immediate')),
  date_effet TEXT NOT NULL,
  UNIQUE (card_id, date_effet)
);

CREATE TABLE import_batch (
  id INTEGER PRIMARY KEY,
  nom_fichier TEXT NOT NULL,
  format TEXT,
  importe_le TEXT NOT NULL DEFAULT (datetime('now')),
  periode_min TEXT,
  periode_max TEXT,
  nb_nouvelles INTEGER NOT NULL DEFAULT 0,
  nb_ignorees INTEGER NOT NULL DEFAULT 0,
  statut TEXT NOT NULL DEFAULT 'imported' CHECK (statut IN ('imported', 'cancelled'))
);

CREATE TABLE balance_snapshot (
  id INTEGER PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES account(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  montant INTEGER NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('csv', 'manual', 'computed')),
  import_batch_id INTEGER REFERENCES import_batch(id) ON DELETE CASCADE,
  UNIQUE (account_id, date, source)
);

CREATE TABLE category (
  id INTEGER PRIMARY KEY,
  parent_id INTEGER REFERENCES category(id),
  nom TEXT NOT NULL,
  couleur TEXT,
  UNIQUE (parent_id, nom)
);

CREATE TABLE settlement (
  id INTEGER PRIMARY KEY,
  card_id INTEGER NOT NULL REFERENCES card(id),
  transaction_id INTEGER NOT NULL UNIQUE,
  statut TEXT NOT NULL CHECK (statut IN ('matched', 'unmatched'))
);

CREATE TABLE "transaction" (
  id INTEGER PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES account(id),
  card_id INTEGER REFERENCES card(id),
  import_batch_id INTEGER REFERENCES import_batch(id),
  date_op TEXT NOT NULL,
  date_valeur TEXT,
  date_achat TEXT,
  date_budget TEXT NOT NULL,                     -- date d'achat si connue, sinon date opération
  montant INTEGER NOT NULL,
  libelle_brut TEXT NOT NULL,
  libelle_suggere TEXT,
  libelle_perso TEXT,
  categorie_bourso TEXT,
  categorie_parente_bourso TEXT,
  category_id INTEGER REFERENCES category(id),
  type TEXT NOT NULL DEFAULT 'normal' CHECK (type IN ('normal', 'transfert_interne', 'reglement_carte', 'contribution')),
  sous_type TEXT,                                -- epargne, rachat, interet
  contributeur TEXT,
  type_manuel INTEGER NOT NULL DEFAULT 0,        -- 1 si le type a été fixé à la main (non recalculé)
  note TEXT,
  pointage INTEGER,
  empreinte TEXT NOT NULL UNIQUE,
  settlement_id INTEGER REFERENCES settlement(id) ON DELETE SET NULL
);
CREATE INDEX tx_account_date ON "transaction"(account_id, date_op);
CREATE INDEX tx_budget ON "transaction"(date_budget);
CREATE INDEX tx_card ON "transaction"(card_id);
CREATE INDEX tx_batch ON "transaction"(import_batch_id);

CREATE TABLE transfer_link (
  id INTEGER PRIMARY KEY,
  tx_out_id INTEGER NOT NULL REFERENCES "transaction"(id) ON DELETE CASCADE,
  tx_in_id INTEGER REFERENCES "transaction"(id) ON DELETE CASCADE,
  external_account_id INTEGER REFERENCES account(id),
  confirme INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE contribution_rule (
  id INTEGER PRIMARY KEY,
  account_id INTEGER REFERENCES account(id),     -- null = tous les comptes
  motif TEXT NOT NULL,                           -- début de libellé brut
  montant INTEGER,                               -- optionnel : montant exact attendu
  contributeur TEXT NOT NULL
);

CREATE TABLE setting (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- V2
CREATE TABLE rule (
  id INTEGER PRIMARY KEY,
  priorite INTEGER NOT NULL DEFAULT 0,
  conditions TEXT NOT NULL,                      -- JSON : libellé, montant, compte
  actions TEXT NOT NULL                          -- JSON : catégorie, type, contributeur
);

-- V3
CREATE TABLE recurring (
  id INTEGER PRIMARY KEY,
  nom TEXT NOT NULL,
  montant_attendu INTEGER,
  jour INTEGER,
  tolerance INTEGER,
  category_id INTEGER REFERENCES category(id),
  account_id INTEGER REFERENCES account(id),
  repartition TEXT                               -- JSON : part de chacun (ex. {"Alex": 70, "Sam": 30})
);

-- Authentification
CREATE TABLE credential (
  id TEXT PRIMARY KEY,                           -- credential ID WebAuthn (base64url)
  public_key BLOB NOT NULL,
  counter INTEGER NOT NULL DEFAULT 0,
  transports TEXT,
  nom TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE recovery_code (
  id INTEGER PRIMARY KEY,
  hash TEXT NOT NULL UNIQUE,
  used_at TEXT
);
CREATE TABLE session (
  id TEXT PRIMARY KEY,
  expires_at TEXT NOT NULL
);

-- Recherche plein texte
CREATE VIRTUAL TABLE transaction_fts USING fts5(
  libelle_brut, libelle_suggere, libelle_perso, note,
  content='transaction', content_rowid='id', tokenize='unicode61 remove_diacritics 2'
);
CREATE TRIGGER tx_ai AFTER INSERT ON "transaction" BEGIN
  INSERT INTO transaction_fts(rowid, libelle_brut, libelle_suggere, libelle_perso, note)
  VALUES (new.id, new.libelle_brut, new.libelle_suggere, new.libelle_perso, new.note);
END;
CREATE TRIGGER tx_ad AFTER DELETE ON "transaction" BEGIN
  INSERT INTO transaction_fts(transaction_fts, rowid, libelle_brut, libelle_suggere, libelle_perso, note)
  VALUES ('delete', old.id, old.libelle_brut, old.libelle_suggere, old.libelle_perso, old.note);
END;
CREATE TRIGGER tx_au AFTER UPDATE OF libelle_brut, libelle_suggere, libelle_perso, note ON "transaction" BEGIN
  INSERT INTO transaction_fts(transaction_fts, rowid, libelle_brut, libelle_suggere, libelle_perso, note)
  VALUES ('delete', old.id, old.libelle_brut, old.libelle_suggere, old.libelle_perso, old.note);
  INSERT INTO transaction_fts(rowid, libelle_brut, libelle_suggere, libelle_perso, note)
  VALUES (new.id, new.libelle_brut, new.libelle_suggere, new.libelle_perso, new.note);
END;
