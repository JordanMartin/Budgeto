import type { DB } from '../db.js';
import type { CsvRow } from './csv.js';
import { mccDefaut } from './mcc.js';
import { QONTO_CATEGORIES, libelleQonto } from './qonto.js';

/**
 * Correspondances des catégories d'import : la catégorie donnée par une source (texte de la banque,
 * code d'API, code commerçant) est traduite en catégorie de l'application. C'est la seule frontière
 * où la banque est connue : la suite de l'application ne voit que la catégorie qui en résulte
 * (transaction.categorie_import_id), toujours après les règles et les comptes de passage.
 *
 * Pour un code, dans l'ordre : l'association choisie par l'utilisateur, sinon celle livrée par la source
 * (une clé de catégorie par défaut, ou « ignorer »), sinon une catégorie qui porte exactement ce nom,
 * sinon « à associer » (l'opération reste sans catégorie d'import).
 */

export const IGNORER = 'ignorer';

export interface SourceCategories {
  /** Nom affiché de la source. */
  libelle: string;
  /** Association livrée : clé de catégorie par défaut (ou plusieurs, la première présente l'emporte), IGNORER, ou null. */
  defaut: (code: string) => string | string[] | null;
  /** Code tel qu'affiché. */
  lisible?: (code: string) => string;
}

export const SOURCES: Record<string, SourceCategories> = {
  bourso: { libelle: 'BoursoBank', defaut: (code) => dictionnaire(code) },
  qonto: { libelle: 'Qonto', defaut: (code) => QONTO_CATEGORIES[code] ?? dictionnaire(code), lisible: libelleQonto },
  mcc: { libelle: 'Codes commerçant (paiements carte)', defaut: mccDefaut, lisible: (c) => `MCC ${c}` },
};
const sourceDe = (s: string): SourceCategories => SOURCES[s] ?? { libelle: s, defaut: dictionnaire };

/** Code brut d'une ligne d'import : « Parent › Catégorie » ou la catégorie seule. */
export function codeCategorie(r: Pick<CsvRow, 'categorie' | 'categorieParente' | 'sourceCategorie'>): { source: string; code: string } | null {
  if (!r.categorie) return null;
  const code = r.categorieParente && r.categorieParente !== r.categorie ? `${r.categorieParente} › ${r.categorie}` : r.categorie;
  return { source: r.sourceCategorie ?? 'import', code };
}

// ---------------------------------------------------------------------------
// Dictionnaire de libellés courants (français), pour les sources qui donnent des noms
// ---------------------------------------------------------------------------

export const norm = (s: string) =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[’']/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();

/** Mots courants des catégories de banque → clé de catégorie par défaut. Le premier qui correspond l'emporte. */
const MOTS: [RegExp, string][] = [
  [/\b(epargne|livrets?|placements? financiers?|investissements?|bourse)\b/, IGNORER],
  [/\b(virements?|transferts?|mouvements? internes?)\b/, IGNORER],
  [/\brevenus? locatifs?|loyers? (percus|recus)\b/, 'revenus.locatifs'],
  [/\bpension alimentaire\b/, 'famille.pension'],
  [/\bnotes? de frais\b/, 'remboursements.notes-de-frais'],
  [/\bcantine|restaurants? d entreprise|titres? restaurant\b/, 'alimentation.cantine'],
  [/\bsupermarche|hypermarche|courses|epicerie|alimentation generale\b/, 'alimentation.courses'],
  [/\bboulang|patisser|boucher|poissonn|primeur|traiteur|commerces? de bouche|marche\b/, 'alimentation.commerces'],
  [/\blivraison de repas|repas livres\b/, 'loisirs.livraison'],
  [/\brestau|fast ?food|restauration\b/, 'loisirs.restaurants'],
  [/\bbars?\b|\bcafes?\b/, 'loisirs.bars'],
  [/\bcarbur|essence|station service|recharge electrique\b/, 'transports.carburant'],
  [/\btransports? en commun|metro|\bbus\b|tramway|navigo\b/, 'transports.commun'],
  [/\btrains?\b|ferroviaire/, 'transports.train'],
  [/\btaxis?\b|\bvtc\b/, 'transports.taxi'],
  [/\bpeages?\b|parking|stationnement/, 'transports.peages'],
  [/\bassurances? (auto|automobile|vehicule|moto)\b/, 'transports.assurance'],
  [/\b(entretien|reparation)s? (vehicule|auto|voiture)|garage|controle technique\b/, 'transports.entretien'],
  [/\blocation (de )?(voiture|vehicule)|autopartage\b/, 'transports.location'],
  [/\bavions?\b|aerien|bateau|ferry\b/, 'voyages.avion'],
  [/\bhotels?\b|hebergement|camping|gites?\b/, 'voyages.hebergement'],
  [/\bvoyages?\b|vacances\b/, 'voyages'],
  [/\bloyers?\b/, 'logement.loyer'],
  [/\b(pret|credit|emprunt) immobilier\b/, 'logement.credit'],
  [/\bcopropriete|syndic\b|charges locatives/, 'logement.charges'],
  [/\belectricite|\bgaz\b|energie|chauffage\b/, 'logement.energie'],
  [/\beau\b/, 'logement.eau'],
  [/\bassurances? (habitation|logement|multirisque)\b/, 'logement.assurance'],
  [/\bbricolage|travaux|jardin/, 'logement.travaux'],
  [/\bmenage|aide a domicile|services? a domicile|pressing\b/, 'logement.services'],
  [/\binternet|\bbox\b|fibre|adsl\b/, 'abonnements.internet'],
  [/\btelephon|mobile\b/, 'abonnements.mobile'],
  [/\bstreaming|television|\btv\b|presse|journaux|magazines?\b/, 'abonnements.streaming'],
  [/\blogiciels?|applications?|cloud|services? en ligne\b/, 'abonnements.logiciels'],
  [/\babonnements?\b/, 'abonnements'],
  [/\bpharmac|medicaments?\b/, 'sante.pharmacie'],
  [/\bdentist|dentaire|optique|opticien|lunettes\b/, 'sante.dentaire-optique'],
  [/\bhopital|clinique|laboratoire|radiolog|analyses? medicales?\b/, 'sante.hopital'],
  [/\bmutuelle|complementaire sante|securite sociale|\bcpam\b/, 'sante.mutuelle'],
  [/\bmedecins?|docteur|specialistes?|kine|consultations?|soins\b/, 'sante.medecins'],
  [/\bsante\b/, 'sante'],
  [/\bjeux? video|jeux? d argent|\bparis\b|loterie|casino\b/, 'loisirs.jeux'],
  [/\bvetements?|habillement|chaussures?|\bmode\b/, 'shopping.vetements'],
  [/\bmultimedia|high ?tech|informatique|electronique|electromenager\b/, 'shopping.high-tech'],
  [/\bameublement|meubles?|decoration|\bdeco\b|equipement de la maison/, 'shopping.maison'],
  [/\bcoiff|beaute|esthetique|cosmetique|parfum/, 'shopping.beaute'],
  [/\blivres?\b|librairie|papeterie/, 'shopping.livres'],
  [/\bcadeaux?\b|fleurs?\b/, 'shopping.cadeaux'],
  [/\bachats? en ligne|e ?commerce|vente a distance\b/, 'shopping.en-ligne'],
  [/\bshopping|achats?\b/, 'shopping'],
  [/\bcinema|culture|musees?|theatre|concerts?\b/, 'loisirs.culture'],
  [/\bsorties?|spectacles?|evenements?\b/, 'loisirs.sorties'],
  [/\bsports?\b|fitness|salle de sport/, 'loisirs.sport'],
  [/\bhobb|passions?\b|loisirs creatifs/, 'loisirs.hobbies'],
  [/\bloisirs?\b/, 'loisirs'],
  [/\bcreche|garde d enfants?|nounou|assistante maternelle|baby ?sitt/, 'famille.garde'],
  [/\becoles?|scolar|etudes?\b|universit|formation/, 'famille.ecole'],
  [/\banimal|animaux|veterin/, 'famille.animaux'],
  [/\benfants?\b|famille\b/, 'famille'],
  [/\bimpots? sur le revenu|prelevement a la source\b/, 'impots.revenu'],
  [/\btaxe fonciere\b/, 'impots.fonciere'],
  [/\btaxe d habitation\b/, 'impots.habitation'],
  [/\bamendes?|contraventions?\b/, 'impots.amendes'],
  [/\bimpots?|taxes?|tresor public\b/, 'impots'],
  [/\bagios|interets debiteurs\b/, 'banque.interets'],
  [/\bcredit (a la )?consommation|pret personnel|credit renouvelable|remboursements? (de )?prets?\b/, 'banque.credit'],
  [/\bretraits?|especes|distributeurs?\b/, 'banque.especes'],
  [/\bfrais bancaires?|commissions?|tenue de compte|cotisations? carte\b/, 'banque.frais'],
  [/\bassurances? vie|prevoyance|assurances?\b/, 'banque.assurances'],
  [/\bdons?\b|associations?|charite|humanitaire/, 'dons.associations'],
  [/\bsyndica|cotisations? sociales|urssaf\b/, 'pro.cotisations'],
  [/\bcotisations?\b/, 'dons.cotisations'],
  [/\bmarketing|publicite\b/, 'pro.marketing'],
  [/\bcomptab|juridique|avocats?|expert comptable\b/, 'pro.comptabilite'],
  [/\bfournitures?|materiel de bureau\b/, 'pro.fournitures'],
  [/\bcoworking|bureaux?\b/, 'pro.bureaux'],
  [/\blogistique|envois?|colis|affranchissement\b/, 'pro.logistique'],
  [/\bprofessionn|\bpro\b/, 'pro'],
  [/\bsalaires?|\bpaie\b|remuneration\b/, 'revenus.salaire'],
  [/\bchiffre d affaires|encaissements? clients?|factur/, 'revenus.chiffre-affaires'],
  [/\bprimes?\b|interessement|participation\b/, 'revenus.primes'],
  [/\bretraites?\b/, 'revenus.retraite'],
  [/\ballocations?|\bcaf\b|aides?\b|prestations? sociales/, 'revenus.allocations'],
  [/\bchomage|france travail|pole emploi\b/, 'revenus.chomage'],
  [/\binterets?|dividendes?|coupons?\b/, 'revenus.placements'],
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

// ---------------------------------------------------------------------------
// Résolution
// ---------------------------------------------------------------------------

export type Etat = 'defaut' | 'nom' | 'modifiee' | 'ignoree' | 'a_associer';
export interface Resolution {
  categoryId: number | null;
  etat: Etat;
}

interface Contexte {
  choix: Map<string, { category_id: number | null; ignoree: number }>;
  cles: Map<string, number>;
  cats: { id: number; parent_id: number | null; nom: string; n: string }[];
}

function contexte(db: DB): Contexte {
  const choix = new Map(
    (db.prepare('SELECT source, code, category_id, ignoree FROM correspondance_categorie').all() as { source: string; code: string; category_id: number | null; ignoree: number }[]).map(
      (r) => [`${r.source}\u0000${r.code}`, r],
    ),
  );
  const cles = new Map((db.prepare('SELECT cle, category_id FROM category_cle').all() as { cle: string; category_id: number }[]).map((r) => [r.cle, r.category_id]));
  const cats = (db.prepare('SELECT id, parent_id, nom FROM category').all() as { id: number; parent_id: number | null; nom: string }[]).map((c) => ({ ...c, n: norm(c.nom) }));
  return { choix, cles, cats };
}

/**
 * Catégorie d'une clé livrée (ou de la première présente d'une liste) ; une clé supprimée retombe sur sa parente.
 * Les clés de chaque jeu de catégories sont distinctes : un espace n'a que celles de son jeu.
 */
function parCle(ctx: Contexte, cle: string | string[] | null): number | null {
  if (!cle || cle === IGNORER) return null;
  const liste = typeof cle === 'string' ? [cle] : cle;
  for (const k of liste) if (ctx.cles.has(k)) return ctx.cles.get(k)!;
  for (const k of liste) if (ctx.cles.has(k.split('.')[0])) return ctx.cles.get(k.split('.')[0])!;
  return null;
}

/** Catégorie qui porte exactement le nom du code (avec sa parente si le code en a une). */
function parNom(ctx: Contexte, code: string): number | null {
  const [a, b] = code.split('›').map((s) => norm(s));
  const leaf = b ?? a;
  const parent = b ? a : null;
  const byId = new Map(ctx.cats.map((c) => [c.id, c]));
  if (parent) {
    const hit = ctx.cats.find((c) => c.n === leaf && c.parent_id != null && byId.get(c.parent_id)?.n === parent);
    if (hit) return hit.id;
  }
  const same = ctx.cats.filter((c) => c.n === leaf);
  return same.length === 1 ? same[0].id : null;
}

function resoudreAvec(ctx: Contexte, source: string, code: string): Resolution {
  const choix = ctx.choix.get(`${source}\u0000${code}`);
  if (choix) {
    if (choix.ignoree) return { categoryId: null, etat: 'ignoree' };
    if (choix.category_id != null) return { categoryId: choix.category_id, etat: 'modifiee' };
    return { categoryId: null, etat: 'a_associer' };
  }
  const cle = sourceDe(source).defaut(code);
  if (cle === IGNORER) return { categoryId: null, etat: 'ignoree' };
  const id = parCle(ctx, cle);
  if (id != null) return { categoryId: id, etat: 'defaut' };
  const nom = parNom(ctx, code);
  if (nom != null) return { categoryId: nom, etat: 'nom' };
  return { categoryId: null, etat: 'a_associer' };
}

export function resoudre(db: DB, source: string, code: string): Resolution {
  return resoudreAvec(contexte(db), source, code);
}

/** Suggestion pour un code à associer : la clé du dictionnaire, sinon le nom de catégorie qui partage le plus de mots. */
function suggestion(ctx: Contexte, source: string, code: string): number | null {
  const id = parCle(ctx, dictionnaire(code)) ?? parCle(ctx, sourceDe(source).defaut(code));
  if (id != null) return id;
  // Mots vagues (divers, autres…) : pas de rapprochement sur eux.
  const VAGUES = new Set(['divers', 'diverses', 'autre', 'autres', 'general', 'generale', 'quotidienne', 'courant', 'courante']);
  const mots = new Set(norm(code).split(' ').filter((w) => w.length >= 4 && !VAGUES.has(w)));
  let best: { id: number; score: number } | null = null;
  for (const c of ctx.cats) {
    const score = c.n.split(' ').filter((w) => w.length >= 4 && !VAGUES.has(w) && [...mots].some((m) => m.startsWith(w.slice(0, 5)) || w.startsWith(m.slice(0, 5)))).length;
    // À score égal, une sous-catégorie (plus précise) l'emporte.
    if (score && (!best || score > best.score || (score === best.score && c.parent_id != null))) best = { id: c.id, score };
  }
  return best?.id ?? null;
}

/**
 * Recalcule la catégorie d'import de toutes les opérations qui ont un code de catégorie (idempotent).
 * À suivre de categorize() pour mettre à jour leur catégorie.
 */
export function appliquerCorrespondances(db: DB): void {
  const ctx = contexte(db);
  const codes = db.prepare('SELECT DISTINCT categorie_source AS source, categorie_code AS code FROM "transaction" WHERE categorie_source IS NOT NULL AND categorie_code IS NOT NULL').all() as { source: string; code: string }[];
  const set = db.prepare(`UPDATE main."transaction" SET categorie_import_id = ? WHERE categorie_source = ? AND categorie_code = ? AND categorie_import_id IS NOT ?`);
  db.transaction(() => {
    for (const { source, code } of codes) {
      const r = resoudreAvec(ctx, source, code);
      set.run(r.categoryId, source, code, r.categoryId);
    }
  })();
}

// ---------------------------------------------------------------------------
// Écran : liste et modifications
// ---------------------------------------------------------------------------

export interface LigneCorrespondance {
  code: string;
  libelle: string;
  operations: number;
  exemple: string | null;
  categoryId: number | null;
  etat: Etat;
  /** Une association choisie par l'utilisateur existe (« Rétablir » la retire). */
  choisie: boolean;
  suggestion: number | null;
}
export interface SourceCorrespondances {
  source: string;
  libelle: string;
  lignes: LigneCorrespondance[];
}

/** Codes vus dans les opérations (que l'utilisateur voit en détail) et associations choisies, par source. */
export function listerCorrespondances(db: DB): { sources: SourceCorrespondances[]; aAssocier: number } {
  const ctx = contexte(db);
  const vus = db
    .prepare(
      `SELECT categorie_source AS source, categorie_code AS code, COUNT(*) AS n, MAX(libelle_brut) AS exemple
       FROM "transaction" WHERE categorie_source IS NOT NULL AND categorie_code IS NOT NULL AND acces(account_id) = 2
       GROUP BY categorie_source, categorie_code`,
    )
    .all() as { source: string; code: string; n: number; exemple: string }[];
  const lignes = new Map<string, { source: string; code: string; n: number; exemple: string | null }>();
  for (const v of vus) lignes.set(`${v.source}\u0000${v.code}`, v);
  for (const [k, v] of ctx.choix) if (!lignes.has(k)) {
    const [source, code] = k.split('\u0000');
    lignes.set(k, { source, code, n: 0, exemple: null });
    void v;
  }
  const bySource = new Map<string, SourceCorrespondances>();
  let aAssocier = 0;
  for (const l of lignes.values()) {
    const src = sourceDe(l.source);
    const r = resoudreAvec(ctx, l.source, l.code);
    if (r.etat === 'a_associer' && l.n > 0) aAssocier++;
    let s = bySource.get(l.source);
    if (!s) bySource.set(l.source, (s = { source: l.source, libelle: src.libelle, lignes: [] }));
    s.lignes.push({
      code: l.code,
      libelle: src.lisible?.(l.code) ?? l.code,
      operations: l.n,
      exemple: l.exemple,
      categoryId: r.categoryId,
      etat: r.etat,
      choisie: ctx.choix.has(`${l.source}\u0000${l.code}`),
      suggestion: r.etat === 'a_associer' ? suggestion(ctx, l.source, l.code) : null,
    });
  }
  const rang: Record<Etat, number> = { a_associer: 0, modifiee: 1, defaut: 2, nom: 2, ignoree: 3 };
  const sources = [...bySource.values()].sort((a, b) => a.libelle.localeCompare(b.libelle, 'fr'));
  for (const s of sources) s.lignes.sort((a, b) => rang[a.etat] - rang[b.etat] || b.operations - a.operations || a.code.localeCompare(b.code, 'fr'));
  return { sources, aAssocier };
}

export class CorrespondanceError extends Error {}

export type Choix = { categoryId: number } | { ignoree: true } | { creer: true };

/** Enregistre le choix de l'utilisateur pour un code (« creer » : une catégorie principale au nom du code). */
export function definirCorrespondance(db: DB, source: string, code: string, choix: Choix): { categoryId: number | null } {
  if (!source || !code) throw new CorrespondanceError('Source et code obligatoires.');
  const upsert = db.prepare(`INSERT INTO main.correspondance_categorie (source, code, category_id, ignoree, modifiee_le) VALUES (?, ?, ?, ?, datetime('now'))
    ON CONFLICT (espace_id, source, code) DO UPDATE SET category_id = excluded.category_id, ignoree = excluded.ignoree, modifiee_le = excluded.modifiee_le`);
  let categoryId: number | null = null;
  db.transaction(() => {
    if ('ignoree' in choix) {
      upsert.run(source, code, null, 1);
    } else {
      if ('creer' in choix) {
        const src = sourceDe(source);
        const nom = (src.lisible?.(code) ?? code).split('›').pop()!.trim();
        categoryId =
          (db.prepare('SELECT id FROM category WHERE parent_id IS NULL AND nom = ?').pluck().get(nom) as number | undefined) ??
          Number(db.prepare('INSERT INTO main.category (parent_id, nom) VALUES (NULL, ?)').run(nom).lastInsertRowid);
      } else {
        categoryId = Number(choix.categoryId);
        if (!db.prepare('SELECT 1 FROM category WHERE id = ?').get(categoryId)) throw new CorrespondanceError('Catégorie introuvable.');
      }
      upsert.run(source, code, categoryId, 0);
    }
  })();
  appliquerCorrespondances(db);
  return { categoryId };
}

/** Retire le choix de l'utilisateur : l'association livrée (ou le nom) reprend la main. Sans code : toute la source. */
export function retablirCorrespondance(db: DB, source: string, code?: string): void {
  if (code) db.prepare('DELETE FROM main.correspondance_categorie WHERE source = ? AND code = ?').run(source, code);
  else db.prepare('DELETE FROM main.correspondance_categorie WHERE source = ?').run(source);
  appliquerCorrespondances(db);
}
