import type { DB } from '../db.js';

const PALETTE = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)', 'var(--chart-5)', 'var(--chart-6)', 'var(--chart-7)'];

/**
 * Catégories sur 2 niveaux, initialisées depuis les catégories Bourso rencontrées à l'import :
 * « Catégorie parente » → niveau 1, « Catégorie » → niveau 2. Renvoie l'id de la catégorie feuille.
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
