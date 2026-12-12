import type { DB } from '../db.js';
import { recherche } from './importer.js';
import { nomDepuisCle, normalizeLabel } from './libelles.js';
import { appliquerRegles, creerRegle, RegleError } from './regles.js';

/** Opérations : liste filtrée, opérations à classer regroupées par libellé, classement à la main ou par règle. */

export interface Filtres {
  q?: string;
  comptes?: number[];
  /** Catégories retenues (une catégorie de niveau 1 inclut ses sous-catégories) ; 0 = sans catégorie. */
  categories?: number[];
  /** Les catégories données seules, sans leurs sous-catégories. */
  exact?: boolean;
  du?: string;
  au?: string;
  /** a_classer : sans catégorie et non ignorées ; classees : avec catégorie ; ignorees ; comptees : non ignorées. */
  etat?: 'a_classer' | 'classees' | 'ignorees' | 'comptees';
  sens?: 'debit' | 'credit';
  /** Famille comptée : celle de la catégorie, sinon le sens de l'opération (voir stats.ts). */
  famille?: 'depense' | 'revenu' | 'epargne';
  /** Bornes sur la valeur absolue, en centimes. */
  min?: number;
  max?: number;
  regle?: number;
  lot?: number;
  /** Libellé épuré exact (groupe de « À classer »). */
  cle?: string;
}

/** Famille comptée d'une opération (alias t pour l'opération, c pour sa catégorie). */
export const FAMILLE_SQL = `COALESCE(c.famille, CASE WHEN t.montant < 0 THEN 'depense' ELSE 'revenu' END)`;

const FROM = `FROM "transaction" t JOIN compte a ON a.id = t.compte_id
  LEFT JOIN category c ON c.id = t.category_id LEFT JOIN category p ON p.id = c.parent_id`;

const COLONNES = `t.id, t.compte_id, a.nom AS compte_nom, a.carte AS compte_carte, t.date, t.date_op, t.montant, t.libelle_brut, t.libelle_suggere,
  t.libelle_perso, t.note, t.cle, t.category_id, c.nom AS categorie_nom, COALESCE(c.couleur, p.couleur) AS categorie_couleur,
  COALESCE(c.icone, p.icone) AS categorie_icone, p.nom AS categorie_parent_nom, ${FAMILLE_SQL} AS famille, t.ignoree, t.origine, t.regle_id,
  t.proposition_id, t.proposition_origine, t.categorie_source, t.import_lot_id`;

const entiers = (v: unknown[] | undefined) => (v ?? []).map(Number).filter(Number.isInteger);

/** Clause WHERE (sans le mot-clé) et paramètres d'un jeu de filtres. */
export function filtresSql(f: Filtres): { where: string; params: unknown[] } {
  const w: string[] = ['1 = 1'];
  const params: unknown[] = [];
  // Chaque mot de la recherche doit se trouver dans les libellés ou la note.
  for (const mot of normalizeLabel(f.q ?? '').split(' ').filter(Boolean).slice(0, 8)) {
    w.push(`t.recherche LIKE ? ESCAPE '\\'`);
    params.push(`%${mot.replace(/[\\%_]/g, '\\$&')}%`);
  }
  const comptes = entiers(f.comptes);
  if (comptes.length) {
    w.push(`t.compte_id IN (${comptes.map(() => '?').join(',')})`);
    params.push(...comptes);
  }
  const cats = entiers(f.categories);
  if (cats.length) {
    const ids = cats.filter((c) => c > 0);
    const parts: string[] = [];
    if (ids.length) {
      const marks = ids.map(() => '?').join(',');
      parts.push(f.exact ? `t.category_id IN (${marks})` : `t.category_id IN (${marks}) OR c.parent_id IN (${marks})`);
      params.push(...ids, ...(f.exact ? [] : ids));
    }
    if (cats.includes(0)) parts.push('t.category_id IS NULL');
    w.push(`(${parts.join(' OR ')})`);
  }
  if (f.du) (w.push('t.date >= ?'), params.push(f.du));
  if (f.au) (w.push('t.date <= ?'), params.push(f.au));
  if (f.etat === 'a_classer') w.push('t.category_id IS NULL AND t.ignoree = 0');
  else if (f.etat === 'classees') w.push('t.category_id IS NOT NULL AND t.ignoree = 0');
  else if (f.etat === 'ignorees') w.push('t.ignoree = 1');
  else if (f.etat === 'comptees') w.push('t.ignoree = 0');
  if (f.sens === 'debit') w.push('t.montant < 0');
  else if (f.sens === 'credit') w.push('t.montant > 0');
  if (f.famille) (w.push(`${FAMILLE_SQL} = ?`), params.push(f.famille));
  if (f.min != null && Number.isFinite(f.min)) (w.push('ABS(t.montant) >= ?'), params.push(f.min));
  if (f.max != null && Number.isFinite(f.max)) (w.push('ABS(t.montant) <= ?'), params.push(f.max));
  if (f.regle) (w.push('t.regle_id = ?'), params.push(f.regle));
  if (f.lot) (w.push('t.import_lot_id = ?'), params.push(f.lot));
  if (f.cle != null) (w.push('t.cle = ?'), params.push(f.cle));
  return { where: w.join(' AND '), params };
}

const TRIS: Record<string, string> = {
  date: 't.date DESC, t.id DESC',
  date_asc: 't.date, t.id',
  montant: 't.montant, t.id',
  montant_desc: 't.montant DESC, t.id',
  libelle: 't.cle, t.date DESC',
};

export function listerTransactions(db: DB, f: Filtres, { page = 1, parPage = 50, tri = 'date' }: { page?: number; parPage?: number; tri?: string } = {}) {
  const { where, params } = filtresSql(f);
  const taille = Math.min(Math.max(1, parPage), 500);
  const p = Math.max(1, page);
  const lignes = db.prepare(`SELECT ${COLONNES} ${FROM} WHERE ${where} ORDER BY ${TRIS[tri] ?? TRIS.date} LIMIT ? OFFSET ?`).all(...params, taille, (p - 1) * taille);
  // Totaux : les opérations ignorées ne comptent ni en entrées ni en sorties.
  const totaux = db
    .prepare(
      `SELECT COUNT(*) AS nb, COALESCE(SUM(CASE WHEN t.ignoree = 0 AND t.montant > 0 THEN t.montant END), 0) AS entrees,
         COALESCE(SUM(CASE WHEN t.ignoree = 0 AND t.montant < 0 THEN t.montant END), 0) AS sorties, COALESCE(SUM(t.ignoree), 0) AS ignorees
       ${FROM} WHERE ${where}`,
    )
    .get(...params) as { nb: number; entrees: number; sorties: number; ignorees: number };
  return { lignes, page: p, parPage: taille, ...totaux };
}

/** Opérations filtrées, regroupées par libellé épuré (un même tiers), les plus gros volumes d'abord. */
export function groupesTransactions(db: DB, f: Filtres): { groupes: { cle: string; nom: string; nb: number; total: number }[]; nb: number } {
  const { where, params } = filtresSql(f);
  const rows = db.prepare(`SELECT t.cle, COUNT(*) AS nb, SUM(t.montant) AS total ${FROM} WHERE ${where} GROUP BY t.cle ORDER BY ABS(SUM(t.montant)) DESC, t.cle LIMIT 200`).all(...params) as {
    cle: string;
    nb: number;
    total: number;
  }[];
  const nb = db.prepare(`SELECT COUNT(DISTINCT t.cle) ${FROM} WHERE ${where}`).pluck().get(...params) as number;
  return { groupes: rows.map((r) => ({ ...r, nom: nomDepuisCle(r.cle) })), nb };
}

export function lireTransaction(db: DB, id: number) {
  return db.prepare(`SELECT ${COLONNES} ${FROM} WHERE t.id = ?`).get(id);
}

/** Export CSV des opérations filtrées (séparateur « ; », montants en euros). */
export function exporterCsv(db: DB, f: Filtres): string {
  const { where, params } = filtresSql(f);
  const rows = db.prepare(`SELECT ${COLONNES} ${FROM} WHERE ${where} ORDER BY t.date DESC, t.id DESC`).all(...params) as any[];
  // Un texte qui commence par =, +, - ou @ serait lu comme une formule par un tableur.
  const q = (s: unknown) => {
    const t = String(s ?? '');
    return `"${(/^[=+\-@\t\r]/.test(t) ? `'${t}` : t).replace(/"/g, '""')}"`;
  };
  const lignes = rows.map((r) =>
    [r.date, q(r.compte_nom), q(r.libelle_perso || r.libelle_brut), q(r.libelle_brut), (r.montant / 100).toFixed(2).replace('.', ','), q(r.categorie_parent_nom ?? r.categorie_nom ?? ''),
      q(r.categorie_parent_nom ? r.categorie_nom : ''), r.ignoree ? 'oui' : 'non', q(r.note ?? '')].join(';'),
  );
  return '﻿' + ['Date;Compte;Libellé;Libellé de la banque;Montant;Catégorie;Sous-catégorie;Ignorée;Note', ...lignes].join('\r\n') + '\r\n';
}

export interface Groupe {
  cle: string;
  nom: string;
  nb: number;
  /** Somme signée, et somme des valeurs absolues (tri). */
  total: number;
  volume: number;
  debits: number;
  credits: number;
  du: string;
  au: string;
  /** Libellé brut de l'opération la plus récente. */
  exemple: string;
  comptes: string[];
  /** Catégorie proposée par la banque ou l'annuaire pour la majorité du groupe. */
  proposition: { category_id: number; origine: string; nb: number } | null;
}

/** Opérations à classer, regroupées par libellé épuré, les plus gros volumes d'abord. */
export function groupesAClasser(db: DB, f: Pick<Filtres, 'q' | 'comptes' | 'sens'> = {}): { groupes: Groupe[]; nb: number; total: number } {
  const { where, params } = filtresSql({ ...f, etat: 'a_classer' });
  const rows = db
    .prepare(`SELECT t.cle, t.montant, t.date, t.libelle_brut, a.nom AS compte, t.proposition_id, t.proposition_origine ${FROM} WHERE ${where} ORDER BY t.date DESC, t.id DESC`)
    .all(...params) as { cle: string; montant: number; date: string; libelle_brut: string; compte: string; proposition_id: number | null; proposition_origine: string | null }[];
  const groupes = new Map<string, Groupe & { props: Map<number, { origine: string; nb: number }> }>();
  for (const r of rows) {
    let g = groupes.get(r.cle);
    if (!g)
      groupes.set(r.cle, (g = { cle: r.cle, nom: nomDepuisCle(r.cle), nb: 0, total: 0, volume: 0, debits: 0, credits: 0, du: r.date, au: r.date, exemple: r.libelle_brut, comptes: [], proposition: null, props: new Map() }));
    g.nb++;
    g.total += r.montant;
    g.volume += Math.abs(r.montant);
    if (r.montant < 0) g.debits++;
    else g.credits++;
    if (r.date < g.du) g.du = r.date;
    if (!g.comptes.includes(r.compte)) g.comptes.push(r.compte);
    if (r.proposition_id != null) {
      const p = g.props.get(r.proposition_id) ?? { origine: r.proposition_origine ?? 'banque', nb: 0 };
      p.nb++;
      g.props.set(r.proposition_id, p);
    }
  }
  const out = [...groupes.values()].map(({ props, ...g }) => {
    const best = [...props.entries()].sort((a, b) => b[1].nb - a[1].nb)[0];
    // Proposée seulement quand elle vaut pour plus de la moitié du groupe.
    return { ...g, proposition: best && best[1].nb * 2 > g.nb ? { category_id: best[0], origine: best[1].origine, nb: best[1].nb } : null };
  });
  out.sort((a, b) => b.volume - a.volume || a.cle.localeCompare(b.cle));
  return { groupes: out, nb: rows.length, total: rows.reduce((s, r) => s + r.montant, 0) };
}

export class ClassementError extends Error {}

export interface Classement {
  /** Groupes entiers (libellés épurés) : toutes leurs opérations à classer. */
  cles?: string[];
  /** Opérations choisies une à une. */
  ids?: number[];
  category_id?: number | null;
  ignorer?: boolean;
  /** Créer une règle par libellé (groupes seulement) : les opérations futures suivront. */
  regle?: boolean;
}

/**
 * Classe des opérations : une catégorie, ou « ignorer ». Avec `regle`, chaque groupe donne une règle
 * « le libellé contient … » (dans les deux sens : un remboursement suit la dépense) ; sinon le choix est posé à la
 * main sur chaque opération.
 */
export function classer(db: DB, c: Classement): { operations: number; regles: number } {
  const ignorer = c.ignorer === true;
  const categoryId = ignorer ? null : Number(c.category_id);
  if (!ignorer && !db.prepare('SELECT 1 FROM category WHERE id = ?').get(categoryId)) throw new ClassementError('Choisissez une catégorie, ou « Ignorer ».');
  const cles = [...new Set((c.cles ?? []).map(String))].slice(0, 2000);
  const ids = [...new Set((c.ids ?? []).map(Number).filter(Number.isInteger))].slice(0, 5000);
  if (!cles.length && !ids.length) throw new ClassementError('Aucune opération choisie.');
  return db.transaction(() => {
    let operations = 0;
    let regles = 0;
    const manuel = db.prepare(`UPDATE main."transaction" SET category_id = CASE WHEN @ign = 1 THEN category_id ELSE @cat END, ignoree = @ign, origine = 'manuel', regle_id = NULL WHERE id = @id`);
    for (const id of ids) operations += manuel.run({ id, cat: categoryId, ign: ignorer ? 1 : 0 }).changes;
    const duGroupe = db.prepare('SELECT id FROM "transaction" WHERE cle = ? AND category_id IS NULL AND ignoree = 0').pluck();
    if (cles.length && c.regle) {
      const avant = db.prepare('SELECT COUNT(*) FROM "transaction" WHERE category_id IS NULL AND ignoree = 0').pluck().get() as number;
      for (const cle of cles) {
        try {
          creerRegle(db, { conditions: [[{ op: 'contient', valeur: cle }]], action: ignorer ? 'ignorer' : 'categorie', category_id: categoryId });
          regles++;
        } catch (e) {
          if (!(e instanceof RegleError)) throw e;
        }
        // Les opérations du groupe qu'une règle ne touche pas (rendues « à classer » à la main) suivent le choix.
        for (const id of duGroupe.all(cle) as number[]) manuel.run({ id, cat: categoryId, ign: ignorer ? 1 : 0 });
      }
      operations += avant - (db.prepare('SELECT COUNT(*) FROM "transaction" WHERE category_id IS NULL AND ignoree = 0').pluck().get() as number);
    } else if (cles.length) {
      for (const cle of cles) for (const id of duGroupe.all(cle) as number[]) operations += manuel.run({ id, cat: categoryId, ign: ignorer ? 1 : 0 }).changes;
    }
    return { operations, regles };
  })();
}

/** Accepte les propositions : chaque groupe à classer dont la proposition est majoritaire reçoit sa règle. */
export function accepterPropositions(db: DB, cles?: string[]): { operations: number; regles: number } {
  const voulus = cles ? new Set(cles) : null;
  const { groupes } = groupesAClasser(db);
  let operations = 0;
  let regles = 0;
  db.transaction(() => {
    for (const g of groupes) {
      if (!g.proposition || (voulus && !voulus.has(g.cle))) continue;
      const r = classer(db, { cles: [g.cle], category_id: g.proposition.category_id, regle: true });
      operations += r.operations;
      regles += r.regles;
    }
  })();
  return { operations, regles };
}

export interface Modification {
  category_id?: number | null;
  ignoree?: boolean;
  /** Revenir au classement automatique : la règle qui vaut, sinon à classer. */
  auto?: boolean;
  libelle_perso?: string | null;
  note?: string | null;
}

/** Modifie des opérations à la main. */
export function modifierTransactions(db: DB, ids: number[], m: Modification): number {
  const liste = [...new Set(ids.map(Number).filter(Number.isInteger))].slice(0, 5000);
  if (m.category_id != null && !db.prepare('SELECT 1 FROM category WHERE id = ?').get(m.category_id)) throw new ClassementError('Catégorie inconnue.');
  const texte = (v: string | null | undefined, max: number) => (v == null ? null : String(v).trim().slice(0, max) || null);
  return db.transaction(() => {
    let n = 0;
    for (const id of liste) {
      const t = db.prepare('SELECT libelle_brut, libelle_suggere, libelle_perso, note FROM "transaction" WHERE id = ?').get(id) as
        | { libelle_brut: string; libelle_suggere: string | null; libelle_perso: string | null; note: string | null }
        | undefined;
      if (!t) continue;
      n++;
      if (m.auto) db.prepare('UPDATE main."transaction" SET category_id = NULL, ignoree = 0, origine = NULL, regle_id = NULL WHERE id = ?').run(id);
      else {
        if (m.category_id !== undefined)
          // Retirer la catégorie rend l'opération au classement automatique.
          db.prepare(`UPDATE main."transaction" SET category_id = ?, ignoree = 0, origine = ?, regle_id = NULL WHERE id = ?`).run(m.category_id, m.category_id == null ? null : 'manuel', id);
        if (m.ignoree !== undefined) db.prepare(`UPDATE main."transaction" SET ignoree = ?, origine = 'manuel', regle_id = NULL WHERE id = ?`).run(m.ignoree ? 1 : 0, id);
      }
      if (m.libelle_perso !== undefined || m.note !== undefined) {
        const perso = m.libelle_perso !== undefined ? texte(m.libelle_perso, 200) : t.libelle_perso;
        const note = m.note !== undefined ? texte(m.note, 2000) : t.note;
        db.prepare('UPDATE main."transaction" SET libelle_perso = ?, note = ?, recherche = ? WHERE id = ?').run(perso, note, recherche(t.libelle_brut, t.libelle_suggere, perso, note), id);
      }
    }
    if (m.auto || m.category_id === null) appliquerRegles(db, liste);
    return n;
  })();
}
