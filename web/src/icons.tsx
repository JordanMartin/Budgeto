/**
 * Icônes des catégories et des comptes.
 * Chaque catégorie ou compte peut porter une icône choisie (colonne `icone`, clé de ICON_SET).
 * Sans choix, l'icône est proposée d'après le nom grâce à un dictionnaire de mots-clés générique :
 * d'abord le nom de la catégorie, puis l'icône ou le nom de sa parente. Pour un compte : le nom, puis le groupe.
 */
import {
  ArrowLeftRight, Baby, Banknote, BookOpen, Briefcase, Bus, Car, CircleDashed, Clapperboard, Coffee, CreditCard, Dumbbell, Fuel, Gamepad2, Gift, GraduationCap,
  HandCoins, HeartPulse, House, Landmark, Laptop, Lightbulb, type LucideIcon, Music, PawPrint, Pill, Plane, Receipt, Repeat, Scissors, Shirt, ShieldCheck, ShoppingBag,
  ShoppingCart, Smartphone, Sparkles, Stethoscope, TrainFront, TrendingUp, UtensilsCrossed, Wifi, Wrench, Zap, PiggyBank, Tag, Wallet, Hammer, Sofa, Droplets,
  Flame, Bike, CandlestickChart, CircleParking, Ticket, Palette, Beer, Pizza, Croissant, Apple, Glasses, Smile, Users, Building2, FileText, Percent, Gem, Trees, Tent, Package,
  KeyRound, Building, SprayCan, Soup, CarTaxiFront, Tv, Cloud, Hospital, ShieldPlus, Lamp, Dices, BedDouble, HandHeart, Gavel, Undo2, Store, Sunset, HeartHandshake, BadgeEuro,
  BriefcaseBusiness, Printer, Megaphone, Scale, Luggage, Truck,
} from 'lucide-react';
import type { Meta } from './api';

export const ICON_SET = {
  house: House, key: KeyRound, immeuble: Building, sofa: Sofa, lamp: Lamp, hammer: Hammer, wrench: Wrench, spray: SprayCan, lightbulb: Lightbulb, zap: Zap, flame: Flame, droplets: Droplets, wifi: Wifi, smartphone: Smartphone, tv: Tv, cloud: Cloud,
  cart: ShoppingCart, apple: Apple, croissant: Croissant, soup: Soup, utensils: UtensilsCrossed, pizza: Pizza, coffee: Coffee, beer: Beer,
  car: Car, fuel: Fuel, train: TrainFront, bus: Bus, taxi: CarTaxiFront, bike: Bike, parking: CircleParking, plane: Plane, bed: BedDouble, luggage: Luggage,
  bag: ShoppingBag, shirt: Shirt, laptop: Laptop, gift: Gift, gem: Gem, package: Package, scissors: Scissors, sparkles: Sparkles, store: Store, undo: Undo2,
  health: HeartPulse, stethoscope: Stethoscope, pill: Pill, glasses: Glasses, smile: Smile, hospital: Hospital, 'shield-plus': ShieldPlus, dumbbell: Dumbbell,
  gamepad: Gamepad2, dices: Dices, film: Clapperboard, music: Music, ticket: Ticket, palette: Palette, book: BookOpen, tent: Tent, trees: Trees,
  baby: Baby, school: GraduationCap, paw: PawPrint, users: Users, 'hand-heart': HandHeart, handshake: HeartHandshake, sunset: Sunset,
  repeat: Repeat, receipt: Receipt, file: FileText, shield: ShieldCheck, landmark: Landmark, building: Building2, percent: Percent, gavel: Gavel, euro: BadgeEuro,
  'briefcase-pro': BriefcaseBusiness, printer: Printer, megaphone: Megaphone, scale: Scale, truck: Truck,
  banknote: Banknote, briefcase: Briefcase, coins: HandCoins, piggy: PiggyBank, trending: TrendingUp, candlestick: CandlestickChart, transfer: ArrowLeftRight, card: CreditCard, wallet: Wallet,
  tag: Tag, none: CircleDashed,
} satisfies Record<string, LucideIcon>;
export type IconKey = keyof typeof ICON_SET;
const isKey = (k: unknown): k is IconKey => typeof k === 'string' && k in ICON_SET;

/** Groupes du sélecteur d'icônes. */
export const ICON_GROUPS: { label: string; icons: IconKey[] }[] = [
  { label: 'Maison', icons: ['house', 'key', 'immeuble', 'sofa', 'lamp', 'hammer', 'wrench', 'spray', 'lightbulb', 'zap', 'flame', 'droplets', 'wifi', 'smartphone', 'tv', 'cloud'] },
  { label: 'Alimentation', icons: ['cart', 'apple', 'croissant', 'soup', 'utensils', 'pizza', 'coffee', 'beer'] },
  { label: 'Transports', icons: ['car', 'fuel', 'train', 'bus', 'taxi', 'bike', 'parking', 'plane', 'bed', 'luggage'] },
  { label: 'Achats', icons: ['bag', 'shirt', 'laptop', 'gift', 'gem', 'package', 'scissors', 'sparkles', 'store', 'undo'] },
  { label: 'Santé', icons: ['health', 'stethoscope', 'pill', 'glasses', 'smile', 'hospital', 'shield-plus', 'dumbbell'] },
  { label: 'Loisirs', icons: ['gamepad', 'dices', 'film', 'music', 'ticket', 'palette', 'book', 'tent', 'trees'] },
  { label: 'Famille', icons: ['baby', 'school', 'paw', 'users', 'hand-heart', 'handshake', 'sunset'] },
  { label: 'Pro', icons: ['briefcase-pro', 'printer', 'megaphone', 'scale', 'truck'] },
  { label: 'Finances', icons: ['repeat', 'receipt', 'file', 'shield', 'landmark', 'building', 'percent', 'gavel', 'euro', 'banknote', 'briefcase', 'coins', 'piggy', 'trending', 'candlestick', 'transfer', 'card', 'wallet', 'tag'] },
];

/** Mots-clés génériques (français) → icône proposée par défaut ; l'utilisateur peut toujours changer. */
const KEYWORDS: [RegExp, IconKey][] = [
  [/restau|bistro|brasserie|fast.?food/i, 'utensils'],
  [/caf[ée]|bar\b/i, 'coffee'],
  [/boulang/i, 'croissant'],
  [/course|aliment|supermarch|[ée]picerie/i, 'cart'],
  [/carbur|essence|p[ée]age/i, 'fuel'],
  [/train|sncf|m[ée]tro/i, 'train'],
  [/bus|transport en commun/i, 'bus'],
  [/v[ée]lo/i, 'bike'],
  [/parking|stationnement/i, 'parking'],
  [/avion|voyage|vacances|h[ôo]tel/i, 'plane'],
  [/transport|voiture|auto/i, 'car'],
  [/loyer|logement|immobilier|habitation|maison/i, 'house'],
  [/[ée]lectricit|[ée]nergie/i, 'zap'],
  [/gaz|chauffage/i, 'flame'],
  [/eau\b/i, 'droplets'],
  [/internet|box/i, 'wifi'],
  [/t[ée]l[ée]phon|mobile/i, 'smartphone'],
  [/travaux|bricol/i, 'hammer'],
  [/meuble|d[ée]co|[ée]quipement/i, 'sofa'],
  [/pharma|m[ée]dicament/i, 'pill'],
  [/m[ée]decin|docteur|sant[ée]|mutuelle/i, 'health'],
  [/optique|lunette/i, 'glasses'],
  [/sport|salle|fitness/i, 'dumbbell'],
  [/multim[ée]dia|informatique|high.?tech|[ée]lectronique/i, 'laptop'],
  [/v[êe]tement|habill|mode/i, 'shirt'],
  [/coiff|beaut[ée]|soin/i, 'scissors'],
  [/cadeau|no[ëe]l|anniversaire/i, 'gift'],
  [/ordinateur|t[ée]l[ée]vis/i, 'laptop'],
  [/[ée]lectrom[ée]nager|lave.?linge|frigo|r[ée]frig[ée]rateur/i, 'package'],
  [/shopping|achat/i, 'bag'],
  [/cin[ée]ma|film|streaming|vid[ée]o/i, 'film'],
  [/musique|concert/i, 'music'],
  [/jeu|gaming/i, 'gamepad'],
  [/livre|presse|lecture/i, 'book'],
  [/sortie|spectacle|billet/i, 'ticket'],
  [/loisir|culture/i, 'palette'],
  [/enfant|b[ée]b[ée]|cr[èe]che|garde/i, 'baby'],
  [/[ée]cole|[ée]tude|scolar|formation/i, 'school'],
  [/animal|v[ée]t[ée]rin/i, 'paw'],
  [/abonnement/i, 'repeat'],
  [/imp[ôo]t|taxe/i, 'landmark'],
  [/assurance/i, 'shield'],
  [/frais bancaire|banque|agios|commission/i, 'building'],
  [/salaire|paie|revenu/i, 'briefcase'],
  [/remboursement/i, 'receipt'],
  [/[ée]pargne|livret/i, 'piggy'],
  [/placement|bourse|invest/i, 'trending'],
  [/virement|transfert/i, 'transfer'],
  [/retrait|esp[èe]ce/i, 'banknote'],
  [/don|cotisation|association/i, 'coins'],
];

/** Icône proposée d'après un nom, ou null si aucun mot-clé ne correspond. */
export function guessIcon(name: string | null | undefined): IconKey | null {
  if (!name) return null;
  for (const [re, icon] of KEYWORDS) if (re.test(name)) return icon;
  return null;
}

// ---------------------------------------------------------------- Registre (rempli depuis /api/meta)

type Cat = Meta['categories'][number];
type Acc = Meta['accounts'][number];
let cats = new Map<number, Cat>();
let catsByName = new Map<string, Cat>();
let accounts = new Map<number, Acc>();

/** À appeler à chaque nouvelle valeur de /api/meta : les icônes choisies s'appliquent partout. */
export function setIconRegistry(meta: Meta | null) {
  if (!meta) return;
  cats = new Map(meta.categories.map((c) => [c.id, c]));
  catsByName = new Map();
  for (const c of meta.categories) {
    const p = c.parent_id ? cats.get(c.parent_id) : undefined;
    catsByName.set(`${p?.nom ?? ''}›${c.nom}`, c);
    if (!catsByName.has(`*›${c.nom}`)) catsByName.set(`*›${c.nom}`, c);
  }
  accounts = new Map(meta.accounts.map((a) => [a.id, a]));
}

/** Icône d'une catégorie : choisie, sinon d'après son nom, sinon celle de sa parente, sinon une étiquette. */
export function categoryIconKey(ref: { id?: number | null; name?: string | null; parent?: string | null }): IconKey {
  const c = (ref.id != null ? cats.get(ref.id) : undefined) ?? (ref.name ? (catsByName.get(`${ref.parent ?? ''}›${ref.name}`) ?? (ref.parent ? undefined : catsByName.get(`*›${ref.name}`))) : undefined);
  if (c) return isKey(c.icone) ? c.icone : suggestCategoryIcon(c.nom, c.parent_id);
  return guessIcon(ref.name) ?? guessIcon(ref.parent) ?? 'tag';
}

/** Icône proposée sans choix explicite : d'après le nom, sinon l'icône (choisie ou proposée) de la parente. */
export function suggestCategoryIcon(name: string | null | undefined, parentId: number | null | undefined): IconKey {
  const p = parentId != null ? cats.get(parentId) : undefined;
  return guessIcon(name) ?? (p ? (isKey(p.icone) ? p.icone : guessIcon(p.nom)) : null) ?? 'tag';
}

export type IconSize = 'xs' | 'sm' | 'md' | 'lg';
const PX: Record<IconSize, number> = { xs: 12, sm: 14, md: 16, lg: 20 };

/** Pastille d'icône teintée de la couleur (catégorie, groupe de compte…). Sans nom : pastille neutre en pointillés. */
export function IconBadge({ icon, color, size = 'sm', neutral }: { icon: IconKey; color?: string | null; size?: IconSize; neutral?: boolean }) {
  const C = ICON_SET[icon];
  return (
    <span className={`cat-ico cat-ico-${size}${neutral ? ' cat-ico-none' : ''}`} style={neutral ? undefined : { ['--c' as string]: color || 'var(--chart-8)' }} aria-hidden="true">
      <C size={PX[size]} strokeWidth={1.9} />
    </span>
  );
}

export function CategoryIcon({ id, name, parent, icon, color, size = 'sm' }: { id?: number | null; name?: string | null; parent?: string | null; icon?: IconKey | null; color?: string | null; size?: IconSize }) {
  if (!name && id == null && !icon) return <IconBadge icon="none" size={size} neutral />;
  return <IconBadge icon={icon ?? categoryIconKey({ id, name, parent })} color={color} size={size} />;
}

// ---------------------------------------------------------------- Comptes

export const ACCOUNT_ICON_CHOICES: IconKey[] = ['wallet', 'card', 'users', 'piggy', 'trending', 'candlestick', 'shield', 'landmark', 'building', 'house', 'coins', 'banknote', 'briefcase', 'gem', 'baby'];

const ACCOUNT_KEYWORDS: [RegExp, IconKey][] = [
  [/joint|commun/i, 'users'],
  [/assurance/i, 'shield'],
  [/\bpea\b|\bcto\b|titre|bourse|action/i, 'candlestick'],
  [/livret|\bldds?\b|\bpel\b|\bcel\b|[ée]pargne/i, 'piggy'],
  [/crypto/i, 'coins'],
  [/immo|scpi/i, 'building'],
  [/retraite|\bper\b|perco/i, 'briefcase'],
];
const TYPE_ICONS: Record<string, IconKey> = { livret: 'piggy', pea: 'candlestick', cto: 'candlestick', assurance_vie: 'shield', per: 'briefcase', crypto: 'coins' };
const GROUP_ICONS: Record<string, IconKey> = { courant: 'wallet', epargne: 'piggy', placement: 'trending' };

export function groupIconKey(group: string): IconKey {
  return GROUP_ICONS[group] ?? 'wallet';
}

/** Icône d'un compte : choisie, sinon d'après son nom, sinon celle de son rangement dans le patrimoine. */
export function accountIconKey(ref: { id?: number | null; name?: string | null; group?: string | null; type?: string | null; titulaires?: number[] | null; icone?: string | null }): IconKey {
  const a = ref.id != null ? accounts.get(ref.id) : undefined;
  const chosen = ref.icone ?? a?.icone;
  if (isKey(chosen)) return chosen;
  // Compte joint (plusieurs titulaires) : icône de personnes.
  if ((ref.titulaires ?? a?.titulaires ?? []).length > 1) return 'users';
  const name = ref.name ?? a?.nom ?? '';
  for (const [re, k] of ACCOUNT_KEYWORDS) if (re.test(name)) return k;
  const byType = TYPE_ICONS[ref.type ?? a?.type ?? ''];
  if (byType) return byType;
  return groupIconKey(ref.group ?? a?.groupe_360 ?? 'courant');
}

export function AccountIcon({ id, name, group, icone, size = 'md' }: { id?: number | null; name?: string | null; group: string; icone?: string | null; size?: IconSize }) {
  return <IconBadge icon={accountIconKey({ id, name, group, icone })} color={`var(--group-${group})`} size={size} />;
}

/** Grille de choix d'icône, groupée, avec filtre ; null = icône proposée automatiquement. */
export function IconGrid({ value, color, onChange, groups = ICON_GROUPS }: { value: IconKey; color: string; onChange: (k: IconKey) => void; groups?: { label: string; icons: IconKey[] }[] }) {
  return (
    <div className="icp-groups">
      {groups.map((g) => (
        <div key={g.label} className="icp-group">
          {groups.length > 1 ? <div className="caption">{g.label}</div> : null}
          <div className="icp-grid" role="radiogroup" aria-label={g.label}>
            {g.icons.map((k) => {
              const C = ICON_SET[k];
              return (
                <button key={k} type="button" role="radio" className="icp-cell" aria-checked={value === k} aria-label={ICON_LABELS[k] ?? k} title={ICON_LABELS[k] ?? k} onClick={() => onChange(k)} style={{ ['--c' as string]: color }}>
                  <C size={18} strokeWidth={1.8} />
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

/** Libellés français des icônes (infobulles, lecteurs d'écran, filtre). */
export const ICON_LABELS: Partial<Record<IconKey, string>> = {
  house: 'maison', sofa: 'meuble', hammer: 'travaux', wrench: 'réparation', lightbulb: 'ampoule', zap: 'électricité', flame: 'gaz, chauffage', droplets: 'eau', wifi: 'internet', smartphone: 'téléphone',
  cart: 'courses', apple: 'fruits', croissant: 'boulangerie', utensils: 'restaurant', pizza: 'à emporter', coffee: 'café', beer: 'bar',
  car: 'voiture', fuel: 'carburant', train: 'train', bus: 'bus', bike: 'vélo', parking: 'parking', plane: 'voyage',
  bag: 'shopping', shirt: 'vêtements', laptop: 'informatique', gift: 'cadeau', gem: 'bijou', package: 'colis', scissors: 'coiffeur', sparkles: 'beauté',
  health: 'santé', stethoscope: 'médecin', pill: 'pharmacie', glasses: 'optique', smile: 'dentiste', dumbbell: 'sport',
  gamepad: 'jeux', film: 'cinéma, streaming', music: 'musique', ticket: 'sorties', palette: 'loisirs créatifs', book: 'livres', tent: 'camping', trees: 'nature',
  baby: 'enfants', school: 'études', paw: 'animaux', users: 'famille, commun',
  repeat: 'abonnement', receipt: 'facture', file: 'document', shield: 'assurance', landmark: 'impôts, banque', building: 'immobilier', percent: 'frais, intérêts',
  key: 'loyer, clé', immeuble: 'immeuble, bureaux', lamp: 'déco', spray: 'ménage', tv: 'télévision, streaming', cloud: 'logiciels, cloud', soup: 'cantine', taxi: 'taxi', bed: 'hôtel', luggage: 'déplacement',
  store: 'boutique, vente', undo: 'retour, avoir', hospital: 'hôpital', 'shield-plus': 'mutuelle', dices: 'jeux, paris', 'hand-heart': 'dons', handshake: 'pension', sunset: 'retraite',
  'briefcase-pro': 'activité pro', printer: 'fournitures', megaphone: 'marketing', scale: 'juridique', truck: 'livraison, logistique', gavel: 'amendes', euro: 'revenus',
  banknote: 'espèces', briefcase: 'salaire', coins: 'dons, cotisations', piggy: 'épargne', trending: 'placements', candlestick: 'bourse', transfer: 'virement', card: 'carte', wallet: 'compte', tag: 'étiquette', none: 'aucune',
};
