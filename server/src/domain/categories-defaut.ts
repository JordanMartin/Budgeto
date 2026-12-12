import type { DB } from '../db.js';

/**
 * Catégories installées d'office dans une base neuve : deux niveaux, calés sur le tronc commun des
 * banques et des agrégateurs. Chacune a une clé stable (`parent.enfant`) : les associations livrées
 * par les importeurs visent ces clés. Tout reste ensuite renommable, fusionnable et supprimable.
 * Icônes : clés du jeu d'icônes de l'interface (web/src/icons.tsx).
 */
export interface CategorieDefaut {
  cle: string;
  nom: string;
  icone: string;
  couleur?: string;
  /** Famille du niveau 1 : dépense (défaut), revenu ou épargne. */
  famille?: 'depense' | 'revenu' | 'epargne';
  enfants?: CategorieDefaut[];
}

const c = (n: number) => `var(--chart-${n})`;
const sous = (parent: string, liste: [string, string, string][]): CategorieDefaut[] =>
  liste.map(([cle, nom, icone]) => ({ cle: `${parent}.${cle}`, nom, icone }));

export const CATEGORIES_DEFAUT: CategorieDefaut[] = [
  { cle: 'logement', nom: 'Logement', icone: 'house', couleur: c(1), enfants: sous('logement', [
    ['loyer', 'Loyer', 'key'],
    ['credit', 'Crédit immobilier', 'landmark'],
    ['charges', 'Charges et copropriété', 'immeuble'],
    ['energie', 'Électricité et gaz', 'zap'],
    ['eau', 'Eau', 'droplets'],
    ['assurance', 'Assurance habitation', 'shield'],
    ['travaux', 'Travaux et entretien', 'hammer'],
    ['services', 'Services à domicile', 'spray'],
  ]) },
  { cle: 'alimentation', nom: 'Alimentation', icone: 'cart', couleur: c(6), enfants: sous('alimentation', [
    ['courses', 'Courses', 'cart'],
    ['commerces', 'Commerces de bouche', 'croissant'],
    ['cantine', 'Cantine et repas au travail', 'soup'],
  ]) },
  { cle: 'transports', nom: 'Transports', icone: 'car', couleur: c(3), enfants: sous('transports', [
    ['carburant', 'Carburant et recharge', 'fuel'],
    ['commun', 'Transports en commun', 'bus'],
    ['train', 'Train', 'train'],
    ['taxi', 'Taxi et VTC', 'taxi'],
    ['peages', 'Péages et stationnement', 'parking'],
    ['entretien', 'Entretien et réparation', 'wrench'],
    ['assurance', 'Assurance véhicule', 'shield'],
    ['location', 'Location et partage', 'key'],
    ['credit', 'Crédit ou location du véhicule', 'landmark'],
  ]) },
  { cle: 'abonnements', nom: 'Abonnements et télécoms', icone: 'wifi', couleur: c(2), enfants: sous('abonnements', [
    ['internet', 'Internet et box', 'wifi'],
    ['mobile', 'Téléphone mobile', 'smartphone'],
    ['streaming', 'Streaming et presse', 'tv'],
    ['logiciels', 'Logiciels et services en ligne', 'cloud'],
  ]) },
  { cle: 'sante', nom: 'Santé', icone: 'health', couleur: c(5), enfants: sous('sante', [
    ['medecins', 'Médecins et spécialistes', 'stethoscope'],
    ['pharmacie', 'Pharmacie', 'pill'],
    ['dentaire-optique', 'Dentaire et optique', 'glasses'],
    ['hopital', 'Hôpital et examens', 'hospital'],
    ['mutuelle', 'Mutuelle', 'shield-plus'],
  ]) },
  { cle: 'shopping', nom: 'Shopping', icone: 'bag', couleur: c(9), enfants: sous('shopping', [
    ['vetements', 'Vêtements et chaussures', 'shirt'],
    ['high-tech', 'High-tech et électroménager', 'laptop'],
    ['maison', 'Maison et déco', 'lamp'],
    ['beaute', 'Beauté et coiffure', 'scissors'],
    ['livres', 'Livres et papeterie', 'book'],
    ['cadeaux', 'Cadeaux', 'gift'],
    ['en-ligne', 'Achats en ligne divers', 'package'],
  ]) },
  { cle: 'loisirs', nom: 'Loisirs et sorties', icone: 'ticket', couleur: c(4), enfants: sous('loisirs', [
    ['restaurants', 'Restaurants', 'utensils'],
    ['bars', 'Bars et cafés', 'coffee'],
    ['livraison', 'Livraison de repas', 'package'],
    ['sorties', 'Sorties et spectacles', 'ticket'],
    ['culture', 'Cinéma et culture', 'film'],
    ['sport', 'Sport', 'dumbbell'],
    ['jeux', 'Jeux et paris', 'dices'],
    ['hobbies', 'Hobbies', 'palette'],
  ]) },
  { cle: 'voyages', nom: 'Voyages', icone: 'plane', couleur: c(10), enfants: sous('voyages', [
    ['hebergement', 'Hébergement', 'bed'],
    ['avion', 'Avion et bateau', 'plane'],
    ['location', 'Location sur place', 'key'],
    ['activites', 'Activités et visites', 'tent'],
  ]) },
  { cle: 'famille', nom: 'Famille', icone: 'baby', couleur: c(7), enfants: sous('famille', [
    ['garde', 'Garde et crèche', 'baby'],
    ['ecole', 'École et études', 'school'],
    ['activites', 'Activités des enfants', 'palette'],
    ['pension', 'Pension alimentaire versée', 'coins'],
    ['animaux', 'Animaux', 'paw'],
  ]) },
  { cle: 'impots', nom: 'Impôts et taxes', icone: 'landmark', couleur: c(8), enfants: sous('impots', [
    ['revenu', 'Impôt sur le revenu', 'landmark'],
    ['fonciere', 'Taxe foncière', 'house'],
    ['habitation', "Taxe d'habitation", 'file'],
    ['amendes', 'Amendes', 'gavel'],
    ['autres', 'Autres impôts et taxes', 'receipt'],
  ]) },
  { cle: 'banque', nom: 'Banque et assurances', icone: 'building', couleur: c(11), enfants: sous('banque', [
    ['frais', 'Frais bancaires', 'building'],
    ['interets', 'Intérêts et agios', 'percent'],
    ['credit', 'Crédit à la consommation', 'card'],
    ['assurances', 'Assurances (vie, prévoyance…)', 'shield'],
    ['especes', 'Espèces', 'banknote'],
  ]) },
  { cle: 'dons', nom: 'Dons et cotisations', icone: 'hand-heart', couleur: c(12), enfants: sous('dons', [
    ['associations', 'Dons et associations', 'hand-heart'],
    ['cotisations', 'Cotisations et syndicats', 'users'],
  ]) },
  { cle: 'pro', nom: 'Activité pro', icone: 'briefcase-pro', couleur: c(13), enfants: sous('pro', [
    ['fournitures', 'Fournitures et matériel', 'printer'],
    ['logiciels', 'Logiciels et outils', 'cloud'],
    ['marketing', 'Marketing et publicité', 'megaphone'],
    ['comptabilite', 'Comptabilité et juridique', 'scale'],
    ['bureaux', 'Bureaux et coworking', 'immeuble'],
    ['deplacements', 'Déplacements pro', 'luggage'],
    ['logistique', 'Logistique et envois', 'truck'],
    ['cotisations', 'Cotisations sociales et taxes pro', 'landmark'],
  ]) },
  { cle: 'revenus', nom: 'Revenus', icone: 'briefcase', couleur: c(14), famille: 'revenu', enfants: sous('revenus', [
    ['salaire', 'Salaire', 'briefcase'],
    ['chiffre-affaires', "Chiffre d'affaires (pro)", 'briefcase-pro'],
    ['primes', 'Primes et intéressement', 'sparkles'],
    ['retraite', 'Retraite', 'sunset'],
    ['allocations', 'Allocations et aides', 'coins'],
    ['chomage', 'Chômage', 'file'],
    ['locatifs', 'Revenus locatifs', 'key'],
    ['pension', 'Pension alimentaire reçue', 'handshake'],
    ['placements', 'Intérêts et dividendes', 'trending'],
    ['autres', 'Autres revenus', 'euro'],
  ]) },
  { cle: 'remboursements', nom: 'Remboursements et ventes', icone: 'undo', couleur: c(15), famille: 'revenu', enfants: sous('remboursements', [
    ['avoirs', 'Avoirs et retours', 'undo'],
    ['notes-de-frais', 'Notes de frais', 'receipt'],
    ['ventes', "Ventes d'occasion", 'store'],
  ]) },
  { cle: 'epargne', nom: 'Épargne', icone: 'coins', couleur: c(4), famille: 'epargne', enfants: sous('epargne', [
    ['livrets', 'Livrets', 'landmark'],
    ['placements', 'Placements', 'trending'],
  ]) },
];

/**
 * Jeu « Professionnel » : pour un espace qui suit l'activité d'une entreprise ou d'un indépendant.
 * Ses clés ne recoupent pas celles du jeu « Personnel » : les associations des importeurs listent
 * une clé par jeu, et la première présente dans l'espace l'emporte.
 */
export const CATEGORIES_PRO: CategorieDefaut[] = [
  { cle: 'ca', nom: "Chiffre d'affaires", icone: 'briefcase-pro', couleur: c(14), famille: 'revenu', enfants: sous('ca', [
    ['ventes', 'Ventes et prestations', 'store'],
    ['autres', 'Autres produits', 'euro'],
    ['remboursements', 'Remboursements reçus', 'undo'],
    ['subventions', 'Subventions et aides', 'coins'],
  ]) },
  { cle: 'achats', nom: 'Achats', icone: 'cart', couleur: c(6), enfants: sous('achats', [
    ['marchandises', 'Marchandises et matières', 'package'],
    ['materiel', 'Matériel et équipement', 'hammer'],
    ['informatique', 'Informatique et électronique', 'laptop'],
    ['fournitures', 'Fournitures de bureau', 'printer'],
  ]) },
  { cle: 'services', nom: 'Services extérieurs', icone: 'handshake', couleur: c(1), enfants: sous('services', [
    ['sous-traitance', 'Sous-traitance et prestataires', 'users'],
    ['comptabilite', 'Comptabilité et juridique', 'scale'],
    ['logistique', 'Logistique et livraison', 'truck'],
  ]) },
  { cle: 'logiciels', nom: 'Logiciels et abonnements', icone: 'cloud', couleur: c(2), enfants: sous('logiciels', [
    ['en-ligne', 'Services en ligne', 'cloud'],
    ['abonnements', 'Abonnements', 'repeat'],
    ['telecoms', 'Téléphone et internet', 'smartphone'],
  ]) },
  { cle: 'locaux', nom: 'Locaux', icone: 'immeuble', couleur: c(3), enfants: sous('locaux', [
    ['loyer', 'Loyer et bureaux', 'key'],
    ['energie', 'Énergie et eau', 'zap'],
    ['entretien', 'Entretien', 'spray'],
  ]) },
  { cle: 'deplacements', nom: 'Déplacements et repas', icone: 'luggage', couleur: c(10), enfants: sous('deplacements', [
    ['transport', 'Transport', 'train'],
    ['carburant', 'Carburant', 'fuel'],
    ['hebergement', 'Hébergement', 'bed'],
    ['restaurants', 'Restaurants', 'utensils'],
    ['alimentation', 'Alimentation', 'cart'],
    ['peages', 'Péages et stationnement', 'parking'],
  ]) },
  { cle: 'marketing', nom: 'Marketing et communication', icone: 'megaphone', couleur: c(4), enfants: sous('marketing', [
    ['publicite', 'Publicité', 'megaphone'],
    ['evenements', 'Événements et cadeaux clients', 'gift'],
  ]) },
  { cle: 'personnel', nom: 'Personnel', icone: 'users', couleur: c(5), enfants: sous('personnel', [
    ['salaires', 'Salaires', 'briefcase'],
    ['dirigeant', 'Rémunération du dirigeant', 'briefcase-pro'],
    ['avantages', 'Titres-restaurant et avantages', 'soup'],
    ['notes-de-frais', 'Notes de frais', 'receipt'],
  ]) },
  { cle: 'fiscal', nom: 'Impôts, taxes et cotisations', icone: 'landmark', couleur: c(8), enfants: sous('fiscal', [
    ['tva', 'TVA', 'percent'],
    ['cotisations', 'URSSAF et cotisations sociales', 'shield'],
    ['benefices', 'Impôt sur les bénéfices', 'landmark'],
    ['locales', 'CFE et taxes locales', 'building'],
  ]) },
  { cle: 'finance', nom: 'Banque et assurances', icone: 'building', couleur: c(11), enfants: sous('finance', [
    ['frais', 'Frais bancaires', 'building'],
    ['assurances', 'Assurances', 'shield'],
    ['emprunts', 'Emprunts', 'landmark'],
    ['especes', "Retraits d'espèces", 'banknote'],
  ]) },
  { cle: 'autres', nom: 'Autres dépenses', icone: 'tag', couleur: c(12) },
  { cle: 'tresorerie', nom: 'Épargne et placements', icone: 'coins', couleur: c(4), famille: 'epargne' },
];

export type JeuCategories = 'personnel' | 'pro';
export const JEUX: Record<JeuCategories, CategorieDefaut[]> = { personnel: CATEGORIES_DEFAUT, pro: CATEGORIES_PRO };
export const jeuValide = (v: unknown): JeuCategories => (v === 'pro' ? 'pro' : 'personnel');

/** Toutes les clés livrées (catégories et sous-catégories). */
export const CLES_DEFAUT = new Set([...CATEGORIES_DEFAUT, ...CATEGORIES_PRO].flatMap((p) => [p.cle, ...(p.enfants ?? []).map((e) => e.cle)]));

/** Installe un jeu de catégories dans l'espace courant (à sa création). Renvoie le nombre de catégories créées. */
export function installerCategoriesParDefaut(db: DB, jeu: JeuCategories = 'personnel'): number {
  return db.transaction(() => creerCategories(db, JEUX[jeu]))();
}

/** Crée l'arborescence donnée (sans vérifier l'existant) et enregistre les clés. */
export function creerCategories(db: DB, arbre: CategorieDefaut[]): number {
  const ins = db.prepare('INSERT INTO main.category (parent_id, nom, famille, couleur, icone, ordre) VALUES (?, ?, ?, ?, ?, ?)');
  const cle = db.prepare('INSERT OR REPLACE INTO main.category_cle (cle, category_id) VALUES (?, ?)');
  let n = 0;
  arbre.forEach((p, i) => {
    const famille = p.famille ?? 'depense';
    const pid = Number(ins.run(null, p.nom, famille, p.couleur ?? null, p.icone, i + 1).lastInsertRowid);
    cle.run(p.cle, pid);
    n++;
    (p.enfants ?? []).forEach((e, j) => {
      cle.run(e.cle, Number(ins.run(pid, e.nom, famille, e.couleur ?? null, e.icone, j + 1).lastInsertRowid));
      n++;
    });
  });
  return n;
}
