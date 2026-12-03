-- Placements : quantités détenues de titres (actions, ETF, fonds, crypto...), valorisées par des cours saisis à la main.
--
-- Un compte qui a au moins une position est « suivi par positions » : la vue 360 le valorise par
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

-- Quantité détenue d'un titre sur un compte (pas d'achats ni de ventes : on met la quantité à jour).
CREATE TABLE position (
  id INTEGER PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES account(id) ON DELETE CASCADE,
  instrument_id INTEGER NOT NULL REFERENCES instrument(id),
  quantite REAL NOT NULL CHECK (quantite >= 0),
  date TEXT NOT NULL,                            -- date de la dernière mise à jour de la quantité
  note TEXT,
  UNIQUE (account_id, instrument_id)
);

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
