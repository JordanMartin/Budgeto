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
  ['Mutuelle', 'sante.mutuelle', 'MUTUELLE | HARMONIE MUTUELLE | MGEN | MALAKOFF | AG2R | SWISS LIFE | APICIL | MAAF SANTE | MACIF SANTE | AXA SANTE | MAIF SANTE | MATMUT SANTE | SIACI SAINT HONORE'],
  // Famille
  ['Vétérinaire, animalerie', 'famille.animaux', 'VETERINAIRE | ANIMALIS | MAXI ZOO | ZOOPLUS'],
  ['École', 'famille.ecole', 'CANTINE | PERISCOLAIRE | ECOLE | COLLEGE | LYCEE | UNIVERSITE | CROUS'],
  ['Garde d’enfants', 'famille.garde', 'CRECHE | MICRO CRECHE | PAJEMPLOI | CESU'],
  // Impôts
  ['Impôts', 'impots', 'DGFIP | DIRECTION GENERALE DES FINANCES | DIRECTION GENERALE DES FINANCE | IMPOT | IMPOTS | TRESOR PUBLIC | FINANCES PUBLIQUES'],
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
  // ---- Liste étendue (décembre 2026) ----
  // Alimentation
  ['Leader Price', 'alimentation.courses', 'LEADER PRICE'],
  ['Colruyt', 'alimentation.courses', 'COLRUYT'],
  ['Proxi, Utile, 8 à Huit', 'alimentation.courses', 'PROXI | UTILE | 8 A HUIT | HUIT A 8'],
  ['Carrefour City, Market', 'alimentation.courses', 'CARREFOUR CITY | CARREFOUR MARKET | CARREFOUR CONTACT | CARREFOUR EXPRESS'],
  ['G20, Diagonal', 'alimentation.courses', 'G20 | DIAGONAL'],
  ['Bio c’ Bon', 'alimentation.courses', 'BIO C BON | BIO C\'BON | BIOCBON'],
  ['Day by Day', 'alimentation.courses', 'DAY BY DAY'],
  ['Thiriet', 'alimentation.courses', 'THIRIET'],
  ['La Grande Épicerie', 'alimentation.courses', 'GRANDE EPICERIE | LAFAYETTE GOURMET'],
  ['Too Good To Go', 'alimentation.courses', 'TOO GOOD TO GO | TOOGOODTOGO'],
  ['Picnic', 'alimentation.courses', 'PICNIC'],
  ['HelloFresh, Quitoque', 'alimentation.courses', 'HELLOFRESH | HELLO FRESH | QUITOQUE'],
  ['Drive', 'alimentation.courses', 'LECLERC DRIVE | AUCHAN DRIVE | CHRONODRIVE | COURSES U'],
  ['Cave à vins', 'alimentation.commerces', 'V AND B | V&B | CAVAVIN | CAVE | CAVISTE'],
  ['Boulangeries en chaîne', 'alimentation.commerces', 'FEUILLETTE | BRIOCHE DOREE | DELIFRANCE | BOULANGERIE ANGE | LA MIE CALINE'],
  ['Chocolatier', 'alimentation.commerces', 'JEFF DE BRUGES | LEONIDAS | DE NEUVILLE | CHOCOLATERIE | CHOCOLATIER'],
  ['Marché', 'alimentation.commerces', 'MARCHE | EPICERIE'],
  // Restaurants, cafés, livraison
  ['Restaurants en chaîne', 'loisirs.restaurants', 'BUFFALO GRILL | HIPPOPOTAMUS | COURTEPAILLE | FLUNCH | DEL ARTE | LEON DE BRUXELLES | AU BUREAU | LES 3 BRASSEURS | TABLAPIZZA | VAPIANO | BISTRO REGENT | LA BOUCHERIE | POPEYES | TACO BELL | CHIPOTLE | FIVE GUYS | BIG FERNAND | O TACOS | O\'TACOS | PIZZA HUT | DOMINOS | DOMINO\'S | PIZZA'],
  ['Restauration rapide', 'loisirs.restaurants', 'SUSHI SHOP | PLANET SUSHI | EXKI | PRET A MANGER | BAGELSTEIN | POMME DE PAIN | CLASS CROUTE | COJEAN | PITAYA | BURGER | SNACK | FRITERIE | BOULANGERIE SNACK'],
  ['Cafés en chaîne', 'loisirs.bars', 'COSTA COFFEE | COLUMBUS CAFE | MEMPHIS COFFEE | COFFEE | CAFETERIA'],
  ['Livraison de repas', 'loisirs.livraison', 'FRICHTI | STUART | GLOVO | WOLT'],
  // Transports
  ['Carburant (autres)', 'transports.carburant', 'DYNEFF | AGIP | Q8 | ELAN | INTERMARCHE CARBURANT'],
  ['Covoiturage, car', 'transports.train', 'BLABLACAR | FLIXBUS | BLABLABUS'],
  ['Trains étrangers', 'transports.train', 'LYRIA | THALYS | ITALO | TRENITALIA | RENFE | DB BAHN'],
  ['Réseaux de transport', 'transports.commun', 'RTM | TBM | TISSEO | FIL BLEU | TWISTO | NAVIGO | TCL SYTRAL | MOBILITES | IDFM | TRANSPOLE'],
  ['Trottinettes, vélos', 'transports.commun', 'DOTT | CITYSCOOT | VELOV | VELO\'V | BICLOO | VCUB'],
  ['VTC', 'transports.taxi', 'HEETCH | LECAB | MARCEL CAB | FREENOW | FREE NOW'],
  ['Parkings', 'transports.peages', 'Q-PARK | Q PARK | INTERPARKING | SAGS | PARCOGEST | LYON PARC AUTO | LPA'],
  ['Entretien auto', 'transports.entretien', 'POINT S | EUROMASTER | CARGLASS | ROADY | VULCO | AUTOBACS | FEU ROUGE | LAVAGE | WASH | CARROSSERIE | GARAGE'],
  ['Location et autopartage', 'transports.location', 'UCAR | LEASYS | ZITY | SHARENOW | SHARE NOW | COMMUNAUTO | CITIZ'],
  // Voyages
  ['Compagnies aériennes', 'voyages.avion', 'LUFTHANSA | KLM | BRITISH AIRWAYS | IBERIA | WIZZ AIR | WIZZAIR | CORSAIR | AIR CARAIBES | FRENCH BEE | ITA AIRWAYS | EMIRATES | QATAR AIRWAYS | AIRFRANCE'],
  ['Ferries', 'voyages.avion', 'BRITTANY FERRIES | CORSICA LINEA | CORSICA FERRIES | LA MERIDIONALE | DFDS | P&O'],
  ['Agences de voyage', 'voyages', 'EXPEDIA | HOTELS.COM | OPODO | EDREAMS | LASTMINUTE | VOYAGE PRIVE | VOYAGES SNCF | GO VOYAGES | PROMOVACANCES | TUI | FRAM | LECLERC VOYAGES | CLUB MED'],
  ['Hébergement vacances', 'voyages.hebergement', 'PIERRE & VACANCES | PIERRE ET VACANCES | CENTER PARCS | BELAMBRA | ODALYS | VVF | AZUREVA | HOMAIR | HUTTOPIA | CAMPINGS | LOGIS | B&B HOTEL | B&B HOTELS | PREMIERE CLASSE | FASTHOTEL | HOTEL F1 | APPART CITY | ADAGIO'],
  ['Remontées mécaniques', 'voyages.activites', 'FORFAIT SKI | REMONTEES | SKIPASS | ESF | ECOLE DU SKI'],
  // Abonnements et télécoms
  ['Opérateurs mobiles', 'abonnements.mobile', 'PRIXTEL | NRJ MOBILE | LA POSTE MOBILE | CORIOLIS | YOUPRICE | SYMA | LEBARA | LYCAMOBILE | AUCHAN TELECOM | CDISCOUNT MOBILE | B&YOU'],
  ['Streaming vidéo', 'abonnements.streaming', 'MOLOTOV | PARAMOUNT | DAZN | BEIN | RMC SPORT | CRUNCHYROLL | OCS | TWITCH | HBO'],
  ['Musique et livres audio', 'abonnements.streaming', 'AUDIBLE | KINDLE | AMAZON MUSIC | APPLE MUSIC | QOBUZ | TIDAL | KOBO'],
  ['Presse (autres)', 'abonnements.streaming', 'L EQUIPE | L\'EQUIPE | OUEST FRANCE | LE PARISIEN | LES ECHOS | LE PROGRES | NOUVEL OBS | TELERAMA | MONDE DIPLOMATIQUE | COURRIER INTERNATIONAL | LA PRESSE | MAGAZINE'],
  ['Logiciels et services en ligne', 'abonnements.logiciels', 'NOTION | CANVA | GITHUB | FIGMA | SLACK | ZOOM | PROTON | NORDVPN | SURFSHARK | 1PASSWORD | BITWARDEN | ICLOUD | EVERNOTE | GRAMMARLY | DEEPL | PERPLEXITY | CURSOR | JETBRAINS'],
  ['Hébergement web', 'abonnements.logiciels', 'IONOS | GANDI | O2SWITCH | SCALEWAY | HOSTINGER | AMAZON WEB SERVICES | AWS | DIGITALOCEAN | CLOUDFLARE | VERCEL | NETLIFY'],
  ['Jeux en ligne', 'loisirs.jeux', 'BLIZZARD | BATTLE.NET | RIOT GAMES | ROBLOX | UBISOFT | INSTANT GAMING | ENEBA | G2A | GOG.COM | ELECTRONIC ARTS'],
  // Logement
  ['Énergie (autres)', 'logement.energie', 'SOWEE | HAPP-E | IBERDROLA | BUTAGAZ | ANTARGAZ | PRIMAGAZ | GREENYELLOW | ENERGIES LECLERC | ELECTRICITE | GAZ'],
  ['Eau (autres)', 'logement.eau', 'EAU DU GRAND LYON | EAU DE | EAUX DE | SERVICE DES EAUX | SYNDICAT DES EAUX | SYNDICAT INTERCOMMUNAL DES EAUX | SYNDICAT INTERCOMMUNAL DES EAU'],
  ['Bricolage (autres)', 'logement.travaux', 'WELDOM | BRICOMAN | POINT P | LAPEYRE | TOLLENS | ZODIO | MANOMANO | GEDIMAT | BIG MAT | BIGMAT | CEDEO | BRICORAMA | SAMSE | DOMAXEL | QUINCAILLERIE'],
  ['Services à domicile', 'logement.services', 'O2 CARE | SHIVA | WECASA | HELPLING | ADHAP | AIDE A DOMICILE | PRESSING | 5 A SEC'],
  ['Syndic, gestion locative', 'logement.charges', 'SYNDIC | FONCIA | NEXITY | CITYA | ORALIA | SERGIC | IMMO DE FRANCE | COPROPRIETE'],
  ['Assurance habitation', 'logement.assurance', 'LOVYS | LUKO | LEOCARE | HISCOX | ASSURANCE HABITATION | MULTIRISQUE HABITATION'],
  // Maison et shopping
  ['Ameublement', 'shopping.maison', 'ALINEA | HABITAT | CUISINELLA | MOBALPA | LA REDOUTE | CAMIF | WESTWING | ZARA HOME | H&M HOME | HEMA | SOSTRENE GRENE | FLYING TIGER | CENTRAKOR | STOKOMANI | NOZ | BABOU | LA HALLE | MAISON DU MONDE | BUT INTERNATIONAL | MAXI BAZAR | BAZARCHIC | TEMPUR | LITERIE'],
  ['Prêt-à-porter', 'shopping.vetements', 'CELIO | PROMOD | CAMAIEU | JENNYFER | PIMKIE | BERSHKA | PULL&BEAR | PULL AND BEAR | STRADIVARIUS | MANGO | C&A | LEVIS | LEVI\'S | ETAM | UNDIZ | DARJEELING | LACOSTE | RALPH LAUREN | TOMMY HILFIGER | THE KOOPLES | SANDRO | MAJE | ZADIG | BA&SH | SEZANE | BONOBO | GEMO | ASOS | VEEPEE | SHOWROOMPRIVE | SHOWROOM PRIVE | GALERIES | PRINTEMPS | DEVRED | IZAC | ARMAND THIERY | JULES SAS | GRAIN DE MALICE | CACHE CACHE | BONPRIX'],
  ['Chaussures', 'shopping.vetements', 'ERAM | SAN MARINA | MINELLI | BOCAGE | CHAUSSEA | SPARTOO | COURIR | FOOT LOCKER | JD SPORTS | NIKE | ADIDAS | PUMA | NEW BALANCE | CONVERSE | VANS | GEOX | CLARKS | MEPHISTO'],
  ['Enfants', 'famille.activites', 'VERTBAUDET | OKAIDI | OBAIBI | ORCHESTRA | DU PAREIL AU MEME | DPAM | SERGENT MAJOR | PETIT BATEAU | JACADI | CYRILLUS | AUBERT | NATALYS | BEBE 9 | KING JOUET | JOUECLUB | LA GRANDE RECRE | TOYS R US | SMYTHS | LEGO | PICWIC'],
  ['Beauté (autres)', 'shopping.beaute', 'MARIONNAUD | KIKO | RITUALS | L OCCITANE | L\'OCCITANE | LUSH | THE BODY SHOP | DESSANGE | FRANCK PROVOST | JEAN LOUIS DAVID | SAINT ALGUE | TCHIP | CAMILLE ALBANE | BODY MINUTE | ESTHETIQUE | ONGLERIE | PARFUMERIE | INSTITUT DE BEAUTE'],
  ['High-tech (autres)', 'shopping.high-tech', 'LDLC | MATERIEL.NET | RUE DU COMMERCE | GROSBILL | TOPACHAT | TOP ACHAT | BACK MARKET | BACKMARKET | RAKUTEN | UBALDI | ELECTRO DEPOT | GITEM | PULSAT | SAMSUNG | XIAOMI | SONY | BOSE | APPLE STORE | MEDIAMARKT | MEDIA MARKT'],
  ['Papeterie', 'shopping.livres', 'BUREAU VALLEE | OFFICE DEPOT | ROUGIER | PAPETERIE | MAISON DE LA PRESSE | RELAY | DECITRE | MOLLAT | CHAPITRE | LIBRAIRIE'],
  ['Cadeaux, déco', 'shopping.cadeaux', 'NATURE & DECOUVERTES | NATURE ET DECOUVERTES | PYLONES | CADEAU | SMARTBOX | WONDERBOX | BRIGHTBOX | TRUFFAUT FLEURS'],
  ['Achats en ligne (autres)', 'shopping.en-ligne', 'PAYPAL *AMAZON | ETSY | WISH | ALIBABA | MANOMANO MARKETPLACE | FNAC MARKETPLACE | VEEPEE | LA REDOUTE'],
  ['Occasion', 'shopping.en-ligne', 'EMMAUS | RESSOURCERIE | CASH CONVERTERS | CASH EXPRESS | EASY CASH | TROC'],
  // Loisirs
  ['Parcs de loisirs', 'loisirs.sorties', 'DISNEYLAND | PARC ASTERIX | FUTUROSCOPE | PUY DU FOU | WALIBI | ZOO | AQUARIUM | AQUALAND | VULCANIA'],
  ['Activités', 'loisirs.sorties', 'BOWLING | ESCAPE | LASER GAME | KARTING | ACCROBRANCHE | TRAMPOLINE | URBAN SOCCER | LE FIVE | GOLF | MINIGOLF | PADEL'],
  ['Culture', 'loisirs.culture', 'MUSEE | THEATRE | OPERA | CONCERT | SPECTACLE | FESTIVAL | BILLETTERIE | FNAC SPECTACLES | PHILHARMONIE | CENTRE POMPIDOU | LOUVRE'],
  ['Sport (autres)', 'loisirs.sport', 'SPORT 2000 | SNOWLEADER | EKOSPORT | CMG SPORTS | ON AIR | UCPA | CLUB DE | ASSOCIATION SPORTIVE | LICENCE | SALLE D ESCALADE | ESCALADE | CLIMBING | YOGA | DOJO'],
  ['Hobbies', 'loisirs.hobbies', 'CULTURA | ROUGIER & PLE | LE GEANT DES BEAUX ARTS | PHOTO | INSTRUMENT | MUSIQUE | MAGASIN DE MUSIQUE | MERCERIE | TISSUS | MONDIAL TISSUS'],
  // Santé
  ['Opticiens (autres)', 'sante.dentaire-optique', 'OPTIC 2000 | OPTICAL CENTER | ATOL | VISION PLUS | AUDIKA | AMPLIFON | AUDITION | ALAIN AFFLELOU'],
  ['Téléconsultation', 'sante.medecins', 'QARE | LIVI | MEDADOM | HELLOCARE | CENTRE MEDICAL | CENTRE DE SANTE | MAISON MEDICALE | SOS MEDECINS | INFIRMIER | INFIRMIERE | PODOLOGUE | DERMATOLOGUE | PEDIATRE | GYNECOLOGUE'],
  ['Mutuelles (autres)', 'sante.mutuelle', 'GROUPAMA SANTE | MUTUELLE GENERALE | MUTUELLE BLEUE | MNH | MGEFI | INTERIALE | KLESIA | HUMANIS | AESIO | ADREA | EOVI | MACSF SANTE | ALAN SA | ALAN INSURANCE'],
  // Famille
  ['Crèches', 'famille.garde', 'BABILOU | PEOPLE&BABY | PEOPLE AND BABY | PETITS CHAPERONS ROUGES | LA MAISON BLEUE | ASSISTANTE MATERNELLE | NOUNOU | GARDERIE | CENTRE DE LOISIRS | CENTRE AERE'],
  ['École (autres)', 'famille.ecole', 'FOURNITURES SCOLAIRES | APEL | PRONOTE | ECOLE DIRECTE | RESTAURATION SCOLAIRE | FRAIS DE SCOLARITE | SOUTIEN SCOLAIRE | ACADOMIA | ANACOURS | COMPLETUDE'],
  ['Animaux (autres)', 'famille.animaux', 'MEDOR ET COMPAGNIE | WANIMO | CROQUETTELAND | CLINIQUE VETERINAIRE | TOILETTAGE | ANIMALERIE | ROYAL CANIN'],
  // Banque, assurances
  ['Assurances (autres)', 'banque.assurances', 'DIRECT ASSURANCE | THELEM | SMACL | MACSF | PACIFICA | CARDIF | SURAVENIR | SOGECAP | ABEILLE | AVIVA | AMV | OLIVIER ASSURANCE | ASSU 2000 | APRIL | PREDICA | SPVIE | ASSURANCE'],
  ['Crédit à la consommation', 'banque.credit', 'COFIDIS | CETELEM | SOFINCO | FRANFINANCE | ONEY | FLOA | YOUNITED | CA CONSUMER FINANCE | FINANCO | CREDIT RENOUVELABLE | ECHEANCE PRET | REMBOURSEMENT PRET'],
  ['Intérêts', 'banque.interets', 'INTERETS DEBITEURS | INTERETS CREDITEURS | INTERETS'],
  // Impôts et taxes
  ['Taxe foncière', 'impots.fonciere', 'TAXE FONCIERE | TAXES FONCIERES'],
  ['Taxe d’habitation', 'impots.habitation', 'TAXE D HABITATION | TAXE HABITATION'],
  ['Impôt sur le revenu', 'impots.revenu', 'IMPOT SUR LE REVENU | IMPOT REVENU | PRELEVEMENT A LA SOURCE | PAS DGFIP'],
  ['Autres taxes', 'impots.autres', 'ANTS | TIMBRE FISCAL | CARTE GRISE | REDEVANCE | TAXE'],
  // Revenus
  ['Allocations (autres)', 'revenus.allocations', 'MSA | PRIME D ACTIVITE | PAJE | APL | AAH | ALLOCATION'],
  ['Remboursement santé', 'sante.mutuelle', 'REMBOURSEMENT SANTE | PRESTATIONS SANTE | REMBT SANTE'],
  ['Intérêts et dividendes', 'revenus.placements', 'DIVIDENDE | DIVIDENDES | COUPON | INTERETS LIVRET | INTERETS ANNUELS'],
  // Dons
  ['Dons (autres)', 'dons.associations', 'FONDATION ABBE PIERRE | WWF | GREENPEACE | AMNESTY | SECOURS CATHOLIQUE | TELETHON | INSTITUT PASTEUR | LIGUE CONTRE LE CANCER | ACTION CONTRE LA FAIM | HANDICAP INTERNATIONAL | HUMANITY & INCLUSION | SOCIETE PROTECTRICE DES ANIMAUX | 30 MILLIONS D AMIS | FONDATION DE FRANCE | APPRENTIS D AUTEUIL | DON'],
  ['Cotisations', 'dons.cotisations', 'COTISATION ASSOCIATION | ADHESION | CFDT | CGT | UNSA'],
  // Pro
  ['Outils pro', 'pro.logiciels', 'INDY | PENNYLANE | QUICKBOOKS | AXONAUT | TIIME | FREEBE | HUBSPOT | PIPEDRIVE | MAILCHIMP | BREVO | SENDINBLUE | SHOPIFY | WIX | SQUARESPACE | WEBFLOW | ATLASSIAN | MONDAY.COM | AIRTABLE | CALENDLY | DOCUSIGN | YOUSIGN'],
  ['Formalités pro', 'pro.comptabilite', 'LEGALSTART | LEGALPLACE | INFOGREFFE | INPI | GREFFE | EXPERT COMPTABLE | CABINET COMPTABLE | AVOCAT | HUISSIER | NOTAIRE'],
  ['Publicité en ligne', 'pro.marketing', 'GOOGLE ADS | FACEBK | META ADS | LINKEDIN ADS | VISTAPRINT | MOO PRINT'],
  ['Espaces de travail', 'pro.bureaux', 'WEWORK | REGUS | KWERK | COWORKING'],
  ['Plateformes freelance', 'revenus.chiffre-affaires', 'FIVERR | UPWORK | CREME DE LA CREME'],
];

/** Priorité des règles de base : sous celle des règles créées par l'utilisateur (0 par défaut). */
export const PRIORITE_BASE = -10;

/**
 * Installe les règles de base que la base n'a jamais reçues : toutes au premier démarrage, puis seulement
 * celles ajoutées à la liste depuis (réglage `regles_base_proposees`, les noms déjà proposés). Une règle de
 * base supprimée par l'utilisateur n'est donc pas remise ; une règle dont la catégorie a disparu n'est pas
 * créée. Il faut que les catégories par défaut existent (leurs clés). Renvoie le nombre de règles créées ;
 * categorize() est à appeler ensuite.
 */
export function installerReglesDeBase(db: DB): number {
  const cles = new Map((db.prepare('SELECT cle, category_id FROM category_cle').all() as { cle: string; category_id: number }[]).map((r) => [r.cle, r.category_id]));
  if (!cles.size) return 0;
  const get = (k: string) => db.prepare('SELECT value FROM setting WHERE key = ?').pluck().get(k) as string | undefined;
  let proposees: Set<string>;
  try {
    proposees = new Set(JSON.parse(get('regles_base_proposees') ?? 'null') ?? []);
  } catch {
    proposees = new Set();
  }
  // Installées avant le suivi par nom : ce qui reste en base a été proposé.
  if (!get('regles_base_proposees') && get('regles_base_installees'))
    for (const n of db.prepare("SELECT nom FROM rule WHERE origine = 'base'").pluck().all() as string[]) proposees.add(n);
  const nouvelles = REGLES_BASE.filter(([nom]) => !proposees.has(nom));
  if (!nouvelles.length) return 0;
  let n = 0;
  const set = db.prepare('INSERT INTO setting (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value');
  db.transaction(() => {
    for (const [nom, cle, valeur] of nouvelles) {
      proposees.add(nom);
      const categoryId = cles.get(cle) ?? cles.get(cle.split('.')[0]);
      if (categoryId == null) continue;
      createRule(db, { nom, priorite: PRIORITE_BASE, origine: 'base', conditions: { libelle: { op: 'mot', valeur } }, actions: { categoryId } });
      n++;
    }
    set.run('regles_base_proposees', JSON.stringify([...proposees].sort()));
    set.run('regles_base_installees', new Date().toISOString());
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
