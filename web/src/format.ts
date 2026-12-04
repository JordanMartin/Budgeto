const eur = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });

/** Centimes entiers → « −1 329,80 € » (vrai signe moins U+2212, espaces insécables fr-FR). */
export function formatCents(cents: number, opts: { signed?: boolean } = {}): string {
  const s = eur.format(Math.abs(cents) / 100);
  const sign = cents < 0 ? '−' : opts.signed && cents > 0 ? '+' : '';
  return sign + s;
}

/** « 2026-11-30 » → « 30/11/2026 » ; short : « 30/11 ». */
export function formatDate(iso: string | null | undefined, short = false): string {
  if (!iso) return '';
  const [y, m, d] = String(iso).slice(0, 10).split('-');
  return short ? `${d}/${m}` : `${d}/${m}/${y}`;
}

const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
/** « 2026-11 » → « novembre 2026 ». */
export function formatMonth(ym: string): string {
  const [y, m] = ym.split('-');
  return `${MONTHS[Number(m) - 1]} ${y}`;
}

/** Saisie « 1 200,50 » ou « 1200.5 » → centimes ; null si illisible. */
export function parseCents(input: string): number | null {
  const s = input.replace(/[\s  €]/g, '').replace('−', '-').replace('.', ',');
  if (!/^-?\d+(,\d{1,2})?$/.test(s)) return null;
  const neg = s.startsWith('-');
  const [e, d = ''] = s.replace('-', '').split(',');
  const c = Number(e) * 100 + Number(d.padEnd(2, '0'));
  return neg ? -c : c;
}

export function todayIso(): string {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

/** Jusqu'à ce jour du mois inclus, l'Accueil et le Budget s'ouvrent sur le mois précédent (même règle que le serveur, domain/dashboard.ts). */
export const JOUR_BASCULE = 5;

/** Mois affiché par défaut (AAAA-MM) : le mois précédent jusqu'au 5 inclus, le mois en cours ensuite. */
export function moisParDefaut(d = new Date()): string {
  const ref = d.getDate() <= JOUR_BASCULE ? new Date(d.getFullYear(), d.getMonth() - 1, 1) : d;
  return `${ref.getFullYear()}-${String(ref.getMonth() + 1).padStart(2, '0')}`;
}
