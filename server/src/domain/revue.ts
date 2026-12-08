import type { DB } from '../db.js';
import { entreeAnnuaire } from './annuaire.js';
import { cleMarchand, createMarchand, deleteMarchand, MarchandError, nomDepuisCle, SOURCES_PROPOSEES } from './marchands.js';
import { normalizeLabel } from './rules.js';

/**
 * Revue des catégories : les opérations dont la catégorie n'est pas validée (proposée ou absente),
 * regroupées par marchand et triées par enjeu. Valider un groupe crée le marchand au carnet : toutes ses
 * opérations, passées et à venir, sont classées. Les opérations d'un marchand « à chaque fois »
 * arrivent une par une.
 */

export interface FiltresRevue {
  /** Texte cherché dans le libellé. */
  q?: string;
  /** Période (date budgétaire, AAAA-MM-JJ, bornes incluses). */
  from?: string;
  to?: string;
  /** Compte d'origine (ses opérations, cartes comprises) ou carte d'origine. */
  account?: number;
  card?: number;
}

export interface GroupeRevue {
  /** Identifiant stable du groupe : « e:Enseigne », « c:CLE », « m:12 » (marchand du carnet sans catégorie) ou « o:123 » (une opération). */
  id: string;
  type: 'marchand' | 'operation';
  nom: string;
  enseigne: string | null;
  /** Libellés nettoyés regroupés sous ce marchand. */
  cles: string[];
  nb: number;
  total: number;
  /** Montant brassé : somme des valeurs absolues. */
  enjeu: number;
  derniere: string;
  /** Catégorie proposée (la plus fréquente parmi les opérations) et son origine. */
  proposition: { category_id: number; origine: (typeof SOURCES_PROPOSEES)[number] } | null;
  /** Marchand « à chaque fois » : les catégories qu'il a déjà reçues, les plus fréquentes d'abord. */
  raccourcis: number[];
  operations: { id: number; date: string; libelle: string; montant: number }[];
}

/** Opérations comptées dans la catégorisation (hors virements internes et règlements de carte), visibles en détail. */
const PERIMETRE = `t.type NOT IN ('transfert_interne', 'reglement_carte') AND acces(t.account_id) = 2
  AND NOT EXISTS (SELECT 1 FROM transaction_split s WHERE s.transaction_id = t.id)`;
const NON_VALIDEE = `(t.category_source IS NULL OR t.category_source IN (${SOURCES_PROPOSEES.map((s) => `'${s}'`).join(',')}))`;

interface Ligne {
  id: number;
  libelle_brut: string;
  montant: number;
  date_budget: string;
  account_id: number;
  card_id: number | null;
  category_id: number | null;
  category_source: string | null;
  marchand_id: number | null;
  a_chaque_fois: number | null;
  marchand_nom: string | null;
}

function lignes(db: DB, f: FiltresRevue): Ligne[] {
  const rows = db
    .prepare(
      `SELECT t.id, t.libelle_brut, t.montant, t.date_budget, t.account_id, t.card_id, t.category_id, t.category_source, t.marchand_id, m.a_chaque_fois, m.nom AS marchand_nom
       FROM "transaction" t LEFT JOIN marchand m ON m.id = t.marchand_id WHERE ${NON_VALIDEE} AND ${PERIMETRE}`,
    )
    .all() as Ligne[];
  const q = f.q?.trim() ? normalizeLabel(f.q) : null;
  return rows.filter((r) => {
    if (f.from && r.date_budget < f.from) return false;
    if (f.to && r.date_budget > f.to) return false;
    if (f.account && r.account_id !== f.account) return false;
    if (f.card && r.card_id !== f.card) return false;
    if (q && !normalizeLabel(r.libelle_brut).includes(q)) return false;
    return true;
  });
}

export function groupesARevoir(db: DB, f: FiltresRevue = {}) {
  const rows = lignes(db, f);
  const groupes = new Map<string, GroupeRevue & { _cles: Set<string>; _props: Map<string, number> }>();
  for (const r of rows) {
    const cle = cleMarchand(r.libelle_brut);
    const e = entreeAnnuaire(r.libelle_brut);
    const seule = !!r.a_chaque_fois;
    const connu = !seule && r.marchand_id != null;
    const id = seule ? `o:${r.id}` : connu ? `m:${r.marchand_id}` : e?.enseigne ? `e:${e.nom}` : `c:${cle}`;
    let g = groupes.get(id);
    if (!g) {
      g = {
        id, type: seule ? 'operation' : 'marchand', nom: seule || connu ? (r.marchand_nom ?? nomDepuisCle(cle)) : e?.enseigne ? e.nom : nomDepuisCle(cle), enseigne: !seule && !connu && e?.enseigne ? e.nom : null,
        cles: [], nb: 0, total: 0, enjeu: 0, derniere: r.date_budget, proposition: null, raccourcis: [], operations: [], _cles: new Set(), _props: new Map(),
      };
      groupes.set(id, g);
    }
    g.nb++;
    g.total += r.montant;
    g.enjeu += Math.abs(r.montant);
    if (r.date_budget > g.derniere) g.derniere = r.date_budget;
    g._cles.add(cle);
    if (r.category_id != null && r.category_source) g._props.set(`${r.category_id}|${r.category_source}`, (g._props.get(`${r.category_id}|${r.category_source}`) ?? 0) + 1);
    g.operations.push({ id: r.id, date: r.date_budget, libelle: r.libelle_brut, montant: r.montant });
    if (seule && r.marchand_id != null && !g.raccourcis.length) g.raccourcis = raccourcis(db, r.marchand_id);
  }
  const out: GroupeRevue[] = [...groupes.values()].map(({ _cles, _props, ...g }) => {
    const top = [..._props.entries()].sort((a, b) => b[1] - a[1])[0];
    const [cat, origine] = top ? top[0].split('|') : [];
    return {
      ...g,
      cles: [..._cles].sort(),
      proposition: top ? { category_id: Number(cat), origine: origine as (typeof SOURCES_PROPOSEES)[number] } : null,
      operations: g.operations.sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id).slice(0, 5),
    };
  });
  out.sort((a, b) => b.enjeu - a.enjeu || b.nb - a.nb || a.nom.localeCompare(b.nom, 'fr'));
  const tot = db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(ABS(t.montant)), 0) AS m FROM "transaction" t WHERE ${PERIMETRE}`).get() as { n: number; m: number };
  const reste = db
    .prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(ABS(t.montant)), 0) AS m, COALESCE(SUM(t.category_id IS NOT NULL), 0) AS proposees FROM "transaction" t WHERE ${NON_VALIDEE} AND ${PERIMETRE}`)
    .get() as { n: number; m: number; proposees: number };
  return {
    groupes: out,
    progression: { total: tot.n, restantes: reste.n, proposees: reste.proposees, montantTotal: tot.m, montantRestant: reste.m },
    filtre: { nb: rows.length, montant: rows.reduce((s, r) => s + Math.abs(r.montant), 0) },
  };
}

/** Catégories déjà données à la main aux opérations d'un marchand, les plus fréquentes d'abord (au plus 4). */
function raccourcis(db: DB, marchandId: number): number[] {
  return db
    .prepare(`SELECT category_id FROM "transaction" WHERE marchand_id = ? AND category_source = 'manual' AND category_id IS NOT NULL GROUP BY category_id ORDER BY COUNT(*) DESC, MAX(date_budget) DESC LIMIT 4`)
    .pluck()
    .all(marchandId) as number[];
}

/** Compteur du menu : opérations dont la catégorie attend un regard. */
export function aValider(db: DB): { operations: number; proposees: number } {
  const r = db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(t.category_id IS NOT NULL), 0) AS p FROM "transaction" t WHERE ${NON_VALIDEE} AND ${PERIMETRE}`).get() as { n: number; p: number };
  return { operations: r.n, proposees: r.p };
}

export interface DecisionRevue {
  /** Identifiant du groupe (GroupeRevue.id). */
  id: string;
  categoryId?: number | null;
  /** Marchand généraliste : demander la catégorie à chaque opération. */
  aChaqueFois?: boolean;
  nom?: string;
}

/**
 * Valide des groupes de la revue. Un groupe « marchand » entre au carnet avec la catégorie choisie (ou
 * « à chaque fois ») ; une opération seule reçoit sa catégorie comme un choix fait à la main. Renvoie de
 * quoi annuler ; categorize() est à appeler ensuite.
 */
export function validerRevue(db: DB, decisions: DecisionRevue[]): { marchands: number[]; operations: number[] } {
  if (!decisions?.length) throw new MarchandError('Choisissez au moins un marchand.');
  const groupes = new Map(groupesARevoir(db).groupes.map((g) => [g.id, g]));
  const out = { marchands: [] as number[], operations: [] as number[] };
  const manuel = db.prepare(`UPDATE main."transaction" SET category_id = ?, category_source = 'manual' WHERE id = ?`);
  db.transaction(() => {
    for (const d of decisions) {
      const g = groupes.get(String(d.id));
      if (!g) throw new MarchandError('Ce marchand n’est plus à revoir : rechargez la revue.');
      const cat = d.categoryId == null ? null : Number(d.categoryId);
      if (g.type === 'operation') {
        if (cat == null || !db.prepare('SELECT 1 FROM category WHERE id = ?').get(cat)) throw new MarchandError('Catégorie introuvable.');
        const opId = Number(g.id.slice(2));
        manuel.run(cat, opId);
        out.operations.push(opId);
      } else if (g.id.startsWith('m:')) {
        // Marchand déjà au carnet mais sans catégorie (elle a été supprimée, ou il n'a que des exceptions).
        if (!d.aChaqueFois && (cat == null || !db.prepare('SELECT 1 FROM category WHERE id = ?').get(cat))) throw new MarchandError('Catégorie introuvable.');
        db.prepare('UPDATE main.marchand SET categorie_id = ?, a_chaque_fois = ? WHERE id = ?').run(d.aChaqueFois ? null : cat, d.aChaqueFois ? 1 : 0, Number(g.id.slice(2)));
      } else {
        out.marchands.push(createMarchand(db, { nom: d.nom?.trim() || g.nom, enseigne: g.enseigne, categorie_id: d.aChaqueFois ? null : cat, a_chaque_fois: !!d.aChaqueFois, origine: 'revue', alias: g.cles }));
      }
    }
  })();
  return out;
}

/** Annule une validation : les marchands quittent le carnet, les opérations reviennent au calcul automatique. */
export function annulerRevue(db: DB, annulation: { marchands?: number[]; operations?: number[] }): void {
  const auto = db.prepare(`UPDATE main."transaction" SET category_source = NULL WHERE id = ? AND category_source = 'manual' AND acces(account_id) = 2`);
  db.transaction(() => {
    for (const id of annulation.marchands ?? []) deleteMarchand(db, Number(id));
    for (const id of annulation.operations ?? []) auto.run(Number(id));
  })();
}

/**
 * « Classer tout le reste » : les opérations sans aucune catégorie qui passent les filtres reçoivent la
 * catégorie choisie, comme un choix fait à la main (la longue traîne ne mérite pas un marchand par ligne).
 */
export function classerReste(db: DB, f: FiltresRevue, categoryId: number): number {
  if (!categoryId || !db.prepare('SELECT 1 FROM category WHERE id = ?').get(categoryId)) throw new MarchandError('Catégorie introuvable.');
  const cibles = lignes(db, f).filter((r) => r.category_id == null);
  const set = db.prepare(`UPDATE main."transaction" SET category_id = ?, category_source = 'manual' WHERE id = ?`);
  db.transaction(() => {
    for (const r of cibles) set.run(categoryId, r.id);
  })();
  return cibles.length;
}

/** Bilan de catégorisation d'un import : ce que le carnet a classé, ce qui est proposé, ce qui reste. */
export function bilanImport(db: DB, batches: number[]): { operations: number; carnet: number; proposees: number; aClasser: number } {
  const out = { operations: 0, carnet: 0, proposees: 0, aClasser: 0 };
  if (!batches.length) return out;
  const rows = db
    .prepare(`SELECT t.category_source AS s, t.category_id AS c, COUNT(*) AS n FROM "transaction" t WHERE t.import_batch_id IN (${batches.map(() => '?').join(',')})
      AND t.type NOT IN ('transfert_interne', 'reglement_carte') GROUP BY s, (c IS NULL)`)
    .all(...batches) as { s: string | null; c: number | null; n: number }[];
  for (const r of rows) {
    out.operations += r.n;
    if (r.c == null) out.aClasser += r.n;
    else if ((SOURCES_PROPOSEES as readonly string[]).includes(r.s ?? '')) out.proposees += r.n;
    else out.carnet += r.n;
  }
  return out;
}
