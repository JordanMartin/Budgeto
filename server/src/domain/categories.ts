import type { DB } from '../db.js';
import { appliquerRegles } from './regles.js';

/** Catégories sur deux niveaux. La famille (dépense, revenu, épargne) se règle sur le niveau 1 ; les sous-catégories la suivent. */

export const FAMILLES = ['depense', 'revenu', 'epargne'] as const;
export type Famille = (typeof FAMILLES)[number];

export interface Categorie {
  id: number;
  parent_id: number | null;
  nom: string;
  famille: Famille;
  couleur: string | null;
  icone: string | null;
  ordre: number;
}

export class CategorieError extends Error {}

export function listerCategories(db: DB): Categorie[] {
  return db
    .prepare(
      `SELECT c.id, c.parent_id, c.nom, c.famille, c.couleur, c.icone, c.ordre FROM category c LEFT JOIN category p ON p.id = c.parent_id
       ORDER BY COALESCE(p.ordre, c.ordre), COALESCE(p.id, c.id), c.parent_id IS NOT NULL, c.ordre, c.nom COLLATE NOCASE`,
    )
    .all() as Categorie[];
}

/** Nombre d'opérations et de règles par catégorie. */
export function usageCategories(db: DB): Record<number, { operations: number; regles: number }> {
  const out: Record<number, { operations: number; regles: number }> = {};
  for (const r of db.prepare('SELECT category_id AS id, COUNT(*) AS n FROM "transaction" WHERE category_id IS NOT NULL GROUP BY category_id').all() as { id: number; n: number }[])
    out[r.id] = { operations: r.n, regles: 0 };
  for (const r of db.prepare('SELECT category_id AS id, COUNT(*) AS n FROM regle WHERE category_id IS NOT NULL GROUP BY category_id').all() as { id: number; n: number }[])
    (out[r.id] ??= { operations: 0, regles: 0 }).regles = r.n;
  return out;
}

const nomValide = (v: unknown) => {
  const nom = typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '';
  if (!nom || nom.length > 60) throw new CategorieError('Donnez un nom à la catégorie (60 caractères au plus).');
  return nom;
};
const familleValide = (v: unknown): Famille => ((FAMILLES as readonly unknown[]).includes(v) ? (v as Famille) : 'depense');
const texteCourt = (v: unknown) => (typeof v === 'string' && v.trim() && v.length <= 40 ? v.trim() : null);

function verifierNom(db: DB, nom: string, parentId: number | null, saufId: number | null) {
  const meme = db.prepare('SELECT id FROM category WHERE parent_id IS ? AND nom = ? COLLATE NOCASE AND id IS NOT ?').get(parentId, nom, saufId);
  if (meme) throw new CategorieError(parentId ? `La sous-catégorie « ${nom} » existe déjà ici.` : `La catégorie « ${nom} » existe déjà.`);
}

const lire = (db: DB, id: number) => db.prepare('SELECT id, parent_id, nom, famille, couleur, icone, ordre FROM category WHERE id = ?').get(id) as Categorie | undefined;

export function creerCategorie(db: DB, b: { nom?: unknown; parent_id?: unknown; famille?: unknown; couleur?: unknown; icone?: unknown }): number {
  const nom = nomValide(b.nom);
  const parentId = b.parent_id == null || b.parent_id === '' ? null : Number(b.parent_id);
  const parent = parentId == null ? null : lire(db, parentId);
  if (parentId != null && (!parent || parent.parent_id != null)) throw new CategorieError('Une sous-catégorie se range sous une catégorie de premier niveau.');
  verifierNom(db, nom, parentId, null);
  const ordre = (db.prepare('SELECT COALESCE(MAX(ordre), 0) + 1 FROM category WHERE parent_id IS ?').pluck().get(parentId) as number) ?? 1;
  return Number(
    db.prepare('INSERT INTO main.category (parent_id, nom, famille, couleur, icone, ordre) VALUES (?, ?, ?, ?, ?, ?)')
      .run(parentId, nom, parent ? parent.famille : familleValide(b.famille), texteCourt(b.couleur), texteCourt(b.icone), ordre).lastInsertRowid,
  );
}

export function modifierCategorie(db: DB, id: number, b: { nom?: unknown; famille?: unknown; couleur?: unknown; icone?: unknown; parent_id?: unknown }): void {
  const c = lire(db, id);
  if (!c) throw new CategorieError('Catégorie introuvable.');
  db.transaction(() => {
    let parentId = c.parent_id;
    if (b.parent_id !== undefined) {
      parentId = b.parent_id == null || b.parent_id === '' ? null : Number(b.parent_id);
      const parent = parentId == null ? null : lire(db, parentId);
      if (parentId != null && (!parent || parent.parent_id != null || parentId === id)) throw new CategorieError('Une sous-catégorie se range sous une catégorie de premier niveau.');
      if (parentId != null && db.prepare('SELECT 1 FROM category WHERE parent_id = ?').get(id)) throw new CategorieError('Cette catégorie a des sous-catégories : déplacez-les d’abord.');
      db.prepare('UPDATE main.category SET parent_id = ?, famille = ? WHERE id = ?').run(parentId, parent ? parent.famille : c.famille, id);
    }
    if (b.nom !== undefined) {
      const nom = nomValide(b.nom);
      verifierNom(db, nom, parentId, id);
      db.prepare('UPDATE main.category SET nom = ? WHERE id = ?').run(nom, id);
    }
    if (b.famille !== undefined && parentId == null) {
      const famille = familleValide(b.famille);
      db.prepare('UPDATE main.category SET famille = ? WHERE id = ? OR parent_id = ?').run(famille, id, id);
    }
    if (b.couleur !== undefined) db.prepare('UPDATE main.category SET couleur = ? WHERE id = ?').run(texteCourt(b.couleur), id);
    if (b.icone !== undefined) db.prepare('UPDATE main.category SET icone = ? WHERE id = ?').run(texteCourt(b.icone), id);
  })();
}

/**
 * Supprime une catégorie (et ses sous-catégories). Avec `vers`, ses opérations et ses règles passent à cette
 * catégorie ; sinon ses règles sont supprimées et ses opérations redeviennent à classer.
 */
export function supprimerCategorie(db: DB, id: number, vers: number | null): void {
  const c = lire(db, id);
  if (!c) throw new CategorieError('Catégorie introuvable.');
  const ids = [id, ...(db.prepare('SELECT id FROM category WHERE parent_id = ?').pluck().all(id) as number[])];
  if (vers != null && (ids.includes(vers) || !lire(db, vers))) throw new CategorieError('Choisissez une autre catégorie pour reprendre les opérations.');
  const marks = ids.map(() => '?').join(',');
  db.transaction(() => {
    if (vers != null) {
      db.prepare(`UPDATE main."transaction" SET category_id = ? WHERE category_id IN (${marks})`).run(vers, ...ids);
      db.prepare(`UPDATE main."transaction" SET proposition_id = ? WHERE proposition_id IN (${marks})`).run(vers, ...ids);
      db.prepare(`UPDATE main.regle SET category_id = ? WHERE category_id IN (${marks})`).run(vers, ...ids);
      db.prepare(`UPDATE OR IGNORE main.category_cle SET category_id = ? WHERE category_id IN (${marks})`).run(vers, ...ids);
    } else db.prepare(`UPDATE main."transaction" SET origine = NULL, regle_id = NULL WHERE category_id IN (${marks})`).run(...ids);
    // Les règles, clés et sous-catégories suivent par cascade ; les opérations perdent leur catégorie.
    db.prepare('DELETE FROM main.category WHERE id = ?').run(id);
    appliquerRegles(db);
  })();
}
