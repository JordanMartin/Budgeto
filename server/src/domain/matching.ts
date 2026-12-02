/**
 * Algorithmes purs (sans base) : rapprochement des règlements carte, appariement
 * des transferts internes, recalcul des soldes. Testés unitairement.
 */

// ---------------------------------------------------------------------------
// Règlements carte (débit différé)
// ---------------------------------------------------------------------------

export interface CardOp {
  id: number;
  dateOp: string;
  montant: number;
}
export interface SettlementLine {
  id: number;
  dateOp: string;
  montant: number;
}
export interface SettlementResult {
  settlementTxId: number;
  matched: boolean;
  opIds: number[];
}

/**
 * Chaque ligne de règlement solde, dans l'ordre chronologique, le lot d'opérations carte
 * non réglées de même signe dont la somme est égale à son montant, au centime.
 * Le cycle ne suit pas le mois calendaire : on rapproche par montant, jamais par mois.
 *
 * Le lot est une suite contiguë (en ordre chronologique) d'opérations non réglées,
 * comptées au plus tard le jour du règlement. On essaie d'abord le lot qui commence à la
 * plus ancienne opération non réglée ; à défaut on accepte d'en sauter au début (opérations
 * orphelines en début d'historique, dont le règlement précède le premier import).
 */
export function matchSettlements(ops: CardOp[], lines: SettlementLine[]): SettlementResult[] {
  const sorted = [...ops].sort((a, b) => a.dateOp.localeCompare(b.dateOp) || a.id - b.id);
  const settled = new Set<number>();
  const results: SettlementResult[] = [];
  const orderedLines = [...lines].sort((a, b) => a.dateOp.localeCompare(b.dateOp) || a.id - b.id);

  for (const line of orderedLines) {
    const sign = Math.sign(line.montant);
    const pool = sorted.filter(
      (o) => !settled.has(o.id) && Math.sign(o.montant) === sign && o.dateOp <= line.dateOp,
    );
    const lot = findContiguousLot(pool, line.montant);
    if (lot) {
      lot.forEach((o) => settled.add(o.id));
      results.push({ settlementTxId: line.id, matched: true, opIds: lot.map((o) => o.id) });
    } else {
      results.push({ settlementTxId: line.id, matched: false, opIds: [] });
    }
  }
  return results;
}

function findContiguousLot(pool: CardOp[], target: number): CardOp[] | null {
  if (target === 0) return null;
  for (let start = 0; start < pool.length; start++) {
    let sum = 0;
    for (let end = start; end < pool.length; end++) {
      sum += pool[end].montant;
      if (sum === target) {
        // Prolonger tant que des opérations de montant nul suivent n'a pas de sens : on s'arrête.
        return pool.slice(start, end + 1);
      }
      if (Math.abs(sum) > Math.abs(target)) break;
    }
  }
  return null;
}

/** Libellé d'une ligne de règlement : « Relevé différé Carte 4810********6565 », « Crédit Carte … ». */
export function settlementLast4(libelle: string): string | null {
  const m = /carte\s+\d{4}\*{4,}(\d{4})/i.exec(libelle);
  return m ? m[1] : null;
}

// ---------------------------------------------------------------------------
// Transferts internes entre comptes suivis
// ---------------------------------------------------------------------------

export interface TransferCandidate {
  id: number;
  accountId: number;
  dateOp: string;
  montant: number;
}
export interface TransferPairing {
  pairs: { outId: number; inId: number }[];
  /** Sorties pour lesquelles plusieurs entrées sont possibles (ou l'inverse). */
  ambiguous: { outId: number; inIds: number[] }[];
}

export const TRANSFER_WINDOW_DAYS = 3;

export function daysBetween(a: string, b: string): number {
  return Math.abs(Date.parse(a + 'T00:00:00Z') - Date.parse(b + 'T00:00:00Z')) / 86_400_000;
}

/**
 * Appariement : même montant opposé, dates à ±3 jours, comptes différents.
 * Une paire n'est retenue automatiquement que si chaque côté n'a qu'un seul candidat.
 */
export function pairTransfers(txs: TransferCandidate[]): TransferPairing {
  const outs = txs.filter((t) => t.montant < 0);
  const ins = txs.filter((t) => t.montant > 0);
  const candidatesOf = new Map<number, TransferCandidate[]>();
  const reverse = new Map<number, TransferCandidate[]>();
  for (const o of outs) {
    const c = ins.filter(
      (i) => i.montant === -o.montant && i.accountId !== o.accountId && daysBetween(i.dateOp, o.dateOp) <= TRANSFER_WINDOW_DAYS,
    );
    candidatesOf.set(o.id, c);
    for (const i of c) reverse.set(i.id, [...(reverse.get(i.id) ?? []), o]);
  }
  const pairs: TransferPairing['pairs'] = [];
  const ambiguous: TransferPairing['ambiguous'] = [];
  for (const o of outs) {
    const c = candidatesOf.get(o.id)!;
    if (c.length === 0) continue;
    if (c.length === 1 && (reverse.get(c[0].id) ?? []).length === 1) pairs.push({ outId: o.id, inId: c[0].id });
    else ambiguous.push({ outId: o.id, inIds: c.map((i) => i.id) });
  }
  return { pairs, ambiguous };
}

// ---------------------------------------------------------------------------
// Contrôle des soldes
// ---------------------------------------------------------------------------

export interface BalanceTx {
  dateValeur: string;
  montant: number;
}
export interface BalancePoint {
  date: string;
  montant: number;
}
export interface BalanceGap {
  date: string;
  attendu: number;
  calcule: number;
}

/**
 * Bourso calcule le solde en date de valeur : un virement du 27 avec valeur au 26
 * compte dès le 26. On recalcule le solde de fin de journée à chaque date connue,
 * ancré sur le plus ancien solde fourni, et on signale tout écart.
 */
export function checkBalances(txs: BalanceTx[], snapshots: BalancePoint[]): BalanceGap[] {
  if (snapshots.length === 0) return [];
  const snaps = [...snapshots].sort((a, b) => a.date.localeCompare(b.date));
  const sorted = [...txs].sort((a, b) => a.dateValeur.localeCompare(b.dateValeur));
  const sumUpTo = (d: string) => sorted.reduce((s, t) => (t.dateValeur <= d ? s + t.montant : s), 0);
  const anchor = snaps[0].montant - sumUpTo(snaps[0].date);
  // Un écart se propage à toutes les dates suivantes : on ne signale que la date où il
  // apparaît (ou change de montant), pour pointer l'opération manquante.
  const gaps: BalanceGap[] = [];
  let previousDelta = 0;
  for (const s of snaps.slice(1)) {
    const calcule = anchor + sumUpTo(s.date);
    const delta = s.montant - calcule;
    if (delta !== previousDelta) {
      if (delta !== 0) gaps.push({ date: s.date, attendu: s.montant, calcule });
      previousDelta = delta;
    }
  }
  return gaps;
}
