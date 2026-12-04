/**
 * Codes catégorie de commerçant (MCC, ISO 18245) des paiements par carte, transmis par certaines banques
 * (via Enable Banking notamment) : association par défaut vers une catégorie par défaut (clé).
 * Plages de codes [début, fin] ; la première qui contient le code l'emporte.
 */
const PLAGES: [number, number, string][] = [
  [3000, 3299, 'voyages.avion'], // compagnies aériennes
  [3351, 3500, 'transports.location'], // loueurs de voitures
  [3501, 3999, 'voyages.hebergement'], // hôtels
  [742, 742, 'famille.animaux'], // vétérinaires
  [4011, 4011, 'transports.train'],
  [4111, 4111, 'transports.commun'],
  [4112, 4112, 'transports.train'],
  [4121, 4121, 'transports.taxi'],
  [4131, 4131, 'transports.commun'],
  [4214, 4215, 'pro.logistique'], // transport de marchandises, coursiers
  [4411, 4411, 'voyages.activites'], // croisières
  [4511, 4511, 'voyages.avion'],
  [4582, 4582, 'voyages.avion'],
  [4722, 4722, 'voyages.activites'], // agences de voyage
  [4784, 4784, 'transports.peages'],
  [4789, 4789, 'transports.commun'],
  [4812, 4812, 'abonnements.mobile'],
  [4814, 4814, 'abonnements.mobile'],
  [4816, 4816, 'abonnements.internet'],
  [4899, 4899, 'abonnements.streaming'],
  [4900, 4900, 'logement.energie'],
  [5045, 5045, 'shopping.high-tech'],
  [5111, 5111, 'pro.fournitures'],
  [5200, 5200, 'logement.travaux'],
  [5211, 5251, 'logement.travaux'],
  [5261, 5261, 'logement.travaux'],
  [5300, 5300, 'alimentation.courses'], // clubs d'entrepôt
  [5309, 5311, 'shopping.en-ligne'], // grands magasins, duty free
  [5331, 5331, 'shopping.en-ligne'],
  [5411, 5412, 'alimentation.courses'],
  [5422, 5499, 'alimentation.commerces'], // boucheries, boulangeries, primeurs…
  [5511, 5521, 'transports.entretien'],
  [5531, 5533, 'transports.entretien'],
  [5541, 5542, 'transports.carburant'],
  [5552, 5552, 'transports.carburant'], // recharge électrique
  [5561, 5599, 'transports.entretien'],
  [5611, 5699, 'shopping.vetements'],
  [5712, 5719, 'shopping.maison'],
  [5722, 5722, 'shopping.high-tech'],
  [5732, 5735, 'shopping.high-tech'],
  [5811, 5811, 'loisirs.restaurants'], // traiteurs
  [5812, 5812, 'loisirs.restaurants'],
  [5813, 5813, 'loisirs.bars'],
  [5814, 5814, 'loisirs.restaurants'], // restauration rapide
  [5815, 5817, 'abonnements.streaming'], // biens numériques (médias, jeux, applis)
  [5818, 5818, 'abonnements.logiciels'],
  [5912, 5912, 'sante.pharmacie'],
  [5940, 5941, 'loisirs.sport'],
  [5942, 5943, 'shopping.livres'],
  [5944, 5944, 'shopping.cadeaux'], // bijouteries
  [5945, 5945, 'shopping.cadeaux'], // jouets
  [5946, 5946, 'shopping.high-tech'],
  [5947, 5947, 'shopping.cadeaux'],
  [5948, 5949, 'shopping.vetements'],
  [5964, 5969, 'shopping.en-ligne'], // vente à distance
  [5970, 5971, 'loisirs.hobbies'],
  [5976, 5976, 'sante.medecins'],
  [5977, 5977, 'shopping.beaute'],
  [5992, 5992, 'shopping.cadeaux'], // fleuristes
  [5993, 5993, 'impots.autres'], // tabac
  [5994, 5994, 'shopping.livres'], // presse
  [5995, 5995, 'famille.animaux'],
  [5999, 5999, 'shopping.en-ligne'],
  [6010, 6011, 'banque.especes'],
  [6300, 6300, 'banque.assurances'],
  [7011, 7011, 'voyages.hebergement'],
  [7012, 7012, 'voyages.hebergement'],
  [7032, 7033, 'voyages.hebergement'], // campings
  [7210, 7211, 'logement.services'], // pressing
  [7230, 7230, 'shopping.beaute'],
  [7298, 7298, 'shopping.beaute'],
  [7311, 7311, 'pro.marketing'],
  [7333, 7399, 'pro.fournitures'], // services aux entreprises
  [7512, 7519, 'transports.location'],
  [7523, 7523, 'transports.peages'],
  [7531, 7549, 'transports.entretien'],
  [7832, 7841, 'loisirs.culture'],
  [7922, 7922, 'loisirs.sorties'],
  [7929, 7929, 'loisirs.sorties'],
  [7941, 7941, 'loisirs.sport'],
  [7991, 7991, 'voyages.activites'],
  [7992, 7992, 'loisirs.sport'],
  [7993, 7994, 'loisirs.jeux'],
  [7995, 7995, 'loisirs.jeux'],
  [7996, 7996, 'loisirs.sorties'],
  [7997, 7997, 'loisirs.sport'],
  [7998, 7999, 'loisirs.sorties'],
  [8011, 8011, 'sante.medecins'],
  [8021, 8021, 'sante.dentaire-optique'],
  [8031, 8042, 'sante.medecins'],
  [8043, 8043, 'sante.dentaire-optique'],
  [8049, 8050, 'sante.medecins'],
  [8062, 8062, 'sante.hopital'],
  [8071, 8071, 'sante.hopital'],
  [8099, 8099, 'sante.medecins'],
  [8111, 8111, 'pro.comptabilite'],
  [8211, 8299, 'famille.ecole'],
  [8351, 8351, 'famille.garde'],
  [8398, 8398, 'dons.associations'],
  [8641, 8641, 'dons.cotisations'],
  [8651, 8651, 'dons.associations'],
  [8661, 8661, 'dons.associations'],
  [8699, 8699, 'dons.cotisations'],
  [8931, 8931, 'pro.comptabilite'],
  [9211, 9211, 'impots.amendes'],
  [9222, 9222, 'impots.amendes'],
  [9311, 9311, 'impots.revenu'],
  [9399, 9399, 'impots.autres'],
  [9402, 9402, 'pro.logistique'], // La Poste
];

/** Clé de la catégorie par défaut d'un code MCC, ou null. */
export function mccDefaut(code: string): string | null {
  const n = Number(code);
  if (!Number.isInteger(n)) return null;
  return PLAGES.find(([a, b]) => n >= a && n <= b)?.[2] ?? null;
}
