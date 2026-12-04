import type { DB } from '../db.js';
import { createRule } from './rules.js';

/**
 * Règles de base : commerçants et organismes courants (France), livrés avec l'application comme des
 * règles de catégorisation ordinaires (origine « base »). Elles servent quand la banque ne transmet pas
 * de catégorie. L'utilisateur les voit, les modifie, les désactive ou les supprime comme ses règles ;
 * leur priorité est basse, si bien que toute règle de l'utilisateur passe avant.
 *
 * Chaque entrée : nom (celui de la règle), clé de catégorie par défaut, variantes du libellé cherchées
 * comme mots entiers (« | » sépare les variantes). Les variantes évitent les mots qui sont aussi des
 * prénoms ou des noms (virements entre particuliers).
 */
export const REGLES_BASE: [string, string, string][] = [
  // En tête (à priorité égale, la plus ancienne l'emporte) : les frais d'un prélèvement rejeté citent le créancier.
  ['Frais bancaires', 'banque.frais', 'FRAIS BANCAIRES | FRAIS PRLV IMP | FRAIS REJET | COMMISSION | COTISATION CARTE | COTISATION OFFRE | TENUE DE COMPTE | AGIOS'],
  ['Retrait d’espèces', 'banque.especes', 'RETRAIT DAB | RET DAB | RETRAIT GAB | RETRAIT ESPECES'],
  ['TotalEnergies électricité', 'logement.energie', 'TOTALENERGIES ELECTRICITE | TOTAL ENERGIES ELECTRICITE | TOTALENERGIES ELEC'],
  // Alimentation
  ['Carrefour', 'alimentation.courses', 'CARREFOUR'],
  ['E.Leclerc', 'alimentation.courses', 'LECLERC | E.LECLERC'],
  ['Auchan', 'alimentation.courses', 'AUCHAN | AUCHAN.FR'],
  ['Intermarché', 'alimentation.courses', 'INTERMARCHE'],
  ['Super U', 'alimentation.courses', 'SUPER U | HYPER U | U EXPRESS | MAGASINS U | SYSTEME U'],
  ['Lidl', 'alimentation.courses', 'LIDL'],
  ['Aldi', 'alimentation.courses', 'ALDI'],
  ['Casino', 'alimentation.courses', 'GEANT CASINO | CASINO SHOP | PETIT CASINO | SUPERCASINO'],
  ['Monoprix', 'alimentation.courses', 'MONOPRIX | MONOP'],
  ['Franprix', 'alimentation.courses', 'FRANPRIX'],
  ['Picard', 'alimentation.courses', 'PICARD'],
  ['Grand Frais', 'alimentation.courses', 'GRAND FRAIS'],
  ['Biocoop', 'alimentation.courses', 'BIOCOOP'],
  ['Naturalia', 'alimentation.courses', 'NATURALIA'],
  ['Netto', 'alimentation.courses', 'NETTO'],
  ['Spar', 'alimentation.courses', 'SPAR'],
  ['Vival', 'alimentation.courses', 'VIVAL'],
  ['La Vie Claire', 'alimentation.courses', 'LA VIE CLAIRE'],
  ['Marie Blachère', 'alimentation.commerces', 'MARIE BLACHERE'],
  ['Boulangerie', 'alimentation.commerces', 'BOULANGERIE | PATISSERIE | FOURNIL'],
  ['Boucherie, primeur', 'alimentation.commerces', 'BOUCHERIE | CHARCUTERIE | TRAITEUR | FROMAGERIE | PRIMEUR | POISSONNERIE'],
  // Livraison, restaurants, bars
  ['Uber Eats', 'loisirs.livraison', 'UBER EATS | UBEREATS'],
  ['Deliveroo', 'loisirs.livraison', 'DELIVEROO'],
  ['Just Eat', 'loisirs.livraison', 'JUST EAT | JUSTEAT'],
  ["McDonald's", 'loisirs.restaurants', "MCDONALD'S | MCDONALDS | MC DONALDS | MC DONALD'S | MCDO"],
  ['Burger King', 'loisirs.restaurants', 'BURGER KING'],
  ['KFC', 'loisirs.restaurants', 'KFC'],
  ['Subway', 'loisirs.restaurants', 'SUBWAY'],
  ['Starbucks', 'loisirs.bars', 'STARBUCKS'],
  ['Restaurant', 'loisirs.restaurants', 'RESTAURANT | BRASSERIE | PIZZERIA | SUSHI | KEBAB | BISTROT | BISTRO | CREPERIE'],
  ['Bar, café', 'loisirs.bars', 'BAR | CAFE | PUB | TABAC'],
  // Transports
  ['TotalEnergies', 'transports.carburant', 'TOTALENERGIES | TOTAL ENERGIES | TOTAL ACCESS | RELAIS TOTAL'],
  ['Esso', 'transports.carburant', 'ESSO'],
  ['BP', 'transports.carburant', 'BP'],
  ['Shell', 'transports.carburant', 'SHELL'],
  ['Avia', 'transports.carburant', 'AVIA'],
  ['Station-service', 'transports.carburant', 'STATION SERVICE | CARBURANT'],
  ['Recharge électrique', 'transports.carburant', 'IONITY | TESLA SUPERCHARGER | ELECTRA | IZIVIA | FRESHMILE | CHARGEMAP'],
  ['SNCF', 'transports.train', 'SNCF | OUI.SNCF | SNCF CONNECT | TGV | OUIGO | TRAINLINE | EUROSTAR'],
  ['RATP', 'transports.commun', 'RATP'],
  ['Transports en commun', 'transports.commun', 'NAVIGO | TRANSDEV | KEOLIS | TCL | TISSEO | ILEVIA | VELIB'],
  ['Uber', 'transports.taxi', 'UBER'],
  ['Bolt', 'transports.taxi', 'BOLT'],
  ['G7', 'transports.taxi', 'G7'],
  ['Taxi', 'transports.taxi', 'TAXI'],
  ['Péage', 'transports.peages', 'VINCI AUTOROUTES | SANEF | APRR | COFIROUTE | ATMB | AUTOROUTE | AUTOROUTES | PEAGE | BIP&GO | ULYS'],
  ['Stationnement', 'transports.peages', 'PARKING | INDIGO | EFFIA | SAEMES | ONEPARK | ZENPARK | PAYBYPHONE | FLOWBIRD | EASYPARK | STATIONNEMENT'],
  ['Norauto', 'transports.entretien', 'NORAUTO'],
  ['Feu Vert', 'transports.entretien', 'FEU VERT'],
  ['Midas', 'transports.entretien', 'MIDAS'],
  ['Speedy', 'transports.entretien', 'SPEEDY'],
  ['Contrôle technique', 'transports.entretien', 'CONTROLE TECHNIQUE | DEKRA | AUTOSUR | SECURITEST'],
  ['Location de voiture', 'transports.location', 'HERTZ | EUROPCAR | SIXT | RENT A CAR | GETAROUND | FREE2MOVE'],
  // Voyages
  ['Air France', 'voyages.avion', 'AIR FRANCE'],
  ['easyJet', 'voyages.avion', 'EASYJET'],
  ['Ryanair', 'voyages.avion', 'RYANAIR'],
  ['Transavia', 'voyages.avion', 'TRANSAVIA'],
  ['Vueling', 'voyages.avion', 'VUELING'],
  ['Volotea', 'voyages.avion', 'VOLOTEA'],
  ['Booking.com', 'voyages.hebergement', 'BOOKING.COM | BOOKING'],
  ['Airbnb', 'voyages.hebergement', 'AIRBNB'],
  ['Abritel', 'voyages.hebergement', 'ABRITEL | VRBO | GITES DE FRANCE'],
  ['Hôtel', 'voyages.hebergement', 'HOTEL | IBIS | NOVOTEL | MERCURE | CAMPANILE | KYRIAD | ACCOR | HILTON | MARRIOTT | CAMPING'],
  // Abonnements et télécoms
  ['Sosh', 'abonnements.mobile', 'SOSH'],
  ['RED by SFR', 'abonnements.mobile', 'RED BY SFR'],
  ['Free Mobile', 'abonnements.mobile', 'FREE MOBILE'],
  ['Free', 'abonnements.internet', 'FREE TELECOM | FREEBOX | FREE PRO'],
  ['Orange', 'abonnements.internet', 'ORANGE'],
  ['SFR', 'abonnements.internet', 'SFR'],
  ['Bouygues Telecom', 'abonnements.internet', 'BOUYGUES TELECOM | BOUYGUES TEL'],
  ['Netflix', 'abonnements.streaming', 'NETFLIX | NETFLIX.COM'],
  ['Spotify', 'abonnements.streaming', 'SPOTIFY | SPOTIFYFR | SPOTIFY.COM'],
  ['Deezer', 'abonnements.streaming', 'DEEZER'],
  ['Disney+', 'abonnements.streaming', 'DISNEY | DISNEYPLUS | DISNEY PLUS'],
  ['Canal+', 'abonnements.streaming', 'CANAL | CANALPLUS | CANAL+'],
  ['Prime Video', 'abonnements.streaming', 'PRIME VIDEO | AMAZON PRIME | AMZN PRIME | PRIMEVIDEO'],
  ['YouTube', 'abonnements.streaming', 'YOUTUBE'],
  ['Presse', 'abonnements.streaming', 'LE MONDE | LE FIGARO | LIBERATION | MEDIAPART | CAFEYN'],
  ['Apple', 'abonnements.logiciels', 'APPLE.COM | APPLE.COM/BILL | ITUNES | APPLE SERVICES'],
  ['Google', 'abonnements.logiciels', 'GOOGLE | GSUITE'],
  ['Microsoft', 'abonnements.logiciels', 'MICROSOFT | MSFT'],
  ['OpenAI', 'abonnements.logiciels', 'OPENAI | CHATGPT'],
  ['Anthropic', 'abonnements.logiciels', 'ANTHROPIC | CLAUDE.AI'],
  ['Dropbox', 'abonnements.logiciels', 'DROPBOX'],
  ['Adobe', 'abonnements.logiciels', 'ADOBE'],
  ['OVHcloud', 'abonnements.logiciels', 'OVH | OVHCLOUD'],
  // Logement
  ['EDF', 'logement.energie', 'EDF'],
  ['Engie', 'logement.energie', 'ENGIE'],
  ['Fournisseur d’énergie', 'logement.energie', 'EKWATEUR | MINT ENERGIE | OCTOPUS ENERGY | PLANETE OUI | ENERCOOP | ENI GAS | GAZ DE BORDEAUX | OHM ENERGIE | VATTENFALL | ALPIQ | ILEK'],
  ['Eau', 'logement.eau', 'VEOLIA | SUEZ | SAUR | EAU DE PARIS | REGIE DES EAUX'],
  ['Leroy Merlin', 'logement.travaux', 'LEROY MERLIN'],
  ['Castorama', 'logement.travaux', 'CASTORAMA'],
  ['Brico Dépôt', 'logement.travaux', 'BRICO DEPOT | BRICODEPOT'],
  ['Bricomarché', 'logement.travaux', 'BRICOMARCHE'],
  ['Mr.Bricolage', 'logement.travaux', 'MR BRICOLAGE | MR.BRICOLAGE'],
  ['Bricolage', 'logement.travaux', 'BRICO | BRICOLAGE'],
  ['Jardinerie', 'logement.travaux', 'TRUFFAUT | JARDILAND | BOTANIC | GAMM VERT'],
  // Shopping
  ['Amazon', 'shopping.en-ligne', 'AMAZON | AMZN | AMZN MKTP | AMAZON PAYMENTS'],
  ['Cdiscount', 'shopping.en-ligne', 'CDISCOUNT'],
  ['AliExpress', 'shopping.en-ligne', 'ALIEXPRESS | ALIEXPRESS.COM'],
  ['Temu', 'shopping.en-ligne', 'TEMU | TEMU.COM'],
  ['Leboncoin', 'shopping.en-ligne', 'LEBONCOIN'],
  ['eBay', 'shopping.en-ligne', 'EBAY'],
  ['Vinted', 'shopping.vetements', 'VINTED'],
  ['Shein', 'shopping.vetements', 'SHEIN'],
  ['Fnac', 'shopping.high-tech', 'FNAC'],
  ['Darty', 'shopping.high-tech', 'DARTY'],
  ['Boulanger', 'shopping.high-tech', 'BOULANGER'],
  ['Ikea', 'shopping.maison', 'IKEA'],
  ['Maisons du Monde', 'shopping.maison', 'MAISONS DU MONDE'],
  ['Gifi', 'shopping.maison', 'GIFI'],
  ['Foir’Fouille', 'shopping.maison', 'FOIRFOUILLE | FOIR FOUILLE'],
  ['Conforama', 'shopping.maison', 'CONFORAMA'],
  ['Zara', 'shopping.vetements', 'ZARA'],
  ['H&M', 'shopping.vetements', 'H&M | H & M | HENNES'],
  ['Uniqlo', 'shopping.vetements', 'UNIQLO'],
  ['Kiabi', 'shopping.vetements', 'KIABI'],
  ['Primark', 'shopping.vetements', 'PRIMARK'],
  ['Zalando', 'shopping.vetements', 'ZALANDO'],
  ['Galeries Lafayette', 'shopping.vetements', 'GALERIES LAFAYETTE'],
  ['Sephora', 'shopping.beaute', 'SEPHORA'],
  ['Nocibé', 'shopping.beaute', 'NOCIBE'],
  ['Yves Rocher', 'shopping.beaute', 'YVES ROCHER'],
  ['Coiffeur', 'shopping.beaute', 'COIFFURE | COIFFEUR | BARBIER'],
  ['Cultura', 'shopping.livres', 'CULTURA'],
  ['Librairie', 'shopping.livres', 'LIBRAIRIE | RELAY FRANCE | FURET DU NORD | GIBERT'],
  ['Fleuriste', 'shopping.cadeaux', 'FLEURISTE | INTERFLORA | AQUARELLE'],
  // Sport et loisirs
  ['Decathlon', 'loisirs.sport', 'DECATHLON'],
  ['Intersport', 'loisirs.sport', 'INTERSPORT'],
  ['Go Sport', 'loisirs.sport', 'GO SPORT'],
  ['Alltricks', 'loisirs.sport', 'ALLTRICKS'],
  ['Piscine, patinoire', 'loisirs.sport', 'PISCINE | PATINOIRE'],
  ['Salle de sport', 'loisirs.sport', 'BASIC FIT | BASIC-FIT | FITNESS PARK | KEEP COOL | NEONESS | ORANGE BLEUE'],
  ['Cinéma', 'loisirs.culture', 'CINEMA | UGC | PATHE | GAUMONT | MK2 | CGR | KINEPOLIS | MEGARAMA'],
  ['Billetterie', 'loisirs.sorties', 'TICKETMASTER | SEE TICKETS | DIGITICK | BILLETREDUC | WEEZEVENT | SHOTGUN | EVENTBRITE'],
  ['Jeux d’argent', 'loisirs.jeux', 'FDJ | FRANCAISE DES JEUX | PMU | BETCLIC | WINAMAX | UNIBET'],
  ['Jeux vidéo', 'loisirs.jeux', 'STEAM | STEAMGAMES | PLAYSTATION | NINTENDO | EPIC GAMES | MICROMANIA | XBOX'],
  // Santé
  ['Pharmacie', 'sante.pharmacie', 'PHARMACIE | PHARMA | PARAPHARMACIE'],
  ['Doctolib', 'sante.medecins', 'DOCTOLIB'],
  ['Médecin', 'sante.medecins', 'DOCTEUR | MEDECIN | CABINET MEDICAL | KINESITHERAPEUTE | KINE | OSTEOPATHE | ORTHOPHONISTE | PSYCHOLOGUE | SAGE FEMME'],
  ['Dentiste', 'sante.dentaire-optique', 'DENTISTE | DENTAIRE | ORTHODONTISTE'],
  ['Opticien', 'sante.dentaire-optique', 'OPTICIEN | OPTIQUE | AFFLELOU | KRYS | LISSAC | GENERALE D OPTIQUE | GRAND OPTICAL'],
  ['Laboratoire', 'sante.hopital', 'LABORATOIRE | BIOGROUP | CERBALLIANCE | SYNLAB | EUROFINS | RADIOLOGIE | IMAGERIE'],
  ['Hôpital', 'sante.hopital', 'HOPITAL | CLINIQUE | CHU'],
  ['Assurance maladie', 'sante.mutuelle', 'CPAM | ASSURANCE MALADIE | AMELI'],
  ['Mutuelle', 'sante.mutuelle', 'MUTUELLE | HARMONIE MUTUELLE | MGEN | MALAKOFF | AG2R | SWISS LIFE | APICIL | MAAF SANTE | MACIF SANTE | AXA SANTE | MAIF SANTE | MATMUT SANTE'],
  // Famille
  ['Vétérinaire, animalerie', 'famille.animaux', 'VETERINAIRE | ANIMALIS | MAXI ZOO | ZOOPLUS'],
  ['École', 'famille.ecole', 'CANTINE | PERISCOLAIRE | ECOLE | COLLEGE | LYCEE | UNIVERSITE | CROUS'],
  ['Garde d’enfants', 'famille.garde', 'CRECHE | MICRO CRECHE | PAJEMPLOI | CESU'],
  // Impôts
  ['Impôts', 'impots', 'DGFIP | DIRECTION GENERALE DES FINANCES | IMPOT | IMPOTS | TRESOR PUBLIC | FINANCES PUBLIQUES'],
  ['Amende', 'impots.amendes', 'ANTAI | AMENDE | AMENDES'],
  // Banque et assurances
  ['Assurance', 'banque.assurances', 'MAIF | MACIF | MAAF | MATMUT | GMF | AXA | ALLIANZ | GROUPAMA | MMA | GENERALI | BPCE ASSURANCES | ASSURANCES MUTUELLES'],
  // Revenus
  ['CAF', 'revenus.allocations', 'CAF | ALLOCATIONS FAMILIALES | CNAF'],
  ['France Travail', 'revenus.chomage', 'FRANCE TRAVAIL | POLE EMPLOI'],
  ['Retraite', 'revenus.retraite', 'CARSAT | CNAV | AGIRC | ARRCO'],
  ['Salaire', 'revenus.salaire', 'SALAIRE | PAIE | REMUNERATION'],
  // Dons, pro
  ['Dons', 'dons.associations', 'CROIX ROUGE | RESTOS DU COEUR | SECOURS POPULAIRE | UNICEF | MEDECINS SANS FRONTIERES | HELLOASSO'],
  ['URSSAF', 'pro.cotisations', 'URSSAF'],
  ['Envois', 'pro.logistique', 'LA POSTE | COLISSIMO | CHRONOPOST | MONDIAL RELAY'],
];

/** Priorité des règles de base : sous celle des règles créées par l'utilisateur (0 par défaut). */
export const PRIORITE_BASE = -10;

/**
 * Installe les règles de base une seule fois (réglage `regles_base_installees`), dès que les catégories
 * par défaut existent (leurs clés). Une règle dont la catégorie a disparu n'est pas créée. Renvoie le
 * nombre de règles créées ; categorize() est à appeler ensuite.
 */
export function installerReglesDeBase(db: DB): number {
  if (db.prepare("SELECT 1 FROM setting WHERE key = 'regles_base_installees'").get()) return 0;
  const cles = new Map((db.prepare('SELECT cle, category_id FROM category_cle').all() as { cle: string; category_id: number }[]).map((r) => [r.cle, r.category_id]));
  if (!cles.size) return 0;
  let n = 0;
  db.transaction(() => {
    for (const [nom, cle, valeur] of REGLES_BASE) {
      const categoryId = cles.get(cle) ?? cles.get(cle.split('.')[0]);
      if (categoryId == null) continue;
      createRule(db, { nom, priorite: PRIORITE_BASE, origine: 'base', conditions: { libelle: { op: 'mot', valeur } }, actions: { categoryId } });
      n++;
    }
    db.prepare("INSERT INTO setting (key, value) VALUES ('regles_base_installees', datetime('now'))").run();
  })();
  return n;
}

/** Remet les règles de base absentes (supprimées), sans toucher à celles qui restent, même modifiées. */
export function reinstallerReglesDeBase(db: DB): number {
  const presentes = new Set(db.prepare("SELECT nom FROM rule WHERE origine = 'base'").pluck().all() as string[]);
  const cles = new Map((db.prepare('SELECT cle, category_id FROM category_cle').all() as { cle: string; category_id: number }[]).map((r) => [r.cle, r.category_id]));
  let n = 0;
  db.transaction(() => {
    for (const [nom, cle, valeur] of REGLES_BASE) {
      if (presentes.has(nom)) continue;
      const categoryId = cles.get(cle) ?? cles.get(cle.split('.')[0]);
      if (categoryId == null) continue;
      createRule(db, { nom, priorite: PRIORITE_BASE, origine: 'base', conditions: { libelle: { op: 'mot', valeur } }, actions: { categoryId } });
      n++;
    }
  })();
  return n;
}
