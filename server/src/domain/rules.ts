import type { DB } from '../db.js';
import { ensureCategory } from './categories.js';

/**
 * Catégorisation automatique (V2).
 *
 * Ordre de décision pour une transaction dont la catégorie n'a pas été choisie à la main :
 *   1. la première règle active qui correspond (priorité décroissante, puis la plus ancienne) ;
 *   2. la catégorie Bourso du fichier importé ;
 *   3. la suggestion du LLM pour ce libellé (à vérifier) ;
 *   4. sans catégorie.
 * Une correction à la main peut créer une règle : elle s'applique alors aussi aux autres libellés semblables.
 */

export type LabelOp = 'contient' | 'commence' | 'egal';

export interface RuleConditions {
  /** Motif cherché dans le libellé brut, sans tenir compte de la casse, des accents ni des espaces multiples. */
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
  origine: 'manual' | 'correction' | 'llm';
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

export function ruleMatches(c: RuleConditions, t: RuleTarget): boolean {
  if (c.libelle?.valeur) {
    const lib = normalizeLabel(t.libelle_brut);
    const v = normalizeLabel(c.libelle.valeur);
    const ok = c.libelle.op === 'egal' ? lib === v : c.libelle.op === 'commence' ? lib.startsWith(v) : lib.includes(v);
    if (!ok) return false;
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
  if (c.libelle && !['contient', 'commence', 'egal'].includes(c.libelle.op)) return 'Opérateur de libellé inconnu.';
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
  const rows = db.prepare('SELECT id, libelle_brut, montant, account_id, category_source FROM "transaction"').all() as (RuleTarget & {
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
 * (idempotent). Les transactions découpées gardent leurs parts ; leur catégorie propre est recalculée
 * mais ne sert plus aux statistiques.
 */
export function categorize(db: DB): { rule: number; bourso: number; llm: number; aucune: number } {
  const counts = { rule: 0, bourso: 0, llm: 0, aucune: 0 };
  db.transaction(() => {
    const rules = listRules(db).filter((r) => r.actif);
    const llm = new Map(
      (db.prepare('SELECT libelle, category_id FROM llm_suggestion WHERE category_id IS NOT NULL').all() as { libelle: string; category_id: number }[]).map((r) => [
        r.libelle,
        r.category_id,
      ]),
    );
    const txs = db
      .prepare(
        `SELECT id, libelle_brut, montant, account_id, categorie_bourso, categorie_parente_bourso, category_id, category_source, rule_id
         FROM "transaction" WHERE category_source IS NULL OR category_source <> 'manual'`,
      )
      .all() as (RuleTarget & {
      id: number;
      categorie_bourso: string | null;
      categorie_parente_bourso: string | null;
      category_id: number | null;
      category_source: string | null;
      rule_id: number | null;
    })[];
    const set = db.prepare('UPDATE "transaction" SET category_id = ?, category_source = ?, rule_id = ? WHERE id = ?');
    const bourso = new Map<string, number>();
    for (const t of txs) {
      let next: [number | null, string | null, number | null];
      const rule = rules.find((r) => ruleMatches(r.conditions, t));
      if (rule) next = [rule.actions.categoryId, 'rule', rule.id];
      else if (t.categorie_bourso && t.categorie_bourso !== 'Non catégorisé') {
        const key = `${t.categorie_parente_bourso ?? ''}\u0000${t.categorie_bourso}`;
        let id = bourso.get(key);
        if (id === undefined) bourso.set(key, (id = ensureCategory(db, t.categorie_parente_bourso, t.categorie_bourso)));
        next = [id, 'bourso', null];
      } else if (llm.has(normalizeLabel(t.libelle_brut))) next = [llm.get(normalizeLabel(t.libelle_brut))!, 'llm', null];
      else next = [null, null, null];
      counts[(next[1] ?? 'aucune') as keyof typeof counts]++;
      if (next[0] !== t.category_id || next[1] !== t.category_source || next[2] !== t.rule_id) set.run(next[0], next[1], next[2], t.id);
    }
  })();
  return counts;
}
