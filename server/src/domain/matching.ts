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
  libelle?: string;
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

/** Libellés qui ne sont jamais un virement entre comptes : prélèvement, carte, retrait, chèque. */
const NOT_TRANSFER = /^\s*(PRLV|CARTE|AVOIR|RETRAIT|CHQ|CHEQUE|REMISE)\b/i;

const norm = (s: string | undefined) => (s ?? '').toUpperCase().replace(/\s+/g, ' ').trim();

/** Bourso reprend le même libellé des deux côtés d'un virement interne, parfois tronqué d'un côté. */
export function sameTransferLabel(a: string | undefined, b: string | undefined): boolean {
  const x = norm(a);
  const y = norm(b);
  if (!x || !y) return false;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  return short.length >= 8 && long.startsWith(short);
}

/**
 * Appariement : même montant opposé, dates à ±3 jours, comptes différents, hors prélèvements
 * et opérations carte. Entre plusieurs candidats, on préfère le même libellé puis, entre libellés
 * identiques, la date la plus proche ; une paire est retenue quand chacun est le meilleur choix de l'autre. Des
 * opérations indiscernables (même compte, date, montant et libellé) sont interchangeables :
 * on les apparie dans l'ordre. Le reste est signalé comme ambigu.
 */
export function pairTransfers(txs: TransferCandidate[]): TransferPairing {
  const usable = txs.filter((t) => !NOT_TRANSFER.test(t.libelle ?? ''));
  const outs = usable.filter((t) => t.montant < 0);
  const ins = usable.filter((t) => t.montant > 0);
  const cand = new Map<number, TransferCandidate[]>();
  const rev = new Map<number, TransferCandidate[]>();
  for (const o of outs) {
    const c = ins.filter((i) => i.montant === -o.montant && i.accountId !== o.accountId && daysBetween(i.dateOp, o.dateOp) <= TRANSFER_WINDOW_DAYS);
    cand.set(o.id, c);
    for (const i of c) rev.set(i.id, [...(rev.get(i.id) ?? []), o]);
  }
  // Coût d'une paire : la date ne départage que des libellés identiques ; sans libellé commun,
  // tous les candidats se valent et il faut un candidat unique (sinon : ambigu, on ne devine pas).
  const cost = (o: TransferCandidate, i: TransferCandidate) => (sameTransferLabel(o.libelle, i.libelle) ? daysBetween(o.dateOp, i.dateOp) : 10);
  const twin = (a: TransferCandidate, b: TransferCandidate) => a.accountId === b.accountId && a.dateOp === b.dateOp && a.montant === b.montant && norm(a.libelle) === norm(b.libelle);

  const takenOut = new Set<number>();
  const takenIn = new Set<number>();
  const pairs: TransferPairing['pairs'] = [];
  const best = <T extends TransferCandidate>(from: TransferCandidate, list: T[], taken: Set<number>, c: (x: T) => number): T | null => {
    const open = list.filter((x) => !taken.has(x.id));
    if (open.length === 0) return null;
    const min = Math.min(...open.map(c));
    const top = open.filter((x) => c(x) === min);
    // Plusieurs ex aequo : acceptable seulement s'ils sont indiscernables.
    return top.every((x) => twin(x, top[0])) ? top[0] : null;
  };
  for (let changed = true; changed; ) {
    changed = false;
    for (const o of outs) {
      if (takenOut.has(o.id)) continue;
      const i = best(o, cand.get(o.id)!, takenIn, (x) => cost(o, x));
      if (!i) continue;
      const back = best(i, rev.get(i.id)!, takenOut, (x) => cost(x, i));
      if (!back || !twin(back, o)) continue;
      pairs.push({ outId: o.id, inId: i.id });
      takenOut.add(o.id);
      takenIn.add(i.id);
      changed = true;
    }
  }
  // Sorties jumelles (ex. deux virements identiques du livret vers deux comptes) : si leurs
  // meilleurs candidats sont exactement autant de crédits qui ne visent qu'elles, l'ordre importe peu.
  for (const o of outs) {
    if (takenOut.has(o.id)) continue;
    const group = outs.filter((x) => !takenOut.has(x.id) && twin(x, o));
    const open = cand.get(o.id)!.filter((i) => !takenIn.has(i.id));
    if (open.length === 0) continue;
    const min = Math.min(...open.map((i) => cost(o, i)));
    const top = open.filter((i) => cost(o, i) === min);
    const closed = top.every((i) => {
      const rivals = rev.get(i.id)!.filter((x) => !takenOut.has(x.id));
      const m = Math.min(...rivals.map((x) => cost(x, i)));
      return rivals.filter((x) => cost(x, i) === m).every((x) => twin(x, o));
    });
    if (min >= 10 || top.length !== group.length || !closed) continue;
    group.forEach((g, k) => {
      pairs.push({ outId: g.id, inId: top[k].id });
      takenOut.add(g.id);
      takenIn.add(top[k].id);
    });
  }
  const ambiguous: TransferPairing['ambiguous'] = [];
  for (const o of outs) {
    if (takenOut.has(o.id)) continue;
    const c = cand.get(o.id)!.filter((i) => !takenIn.has(i.id));
    if (c.length) ambiguous.push({ outId: o.id, inIds: c.map((i) => i.id) });
  }
  return { pairs, ambiguous };
}

// ---------------------------------------------------------------------------
// Contrôle des soldes
// ---------------------------------------------------------------------------

export interface BalanceTx {
  /** Date d'opération. */
  dateOp: string;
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
 * La colonne solde d'une ligne Bourso est le solde en fin de journée à la date de
 * valeur de la ligne, les opérations étant comptées par date d'opération : un virement
 * passé le lundi avec valeur au samedi porte le solde du samedi, sans lui-même.
 * Les soldes sont donc enregistrés à la date de valeur et recalculés ici en cumulant
 * les opérations par date d'opération, ancrés sur le plus ancien solde fourni.
 * Vérifié sur 4 comptes réels (2022-2026) le 2026-12-02.
 */
export function checkBalances(txs: BalanceTx[], snapshots: BalancePoint[]): BalanceGap[] {
  if (snapshots.length === 0) return [];
  const snaps = [...snapshots].sort((a, b) => a.date.localeCompare(b.date));
  const sumUpTo = (d: string) => txs.reduce((s, t) => (t.dateOp <= d ? s + t.montant : s), 0);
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
