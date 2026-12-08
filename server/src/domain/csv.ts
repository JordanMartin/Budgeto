/**
 * Parseur des exports CSV Boursorama (« Exporter en Format CSV »).
 *
 * Deux variantes existent, toutes deux produites par Bourso (et un réenregistrement
 * Excel donne la variante « comptes courants ») :
 *  - comptes courants : dates JJ/MM/AAAA, pas de guillemets, CRLF ;
 *  - livrets : dates AAAA-MM-JJ, guillemets sur les textes et montants ≥ 1 000, LF.
 * Le format est détecté ligne par ligne. Les colonnes sont repérées par position
 * (l'en-tête contient deux fois « Solde »). Le nom du fichier n'est jamais utilisé.
 */
import type { DB } from '../db.js';

export interface CsvRow {
  /** Numéro de ligne dans le fichier (1 = première ligne). */
  line: number;
  dateOp: string;
  dateValeur: string | null;
  libelle: string;
  libelleSuggere: string | null;
  /** Catégorie donnée par la source (texte ou code brut), traduite à l'import par les correspondances. */
  categorie: string | null;
  categorieParente: string | null;
  /** Source de la catégorie (bourso, qonto, mcc…) : la table de correspondances est rangée par source. */
  sourceCategorie?: string | null;
  /** Colonne 7 « Solde » (sic) : montant de l'opération, en centimes. */
  montant: number;
  commentaire: string | null;
  /** Colonne 9 : numéro de compte, ou numéro de carte masqué (4810********9211). */
  numero: string;
  libelleCompte: string;
  /**
   * Colonne 11 : solde de fin de journée pour un compte, à ignorer pour une carte. Chez Bourso,
   * c'est le solde à la date de valeur de la ligne, les opérations étant comptées par date
   * d'opération : un virement passé le lundi avec valeur au samedi porte le solde du samedi, sans
   * lui-même (vérifié sur 4 comptes réels 2022-2026). Il est donc daté de la date de valeur à l'import.
   */
  solde: number | null;
  pointage: boolean | null;
  isCard: boolean;
  last4: string | null;
  /** Vraie date d'une opération carte, extraite du libellé (CARTE 30/11/26 …). */
  dateAchat: string | null;
  /** Identifiant unique de l'opération fourni par la banque (synchronisation par API). */
  idExterne?: string | null;
  /** Nature de l'opération, déduite par l'importeur selon les conventions de sa banque. */
  nature: NatureOperation | null;
  /** Pour un règlement de carte à débit différé : 4 derniers chiffres de la carte réglée. */
  carteReglee: string | null;
}

/**
 * Nature d'une opération, indépendante de la banque : chaque importeur la déduit de ce que
 * sa banque fournit (préfixe de libellé, type d'opération de l'API…). Le rapprochement ne lit
 * que cette nature, jamais le libellé.
 */
export const NATURES_OPERATION = [
  'carte', 'avoir_carte', 'prelevement', 'virement', 'cheque', 'remise_cheque', 'retrait', 'frais', 'interet', 'reglement_carte',
] as const;
export type NatureOperation = (typeof NATURES_OPERATION)[number];

export interface ParseResult {
  rows: CsvRow[];
  errors: { line: number; message: string }[];
  format: string;
}

const NBSP = /[  \s]/g;

/** "1 200,00", "-190", "-29,9", "1 200,5" → centimes entiers. */
export function parseAmountFr(input: string): number {
  const s = input.replace(NBSP, '').replace(/^\+/, '');
  if (!/^-?\d+(,\d{1,2})?$/.test(s)) throw new Error(`Montant illisible : « ${input} »`);
  const neg = s.startsWith('-');
  const [ent, dec = ''] = s.replace('-', '').split(',');
  const cents = Number(ent) * 100 + Number(dec.padEnd(2, '0'));
  return neg ? -cents : cents;
}

/** Colonne solde : "5236.99", "-12.5", "1200" ; tolère aussi la virgule (fichier retouché). */
export function parseBalance(input: string): number | null {
  const s = input.replace(NBSP, '');
  if (s === '') return null;
  if (/^-?\d+(\.\d{1,2})?$/.test(s)) {
    const neg = s.startsWith('-');
    const [ent, dec = ''] = s.replace('-', '').split('.');
    const cents = Number(ent) * 100 + Number(dec.padEnd(2, '0'));
    return neg ? -cents : cents;
  }
  return parseAmountFr(s);
}

/** "02/12/2026" ou "2026-12-02" → "2026-12-02". */
export function parseDate(input: string): string {
  const s = input.trim();
  let m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s);
  if (m) return checkDate(`${m[3]}-${m[2]}-${m[1]}`, input);
  m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (m) return checkDate(s, input);
  throw new Error(`Date illisible : « ${input} »`);
}

function checkDate(iso: string, input: string): string {
  const d = new Date(iso + 'T00:00:00Z');
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso) throw new Error(`Date invalide : « ${input} »`);
  return iso;
}

// ---------------------------------------------------------------------------
// Conventions de libellé Boursorama
// ---------------------------------------------------------------------------

/** Préfixes Bourso des opérations qui ne sont jamais un virement entre comptes. */
const PREFIXES_BOURSO: [RegExp, NatureOperation][] = [
  [/^\s*PRLV\b/i, 'prelevement'],
  [/^\s*CARTE\b/i, 'carte'],
  [/^\s*AVOIR\b/i, 'avoir_carte'],
  [/^\s*RETRAIT\b/i, 'retrait'],
  [/^\s*(CHQ|CHEQUE)\b/i, 'cheque'],
  [/^\s*REMISE\b/i, 'remise_cheque'],
];

/**
 * Nature d'une opération Bourso d'après son libellé :
 *  - « Relevé différé Carte 4810********6565 », « Crédit Carte … » : règlement de carte à débit différé ;
 *  - « *INTER.BRUTS 2026 » : intérêts d'un livret ;
 *  - PRLV, CARTE, AVOIR, RETRAIT, CHQ/CHEQUE, REMISE : prélèvement, carte, chèque… ;
 *  - VIR : virement.
 */
export function natureBourso(libelle: string): NatureOperation | null {
  if (carteRegleeBourso(libelle)) return 'reglement_carte';
  if (/INTER\.?\s*BRUTS/i.test(libelle)) return 'interet';
  for (const [re, nature] of PREFIXES_BOURSO) if (re.test(libelle)) return nature;
  if (/^\s*VIR\b/i.test(libelle)) return 'virement';
  return null;
}

/** 4 derniers chiffres de la carte réglée par une ligne « Relevé différé Carte 4810********6565 ». */
export function carteRegleeBourso(libelle: string): string | null {
  const m = /carte\s+\d{4}\*{4,}(\d{4})/i.exec(libelle);
  return m ? m[1] : null;
}

/** Complète la nature et la carte réglée des opérations importées avant que l'importeur les fournisse. */
export function completerNatureOperations(db: DB): void {
  const rows = db.prepare('SELECT id, card_id, libelle_brut FROM "transaction" WHERE nature_op IS NULL').all() as {
    id: number; card_id: number | null; libelle_brut: string;
  }[];
  const set = db.prepare('UPDATE main."transaction" SET nature_op = ?, carte_reglee = ? WHERE id = ?');
  for (const r of rows) set.run(natureBourso(r.libelle_brut), r.card_id ? null : carteRegleeBourso(r.libelle_brut), r.id);
}

/**
 * Extrait la date d'achat d'un libellé carte : "CARTE 30/11/26 CARREFOUR" ou "AVOIR 05/11/26 VINTED".
 * L'année sur deux chiffres est rapprochée de la date de comptabilisation (un achat du 30/12
 * compté le 02/01 appartient à l'année précédente).
 */
export function extractPurchaseDate(libelle: string, dateOp: string): string | null {
  const m = /^\s*(?:CARTE|AVOIR)\s+(\d{2})\/(\d{2})\/(\d{2})\b/i.exec(libelle);
  if (!m) return null;
  const opYear = Number(dateOp.slice(0, 4));
  let year = Math.floor(opYear / 100) * 100 + Number(m[3]);
  if (year > opYear + 1) year -= 100;
  try {
    return checkDate(`${year}-${m[2]}-${m[1]}`, libelle);
  } catch {
    return null;
  }
}

const CARD_NUMBER = /^\d{4}\*{4,}(\d{4})$/;

/** Découpe une ligne CSV `;` en tenant compte des guillemets ("" = guillemet échappé). */
export function splitLine(line: string): { cells: string[]; quoted: boolean } {
  const cells: string[] = [];
  let cur = '';
  let inQuotes = false;
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (inQuotes) {
      if (c === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else inQuotes = false;
      } else cur += c;
    } else if (c === '"') {
      inQuotes = true;
      quoted = true;
    } else if (c === ';') {
      cells.push(cur);
      cur = '';
    } else cur += c;
  }
  cells.push(cur);
  return { cells, quoted };
}

/** Découpe le fichier en lignes logiques (un champ entre guillemets peut contenir un saut de ligne). */
function logicalLines(text: string): { text: string; line: number }[] {
  const out: { text: string; line: number }[] = [];
  const physical = text.split(/\r?\n/);
  let buf: string | null = null;
  let start = 0;
  physical.forEach((l, i) => {
    if (buf === null) {
      buf = l;
      start = i + 1;
    } else buf += '\n' + l;
    const quotes = (buf.match(/"/g) || []).length;
    if (quotes % 2 === 0) {
      out.push({ text: buf, line: start });
      buf = null;
    }
  });
  if (buf !== null) out.push({ text: buf, line: start });
  return out;
}

const nullIfEmpty = (s: string | undefined) => {
  const t = (s ?? '').trim();
  return t === '' ? null : t;
};

export function parseBoursoCsv(content: string): ParseResult {
  const text = content.replace(/^﻿/, '');
  const rows: CsvRow[] = [];
  const errors: ParseResult['errors'] = [];
  const formats = new Set<'brut' | 'livret'>();

  for (const { text: raw, line } of logicalLines(text)) {
    if (raw.replace(/[;\s]/g, '') === '') continue; // lignes vides ;;;;;;;;;;;
    const { cells } = splitLine(raw);
    const c = cells.map((x) => x.trim());
    if (line === 1 || /^date/i.test(c[0] ?? '')) {
      if (/^date/i.test(c[0] ?? '')) continue; // en-tête
    }
    if (c.length < 11) {
      errors.push({ line, message: `${c.length} colonnes au lieu de 12` });
      continue;
    }
    try {
      formats.add(/^\d{4}-/.test(c[0]) ? 'livret' : 'brut');
      const dateOp = parseDate(c[0]);
      const numero = c[8].replace(/\s/g, '');
      const card = CARD_NUMBER.exec(numero);
      const isCard = !!card;
      const libelle = c[2].replace(/\s+/g, ' ');
      rows.push({
        line,
        dateOp,
        dateValeur: c[1] ? parseDate(c[1]) : null,
        libelle,
        libelleSuggere: nullIfEmpty(c[3]),
        ...bankCategory(c[4], c[5]),
        sourceCategorie: 'bourso',
        montant: parseAmountFr(c[6]),
        commentaire: nullIfEmpty(c[7]),
        numero,
        libelleCompte: c[9],
        solde: isCard ? null : parseBalance(c[10] ?? ''),
        pointage: c[11] === 'Oui' ? true : c[11] === 'Non' ? false : null,
        isCard,
        last4: card ? card[1] : null,
        dateAchat: isCard ? extractPurchaseDate(libelle, dateOp) : null,
        nature: natureBourso(libelle),
        carteReglee: isCard ? null : carteRegleeBourso(libelle),
      });
    } catch (e) {
      errors.push({ line, message: (e as Error).message });
    }
  }
  const format = formats.size === 0 ? 'vide' : formats.size === 2 ? 'mixte' : [...formats][0];
  return { rows, errors, format };
}

/**
 * Catégories que Bourso donne au fonctionnement du compte plutôt qu'à une dépense ou un revenu
 * (règlement du débit différé, crédit carte, virements reçus ou émis, mouvements internes) : elles
 * ne deviennent pas des catégories de l'application. Le type de l'opération (règlement carte,
 * transfert interne) est reconnu ailleurs ; un virement reçu prend sa catégorie par une règle.
 */
const TECHNICAL_CATEGORY =
  /^(pr[ée]l[èe]vements? (de )?cartes?( [àa])? d[ée]bit diff[ée]r[ée]|cr[ée]dits? cartes?|virements?( (re[çc]us?|[ée]mis))?( de comptes? [àa] comptes?)?|mouvements? internes?( (d[ée]biteurs?|cr[ée]diteurs?))?)$/i;

/** Catégorie et catégorie parente d'une ligne, sans les catégories techniques ni « Non catégorisé ». */
export function bankCategory(categorie: string | undefined, parente: string | undefined): { categorie: string | null; categorieParente: string | null } {
  const raw = nullIfEmpty(parente);
  // Sous « Non catégorisé », Bourso range les lignes techniques : rien à reprendre.
  if (raw && /^non cat[ée]goris[ée]$/i.test(raw)) return { categorie: null, categorieParente: null };
  const cat = normalizeCategory(categorie);
  if (!cat || TECHNICAL_CATEGORY.test(cat)) return { categorie: null, categorieParente: null };
  const parent = normalizeCategory(parente);
  return { categorie: cat, categorieParente: parent && !TECHNICAL_CATEGORY.test(parent) ? parent : null };
}

/** Bourso renvoie « Non catégorisé » quand il ne sait pas : traité comme sans catégorie. */
function normalizeCategory(s: string | undefined): string | null {
  const t = nullIfEmpty(s);
  if (!t || /^non cat[ée]goris[ée]$/i.test(t)) return null;
  return t;
}

/**
 * Empreinte de dédoublonnage : compte + date opération + montant + libellé brut
 * + rang d'occurrence de ce quadruplet dans le fichier (des doublons légitimes existent).
 */
export function fingerprints(rows: CsvRow[]): string[] {
  const seen = new Map<string, number>();
  return rows.map((r) => {
    // Un identifiant fourni par la banque suffit : il reste stable d'une synchronisation à l'autre.
    if (r.idExterne) return `id|${r.idExterne}`;
    const key = [r.numero, r.dateOp, r.montant, r.libelle].join('|');
    const rank = seen.get(key) ?? 0;
    seen.set(key, rank + 1);
    return `${key}|${rank}`;
  });
}
