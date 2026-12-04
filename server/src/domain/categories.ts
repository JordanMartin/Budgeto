import type { DB } from '../db.js';

const PALETTE = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)', 'var(--chart-5)', 'var(--chart-6)', 'var(--chart-7)'];

/**
 * Catégories sur 2 niveaux, créées à l'import depuis les catégories que proposent les fichiers :
 * catégorie parente → niveau 1, catégorie → niveau 2. Renvoie l'id de la catégorie feuille.
 */
export function ensureCategory(db: DB, parent: string | null, name: string): number {
  const find = (p: number | null, n: string) =>
    (p === null
      ? db.prepare('SELECT id FROM category WHERE parent_id IS NULL AND nom = ?').pluck().get(n)
      : db.prepare('SELECT id FROM category WHERE parent_id = ? AND nom = ?').pluck().get(p, n)) as number | undefined;
  const create = (p: number | null, n: string, couleur: string | null) =>
    Number(db.prepare('INSERT INTO category (parent_id, nom, couleur) VALUES (?, ?, ?)').run(p, n, couleur).lastInsertRowid);

  if (!parent || parent === name) {
    return find(null, name) ?? create(null, name, nextColor(db));
  }
  const parentId = find(null, parent) ?? create(null, parent, nextColor(db));
  return find(parentId, name) ?? create(parentId, name, null);
}

function nextColor(db: DB): string {
  const n = db.prepare('SELECT COUNT(*) FROM category WHERE parent_id IS NULL').pluck().get() as number;
  return PALETTE[n % PALETTE.length];
}

// ---------------------------------------------------------------------------
// Suppression et fusion
// ---------------------------------------------------------------------------

export class CategoryError extends Error {}

export interface CategoryUsage {
  operations: number;
  parts: number;
  regles: number;
  charges: number;
  enveloppes: number;
  comptes: number;
  sousCategories: number;
}

/** Ce qui utilise une catégorie (elle seule, pas ses sous-catégories) : affiché avant de la supprimer ou de la fusionner. */
export function categoryUsage(db: DB, id: number): CategoryUsage {
  const n = (sql: string, ...p: unknown[]) => db.prepare(sql).pluck().get(...p) as number;
  return {
    operations: n('SELECT COUNT(*) FROM "transaction" WHERE category_id = ? OR categorie_import_id = ?', id, id),
    parts: n('SELECT COUNT(*) FROM transaction_split WHERE category_id = ?', id),
    regles: rulesOf(db, id).length,
    charges: n('SELECT COUNT(*) FROM recurring WHERE category_id = ?', id),
    enveloppes: n('SELECT COUNT(*) FROM budget WHERE category_id = ?', id),
    comptes: n('SELECT COUNT(*) FROM account WHERE categorie_id = ?', id),
    sousCategories: n('SELECT COUNT(*) FROM category WHERE parent_id = ?', id),
  };
}

function rulesOf(db: DB, id: number): number[] {
  return (db.prepare('SELECT id, actions FROM rule').all() as { id: number; actions: string }[])
    .filter((r) => Number(JSON.parse(r.actions)?.categoryId) === id)
    .map((r) => r.id);
}

type Cat = { id: number; parent_id: number | null; nom: string };
const getCat = (db: DB, id: number) => db.prepare('SELECT id, parent_id, nom FROM category WHERE id = ?').get(id) as Cat | undefined;

/**
 * Supprime une catégorie. Ses opérations repartent en catégorie automatique (règle, compte, import),
 * les règles qui la posaient sont supprimées, ses enveloppes aussi ; les charges fixes et les comptes
 * qui la citaient n'ont plus de catégorie. Une catégorie qui a des sous-catégories ne se supprime pas :
 * il faut la fusionner, ou supprimer ses sous-catégories d'abord.
 */
export function deleteCategory(db: DB, id: number): void {
  const cat = getCat(db, id);
  if (!cat) throw new CategoryError('Catégorie introuvable.');
  if (db.prepare('SELECT 1 FROM category WHERE parent_id = ?').get(id)) {
    throw new CategoryError('Cette catégorie a des sous-catégories : supprimez-les ou fusionnez-la dans une autre.');
  }
  db.transaction(() => {
    for (const r of rulesOf(db, id)) db.prepare('DELETE FROM rule WHERE id = ?').run(r);
    db.prepare("UPDATE \"transaction\" SET category_id = NULL, category_source = NULL, rule_id = NULL WHERE category_id = ?").run(id);
    db.prepare('UPDATE "transaction" SET categorie_import_id = NULL WHERE categorie_import_id = ?').run(id);
    db.prepare('UPDATE transaction_split SET category_id = NULL WHERE category_id = ?').run(id);
    db.prepare('UPDATE recurring SET category_id = NULL WHERE category_id = ?').run(id);
    db.prepare('UPDATE account SET categorie_id = NULL WHERE categorie_id = ?').run(id);
    db.prepare('DELETE FROM budget WHERE category_id = ?').run(id);
    db.prepare('DELETE FROM category WHERE id = ?').run(id);
  })();
}

/**
 * Fusionne une catégorie dans une autre : tout ce qui la citait (opérations, catégorie d'import, parts,
 * règles, charges fixes, comptes, enveloppes) passe sur la cible, puis elle est supprimée. Ses
 * sous-catégories passent sous la cible si la cible est une catégorie principale (fusionnées avec une
 * sous-catégorie du même nom), sinon elles sont fusionnées elles aussi dans la cible. Deux enveloppes
 * du même mois et de la même personne s'additionnent.
 */
export function mergeCategory(db: DB, id: number, targetId: number): void {
  const cat = getCat(db, id);
  const target = getCat(db, targetId);
  if (!cat || !target) throw new CategoryError('Catégorie introuvable.');
  if (id === targetId || target.parent_id === id) throw new CategoryError('Choisissez une catégorie en dehors de celle-ci et de ses sous-catégories.');
  db.transaction(() => mergeInto(db, cat, target))();
}

function mergeInto(db: DB, cat: Cat, target: Cat): void {
  for (const child of db.prepare('SELECT id, parent_id, nom FROM category WHERE parent_id = ?').all(cat.id) as Cat[]) {
    if (target.parent_id !== null) {
      mergeInto(db, child, target);
      continue;
    }
    const same = db.prepare('SELECT id, parent_id, nom FROM category WHERE parent_id = ? AND nom = ?').get(target.id, child.nom) as Cat | undefined;
    if (same) mergeInto(db, child, same);
    else db.prepare('UPDATE category SET parent_id = ? WHERE id = ?').run(target.id, child.id);
  }
  const { id } = cat;
  const to = target.id;
  db.prepare('UPDATE "transaction" SET category_id = ? WHERE category_id = ?').run(to, id);
  db.prepare('UPDATE "transaction" SET categorie_import_id = ? WHERE categorie_import_id = ?').run(to, id);
  db.prepare('UPDATE transaction_split SET category_id = ? WHERE category_id = ?').run(to, id);
  db.prepare('UPDATE recurring SET category_id = ? WHERE category_id = ?').run(to, id);
  db.prepare('UPDATE account SET categorie_id = ? WHERE categorie_id = ?').run(to, id);
  const setActions = db.prepare('UPDATE rule SET actions = ? WHERE id = ?');
  for (const r of db.prepare('SELECT id, actions FROM rule').all() as { id: number; actions: string }[]) {
    const a = JSON.parse(r.actions);
    if (Number(a?.categoryId) === id) setActions.run(JSON.stringify({ ...a, categoryId: to }), r.id);
  }
  for (const b of db.prepare('SELECT id, personne_id, mois_debut, montant FROM budget WHERE category_id = ?').all(id) as {
    id: number; personne_id: number; mois_debut: string; montant: number;
  }[]) {
    const existing = db.prepare('SELECT id FROM budget WHERE category_id = ? AND personne_id = ? AND mois_debut = ?').pluck().get(to, b.personne_id, b.mois_debut) as number | undefined;
    if (existing) {
      db.prepare('UPDATE budget SET montant = montant + ? WHERE id = ?').run(b.montant, existing);
      db.prepare('DELETE FROM budget WHERE id = ?').run(b.id);
    } else db.prepare('UPDATE budget SET category_id = ? WHERE id = ?').run(to, b.id);
  }
  db.prepare('DELETE FROM category WHERE id = ?').run(id);
}
