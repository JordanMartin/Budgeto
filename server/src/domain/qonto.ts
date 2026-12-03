/**
 * Parseur des exports CSV de transactions Qonto (« Exporter » depuis la liste des transactions).
 *
 * Qonto exporte en anglais ou en français selon la langue du compte, avec des colonnes qu'on
 * peut choisir (export personnalisé) : les colonnes sont donc repérées par leur en-tête, jamais
 * par leur position. Séparateur `,` ou `;` (détecté sur l'en-tête), dates JJ-MM-AAAA ou
 * JJ/MM/AAAA avec heure, ou ISO ; montants signés à point ou virgule décimale.
 *
 * Tout ce qui est propre à Qonto s'arrête ici : chaque ligne devient une CsvRow ordinaire,
 * avec un libellé brut aux préfixes usuels (CARTE, PRLV, VIR, CHQ, FRAIS) dérivés du moyen
 * de paiement, pour que règles et rapprochements la traitent comme n'importe quelle opération.
 */
import { checkDateIso, logicalLines, nullIfEmpty, splitLine, type CsvRow, type ParseResult } from './csv.js';

/** Minuscules, sans accents ni espaces superflus, apostrophes unifiées. */
export function normHeader(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[’`]/g, "'")
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

type Col =
  | 'statut' | 'dateOp' | 'dateOpLocal' | 'dateReglement' | 'dateReglementLocal' | 'montant' | 'debit' | 'credit' | 'sens'
  | 'devise' | 'contrepartie' | 'moyen' | 'categorie' | 'note' | 'reference' | 'id' | 'iban' | 'nomCompte';

/** En-têtes reconnus (normalisés), anglais puis français. Le premier qui correspond l'emporte. */
const COLUMNS: { col: Col; test: (h: string) => boolean }[] = [
  { col: 'statut', test: (h) => h === 'status' || h === 'statut' },
  { col: 'dateReglementLocal', test: (h) => /^(settlement date|date de (la )?valeur|date de reglement)/.test(h) && h.includes('local') },
  { col: 'dateReglement', test: (h) => /^(settlement date|date de (la )?valeur|date de reglement)/.test(h) },
  { col: 'dateOpLocal', test: (h) => /^(operation date|date de l'operation|date d'operation|date de la transaction)/.test(h) && h.includes('local') },
  { col: 'dateOp', test: (h) => /^(operation date|date de l'operation|date d'operation|date de la transaction|date)( \(utc\))?$/.test(h) },
  {
    col: 'montant',
    test: (h) => /^(total amount|montant total|amount|montant)\b/.test(h) && !/local|excl|\(ht\)|hors tax/.test(h) && !/^montant (total )?(de |de la )?tva/.test(h),
  },
  { col: 'debit', test: (h) => h === 'debit' || h === 'debit (eur)' },
  { col: 'credit', test: (h) => h === 'credit' || h === 'credit (eur)' },
  { col: 'sens', test: (h) => h === 'side' || h === 'sens' || h === 'debit/credit' },
  { col: 'devise', test: (h) => h === 'currency' || h === 'devise' },
  { col: 'contrepartie', test: (h) => /^(counterparty name|nom de la contrepartie|counterparty|contrepartie|label|libelle)$/.test(h) },
  { col: 'moyen', test: (h) => /^(payment method|moyen de paiement|methode de paiement|mode de paiement|type d'operation|operation type)$/.test(h) },
  { col: 'categorie', test: (h) => /^(category|categorie)$/.test(h) },
  { col: 'note', test: (h) => /^(note|internal note|note interne|commentaire)$/.test(h) },
  { col: 'reference', test: (h) => /^(reference|reference\/message|message|motif)$/.test(h) },
  { col: 'id', test: (h) => /^(transaction id|id de (la )?transaction|identifiant de (la )?transaction|id)$/.test(h) },
  { col: 'iban', test: (h) => /\biban\b/.test(h) && !/counterparty|contrepartie|beneficiaire|emetteur/.test(h) },
  { col: 'nomCompte', test: (h) => /^(account name|nom du compte|account|compte|bank account|compte bancaire)$/.test(h) },
];

function mapHeader(cells: string[]): Partial<Record<Col, number>> {
  const map: Partial<Record<Col, number>> = {};
  cells.forEach((raw, i) => {
    const h = normHeader(raw);
    const hit = COLUMNS.find((c) => map[c.col] === undefined && c.test(h));
    if (hit) map[hit.col] = i;
  });
  return map;
}

/** Séparateur de l'en-tête : celui qui découpe le plus de cellules. */
function detectSeparator(header: string): string {
  const count = (sep: string) => splitLine(header, sep).cells.length;
  return count(';') >= count(',') ? ';' : ',';
}

/** L'en-tête ressemble-t-il à un export Qonto ? (statut + contrepartie + montant total) */
export function looksLikeQonto(content: string): boolean {
  const first = content.replace(/^﻿/, '').split(/\r?\n/, 1)[0] ?? '';
  const h = mapHeader(splitLine(first, detectSeparator(first)).cells);
  return h.statut !== undefined && h.contrepartie !== undefined && (h.montant !== undefined || h.debit !== undefined);
}

/** "12.50", "-1,234.56", "1 234,56", "-29,9 €" → centimes. */
export function parseAmountAny(input: string): number {
  let s = input.replace(/[\s  €]|EUR/gi, '').replace(/^\+/, '');
  if (s === '') throw new Error('Montant vide');
  const lastComma = s.lastIndexOf(',');
  const lastDot = s.lastIndexOf('.');
  if (lastComma >= 0 && lastDot >= 0) {
    // Le dernier séparateur est le séparateur décimal, l'autre sert aux milliers.
    s = lastComma > lastDot ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  } else if (lastComma >= 0) {
    s = /,\d{1,2}$/.test(s) && s.indexOf(',') === lastComma ? s.replace(',', '.') : s.replace(/,/g, '');
  }
  if (!/^-?\d+(\.\d+)?$/.test(s)) throw new Error(`Montant illisible : « ${input} »`);
  return Math.round(Number(s) * 100);
}

/** "31-01-2026 09:30:00", "31/01/2026", "2026-01-31T09:30:00.000Z", "2026-01-31 09:30" → "2026-01-31". */
export function parseDateAny(input: string): string {
  const s = input.trim();
  let m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})\b/.exec(s);
  if (m) return checkDateIso(`${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`, input);
  m = /^(\d{4})-(\d{2})-(\d{2})(?![\d])/.exec(s);
  if (m) return checkDateIso(`${m[1]}-${m[2]}-${m[3]}`, input);
  throw new Error(`Date illisible : « ${input} »`);
}

/** Statuts d'opérations pas (ou plus) comptabilisées : en cours, refusées, annulées. */
const SKIPPED_STATUS = /pending|processing|en cours|en attente|declin|refus|revers|revert|annul|cancel|rejet|reject|failed|echou/;

/** Préfixe de libellé selon le moyen de paiement (valeurs anglaises de Qonto ou libellés français). */
function prefixOf(moyen: string): string {
  const m = normHeader(moyen);
  if (!m) return '';
  if (/card|carte/.test(m)) return 'CARTE';
  if (/direct.?debit|prelevement/.test(m)) return 'PRLV';
  if (/transfer|virement/.test(m)) return 'VIR';
  if (/check|cheque/.test(m)) return 'CHQ';
  if (/withdraw|retrait/.test(m)) return 'RETRAIT';
  if (/fee|frais|subscription|abonnement/.test(m)) return 'FRAIS';
  return '';
}

/** Catégorie du fichier : "restaurant_and_bar" → "Restaurant and bar" ; « autre » ou vide → aucune. */
function categoryOf(raw: string | undefined): string | null {
  const t = nullIfEmpty(raw);
  if (!t) return null;
  if (/^(other|others|autre|autres|other_expense|other_income|uncategorized|non categorise|non cat[ée]goris[ée]e?)$/i.test(normHeader(t).replace(/ /g, '_')) || /^non cat/i.test(normHeader(t)))
    return null;
  if (/^[a-z0-9_]+$/.test(t)) {
    const words = t.replace(/_/g, ' ');
    return words.charAt(0).toUpperCase() + words.slice(1);
  }
  return t;
}

export function parseQontoCsv(content: string): ParseResult {
  const text = content.replace(/^﻿/, '');
  const rows: CsvRow[] = [];
  const errors: ParseResult['errors'] = [];
  let ecartees = 0;
  const lines = logicalLines(text);
  const headerIdx = lines.findIndex((l) => l.text.trim() !== '');
  if (headerIdx < 0) return { rows, errors, format: 'vide', ecartees };
  const sep = detectSeparator(lines[headerIdx].text);
  const h = mapHeader(splitLine(lines[headerIdx].text, sep).cells);
  if (h.montant === undefined && h.debit === undefined) {
    errors.push({ line: lines[headerIdx].line, message: 'Colonne de montant introuvable dans l’en-tête' });
    return { rows, errors, format: 'qonto', ecartees };
  }
  const dateCols = [h.dateReglementLocal, h.dateReglement, h.dateOpLocal, h.dateOp];
  if (dateCols.every((c) => c === undefined)) {
    errors.push({ line: lines[headerIdx].line, message: 'Colonne de date introuvable dans l’en-tête' });
    return { rows, errors, format: 'qonto', ecartees };
  }

  for (const { text: raw, line } of lines.slice(headerIdx + 1)) {
    if (raw.replace(new RegExp(`[${sep}\\s"]`, 'g'), '') === '') continue;
    const c = splitLine(raw, sep).cells.map((x) => x.trim());
    const get = (col: Col) => (h[col] === undefined ? '' : (c[h[col]!] ?? ''));
    try {
      if (SKIPPED_STATUS.test(normHeader(get('statut')))) {
        ecartees++;
        continue;
      }
      const devise = get('devise');
      if (devise && !/^(eur|€)$/i.test(devise)) throw new Error(`Devise non prise en charge : ${devise}`);
      const reglement = get('dateReglementLocal') || get('dateReglement');
      const operation = get('dateOpLocal') || get('dateOp');
      if (!reglement && !operation) throw new Error('Date manquante');
      const dateValeur = reglement ? parseDateAny(reglement) : null;
      const dateOperation = operation ? parseDateAny(operation) : null;
      const dateOp = dateValeur ?? dateOperation!;

      let montant: number;
      if (h.montant !== undefined && get('montant') !== '') {
        montant = parseAmountAny(get('montant'));
        const sens = normHeader(get('sens'));
        if (/^(debit|sortie|out)/.test(sens)) montant = -Math.abs(montant);
        else if (/^(credit|entree|in)/.test(sens)) montant = Math.abs(montant);
      } else {
        const debit = get('debit') ? Math.abs(parseAmountAny(get('debit'))) : 0;
        const credit = get('credit') ? Math.abs(parseAmountAny(get('credit'))) : 0;
        montant = credit - debit;
      }
      if (montant === 0) {
        ecartees++;
        continue;
      }

      const contrepartie = get('contrepartie').replace(/\s+/g, ' ');
      const reference = get('reference').replace(/\s+/g, ' ');
      const prefix = prefixOf(get('moyen'));
      const libelle = [prefix, contrepartie, reference && reference !== contrepartie ? reference : ''].filter(Boolean).join(' ') || '(sans libellé)';
      const iban = get('iban').replace(/\s/g, '').toUpperCase();
      const nomCompte = get('nomCompte');
      rows.push({
        line,
        dateOp,
        dateValeur,
        libelle,
        libelleSuggere: contrepartie || null,
        categorie: categoryOf(get('categorie')),
        categorieParente: null,
        montant,
        commentaire: nullIfEmpty(get('note')),
        numero: iban || nomCompte,
        libelleCompte: nomCompte || (iban ? `Qonto ${iban.slice(-4)}` : 'Qonto'),
        solde: null,
        pointage: null,
        isCard: false,
        last4: null,
        // Date du paiement quand il est réglé plus tard (paiement carte) : elle porte le budget.
        dateAchat: dateOperation && dateValeur && dateOperation !== dateValeur ? dateOperation : null,
        idExterne: nullIfEmpty(get('id')),
      });
    } catch (e) {
      errors.push({ line, message: (e as Error).message });
    }
  }
  return { rows, errors, format: rows.length || errors.length ? 'qonto' : 'vide', ecartees };
}
