import Anthropic from '@anthropic-ai/sdk';
import type { DB } from '../db.js';
import { categorize, normalizeLabel, suggestPattern } from './rules.js';

/**
 * Catégorisation par LLM des libellés inconnus (V2).
 *
 * Un libellé est « inconnu » quand aucune règle ne le couvre et que le fichier importé ne proposait pas de catégorie.
 * Seuls les libellés bruts (numéros masqués) et le sens débit/crédit partent vers l'API, jamais
 * les montants, comptes ni notes. Chaque libellé n'est envoyé qu'une fois (table llm_suggestion).
 * Les transactions ainsi catégorisées restent « à vérifier » : les valider crée une règle.
 *
 * Désactivé tant que ANTHROPIC_API_KEY n'est pas défini. LLM_MODEL change le modèle.
 */

export const DEFAULT_MODEL = 'claude-opus-5-5';
const BATCH = 80;

export class LlmError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export function llmAvailable(env = process.env): boolean {
  return !!(env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN);
}

/** Numéros de carte, références et longues suites de chiffres masqués avant l'envoi. */
export function maskForLlm(libelle: string): string {
  return normalizeLabel(libelle)
    .replace(/\d{4}\*+\d{4}/g, 'XXXX')
    .replace(/CB\*\d{4}/g, 'CB*XXXX')
    .replace(/\b[A-Z]{2}\d{2}[A-Z0-9]{10,30}\b/g, 'IBAN') // IBAN
    .replace(/\d{5,}/g, (m) => '#'.repeat(Math.min(m.length, 6)));
}

interface Unknown {
  libelle: string; // normalisé : clé de llm_suggestion
  exemple: string; // libellé brut d'une occurrence
  sens: 'debit' | 'credit';
  nb: number;
  total: number;
}

/** Libellés sans catégorie (ni règle, ni catégorie d'import, ni réponse LLM déjà connue), hors mouvements neutres. */
export function unknownLabels(db: DB): Unknown[] {
  const rows = db
    .prepare(
      `SELECT libelle_brut, montant FROM "transaction"
       WHERE category_id IS NULL AND (category_source IS NULL OR category_source <> 'manual')
         AND type NOT IN ('transfert_interne', 'reglement_carte')
         AND NOT EXISTS (SELECT 1 FROM transaction_split s WHERE s.transaction_id = "transaction".id)`,
    )
    .all() as { libelle_brut: string; montant: number }[];
  const asked = new Set(db.prepare('SELECT libelle FROM llm_suggestion').pluck().all() as string[]);
  const map = new Map<string, Unknown>();
  for (const r of rows) {
    const key = normalizeLabel(r.libelle_brut);
    const cur = map.get(key) ?? { libelle: key, exemple: r.libelle_brut, sens: r.montant < 0 ? 'debit' : 'credit', nb: 0, total: 0 };
    cur.nb++;
    cur.total += r.montant;
    map.set(key, cur);
  }
  return [...map.values()].filter((u) => !asked.has(u.libelle)).sort((a, b) => b.nb - a.nb || Math.abs(b.total) - Math.abs(a.total));
}

/** Vue d'ensemble de l'écran Catégorisation. */
export function categorisationOverview(db: DB) {
  const counts = Object.fromEntries(
    (db.prepare("SELECT COALESCE(category_source, 'aucune') AS s, COUNT(*) AS n FROM \"transaction\" WHERE type NOT IN ('transfert_interne', 'reglement_carte') GROUP BY s").all() as {
      s: string; n: number;
    }[]).map((r) => [r.s, r.n]),
  );
  // Suggestions du LLM à vérifier, regroupées par libellé.
  const aVerifier = db
    .prepare(
      `SELECT t.libelle_brut, COUNT(*) AS nb, SUM(t.montant) AS total, t.category_id, c.nom AS categorie_nom, p.nom AS categorie_parent_nom,
         COALESCE(c.couleur, p.couleur) AS categorie_couleur, MAX(t.date_budget) AS derniere
       FROM "transaction" t LEFT JOIN category c ON c.id = t.category_id LEFT JOIN category p ON p.id = c.parent_id
       WHERE t.category_source = 'llm' GROUP BY t.libelle_brut, t.category_id ORDER BY nb DESC, ABS(total) DESC LIMIT 200`,
    )
    .all() as { libelle_brut: string }[];
  // Libellés sans catégorie : ceux que le LLM n'a pas encore vus, puis ceux qu'il n'a pas su classer.
  const sansCategorie = db
    .prepare(
      `SELECT t.libelle_brut, COUNT(*) AS nb, SUM(t.montant) AS total, MAX(t.date_budget) AS derniere
       FROM "transaction" t WHERE t.category_id IS NULL AND t.type NOT IN ('transfert_interne', 'reglement_carte')
         AND NOT EXISTS (SELECT 1 FROM transaction_split s WHERE s.transaction_id = t.id)
       GROUP BY t.libelle_brut ORDER BY nb DESC, ABS(total) DESC LIMIT 200`,
    )
    .all() as { libelle_brut: string }[];
  return {
    llm: llmAvailable(),
    modele: process.env.LLM_MODEL || DEFAULT_MODEL,
    compteurs: counts,
    inconnus: unknownLabels(db).length,
    aVerifier: aVerifier.map((r) => ({ ...r, motif: suggestPattern(r.libelle_brut) })),
    sansCategorie: sansCategorie.map((r) => ({ ...r, motif: suggestPattern(r.libelle_brut) })),
  };
}

const SYSTEM = `Tu catégorises les opérations bancaires d'un foyer français.
Pour chaque libellé brut, choisis l'identifiant de la catégorie la plus probable dans la liste fournie.
Réponds null quand le libellé ne permet pas de décider (virement entre particuliers sans indice, référence opaque) :
une catégorie fausse coûte plus cher qu'une absence de catégorie.
« CARTE jj/mm/aa » préfixe un paiement par carte, « PRLV SEPA » un prélèvement, « VIR » un virement, « AVOIR » un remboursement carte.`;

export type Classifier = (prompt: string, ids: number[]) => Promise<{ libelle: number; categorie: number | null }[]>;

/** Appel réel à l'API Claude, avec sortie JSON contrainte par un schéma. */
function claudeClassifier(model: string): Classifier {
  const client = new Anthropic();
  return async (prompt, ids) => {
    const schema = {
      type: 'object',
      properties: {
        resultats: {
          type: 'array',
          items: {
            type: 'object',
            properties: { libelle: { type: 'integer' }, categorie: { anyOf: [{ type: 'integer', enum: ids }, { type: 'null' }] } },
            required: ['libelle', 'categorie'],
            additionalProperties: false,
          },
        },
      },
      required: ['resultats'],
      additionalProperties: false,
    };
    let response;
    try {
      response = await client.beta.messages.create({
        model,
        max_tokens: 16000,
        system: SYSTEM,
        // Classification simple : peu de réflexion suffit.
        output_config: { effort: 'low', format: { type: 'json_schema', schema } },
        // Si le modèle décline la requête, l'API la rejoue sur un modèle de repli adapté.
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        messages: [{ role: 'user', content: prompt }],
      });
    } catch (e) {
      if (e instanceof Anthropic.AuthenticationError) throw new LlmError(502, 'Clé API Anthropic refusée.');
      if (e instanceof Anthropic.RateLimitError) throw new LlmError(429, 'Limite de débit de l’API atteinte : réessayez dans une minute.');
      if (e instanceof Anthropic.APIError) throw new LlmError(502, `API Claude : ${e.message}`);
      throw e;
    }
    if (response.stop_reason === 'refusal') return [];
    if (response.stop_reason === 'max_tokens') throw new LlmError(502, 'Réponse du LLM tronquée.');
    const text = response.content.map((b: any) => (b.type === 'text' ? b.text : '')).join('');
    return (JSON.parse(text) as { resultats: { libelle: number; categorie: number | null }[] }).resultats;
  };
}

/**
 * Envoie les libellés inconnus au LLM (par lots), enregistre ses réponses puis recatégorise.
 * `classify` est injectable pour les tests.
 */
export async function suggestWithLlm(db: DB, opts: { limit?: number; classify?: Classifier; model?: string } = {}) {
  const model = opts.model || process.env.LLM_MODEL || DEFAULT_MODEL;
  if (!opts.classify && !llmAvailable()) throw new LlmError(400, 'Catégorisation par LLM désactivée : définissez ANTHROPIC_API_KEY sur le serveur.');
  const classify = opts.classify ?? claudeClassifier(model);
  const cats = db
    .prepare('SELECT c.id, c.nom, p.nom AS parent FROM category c LEFT JOIN category p ON p.id = c.parent_id ORDER BY COALESCE(p.nom, c.nom), c.parent_id IS NOT NULL, c.nom')
    .all() as { id: number; nom: string; parent: string | null }[];
  if (!cats.length) throw new LlmError(400, 'Aucune catégorie : importez des transactions ou créez des catégories d’abord.');
  const ids = cats.map((c) => c.id);
  const valid = new Set(ids);
  const catalog = cats.map((c) => `${c.id}\t${c.parent ? `${c.parent} › ${c.nom}` : c.nom}`).join('\n');

  const todo = unknownLabels(db).slice(0, Math.min(Math.max(opts.limit ?? 400, 1), 1000));
  const save = db.prepare('INSERT OR REPLACE INTO llm_suggestion (libelle, category_id, modele) VALUES (?, ?, ?)');
  let classes = 0;
  for (let i = 0; i < todo.length; i += BATCH) {
    const lot = todo.slice(i, i + BATCH);
    const lines = lot.map((u, j) => `${j}\t${u.sens === 'debit' ? 'débit' : 'crédit'}\t${maskForLlm(u.exemple)}`).join('\n');
    const prompt = `Catégories (identifiant, nom) :\n${catalog}\n\nLibellés (numéro, sens, libellé brut) :\n${lines}\n\nRenvoie un résultat par libellé, avec son numéro.`;
    const results = await classify(prompt, ids);
    const byIdx = new Map(results.map((r) => [r.libelle, r.categorie]));
    db.transaction(() => {
      lot.forEach((u, j) => {
        const cat = byIdx.get(j);
        const ok = cat != null && valid.has(cat) ? cat : null;
        if (ok) classes++;
        save.run(u.libelle, ok, model);
      });
    })();
  }
  const recat = categorize(db);
  return { envoyes: todo.length, classes, restants: unknownLabels(db).length, ...recat };
}
