/**
 * Icônes de catégories (prototype de proposition).
 * Chaque catégorie peut porter un nom d'icône Lucide ; à défaut, une icône est devinée
 * à partir du nom (dictionnaire de mots-clés générique), puis héritée de la parente.
 */
import {
  ArrowLeftRight, Baby, Banknote, BookOpen, Briefcase, Bus, Car, CircleDashed, Clapperboard, Coffee, CreditCard, Dumbbell, Fuel, Gamepad2, Gift, GraduationCap,
  HandCoins, HeartPulse, House, Landmark, Laptop, Lightbulb, type LucideIcon, Music, PawPrint, Pill, Plane, Receipt, Repeat, Scissors, Shirt, ShieldCheck, ShoppingBag,
  ShoppingCart, Smartphone, Sparkles, Stethoscope, TrainFront, TrendingUp, UtensilsCrossed, Wifi, Wrench, Zap, PiggyBank, Tag, Wallet, Hammer, Sofa, Droplets,
  Flame, Bike, CircleParking, Ticket, Palette, Beer, Pizza, Croissant, Apple, Glasses, Smile, Users, Building2, FileText, Percent, Gem, Trees, Tent, Package,
} from 'lucide-react';

export const CATEGORY_ICONS = {
  house: House, sofa: Sofa, hammer: Hammer, wrench: Wrench, lightbulb: Lightbulb, zap: Zap, flame: Flame, droplets: Droplets, wifi: Wifi, smartphone: Smartphone,
  cart: ShoppingCart, apple: Apple, croissant: Croissant, utensils: UtensilsCrossed, pizza: Pizza, coffee: Coffee, beer: Beer,
  car: Car, fuel: Fuel, train: TrainFront, bus: Bus, bike: Bike, parking: CircleParking, plane: Plane,
  bag: ShoppingBag, shirt: Shirt, laptop: Laptop, gift: Gift, gem: Gem, package: Package, scissors: Scissors, sparkles: Sparkles,
  health: HeartPulse, stethoscope: Stethoscope, pill: Pill, glasses: Glasses, smile: Smile, dumbbell: Dumbbell,
  gamepad: Gamepad2, film: Clapperboard, music: Music, ticket: Ticket, palette: Palette, book: BookOpen, tent: Tent, trees: Trees,
  baby: Baby, school: GraduationCap, paw: PawPrint, users: Users,
  repeat: Repeat, receipt: Receipt, file: FileText, shield: ShieldCheck, landmark: Landmark, building: Building2, percent: Percent,
  banknote: Banknote, briefcase: Briefcase, coins: HandCoins, piggy: PiggyBank, trending: TrendingUp, transfer: ArrowLeftRight, card: CreditCard, wallet: Wallet,
  tag: Tag, none: CircleDashed,
} satisfies Record<string, LucideIcon>;
export type CategoryIconName = keyof typeof CATEGORY_ICONS;

/** Groupes du sélecteur d'icônes. */
export const ICON_GROUPS: { label: string; icons: CategoryIconName[] }[] = [
  { label: 'Maison', icons: ['house', 'sofa', 'hammer', 'wrench', 'lightbulb', 'zap', 'flame', 'droplets', 'wifi', 'smartphone'] },
  { label: 'Alimentation', icons: ['cart', 'apple', 'croissant', 'utensils', 'pizza', 'coffee', 'beer'] },
  { label: 'Transports', icons: ['car', 'fuel', 'train', 'bus', 'bike', 'parking', 'plane'] },
  { label: 'Achats', icons: ['bag', 'shirt', 'laptop', 'gift', 'gem', 'package', 'scissors', 'sparkles'] },
  { label: 'Santé', icons: ['health', 'stethoscope', 'pill', 'glasses', 'smile', 'dumbbell'] },
  { label: 'Loisirs', icons: ['gamepad', 'film', 'music', 'ticket', 'palette', 'book', 'tent', 'trees'] },
  { label: 'Famille', icons: ['baby', 'school', 'paw', 'users'] },
  { label: 'Finances', icons: ['repeat', 'receipt', 'file', 'shield', 'landmark', 'building', 'percent', 'banknote', 'briefcase', 'coins', 'piggy', 'trending', 'transfer', 'card', 'wallet', 'tag'] },
];

/** Mots-clés génériques (français) → icône proposée par défaut ; l'utilisateur peut toujours changer. */
const KEYWORDS: [RegExp, CategoryIconName][] = [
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
  [/cadeau/i, 'gift'],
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

export function guessIcon(...names: (string | null | undefined)[]): CategoryIconName {
  for (const n of names) {
    if (!n) continue;
    for (const [re, icon] of KEYWORDS) if (re.test(n)) return icon;
  }
  return 'tag';
}

export function CategoryIcon({ name, parent, icon, color, size = 'sm' }: { name?: string | null; parent?: string | null; icon?: CategoryIconName | null; color?: string | null; size?: 'xs' | 'sm' | 'md' | 'lg' }) {
  const key = icon ?? (name ? guessIcon(name, parent) : 'none');
  const C = CATEGORY_ICONS[key];
  const px = { xs: 12, sm: 14, md: 16, lg: 20 }[size];
  return (
    <span className={`cat-ico cat-ico-${size}${name ? '' : ' cat-ico-none'}`} style={{ ['--c' as string]: color || 'var(--chart-8)' }} aria-hidden="true">
      <C size={px} strokeWidth={1.9} />
    </span>
  );
}
