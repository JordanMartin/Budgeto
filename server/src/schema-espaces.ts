import type { DB } from './db.js';

/**
 * Séparation des espaces dans une base unique (voir acces.ts pour le principe).
 *
 * Toutes les tables de données portent `espace_id`. Les tables globales (comptes de connexion) n'en ont pas :
 * espace, membre, utilisateur, credential, session, recovery_code, schema_migration.
 */
export const TABLES_ESPACE = [
  'account',
  'account_titulaire',
  'balance_snapshot',
  'budget',
  'card',
  'card_mode',
  'category',
  'category_cle',
  'connexion_bancaire',
  'correspondance_categorie',
  'import_batch',
  'import_batch_compte',
  'instrument',
  'invitation',
  'marchand',
  'marchand_alias',
  'marchand_exception',
  'objectif_epargne',
  'personne',
  'position',
  'price_quote',
  'projet',
  'recurring',
  'recurring_ignore',
  'rule',
  'setting',
  'settlement',
  'transaction',
  'transaction_split',
  'transfer_link',
] as const;

const COLONNE_ESPACE = 'espace_id INTEGER NOT NULL DEFAULT (espace()) REFERENCES espace(id) ON DELETE CASCADE';

/**
 * Contraintes d'unicité qui deviennent propres à chaque espace : [motif dans le CREATE TABLE, remplacement,
 * contrainte de table ajoutée]. Chaque motif doit être trouvé exactement une fois.
 */
const UNICITES: Record<string, [RegExp, string, string][]> = {
  account: [[/^numero TEXT UNIQUE$/i, 'numero TEXT', 'UNIQUE (espace_id, numero)']],
  card: [[/^numero_masque TEXT NOT NULL UNIQUE$/i, 'numero_masque TEXT NOT NULL', 'UNIQUE (espace_id, numero_masque)']],
  transaction: [[/^empreinte TEXT NOT NULL UNIQUE$/i, 'empreinte TEXT NOT NULL', 'UNIQUE (espace_id, empreinte)']],
  personne: [[/^nom TEXT NOT NULL UNIQUE COLLATE NOCASE$/i, 'nom TEXT NOT NULL COLLATE NOCASE', 'UNIQUE (espace_id, nom)']],
  setting: [[/^key TEXT PRIMARY KEY$/i, 'key TEXT NOT NULL', 'PRIMARY KEY (espace_id, key)']],
  category_cle: [[/^cle TEXT PRIMARY KEY$/i, 'cle TEXT NOT NULL', 'PRIMARY KEY (espace_id, cle)']],
  correspondance_categorie: [[/^PRIMARY KEY \(source, code\)$/i, '', 'PRIMARY KEY (espace_id, source, code)']],
  marchand: [[/^enseigne TEXT UNIQUE$/i, 'enseigne TEXT', 'UNIQUE (espace_id, enseigne)']],
  marchand_alias: [[/^cle TEXT PRIMARY KEY$/i, 'cle TEXT NOT NULL', 'PRIMARY KEY (espace_id, cle)']],
  recurring_ignore: [[/^cle TEXT PRIMARY KEY$/i, 'cle TEXT NOT NULL', 'PRIMARY KEY (espace_id, cle)']],
  objectif_epargne: [[/^UNIQUE \(personne_id, mois_debut\)$/i, '', 'UNIQUE (espace_id, personne_id, mois_debut)']],
};

/** Colonnes retirées d'utilisateur : elles décrivent l'appartenance à un espace et passent dans `membre`. */
const COLONNES_MEMBRE = ['personne_id', 'gestion', 'vue'];

/** Corps d'un CREATE TABLE découpé en éléments de premier niveau (colonnes, contraintes), sans commentaires. */
function elements(sql: string): { entete: string; items: string[] } {
  const debut = sql.indexOf('(');
  const fin = sql.lastIndexOf(')');
  const corps = sql
    .slice(debut + 1, fin)
    .replace(/--[^\n]*/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '');
  const items: string[] = [];
  let profondeur = 0;
  let quote: string | null = null;
  let courant = '';
  for (const ch of corps) {
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === "'" || ch === '"') quote = ch;
    else if (ch === '(') profondeur++;
    else if (ch === ')') profondeur--;
    else if (ch === ',' && profondeur === 0) {
      items.push(courant.replace(/\s+/g, ' ').trim());
      courant = '';
      continue;
    }
    courant += ch;
  }
  if (courant.trim()) items.push(courant.replace(/\s+/g, ' ').trim());
  return { entete: sql.slice(0, debut), items };
}

const estContrainte = (item: string) => /^(PRIMARY KEY|UNIQUE|CHECK|FOREIGN KEY|CONSTRAINT)\b/i.test(item);

/** Nouveau CREATE TABLE d'une table d'espace, sous le nom `nom`. */
function creerTableEspace(table: string, sql: string, nom: string): string {
  const { items } = elements(sql);
  const remplacements = UNICITES[table] ?? [];
  const vus = new Set<number>();
  const modifies = items
    .map((item) => {
      const i = remplacements.findIndex(([motif]) => motif.test(item));
      if (i < 0) return item;
      if (vus.has(i)) throw new Error(`Migration espaces : « ${item} » trouvé deux fois dans ${table}.`);
      vus.add(i);
      return remplacements[i][1];
    })
    .filter((item) => item !== '');
  if (vus.size !== remplacements.length) throw new Error(`Migration espaces : contrainte d'unicité introuvable dans ${table}.`);
  const colonnes = modifies.filter((i) => !estContrainte(i));
  const contraintes = modifies.filter(estContrainte);
  const corps = [...colonnes, COLONNE_ESPACE, ...contraintes, ...remplacements.map(([, , c]) => c)];
  return `CREATE TABLE "${nom}" (\n  ${corps.join(',\n  ')}\n)`;
}

const colonnesDe = (db: DB, table: string) =>
  (db.prepare(`PRAGMA main.table_info("${table}")`).all() as { name: string }[]).map((c) => c.name);

/** Déclencheurs qui empêchent d'écrire dans un autre espace que l'espace courant. */
function declencheursEspace(table: string): string {
  const q = `"${table}"`;
  return `
CREATE TRIGGER "${table}__espace_ins" BEFORE INSERT ON ${q}
  WHEN espace() IS NOT NULL AND NEW.espace_id IS NOT espace() BEGIN SELECT RAISE(ABORT, 'Écriture hors de l''espace courant.'); END;
CREATE TRIGGER "${table}__espace_upd" BEFORE UPDATE ON ${q}
  WHEN espace() IS NOT NULL AND OLD.espace_id IS NOT espace() BEGIN SELECT RAISE(IGNORE); END;
CREATE TRIGGER "${table}__espace_move" BEFORE UPDATE OF espace_id ON ${q}
  WHEN espace() IS NOT NULL AND NEW.espace_id IS NOT OLD.espace_id BEGIN SELECT RAISE(ABORT, 'Une ligne ne change pas d''espace.'); END;
CREATE TRIGGER "${table}__espace_del" BEFORE DELETE ON ${q}
  WHEN espace() IS NOT NULL AND OLD.espace_id IS NOT espace() BEGIN SELECT RAISE(IGNORE); END;`;
}

/**
 * Migration 029 : chaque table de données reçoit `espace_id` (les données existantes vont dans l'espace 1), ses
 * contraintes d'unicité deviennent propres à l'espace, et utilisateur perd ce qui passe dans membre.
 * Tables reconstruites (SQLite ne sait pas modifier une contrainte) : vues et déclencheurs sont retirés puis remis.
 * Les clés étrangères sont désactivées pendant la migration (voir db.ts).
 */
export function passerEnEspaces(db: DB): void {
  const vues = db.prepare("SELECT name, sql FROM main.sqlite_master WHERE type = 'view'").all() as { name: string; sql: string }[];
  const declencheurs = db.prepare("SELECT name, sql FROM main.sqlite_master WHERE type = 'trigger'").all() as { name: string; sql: string }[];
  const reconstruites: string[] = [...TABLES_ESPACE, 'utilisateur'];
  const index = db
    .prepare(`SELECT name, sql FROM main.sqlite_master WHERE type = 'index' AND sql IS NOT NULL AND tbl_name IN (${reconstruites.map(() => '?').join(',')})`)
    .all(...reconstruites) as { name: string; sql: string }[];
  for (const v of vues) db.exec(`DROP VIEW "${v.name}"`);
  for (const d of declencheurs) db.exec(`DROP TRIGGER "${d.name}"`);

  const reconstruire = (table: string, create: string, colonnes: string[], extra: { col: string; valeur: string } | null) => {
    const tmp = `${table}__espace`;
    db.exec(create.replace(/^CREATE TABLE "[^"]+"/, `CREATE TABLE "${tmp}"`));
    const liste = colonnes.map((c) => `"${c}"`).join(', ');
    db.exec(
      extra
        ? `INSERT INTO "${tmp}" (${liste}, ${extra.col}) SELECT ${liste}, ${extra.valeur} FROM main."${table}"`
        : `INSERT INTO "${tmp}" (${liste}) SELECT ${liste} FROM main."${table}"`,
    );
    db.exec(`DROP TABLE main."${table}"`);
    db.exec(`ALTER TABLE "${tmp}" RENAME TO "${table}"`);
  };

  const sqlDe = (table: string) => db.prepare("SELECT sql FROM main.sqlite_master WHERE type = 'table' AND name = ?").pluck().get(table) as string | undefined;
  for (const table of TABLES_ESPACE) {
    const sql = sqlDe(table);
    if (!sql) throw new Error(`Migration espaces : table ${table} introuvable.`);
    reconstruire(table, creerTableEspace(table, sql, table), colonnesDe(db, table), { col: 'espace_id', valeur: '1' });
  }

  // utilisateur : sans personne, rôle ni vue (désormais dans membre, par espace).
  const sqlU = sqlDe('utilisateur')!;
  const itemsU = elements(sqlU).items.filter((i) => !COLONNES_MEMBRE.some((c) => new RegExp(`^${c}\\b`, 'i').test(i)));
  const colonnesU = colonnesDe(db, 'utilisateur').filter((c) => !COLONNES_MEMBRE.includes(c));
  reconstruire('utilisateur', `CREATE TABLE "utilisateur" (\n  ${itemsU.join(',\n  ')}\n)`, colonnesU, null);

  for (const i of index) db.exec(i.sql);
  for (const d of declencheurs) db.exec(d.sql);
  // Les vues de lecture (ligne_budget comprise) sont désormais des vues temporaires, créées à l'ouverture.
  for (const v of vues) if (v.name !== 'ligne_budget') db.exec(v.sql);
  for (const table of TABLES_ESPACE) {
    db.exec(`CREATE INDEX "${table}__espace" ON "${table}"(espace_id)`);
    db.exec(declencheursEspace(table));
  }
}

/**
 * Lignes d'une opération pour les budgets et l'analyse : une par opération, ou une par part quand elle est
 * découpée (transaction_split). Seulement les comptes que l'utilisateur voit (au moins en totaux).
 * `frontiere` : transfert entre deux comptes courants importés. Neutre quand ses deux côtés sont dans le
 * périmètre regardé ; revenu ou dépense quand l'autre côté en sort (compte non retenu par un filtre, compte
 * privé invisible). Les mouvements d'épargne (livrets, placements) restent neutres dans tous les cas.
 */
const LIGNE_BUDGET = `
SELECT t.id AS transaction_id, s.id AS split_id, t.account_id, t.card_id, t.date_budget, t.type, t.sous_type, t.personne_id,
  COALESCE(s.montant, t.montant) AS montant,
  CASE WHEN s.id IS NULL THEN t.category_id ELSE s.category_id END AS category_id,
  t.contrepartie_id,
  CASE WHEN t.type = 'transfert_interne' AND a.groupe_360 = 'courant' AND ca.nature = 'imported' AND ca.groupe_360 = 'courant' THEN 1 ELSE 0 END AS frontiere
FROM "transaction" t
  JOIN account a ON a.id = t.account_id
  LEFT JOIN account ca ON ca.id = t.contrepartie_id
  LEFT JOIN transaction_split s ON s.transaction_id = t.id
WHERE acces(t.account_id) >= 1`;

/**
 * Vues de lecture de la connexion : une vue temporaire par table d'espace, du même nom, limitée à l'espace courant.
 * Les noms sans préfixe désignent d'abord le schéma temporaire : toute lecture passe par elles. Les écritures
 * visent `main."table"` (une vue ne s'écrit pas : l'oubli du préfixe lève une erreur au lieu d'écrire ailleurs).
 */
export function creerVuesEspace(db: DB): void {
  supprimerVuesEspace(db);
  for (const table of TABLES_ESPACE) {
    const colonnes = colonnesDe(db, table).filter((c) => c !== 'espace_id');
    if (!colonnes.length) continue;
    db.exec(`CREATE TEMP VIEW "${table}" AS SELECT ${colonnes.map((c) => `"${c}"`).join(', ')} FROM main."${table}" WHERE espace_id = espace()`);
  }
  db.exec(`CREATE TEMP VIEW ligne_budget AS ${LIGNE_BUDGET}`);
}

/**
 * Retire les vues de lecture de la connexion. À faire avant de modifier le schéma (migrations) : SQLite relit
 * alors tout le schéma, et un nom de table masqué par une vue temporaire y serait mal résolu.
 */
export function supprimerVuesEspace(db: DB): void {
  const vues = db.prepare("SELECT name FROM temp.sqlite_master WHERE type = 'view'").pluck().all() as string[];
  for (const v of vues) db.exec(`DROP VIEW temp."${v}"`);
}
