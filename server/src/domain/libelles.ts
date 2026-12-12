/** Outils sur les libellés : normalisation, recherche d'un mot, libellé épuré (clé de regroupement). */

/** Majuscules, sans accents, espaces simples. */
export function normalizeLabel(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim();
}

const matchers = new Map<string, (lib: string) => boolean>();
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/**
 * Test d'un libellé déjà normalisé : l'une des variantes (séparées par « | ») y apparaît comme mot(s) entier(s)
 * (« EDF » trouve « PRLV EDF CLIENTS » mais pas « CREDFIN »). Mis en cache (l'annuaire est long).
 */
export function motMatcher(variantes: string): (lib: string) => boolean {
  let m = matchers.get(variantes);
  if (!m) {
    const vs = variantes.split('|').map((v) => normalizeLabel(v)).filter(Boolean);
    const re = new RegExp(`(?:^|[^A-Z0-9])(?:${vs.map(escapeRe).join('|')})(?=$|[^A-Z0-9])`);
    m = (lib) => re.test(lib);
    if (matchers.size > 5000) matchers.clear();
    matchers.set(variantes, m);
  }
  return m;
}

/** Intermédiaires de paiement placés devant le nom du commerçant (« SUMUP *BOULANGERIE »). */
const INTERMEDIAIRES = /^(?:PAYPAL|SUMUP|SUM UP|SP|ZETTLE|IZ|LYDIA|MGP|PAYPLUG|STRIPE|ALMA|SQ|LS|PP|HPY|PAYLINE|LYF|PAYGREEN|MOLLIE|ADYEN)\s*\*\s*/;
/** Moyen de paiement en tête de libellé, quelle que soit la banque. */
const MOYENS = /^(?:PAIEMENT PAR CARTE|PAIEMENT CB|PAIEMENT CARTE|ACHAT CB|FACTURE CARTE|AVOIR CARTE|CARTE|CB|AVOIR|PRELEVEMENT SEPA|PRLV SEPA|PRELEVEMENT|PRLV|VIREMENT SEPA|VIR SEPA|VIREMENT INSTANTANE|VIR INST|VIR)\s+/;

const cles = new Map<string, string>();
/**
 * Libellé épuré : sans ce qui change d'une opération à l'autre ni ce qui tient au moyen de paiement (préfixe carte
 * ou prélèvement, dates, numéros de magasin, références, intermédiaire). Il regroupe les opérations à classer et
 * sert de texte aux règles créées en un clic.
 *   « CARTE 30/11/26 MGP*VINTED 0402593 » → « VINTED »
 *   « PRLV SEPA EDF CLIENTS PARTICULIERS 004512 » → « EDF CLIENTS PARTICULIERS »
 */
export function cleLibelle(libelleBrut: string): string {
  let cle = cles.get(libelleBrut);
  if (cle !== undefined) return cle;
  const brut = normalizeLabel(libelleBrut);
  let s = brut.replace(/\s+CB\*\d{4}\b.*$/, '');
  for (let i = 0; i < 2; i++) s = s.replace(MOYENS, '').replace(/^\d{2}\/\d{2}(\/\d{2,4})?\s+/, '');
  s = s
    .replace(INTERMEDIAIRES, '')
    .replace(/\b\d{2}\/\d{2}(\/\d{2,4})?\b/g, ' ')
    .replace(/\b[A-Z]*\d[A-Z0-9]*\b/g, ' ')
    .replace(/[*#:\/\\,;()_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  // Au-delà de 5 mots, la fin du libellé est presque toujours une référence propre à l'opération.
  const mots = s.split(' ');
  if (mots.length > 5) s = mots.slice(0, 5).join(' ');
  cle = s || brut;
  if (cles.size > 50000) cles.clear();
  cles.set(libelleBrut, cle);
  return cle;
}

/** « GRAND FRAIS LOZANNE » → « Grand Frais Lozanne » : libellé lisible d'un groupe. */
export function nomDepuisCle(cle: string): string {
  return cle.toLowerCase().replace(/(^|[\s.'-])([a-zà-ÿ])/g, (_m, a: string, b: string) => a + b.toUpperCase());
}
