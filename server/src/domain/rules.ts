import type { DB } from '../db.js';

/**
 * Catégorisation automatique (V2).
 *
 * Ordre de décision pour une transaction dont la catégorie n'a pas été choisie à la main :
 *   1. la première règle active qui correspond (priorité décroissante, puis la plus ancienne) ;
 *   2. la catégorie d'import : celle que le fichier importé proposait, traduite à l'import en catégorie de l'application ;
 *   3. sans catégorie.
 * Une correction à la main peut créer une règle : elle s'applique alors aussi aux autres libellés semblables.
 */

/** `mot` : le motif apparaît comme mot(s) entier(s) (« EDF » trouve « PRLV EDF CLIENTS » mais pas « CREDFIN »). */
export type LabelOp = 'contient' | 'commence' | 'egal' | 'mot';

export interface RuleConditions {
  /**
   * Motif cherché dans le libellé brut, sans tenir compte de la casse, des accents ni des espaces multiples.
   * Plusieurs variantes séparées par « | » : l'une d'elles suffit.
   */
  libelle?: { op: LabelOp; valeur: string };
  sens?: 'debit' | 'credit';
  /** Bornes sur la valeur absolue, en centimes. */
  montantMin?: number;
  montantMax?: number;
  accountId?: number;
}

export interface RuleActions {
  categoryId: number;
}

export interface Rule {
  id: number;
  nom: string | null;
  priorite: number;
  actif: boolean;
  /** base : livrée avec l'application (commerçants courants), modifiable et supprimable comme les autres. */
  origine: 'manual' | 'correction' | 'base';
  conditions: RuleConditions;
  actions: RuleActions;
  created_at: string | null;
}

export interface RuleTarget {
  libelle_brut: string;
  montant: number;
  account_id: number;
}

/** Majuscules, sans accents, espaces simples. */
export function normalizeLabel(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim();
}

const matchers = new Map<string, (lib: string) => boolean>();
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Test d'un libellé déjà normalisé, mis en cache (les règles de base sont nombreuses). */
function libelleMatcher(op: LabelOp, valeur: string): (lib: string) => boolean {
  const key = `${op}\u0000${valeur}`;
  let m = matchers.get(key);
  if (!m) {
    const vs = valeur.split('|').map((v) => normalizeLabel(v)).filter(Boolean);
    if (op === 'egal') m = (lib) => vs.includes(lib);
    else if (op === 'commence') m = (lib) => vs.some((v) => lib.startsWith(v));
    else if (op === 'mot') {
      const re = new RegExp(`(?:^|[^A-Z0-9])(?:${vs.map(escapeRe).join('|')})(?=$|[^A-Z0-9])`);
      m = (lib) => re.test(lib);
    } else m = (lib) => vs.some((v) => lib.includes(v));
    if (matchers.size > 5000) matchers.clear();
    matchers.set(key, m);
  }
  return m;
}

export function ruleMatches(c: RuleConditions, t: RuleTarget): boolean {
  if (c.libelle?.valeur) {
    if (!libelleMatcher(c.libelle.op, c.libelle.valeur)(normalizeLabel(t.libelle_brut))) return false;
  }
  if (c.sens === 'debit' && t.montant >= 0) return false;
  if (c.sens === 'credit' && t.montant <= 0) return false;
  const abs = Math.abs(t.montant);
  if (c.montantMin != null && abs < c.montantMin) return false;
  if (c.montantMax != null && abs > c.montantMax) return false;
  if (c.accountId != null && c.accountId !== t.account_id) return false;
  return true;
}

/** Une règle doit au moins porter sur le libellé ou le compte, sinon elle catégoriserait tout. */
export function validateRule(c: RuleConditions, a: RuleActions): string | null {
  if (!a?.categoryId) return 'Catégorie obligatoire.';
  if (!c?.libelle?.valeur?.trim() && c?.accountId == null) return 'Une règle porte au moins sur un libellé ou un compte.';
  if (c.libelle && !['contient', 'commence', 'egal', 'mot'].includes(c.libelle.op)) return 'Opérateur de libellé inconnu.';
  if (c.sens && !['debit', 'credit'].includes(c.sens)) return 'Sens inconnu.';
  if (c.montantMin != null && c.montantMax != null && c.montantMin > c.montantMax) return 'Montant minimum supérieur au maximum.';
  return null;
}

/**
 * Motif proposé pour une règle créée depuis une correction : le libellé brut sans ce qui change
 * d'une opération à l'autre (préfixe CARTE et sa date, numéro de carte, dates, références numériques).
 *   « CARTE 30/11/26 CARREFOUR MARKET CB*9211 » → « CARREFOUR MARKET »
 *   « PRLV SEPA EDF CLIENTS PARTICULIERS 004512 » → « PRLV SEPA EDF CLIENTS PARTICULIERS »
 */
export function suggestPattern(libelleBrut: string): string {
  let s = normalizeLabel(libelleBrut)
    .replace(/^(CARTE|AVOIR|RETRAIT DAB)\s+\d{2}\/\d{2}\/\d{2,4}\s+/, '')
    .replace(/\s+CB\*\d{4}\b.*$/, '')
    .replace(/\b\d{2}\/\d{2}(\/\d{2,4})?\b/g, ' ')
    .replace(/\b[A-Z]*\d[A-Z0-9]*\b/g, ' ')
    .replace(/[*#:\/\\-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  // Au-delà de 5 mots, la fin du libellé est presque toujours une référence propre à l'opération.
  const words = s.split(' ');
  if (words.length > 5) s = words.slice(0, 5).join(' ');
  return s || normalizeLabel(libelleBrut);
}

// ---------------------------------------------------------------------------
// Accès base
// ---------------------------------------------------------------------------

interface RuleRow {
  id: number;
  nom: string | null;
  priorite: number;
  actif: number;
  origine: Rule['origine'];
  conditions: string;
  actions: string;
  created_at: string | null;
}

const toRule = (r: RuleRow): Rule => ({
  id: r.id,
  nom: r.nom,
  priorite: r.priorite,
  actif: !!r.actif,
  origine: r.origine,
  conditions: JSON.parse(r.conditions),
  actions: JSON.parse(r.actions),
  created_at: r.created_at,
});

export function listRules(db: DB): Rule[] {
  return (db.prepare('SELECT * FROM rule ORDER BY priorite DESC, id').all() as RuleRow[]).map(toRule);
}

export function getRule(db: DB, id: number): Rule | null {
  const r = db.prepare('SELECT * FROM rule WHERE id = ?').get(id) as RuleRow | undefined;
  return r ? toRule(r) : null;
}

export interface RuleInput {
  nom?: string | null;
  priorite?: number;
  actif?: boolean;
  origine?: Rule['origine'];
  conditions: RuleConditions;
  actions: RuleActions;
}

function cleanConditions(c: RuleConditions): RuleConditions {
  const out: RuleConditions = {};
  if (c.libelle?.valeur?.trim()) out.libelle = { op: c.libelle.op ?? 'contient', valeur: c.libelle.valeur.trim() };
  if (c.sens) out.sens = c.sens;
  if (c.montantMin != null) out.montantMin = Math.abs(Math.round(c.montantMin));
  if (c.montantMax != null) out.montantMax = Math.abs(Math.round(c.montantMax));
  if (c.accountId != null) out.accountId = Number(c.accountId);
  return out;
}

export function createRule(db: DB, input: RuleInput): number {
  const conditions = cleanConditions(input.conditions);
  return Number(
    db
      .prepare("INSERT INTO rule (nom, priorite, actif, origine, conditions, actions, created_at) VALUES (?, ?, ?, ?, ?, ?, datetime('now'))")
      .run(
        input.nom?.trim() || null,
        input.priorite ?? 0,
        input.actif === false ? 0 : 1,
        input.origine ?? 'manual',
        JSON.stringify(conditions),
        JSON.stringify({ categoryId: Number(input.actions.categoryId) }),
      ).lastInsertRowid,
  );
}

export function updateRule(db: DB, id: number, input: Partial<RuleInput>): void {
  const cur = getRule(db, id);
  if (!cur) return;
  db.prepare('UPDATE rule SET nom = ?, priorite = ?, actif = ?, conditions = ?, actions = ? WHERE id = ?').run(
    input.nom !== undefined ? input.nom?.trim() || null : cur.nom,
    input.priorite ?? cur.priorite,
    input.actif === undefined ? (cur.actif ? 1 : 0) : input.actif ? 1 : 0,
    JSON.stringify(input.conditions ? cleanConditions(input.conditions) : cur.conditions),
    JSON.stringify(input.actions ? { categoryId: Number(input.actions.categoryId) } : cur.actions),
    id,
  );
}

/** Nombre de transactions auxquelles une règle s'appliquerait (aperçu avant enregistrement). */
export function previewRule(db: DB, c: RuleConditions) {
  const rows = db.prepare('SELECT id, libelle_brut, montant, account_id, category_source FROM "transaction" WHERE acces(account_id) = 2').all() as (RuleTarget & {
    id: number;
    category_source: string | null;
  })[];
  const hits = rows.filter((t) => ruleMatches(c, t));
  return { total: hits.length, manuelles: hits.filter((t) => t.category_source === 'manual').length };
}

// ---------------------------------------------------------------------------
// Application
// ---------------------------------------------------------------------------

/**
 * Recalcule la catégorie de toutes les transactions dont la catégorie n'a pas été choisie à la main
 * (idempotent) : règle, sinon catégorie du compte de passage reconnu dans le libellé, sinon catégorie d'import. Les transactions découpées gardent leurs parts ; leur catégorie propre est recalculée
 * mais ne sert plus aux statistiques.
 */
export function categorize(db: DB): { rule: number; compte: number; import: number; aucune: number } {
  const counts = { rule: 0, compte: 0, import: 0, aucune: 0 };
  db.transaction(() => {
    const rules = listRules(db).filter((r) => r.actif);
    const txs = db
      .prepare(
        `SELECT id, libelle_brut, montant, account_id, categorie_import_id, category_id, category_source, rule_id,
           (SELECT a.categorie_id FROM account a WHERE a.id = contrepartie_id AND a.passage = 1) AS categorie_compte
         FROM "transaction" WHERE category_source IS NULL OR category_source <> 'manual'`,
      )
      .all() as (RuleTarget & {
      id: number;
      categorie_import_id: number | null;
      categorie_compte: number | null;
      category_id: number | null;
      category_source: string | null;
      rule_id: number | null;
    })[];
    const set = db.prepare('UPDATE "transaction" SET category_id = ?, category_source = ?, rule_id = ? WHERE id = ?');
    for (const t of txs) {
      let next: [number | null, string | null, number | null];
      const rule = rules.find((r) => ruleMatches(r.conditions, t));
      if (rule) next = [rule.actions.categoryId, 'rule', rule.id];
      else if (t.categorie_compte != null) next = [t.categorie_compte, 'compte', null];
      else if (t.categorie_import_id != null) next = [t.categorie_import_id, 'import', null];
      else next = [null, null, null];
      counts[(next[1] ?? 'aucune') as keyof typeof counts]++;
      if (next[0] !== t.category_id || next[1] !== t.category_source || next[2] !== t.rule_id) set.run(next[0], next[1], next[2], t.id);
    }
  })();
  return counts;
}
