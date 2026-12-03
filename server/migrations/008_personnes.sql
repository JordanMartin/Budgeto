-- Personnes du foyer : définies dans la configuration, plus de prénoms en dur dans l'application.
-- Les colonnes existantes (account.proprietaire, transaction.contributeur, contribution_rule.contributeur,
-- clés de recurring.repartition) gardent le nom de la personne ; « Commun » reste la valeur réservée
-- d'un compte partagé et n'est pas une personne.

CREATE TABLE personne (
  id INTEGER PRIMARY KEY,
  nom TEXT NOT NULL UNIQUE COLLATE NOCASE,
  ordre INTEGER NOT NULL DEFAULT 0
);

-- Reprise des données existantes : chaque nom déjà utilisé devient une personne configurée.
INSERT OR IGNORE INTO personne (nom)
  SELECT DISTINCT trim(proprietaire) FROM account
  WHERE proprietaire IS NOT NULL AND trim(proprietaire) <> '' AND lower(trim(proprietaire)) <> 'commun';
INSERT OR IGNORE INTO personne (nom)
  SELECT DISTINCT trim(contributeur) FROM contribution_rule
  WHERE trim(contributeur) <> '' AND lower(trim(contributeur)) <> 'commun';
INSERT OR IGNORE INTO personne (nom)
  SELECT DISTINCT trim(contributeur) FROM "transaction"
  WHERE contributeur IS NOT NULL AND trim(contributeur) <> '' AND lower(trim(contributeur)) <> 'commun';
INSERT OR IGNORE INTO personne (nom)
  SELECT DISTINCT trim(j.key) FROM recurring r, json_each(r.repartition) j
  WHERE r.repartition IS NOT NULL AND json_valid(r.repartition) AND trim(j.key) <> '' AND lower(trim(j.key)) <> 'commun';
UPDATE personne SET ordre = id;

-- Règle automatique « virement d'un compte personnel vers un compte commun = contribution » :
-- explicite et désactivable dans la configuration (activée par défaut, comme avant).
INSERT OR IGNORE INTO setting (key, value) VALUES ('contribution_auto', '1');
