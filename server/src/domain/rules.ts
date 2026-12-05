/**
 * Outils sur les libellés : normalisation, motifs, conditions. La catégorisation elle-même vit dans
 * marchands.ts (carnet de marchands) ; les conditions ci-dessous servent à reprendre les anciennes règles.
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
export function libelleMatcher(op: LabelOp, valeur: string): (lib: string) => boolean {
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
