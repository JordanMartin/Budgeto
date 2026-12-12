import type { DB } from '../db.js';
import { entreeAnnuaire } from './annuaire.js';
import type { CsvRow } from './csv.js';
import { mccDefaut } from './mcc.js';
import { QONTO_CATEGORIES } from './qonto.js';

/**
 * Propositions de catégorie : jamais appliquées seules, elles s'acceptent en un clic dans « À classer ».
 * Deux origines, dans l'ordre :
 *  - `banque` : la catégorie donnée par la source (texte de la banque, code d'API, code commerçant), traduite vers
 *    une catégorie par défaut de l'espace, ou vers une catégorie qui porte exactement ce nom ;
 *  - `annuaire` : une enseigne connue reconnue dans le libellé.
 * C'est la seule frontière où la banque est connue : le reste de l'application ne voit que la proposition.
 */

const IGNORER = 'ignorer';

export const norm = (s: string) =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[’']/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();

/** Mots courants des catégories de banque → clé de catégorie par défaut. Le premier qui correspond l'emporte. */
const MOTS: [RegExp, string][] = [
  [/\b(epargne|livrets?|placements? financiers?|investissements?|bourse)\b/, 'epargne'],
  [/\b(virements?|transferts?|mouvements? internes?)\b/, IGNORER],
  [/\brevenus? locatifs?|loyers? (percus|recus)\b/, 'revenus.locatifs'],
  [/\bpension alimentaire\b/, 'famille.pension'],
  [/\bnotes? de frais\b/, 'remboursements.notes-de-frais'],
  [/\bcantine|restaurants? d entreprise|titres? restaurant\b/, 'alimentation.cantine'],
  [/\bsupermarche|hypermarche|courses|epicerie|alimentation generale\b/, 'alimentation.courses'],
  [/\bboulang|patisser|boucher|poissonn|primeur|traiteur|commerces? de bouche|marche\b/, 'alimentation.commerces'],
  [/\blivraison de repas|repas livres\b/, 'loisirs.livraison'],
  [/\brestau|fast ?food|restauration\b/, 'loisirs.restaurants'],
  [/\brevenus?\b/, 'revenus'],
  [/\bventes? d occasion|occasion\b|ventes?\b/, 'remboursements.ventes'],
  [/\bavoirs?|retours?|remboursements?\b/, 'remboursements.avoirs'],
  [/\bbanques?\b/, 'banque'],
];

/** Clé proposée pour un libellé de catégorie (« Parent › Catégorie ») : la catégorie d'abord, puis la parente. */
export function dictionnaire(code: string): string | null {
  const parts = code.split('›').map((s) => norm(s)).filter(Boolean).reverse();
  for (const p of parts) for (const [re, cle] of MOTS) if (re.test(p)) return cle;
  return null;
}

/** Association livrée par chaque source : clé(s) de catégorie par défaut pour un code. */
const SOURCES: Record<string, (code: string) => string | string[] | null> = {
  qonto: (code) => QONTO_CATEGORIES[code] ?? dictionnaire(code),
  mcc: mccDefaut,
};

/** Code brut d'une ligne d'import : « Parent › Catégorie » ou la catégorie seule. */
export function codeCategorie(r: Pick<CsvRow, 'categorie' | 'categorieParente'>): string | null {
  if (!r.categorie) return null;
  return r.categorieParente && r.categorieParente !== r.categorie ? `${r.categorieParente} › ${r.categorie}` : r.categorie;
}

export interface Proposition {
  categoryId: number;
  origine: 'banque' | 'annuaire';
}

/** Prépare la recherche de propositions pour l'espace courant (catégories et clés lues une fois). */
export function proposeur(db: DB): (r: Pick<CsvRow, 'libelle' | 'categorie' | 'categorieParente' | 'sourceCategorie'>) => Proposition | null {
  const cles = new Map((db.prepare('SELECT cle, category_id FROM category_cle').all() as { cle: string; category_id: number }[]).map((r) => [r.cle, r.category_id]));
  const cats = (db.prepare('SELECT id, parent_id, nom FROM category').all() as { id: number; parent_id: number | null; nom: string }[]).map((c) => ({ ...c, n: norm(c.nom) }));
  const parId = new Map(cats.map((c) => [c.id, c]));
  // Une clé supprimée retombe sur sa parente ; d'une liste, la première présente dans l'espace l'emporte.
  const parCle = (cle: string | string[] | null): number | null => {
    if (!cle || cle === IGNORER) return null;
    const liste = typeof cle === 'string' ? [cle] : cle;
    for (const k of liste) if (cles.has(k)) return cles.get(k)!;
    for (const k of liste) if (cles.has(k.split('.')[0])) return cles.get(k.split('.')[0])!;
    return null;
  };
  const parNom = (code: string): number | null => {
    const [a, b] = code.split('›').map((s) => norm(s));
    const leaf = b ?? a;
    if (b) {
      const hit = cats.find((c) => c.n === leaf && c.parent_id != null && parId.get(c.parent_id)?.n === a);
      if (hit) return hit.id;
    }
    const same = cats.filter((c) => c.n === leaf);
    return same.length === 1 ? same[0].id : null;
  };
  return (r) => {
    const code = codeCategorie(r);
    if (code) {
      const cle = (SOURCES[r.sourceCategorie ?? ''] ?? dictionnaire)(code);
      if (cle !== IGNORER) {
        const id = parCle(cle) ?? parNom(code);
        if (id != null) return { categoryId: id, origine: 'banque' };
      }
    }
    const e = entreeAnnuaire(r.libelle);
    const id = e ? parCle(e.cle) : null;
    return id != null ? { categoryId: id, origine: 'annuaire' } : null;
  };
}
