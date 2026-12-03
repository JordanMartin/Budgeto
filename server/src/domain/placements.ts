import type { DB } from '../db.js';
import { addDays, today } from './queries.js';

/**
 * Placements : titres détenus sur un compte, suivis par mouvements (achats, ventes) et valorisés
 * par le dernier cours connu. Le prix de revient unitaire (PRU) est la moyenne pondérée des achats,
 * frais compris, comme le calculent les courtiers français : une vente ne change pas le PRU et
 * dégage une plus-value réalisée.
 */

export class PlacementError extends Error {}

export const INSTRUMENT_TYPES = ['action', 'etf', 'fonds', 'crypto', 'obligation', 'autre'] as const;
export type InstrumentType = (typeof INSTRUMENT_TYPES)[number];

/** Un cours plus vieux que ce nombre de jours est signalé dans Anomalies. */
export const STALE_PRICE_DAYS = 31;

const EPS = 1e-9;
const roundQty = (q: number) => Math.round(q * 1e8) / 1e8;

export interface Movement {
  id: number;
  account_id: number;
  instrument_id: number;
  date: string;
  sens: 'achat' | 'vente';
  quantite: number;
  montant: number;
  frais: number;
  note: string | null;
}

export interface Instrument {
  id: number;
  nom: string;
  code: string | null;
  isin: string | null;
  type: InstrumentType;
  source_cours: string;
}

export interface LastPrice {
  cours: number;
  date: string;
  /** « manuel » : cours saisi ; « mouvement » : prix du dernier achat ou de la dernière vente, faute de cours plus récent. */
  source: 'manuel' | 'mouvement';
}

/** Quantité, coût et PRU après une suite de mouvements (triés par date). Lève une erreur si une vente dépasse la quantité détenue. */
export function computePosition(movements: Pick<Movement, 'date' | 'sens' | 'quantite' | 'montant' | 'frais'>[]) {
  let quantite = 0;
  let cout = 0; // centimes, frais d'achat compris
  let realise = 0; // centimes
  let investi = 0; // somme des achats frais compris
  for (const m of [...movements].sort((a, b) => a.date.localeCompare(b.date))) {
    if (m.sens === 'achat') {
      quantite = roundQty(quantite + m.quantite);
      cout += m.montant + m.frais;
      investi += m.montant + m.frais;
    } else {
      if (m.quantite > quantite + EPS) throw new PlacementError(`Vente du ${m.date} : ${fmtQty(m.quantite)} titres vendus pour ${fmtQty(quantite)} détenus.`);
      const part = quantite > EPS ? Math.round((cout * m.quantite) / quantite) : 0;
      realise += m.montant - m.frais - part;
      cout -= part;
      quantite = roundQty(quantite - m.quantite);
      if (quantite < EPS) {
        quantite = 0;
        cout = 0;
      }
    }
  }
  return { quantite, cout, pru: quantite > 0 ? cout / quantite / 100 : null, realise, investi };
}

const fmtQty = (q: number) => q.toLocaleString('fr-FR', { maximumFractionDigits: 8 });

/** Dernier cours d'un titre : le cours saisi le plus récent, ou à défaut le prix d'un mouvement plus récent. */
export function lastPrice(db: DB, instrumentId: number): LastPrice | null {
  const q = db.prepare('SELECT cours, date FROM price_quote WHERE instrument_id = ? ORDER BY date DESC LIMIT 1').get(instrumentId) as
    | { cours: number; date: string }
    | undefined;
  const m = db
    .prepare('SELECT montant, quantite, date FROM position_movement WHERE instrument_id = ? AND montant > 0 ORDER BY date DESC, id DESC LIMIT 1')
    .get(instrumentId) as { montant: number; quantite: number; date: string } | undefined;
  if (m && (!q || m.date > q.date)) return { cours: m.montant / m.quantite / 100, date: m.date, source: 'mouvement' };
  return q ? { ...q, source: 'manuel' } : null;
}

export interface PositionLine {
  instrument: Instrument;
  quantite: number;
  pru: number | null;
  cout: number;
  cours: LastPrice | null;
  valeur: number;
  plusValue: number;
  plusValuePct: number | null;
  realise: number;
  ancien: boolean;
  nbMouvements: number;
}

export interface AccountPositions {
  accountId: number;
  nom: string;
  type: string;
  institution: string | null;
  proprietaire: string | null;
  groupe: string;
  lignes: PositionLine[];
  soldees: PositionLine[];
  liquidites: number;
  liquiditesDate: string | null;
  valeurTitres: number;
  cout: number;
  total: number;
  plusValue: number;
  realise: number;
  /** Date du plus ancien cours utilisé par une ligne détenue. */
  coursAu: string | null;
  ancien: boolean;
}

function instrumentsById(db: DB): Map<number, Instrument> {
  return new Map((db.prepare('SELECT id, nom, code, isin, type, source_cours FROM instrument').all() as Instrument[]).map((i) => [i.id, i]));
}

export function accountPositions(db: DB, accountId: number, ref = today()): AccountPositions | null {
  const a = db.prepare('SELECT id, nom, type, institution, proprietaire, groupe_360, liquidites, liquidites_date FROM account WHERE id = ?').get(accountId) as
    | Record<string, any>
    | undefined;
  if (!a) return null;
  const moves = db.prepare('SELECT * FROM position_movement WHERE account_id = ? ORDER BY date, id').all(accountId) as Movement[];
  const instruments = instrumentsById(db);
  const staleLimit = addDays(ref, -STALE_PRICE_DAYS);
  const byInstrument = new Map<number, Movement[]>();
  for (const m of moves) byInstrument.set(m.instrument_id, [...(byInstrument.get(m.instrument_id) ?? []), m]);

  const all: PositionLine[] = [...byInstrument.entries()].map(([iid, ms]) => {
    const p = computePosition(ms);
    const cours = lastPrice(db, iid);
    // Sans aucun cours, la ligne vaut son coût.
    const valeur = p.quantite > 0 ? (cours ? Math.round(p.quantite * cours.cours * 100) : p.cout) : 0;
    return {
      instrument: instruments.get(iid)!,
      quantite: p.quantite,
      pru: p.pru,
      cout: p.cout,
      cours,
      valeur,
      plusValue: valeur - p.cout,
      plusValuePct: p.cout > 0 ? (valeur - p.cout) / p.cout : null,
      realise: p.realise,
      ancien: p.quantite > 0 && (!cours || cours.date < staleLimit),
      nbMouvements: ms.length,
    };
  });
  const lignes = all.filter((l) => l.quantite > 0).sort((x, y) => y.valeur - x.valeur);
  const soldees = all.filter((l) => l.quantite === 0).sort((x, y) => x.instrument.nom.localeCompare(y.instrument.nom));
  const valeurTitres = lignes.reduce((s, l) => s + l.valeur, 0);
  const cout = lignes.reduce((s, l) => s + l.cout, 0);
  const dates = lignes.map((l) => l.cours?.date).filter((d): d is string => !!d).sort();
  const liquidites = a.liquidites ?? 0;
  return {
    accountId: a.id,
    nom: a.nom,
    type: a.type,
    institution: a.institution,
    proprietaire: a.proprietaire,
    groupe: a.groupe_360,
    lignes,
    soldees,
    liquidites,
    liquiditesDate: a.liquidites_date,
    valeurTitres,
    cout,
    total: valeurTitres + liquidites,
    plusValue: valeurTitres - cout,
    realise: all.reduce((s, l) => s + l.realise, 0),
    coursAu: dates[0] ?? null,
    ancien: lignes.some((l) => l.ancien),
  };
}

/** Comptes suivis par positions : ceux qui ont au moins un mouvement. */
export function trackedAccountIds(db: DB): Set<number> {
  return new Set(db.prepare('SELECT DISTINCT account_id FROM position_movement').pluck().all() as number[]);
}

/** Vue d'ensemble de l'écran Placements : comptes suivis et comptes du groupe Placements qui pourraient l'être. */
export function placementsOverview(db: DB, ref = today()) {
  const tracked = trackedAccountIds(db);
  const candidates = db
    .prepare("SELECT id FROM account WHERE actif = 1 AND (groupe_360 = 'placement' OR type IN ('pea', 'cto', 'crypto', 'assurance_vie', 'per')) ORDER BY nom")
    .pluck()
    .all() as number[];
  const ids = [...new Set([...tracked, ...candidates])];
  const comptes = ids.map((id) => ({ ...accountPositions(db, id, ref)!, suivi: tracked.has(id) }));
  const suivis = comptes.filter((c) => c.suivi);
  return {
    date: ref,
    total: suivis.reduce((s, c) => s + c.total, 0),
    cout: suivis.reduce((s, c) => s + c.cout, 0),
    plusValue: suivis.reduce((s, c) => s + c.plusValue, 0),
    realise: suivis.reduce((s, c) => s + c.realise, 0),
    comptes: comptes.sort((x, y) => Number(y.suivi) - Number(x.suivi) || y.total - x.total || x.nom.localeCompare(y.nom)),
    instruments: listInstruments(db, ref),
  };
}

/** Titres avec leur dernier cours et la quantité détenue tous comptes confondus. */
export function listInstruments(db: DB, ref = today()) {
  const staleLimit = addDays(ref, -STALE_PRICE_DAYS);
  const instruments = db.prepare('SELECT id, nom, code, isin, type, source_cours FROM instrument ORDER BY nom COLLATE NOCASE').all() as Instrument[];
  const moves = db.prepare('SELECT account_id, instrument_id, date, sens, quantite, montant, frais FROM position_movement').all() as Movement[];
  return instruments.map((i) => {
    const mine = moves.filter((m) => m.instrument_id === i.id);
    const accounts = [...new Set(mine.map((m) => m.account_id))];
    const quantite = roundQty(accounts.reduce((s, a) => s + computePosition(mine.filter((m) => m.account_id === a)).quantite, 0));
    const cours = lastPrice(db, i.id);
    return { ...i, quantite, cours, nbMouvements: mine.length, ancien: quantite > 0 && (!cours || cours.date < staleLimit) };
  });
}

// ---------------------------------------------------------------- Saisie

/** « 1 234,5678 » ou « 0.00012 » ou un nombre → nombre ; null si illisible. */
export function parseDecimal(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string') return null;
  const s = v.replace(/[\s  €]/g, '').replace('−', '-').replace(',', '.');
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  return Number(s);
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;

export interface InstrumentInput {
  nom?: unknown;
  code?: unknown;
  isin?: unknown;
  type?: unknown;
}

function cleanInstrument(b: InstrumentInput) {
  const nom = String(b.nom ?? '').trim();
  if (!nom) throw new PlacementError('Nom du titre obligatoire.');
  const type = INSTRUMENT_TYPES.includes(b.type as InstrumentType) ? (b.type as InstrumentType) : 'autre';
  const isin = String(b.isin ?? '').trim().toUpperCase() || null;
  if (isin && !/^[A-Z]{2}[A-Z0-9]{9}\d$/.test(isin)) throw new PlacementError('ISIN invalide : 2 lettres, 9 caractères et un chiffre de contrôle.');
  return { nom, code: String(b.code ?? '').trim().toUpperCase() || null, isin, type };
}

export function createInstrument(db: DB, b: InstrumentInput): number {
  const v = cleanInstrument(b);
  return Number(db.prepare('INSERT INTO instrument (nom, code, isin, type) VALUES (@nom, @code, @isin, @type)').run(v).lastInsertRowid);
}

export function updateInstrument(db: DB, id: number, b: InstrumentInput): void {
  const v = cleanInstrument(b);
  if (!db.prepare('UPDATE instrument SET nom = @nom, code = @code, isin = @isin, type = @type WHERE id = @id').run({ ...v, id }).changes)
    throw new PlacementError('Titre introuvable.');
}

export function deleteInstrument(db: DB, id: number): void {
  const n = db.prepare('SELECT COUNT(*) FROM position_movement WHERE instrument_id = ?').pluck().get(id) as number;
  if (n) throw new PlacementError(`Ce titre a ${n} mouvement${n > 1 ? 's' : ''} : supprimez-les d’abord.`);
  db.prepare('DELETE FROM instrument WHERE id = ?').run(id);
}

export function setPrice(db: DB, instrumentId: number, date: unknown, cours: unknown): void {
  const c = parseDecimal(cours);
  if (c == null || c < 0) throw new PlacementError('Cours illisible.');
  if (typeof date !== 'string' || !ISO.test(date)) throw new PlacementError('Date invalide.');
  if (!db.prepare('SELECT 1 FROM instrument WHERE id = ?').get(instrumentId)) throw new PlacementError('Titre introuvable.');
  db.prepare(`INSERT INTO price_quote (instrument_id, date, cours) VALUES (?, ?, ?)
    ON CONFLICT (instrument_id, date) DO UPDATE SET cours = excluded.cours, source = 'manuel'`).run(instrumentId, date, c);
}

export function priceHistory(db: DB, instrumentId: number) {
  return db.prepare('SELECT id, date, cours, source FROM price_quote WHERE instrument_id = ? ORDER BY date DESC').all(instrumentId);
}

export interface MovementInput {
  account_id?: unknown;
  instrument_id?: unknown;
  date?: unknown;
  sens?: unknown;
  quantite?: unknown;
  /** Prix unitaire en euros. */
  prix?: unknown;
  /** Montant total en centimes, à la place du prix unitaire. */
  montant?: unknown;
  /** Frais en centimes. */
  frais?: unknown;
  note?: unknown;
}

function cleanMovement(db: DB, b: MovementInput) {
  const account_id = Number(b.account_id);
  const instrument_id = Number(b.instrument_id);
  if (!db.prepare('SELECT 1 FROM account WHERE id = ?').get(account_id)) throw new PlacementError('Compte introuvable.');
  if (!db.prepare('SELECT 1 FROM instrument WHERE id = ?').get(instrument_id)) throw new PlacementError('Titre introuvable.');
  if (typeof b.date !== 'string' || !ISO.test(b.date)) throw new PlacementError('Date invalide.');
  const sens = b.sens === 'vente' ? 'vente' : 'achat';
  const quantite = parseDecimal(b.quantite);
  if (quantite == null || quantite <= 0) throw new PlacementError('Quantité illisible.');
  let montant: number | null;
  if (b.montant != null && b.montant !== '') montant = Math.round(Number(b.montant));
  else {
    const prix = parseDecimal(b.prix);
    montant = prix == null ? null : Math.round(prix * quantite * 100);
  }
  if (montant == null || !Number.isFinite(montant) || montant < 0) throw new PlacementError('Prix illisible.');
  const frais = b.frais == null || b.frais === '' ? 0 : Math.round(Number(b.frais));
  if (!Number.isFinite(frais) || frais < 0) throw new PlacementError('Frais illisibles.');
  const note = String(b.note ?? '').trim() || null;
  return { account_id, instrument_id, date: b.date, sens, quantite: roundQty(quantite), montant, frais, note };
}

/** Recalcule la ligne pour vérifier qu'aucune vente ne dépasse la quantité détenue. */
function checkLine(db: DB, accountId: number, instrumentId: number) {
  computePosition(db.prepare('SELECT * FROM position_movement WHERE account_id = ? AND instrument_id = ?').all(accountId, instrumentId) as Movement[]);
}

export function createMovement(db: DB, b: MovementInput): number {
  const v = cleanMovement(db, b);
  return db.transaction(() => {
    const id = Number(
      db
        .prepare('INSERT INTO position_movement (account_id, instrument_id, date, sens, quantite, montant, frais, note) VALUES (@account_id, @instrument_id, @date, @sens, @quantite, @montant, @frais, @note)')
        .run(v).lastInsertRowid,
    );
    checkLine(db, v.account_id, v.instrument_id);
    return id;
  })();
}

export function updateMovement(db: DB, id: number, b: MovementInput): void {
  const old = db.prepare('SELECT * FROM position_movement WHERE id = ?').get(id) as Movement | undefined;
  if (!old) throw new PlacementError('Mouvement introuvable.');
  const v = cleanMovement(db, { ...old, ...b, montant: b.montant ?? (b.prix != null ? undefined : old.montant) });
  db.transaction(() => {
    db.prepare(
      'UPDATE position_movement SET account_id = @account_id, instrument_id = @instrument_id, date = @date, sens = @sens, quantite = @quantite, montant = @montant, frais = @frais, note = @note WHERE id = @id',
    ).run({ ...v, id });
    checkLine(db, v.account_id, v.instrument_id);
    checkLine(db, old.account_id, old.instrument_id);
  })();
}

export function deleteMovement(db: DB, id: number): void {
  const old = db.prepare('SELECT * FROM position_movement WHERE id = ?').get(id) as Movement | undefined;
  if (!old) return;
  db.transaction(() => {
    db.prepare('DELETE FROM position_movement WHERE id = ?').run(id);
    checkLine(db, old.account_id, old.instrument_id);
  })();
}

export function listMovements(db: DB, f: { accountId?: number; instrumentId?: number }) {
  const where: string[] = [];
  const args: number[] = [];
  if (f.accountId) (where.push('m.account_id = ?'), args.push(f.accountId));
  if (f.instrumentId) (where.push('m.instrument_id = ?'), args.push(f.instrumentId));
  return db
    .prepare(
      `SELECT m.*, i.nom AS instrument_nom, i.code AS instrument_code, a.nom AS compte_nom FROM position_movement m
       JOIN instrument i ON i.id = m.instrument_id JOIN account a ON a.id = m.account_id
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY m.date DESC, m.id DESC`,
    )
    .all(...args);
}

export function setCash(db: DB, accountId: number, montant: unknown, date: unknown): void {
  const c = Math.round(Number(montant));
  if (!Number.isFinite(c)) throw new PlacementError('Montant illisible.');
  if (typeof date !== 'string' || !ISO.test(date)) throw new PlacementError('Date invalide.');
  if (!db.prepare('UPDATE account SET liquidites = ?, liquidites_date = ? WHERE id = ?').run(c, date, accountId).changes) throw new PlacementError('Compte introuvable.');
}
