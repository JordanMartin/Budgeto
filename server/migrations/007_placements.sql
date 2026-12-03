-- Placements : titres détenus (actions, ETF, fonds, crypto...) suivis par mouvements, valorisés par des cours saisis à la main.
--
-- Un compte qui a au moins un mouvement est « suivi par positions » : la vue 360 le valorise par
-- quantité × dernier cours + liquidités, et ses relevés manuels ne servent plus.

CREATE TABLE instrument (
  id INTEGER PRIMARY KEY,
  nom TEXT NOT NULL,
  code TEXT,                                     -- ticker ou symbole (CW8, BTC...), libre
  isin TEXT,
  type TEXT NOT NULL DEFAULT 'etf' CHECK (type IN ('action', 'etf', 'fonds', 'crypto', 'obligation', 'autre')),
  source_cours TEXT NOT NULL DEFAULT 'manuel',   -- seule source pour l'instant ; une API pourra s'ajouter
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Achats et ventes. Les titres déjà détenus se saisissent comme un achat à leur prix de revient.
CREATE TABLE position_movement (
  id INTEGER PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES account(id) ON DELETE CASCADE,
  instrument_id INTEGER NOT NULL REFERENCES instrument(id),
  date TEXT NOT NULL,
  sens TEXT NOT NULL CHECK (sens IN ('achat', 'vente')),
  quantite REAL NOT NULL CHECK (quantite > 0),
  montant INTEGER NOT NULL CHECK (montant >= 0),  -- quantité × prix unitaire, en centimes, hors frais
  frais INTEGER NOT NULL DEFAULT 0 CHECK (frais >= 0),
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX movement_account ON position_movement(account_id, instrument_id, date);

-- Cours saisis, un par titre et par jour. En euros (REAL) : un cours peut avoir plus de deux décimales.
CREATE TABLE price_quote (
  id INTEGER PRIMARY KEY,
  instrument_id INTEGER NOT NULL REFERENCES instrument(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  cours REAL NOT NULL CHECK (cours >= 0),
  source TEXT NOT NULL DEFAULT 'manuel',
  UNIQUE (instrument_id, date)
);

-- Liquidités d'un compte suivi par positions (espèces du PEA, du CTO).
ALTER TABLE account ADD COLUMN liquidites INTEGER;
ALTER TABLE account ADD COLUMN liquidites_date TEXT;
