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
  { cle: 'revenus', nom: 'Revenus', icone: 'briefcase', couleur: c(14), enfants: sous('revenus', [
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
  { cle: 'remboursements', nom: 'Remboursements et ventes', icone: 'undo', couleur: c(15), enfants: sous('remboursements', [
    ['avoirs', 'Avoirs et retours', 'undo'],
    ['notes-de-frais', 'Notes de frais', 'receipt'],
    ['ventes', "Ventes d'occasion", 'store'],
  ]) },
];

/** Toutes les clés livrées (catégories et sous-catégories). */
export const CLES_DEFAUT = new Set(CATEGORIES_DEFAUT.flatMap((p) => [p.cle, ...(p.enfants ?? []).map((e) => e.cle)]));

const INSTALLEES = 'categories_defaut_installees';

/**
 * Installe les catégories par défaut dans une base neuve (ni catégorie, ni opération), une seule fois :
 * une base dont on a ensuite tout supprimé ne les retrouve pas. Renvoie le nombre de catégories créées.
 */
export function installerCategoriesParDefaut(db: DB): number {
  if (db.prepare('SELECT 1 FROM setting WHERE key = ?').get(INSTALLEES)) return 0;
  const vide = !db.prepare('SELECT 1 FROM category LIMIT 1').get() && !db.prepare('SELECT 1 FROM "transaction" LIMIT 1').get();
  let n = 0;
  db.transaction(() => {
    if (vide) n = creerCategories(db, CATEGORIES_DEFAUT);
    db.prepare('INSERT INTO main.setting (key, value) VALUES (?, ?)').run(INSTALLEES, vide ? '1' : '0');
  })();
  return n;
}

/** Crée l'arborescence donnée (sans vérifier l'existant) et enregistre les clés. */
export function creerCategories(db: DB, arbre: CategorieDefaut[]): number {
  const ins = db.prepare('INSERT INTO main.category (parent_id, nom, couleur, icone) VALUES (?, ?, ?, ?)');
  const cle = db.prepare('INSERT OR REPLACE INTO main.category_cle (cle, category_id) VALUES (?, ?)');
  let n = 0;
  for (const p of arbre) {
    const pid = Number(ins.run(null, p.nom, p.couleur ?? null, p.icone).lastInsertRowid);
    cle.run(p.cle, pid);
    n++;
    for (const e of p.enfants ?? []) {
      cle.run(e.cle, Number(ins.run(pid, e.nom, e.couleur ?? null, e.icone).lastInsertRowid));
      n++;
    }
  }
  return n;
}
