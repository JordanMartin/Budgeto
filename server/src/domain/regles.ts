import type { DB } from '../db.js';
import { normalizeLabel } from './libelles.js';

/**
 * Règles de libellé. Une règle donne une catégorie aux opérations dont le libellé correspond, ou les fait ignorer
 * (mouvement interne, relevé de carte…). Ses conditions sont une liste de groupes : l'un d'eux suffit (« ou ») ;
 * dans un groupe, toutes les conditions doivent valoir (« et »).
 *
 * Une condition se lit sur le libellé brut de l'opération ou sur son libellé épuré (sans dates ni numéros), sans
 * tenir compte de la casse ni des accents. Une catégorie ou un état choisis à la main ne sont jamais écrasés.
 * Quand plusieurs règles valent pour une opération, la plus précise l'emporte : « est exactement », puis un compte
 * précisé, puis le plus de conditions, puis le texte le plus long, puis la plus ancienne.
 */

export const OPS = ['contient', 'egal', 'commence', 'ne_contient_pas'] as const;
export type Op = (typeof OPS)[number];
export interface Condition {
  op: Op;
  valeur: string;
}
export type Conditions = Condition[][];
export type Sens = 'tous' | 'debit' | 'credit';

export interface Regle {
  id: number;
  conditions: Conditions;
  sens: Sens;
  compte_id: number | null;
  action: 'categorie' | 'ignorer';
  category_id: number | null;
  created_at: string;
}

export class RegleError extends Error {}

/** Conditions épurées : valeurs normalisées, opérateurs connus, groupes vides retirés. */
export function normaliserConditions(brut: unknown): Conditions {
  if (!Array.isArray(brut)) throw new RegleError('Conditions de la règle illisibles.');
  const out: Conditions = [];
  for (const g of brut) {
    if (!Array.isArray(g)) throw new RegleError('Conditions de la règle illisibles.');
    const groupe: Condition[] = [];
    for (const c of g) {
      const op = (c as Condition)?.op;
      if (!OPS.includes(op)) throw new RegleError('Condition inconnue.');
      const valeur = normalizeLabel(String((c as Condition).valeur ?? ''));
      if (!valeur) continue;
      if (!groupe.some((x) => x.op === op && x.valeur === valeur)) groupe.push({ op, valeur });
    }
    if (!groupe.length) continue;
    // « ne contient pas » seul prendrait toutes les opérations.
    if (!groupe.some((c) => c.op !== 'ne_contient_pas')) throw new RegleError('Un groupe de conditions doit chercher un texte : « ne contient pas » ne suffit pas seul.');
    if (new Set(groupe.filter((c) => c.op === 'egal').map((c) => c.valeur)).size > 1)
      throw new RegleError('Un libellé ne peut pas être exactement deux textes à la fois : utilisez « ou ».');
    out.push(groupe);
  }
  if (!out.length) throw new RegleError('La règle a besoin d’au moins une condition sur le libellé.');
  if (out.length > 30) throw new RegleError('Trop de groupes de conditions pour une seule règle.');
  return out;
}

export interface Cible {
  /** Libellé brut normalisé. */
  lib: string;
  /** Libellé épuré. */
  cle: string;
  montant: number;
  compte_id: number;
}

const vaut = (c: Condition, t: Cible) =>
  c.op === 'egal'
    ? t.lib === c.valeur || t.cle === c.valeur
    : c.op === 'commence'
      ? t.lib.startsWith(c.valeur) || t.cle.startsWith(c.valeur)
      : c.op === 'contient'
        ? t.lib.includes(c.valeur) || t.cle.includes(c.valeur)
        : !t.lib.includes(c.valeur) && !t.cle.includes(c.valeur);

/** Précision de la règle pour cette opération (tableau comparé élément par élément), ou null si elle ne vaut pas. */
export function precision(r: Pick<Regle, 'conditions' | 'sens' | 'compte_id'>, t: Cible): number[] | null {
  if (r.sens === 'debit' && t.montant >= 0) return null;
  if (r.sens === 'credit' && t.montant <= 0) return null;
  if (r.compte_id != null && r.compte_id !== t.compte_id) return null;
  let best: number[] | null = null;
  for (const g of r.conditions) {
    if (!g.every((c) => vaut(c, t))) continue;
    const positives = g.filter((c) => c.op !== 'ne_contient_pas');
    const score = [
      g.some((c) => c.op === 'egal') ? 1 : 0,
      r.compte_id != null ? 1 : 0,
      g.length,
      positives.reduce((n, c) => n + c.valeur.length, 0),
      r.sens !== 'tous' ? 1 : 0,
    ];
    if (!best || plusPrecis(score, best)) best = score;
  }
  return best;
}

const plusPrecis = (a: number[], b: number[]) => {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
};

/** Règle qui s'applique à l'opération (la plus précise ; à égalité, la plus ancienne), ou null. */
export function regleDe(regles: Regle[], t: Cible): Regle | null {
  let best: { r: Regle; score: number[] } | null = null;
  for (const r of regles) {
    const score = precision(r, t);
    if (score && (!best || plusPrecis(score, best.score))) best = { r, score };
  }
  return best?.r ?? null;
}

function lire(row: any): Regle {
  let conditions: Conditions = [];
  try {
    conditions = JSON.parse(row.conditions);
  } catch {
    /* règle illisible : elle ne vaut pour rien */
  }
  return { ...row, conditions };
}

export function listerRegles(db: DB): Regle[] {
  return (db.prepare('SELECT id, conditions, sens, compte_id, action, category_id, created_at FROM regle ORDER BY id').all() as any[]).map(lire);
}

/**
 * Applique les règles aux opérations dont la catégorie n'a pas été choisie à la main (toutes, ou celles données).
 * Une opération qu'aucune règle ne prend plus redevient sans catégorie. Renvoie le nombre d'opérations modifiées.
 */
export function appliquerRegles(db: DB, ids?: number[]): number {
  const regles = listerRegles(db);
  const cols = 'SELECT id, libelle_brut, cle, montant, compte_id, category_id, ignoree, regle_id, origine FROM "transaction" WHERE origine IS NOT \'manuel\'';
  type Row = { id: number; libelle_brut: string; cle: string; montant: number; compte_id: number; category_id: number | null; ignoree: number; regle_id: number | null; origine: string | null };
  let rows: Row[];
  if (ids) {
    rows = [];
    for (let i = 0; i < ids.length; i += 500) {
      const part = ids.slice(i, i + 500);
      rows.push(...(db.prepare(`${cols} AND id IN (${part.map(() => '?').join(',')})`).all(...part) as Row[]));
    }
  } else rows = db.prepare(cols).all() as Row[];
  const set = db.prepare('UPDATE main."transaction" SET category_id = ?, ignoree = ?, origine = ?, regle_id = ? WHERE id = ?');
  let n = 0;
  db.transaction(() => {
    for (const t of rows) {
      const r = regleDe(regles, { lib: normalizeLabel(t.libelle_brut), cle: t.cle, montant: t.montant, compte_id: t.compte_id });
      const cat = r && r.action === 'categorie' ? r.category_id : null;
      const ign = r && r.action === 'ignorer' ? 1 : 0;
      const origine = r ? 'regle' : null;
      const rid = r?.id ?? null;
      if (t.category_id === cat && t.ignoree === ign && t.origine === origine && t.regle_id === rid) continue;
      set.run(cat, ign, origine, rid, t.id);
      n++;
    }
  })();
  return n;
}

export interface RegleSaisie {
  conditions: unknown;
  sens?: unknown;
  compte_id?: unknown;
  action?: unknown;
  category_id?: unknown;
}

function valider(db: DB, b: RegleSaisie) {
  const conditions = normaliserConditions(b.conditions);
  const sens: Sens = b.sens === 'debit' || b.sens === 'credit' ? b.sens : 'tous';
  const compteId = b.compte_id == null || b.compte_id === '' ? null : Number(b.compte_id);
  if (compteId != null && !db.prepare('SELECT 1 FROM compte WHERE id = ?').get(compteId)) throw new RegleError('Compte inconnu.');
  const action = b.action === 'ignorer' ? 'ignorer' : 'categorie';
  const categoryId = action === 'ignorer' ? null : Number(b.category_id);
  if (action === 'categorie' && !db.prepare('SELECT 1 FROM category WHERE id = ?').get(categoryId)) throw new RegleError('Choisissez une catégorie, ou « Ignorer ».');
  return { conditions, sens, compteId, action, categoryId };
}

/** Crée une règle et l'applique. Une règle de mêmes conditions, sens et compte est remplacée. */
export function creerRegle(db: DB, b: RegleSaisie): { id: number; modifiees: number } {
  const v = valider(db, b);
  const json = JSON.stringify(v.conditions);
  return db.transaction(() => {
    const meme = db.prepare('SELECT id FROM regle WHERE conditions = ? AND sens = ? AND compte_id IS ?').pluck().get(json, v.sens, v.compteId) as number | undefined;
    let id: number;
    if (meme) {
      db.prepare('UPDATE main.regle SET action = ?, category_id = ? WHERE id = ?').run(v.action, v.categoryId, meme);
      id = meme;
    } else
      id = Number(
        db.prepare('INSERT INTO main.regle (conditions, sens, compte_id, action, category_id) VALUES (?, ?, ?, ?, ?)').run(json, v.sens, v.compteId, v.action, v.categoryId)
          .lastInsertRowid,
      );
    return { id, modifiees: appliquerRegles(db) };
  })();
}

export function modifierRegle(db: DB, id: number, b: RegleSaisie): { modifiees: number } {
  const v = valider(db, b);
  return db.transaction(() => {
    const r = db.prepare('UPDATE main.regle SET conditions = ?, sens = ?, compte_id = ?, action = ?, category_id = ? WHERE id = ?').run(
      JSON.stringify(v.conditions), v.sens, v.compteId, v.action, v.categoryId, id,
    );
    if (!r.changes) throw new RegleError('Règle introuvable.');
    return { modifiees: appliquerRegles(db) };
  })();
}

/** Supprime une règle : les opérations qu'elle classait reviennent à une autre règle, ou à classer. */
export function supprimerRegle(db: DB, id: number): { modifiees: number } {
  return db.transaction(() => {
    db.prepare('DELETE FROM main.regle WHERE id = ?').run(id);
    return { modifiees: appliquerRegles(db) };
  })();
}

export interface Apercu {
  /** Opérations qui correspondent aux conditions. */
  nb: number;
  total: number;
  /** Parmi elles, celles classées à la main : la règle ne les change pas. */
  manuelles: number;
  exemples: { id: number; date: string; libelle: string; montant: number; compte: string }[];
}

/** Ce que prendrait une règle, avant de l'enregistrer. */
export function apercuRegle(db: DB, b: RegleSaisie): Apercu {
  const conditions = normaliserConditions(b.conditions);
  const sens: Sens = b.sens === 'debit' || b.sens === 'credit' ? b.sens : 'tous';
  const compte_id = b.compte_id == null || b.compte_id === '' ? null : Number(b.compte_id);
  const rows = db
    .prepare('SELECT t.id, t.date, t.libelle_brut, t.cle, t.montant, t.compte_id, t.origine, a.nom AS compte FROM "transaction" t JOIN compte a ON a.id = t.compte_id ORDER BY t.date DESC, t.id DESC')
    .all() as { id: number; date: string; libelle_brut: string; cle: string; montant: number; compte_id: number; origine: string | null; compte: string }[];
  const out: Apercu = { nb: 0, total: 0, manuelles: 0, exemples: [] };
  for (const t of rows) {
    if (!precision({ conditions, sens, compte_id }, { lib: normalizeLabel(t.libelle_brut), cle: t.cle, montant: t.montant, compte_id: t.compte_id })) continue;
    out.nb++;
    out.total += t.montant;
    if (t.origine === 'manuel') out.manuelles++;
    if (out.exemples.length < 8) out.exemples.push({ id: t.id, date: t.date, libelle: t.libelle_brut, montant: t.montant, compte: t.compte });
  }
  return out;
}
