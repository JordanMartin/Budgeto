import type { DB } from '../db.js';
import { acces } from '../acces.js';
import { addDays, today } from './queries.js';
import { titulaireNames } from './personnes.js';

/**
 * Placements : quantité détenue de chaque actif (action, ETF, fonds, crypto, obligation…) sur un compte,
 * valorisée par le dernier cours saisi. La table s'appelle `instrument` ; l'interface parle d'« actifs ».
 * Pas d'achats ni de ventes : on met la quantité à jour quand elle change.
 */

export class PlacementError extends Error {}

export const INSTRUMENT_TYPES = ['action', 'etf', 'fonds', 'crypto', 'obligation', 'autre'] as const;
export type InstrumentType = (typeof INSTRUMENT_TYPES)[number];

/** Un cours plus vieux que ce nombre de jours est signalé dans Anomalies. */
export const STALE_PRICE_DAYS = 31;

const roundQty = (q: number) => Math.round(q * 1e8) / 1e8;

export interface Instrument {
  id: number;
  nom: string;
  code: string | null;
  isin: string | null;
  type: InstrumentType;
  source_cours: string;
}

export interface LastPrice {
  id: number;
  cours: number;
  date: string;
}

export function lastPrice(db: DB, instrumentId: number): LastPrice | null {
  return (db.prepare('SELECT id, cours, date FROM price_quote WHERE instrument_id = ? ORDER BY date DESC LIMIT 1').get(instrumentId) as LastPrice | undefined) ?? null;
}

export interface PositionLine {
  id: number;
  instrument: Instrument;
  quantite: number;
  /** Date de la dernière mise à jour de la quantité. */
  date: string;
  note: string | null;
  cours: LastPrice | null;
  /** Centimes ; 0 tant qu'aucun cours n'est saisi. */
  valeur: number;
  ancien: boolean;
}

export interface AccountPositions {
  accountId: number;
  nom: string;
  type: string;
  institution: string | null;
  titulaires: string[];
  groupe: string;
  lignes: PositionLine[];
  liquidites: number;
  liquiditesDate: string | null;
  valeurTitres: number;
  total: number;
  /** Date du plus ancien cours utilisé par une ligne détenue ; null si une ligne n'a aucun cours. */
  coursAu: string | null;
  ancien: boolean;
}

function instrumentsById(db: DB): Map<number, Instrument> {
  return new Map((db.prepare('SELECT id, nom, code, isin, type, source_cours FROM instrument').all() as Instrument[]).map((i) => [i.id, i]));
}

export function accountPositions(db: DB, accountId: number, ref = today()): AccountPositions | null {
  const a = db.prepare('SELECT id, nom, type, institution, groupe_360, liquidites, liquidites_date FROM account WHERE id = ?').get(accountId) as
    | Record<string, any>
    | undefined;
  if (!a) return null;
  const rows = db.prepare('SELECT id, instrument_id, quantite, date, note FROM position WHERE account_id = ?').all(accountId) as {
    id: number; instrument_id: number; quantite: number; date: string; note: string | null;
  }[];
  const instruments = instrumentsById(db);
  const staleLimit = addDays(ref, -STALE_PRICE_DAYS);
  const lignes: PositionLine[] = rows
    .map((r) => {
      const cours = lastPrice(db, r.instrument_id);
      return {
        id: r.id,
        instrument: instruments.get(r.instrument_id)!,
        quantite: r.quantite,
        date: r.date,
        note: r.note,
        cours,
        valeur: cours ? Math.round(r.quantite * cours.cours * 100) : 0,
        ancien: r.quantite > 0 && (!cours || cours.date < staleLimit),
      };
    })
    .sort((x, y) => y.valeur - x.valeur || x.instrument.nom.localeCompare(y.instrument.nom));
  const held = lignes.filter((l) => l.quantite > 0);
  const valeurTitres = lignes.reduce((s, l) => s + l.valeur, 0);
  const liquidites = a.liquidites ?? 0;
  const dates = held.map((l) => l.cours?.date).filter((d): d is string => !!d).sort();
  return {
    accountId: a.id,
    nom: a.nom,
    type: a.type,
    institution: a.institution,
    titulaires: titulaireNames(db).get(a.id) ?? [],
    groupe: a.groupe_360,
    lignes,
    liquidites,
    liquiditesDate: a.liquidites_date,
    valeurTitres,
    total: valeurTitres + liquidites,
    // Une ligne détenue sans cours : pas de date de cours à afficher, le compte est à mettre à jour.
    coursAu: held.some((l) => !l.cours) ? null : dates[0] ?? null,
    ancien: held.some((l) => l.ancien),
  };
}

/**
 * Valeur d'un compte suivi par positions à une date passée : quantités actuelles × dernier cours connu à
 * cette date, plus les liquidités actuelles (ni quantités ni liquidités ne sont historisées).
 * null si un actif détenu n'a aucun cours à cette date : pas de comparaison possible.
 */
export function positionsValueAt(db: DB, accountId: number, date: string): number | null {
  const rows = db.prepare('SELECT instrument_id, quantite FROM position WHERE account_id = ? AND quantite > 0').all(accountId) as { instrument_id: number; quantite: number }[];
  const price = db.prepare('SELECT cours FROM price_quote WHERE instrument_id = ? AND date <= ? ORDER BY date DESC LIMIT 1').pluck();
  let total = (db.prepare('SELECT liquidites FROM account WHERE id = ?').pluck().get(accountId) as number | null) ?? 0;
  for (const r of rows) {
    const c = price.get(r.instrument_id, date) as number | undefined;
    if (c === undefined) return null;
    total += Math.round(r.quantite * c * 100);
  }
  return total;
}

/** Comptes suivis par positions : ceux qui ont au moins une ligne. */
export function trackedAccountIds(db: DB): Set<number> {
  return new Set(db.prepare('SELECT DISTINCT account_id FROM position').pluck().all() as number[]);
}

/** Placements des comptes (écran Comptes) : comptes suivis par positions et comptes de placement qui pourraient l'être. */
export function placementsOverview(db: DB, ref = today()) {
  const tracked = trackedAccountIds(db);
  const candidates = db
    .prepare("SELECT id FROM account WHERE actif = 1 AND (groupe_360 = 'placement' OR type IN ('pea', 'cto', 'crypto', 'assurance_vie', 'per'))")
    .pluck()
    .all() as number[];
  const comptes = [...new Set([...tracked, ...candidates])].filter((id) => acces(id) >= 1).map((id) => ({ ...accountPositions(db, id, ref)!, suivi: tracked.has(id) }));
  return {
    date: ref,
    total: comptes.filter((c) => c.suivi).reduce((s, c) => s + c.total, 0),
    comptes: comptes.sort((x, y) => Number(y.suivi) - Number(x.suivi) || y.total - x.total || x.nom.localeCompare(y.nom)),
    instruments: listInstruments(db, ref),
  };
}

/** Actifs avec leur dernier cours, la quantité détenue tous comptes confondus et les comptes qui le détiennent. */
export function listInstruments(db: DB, ref = today()) {
  const staleLimit = addDays(ref, -STALE_PRICE_DAYS);
  const instruments = db.prepare('SELECT id, nom, code, isin, type, source_cours FROM instrument ORDER BY nom COLLATE NOCASE').all() as Instrument[];
  const qty = db.prepare('SELECT COALESCE(SUM(quantite), 0) AS q, COUNT(*) AS n FROM position WHERE instrument_id = ?');
  const holders = db
    .prepare('SELECT a.id, a.nom, p.quantite FROM position p JOIN account a ON a.id = p.account_id WHERE p.instrument_id = ? AND p.quantite > 0 ORDER BY a.nom COLLATE NOCASE');
  return instruments.map((i) => {
    const { q, n } = qty.get(i.id) as { q: number; n: number };
    const cours = lastPrice(db, i.id);
    const quantite = roundQty(q);
    const comptes = holders.all(i.id) as { id: number; nom: string; quantite: number }[];
    return {
      ...i,
      quantite,
      nbComptes: n,
      comptes,
      cours,
      valeur: cours ? Math.round(quantite * cours.cours * 100) : 0,
      ancien: quantite > 0 && (!cours || cours.date < staleLimit),
    };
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
const checkDate = (d: unknown): string => {
  if (typeof d !== 'string' || !ISO.test(d)) throw new PlacementError('Date invalide.');
  return d;
};

export interface InstrumentInput {
  nom?: unknown;
  code?: unknown;
  isin?: unknown;
  type?: unknown;
}

function cleanInstrument(b: InstrumentInput) {
  const nom = String(b.nom ?? '').trim();
  if (!nom) throw new PlacementError('Nom de l’actif obligatoire.');
  const type = INSTRUMENT_TYPES.includes(b.type as InstrumentType) ? (b.type as InstrumentType) : 'autre';
  const isin = String(b.isin ?? '').trim().toUpperCase() || null;
  if (isin && !/^[A-Z]{2}[A-Z0-9]{9}\d$/.test(isin)) throw new PlacementError('ISIN invalide : 2 lettres, 9 caractères et un chiffre de contrôle.');
  return { nom, code: String(b.code ?? '').trim().toUpperCase() || null, isin, type };
}

export function createInstrument(db: DB, b: InstrumentInput): number {
  const v = cleanInstrument(b);
  return Number(db.prepare('INSERT INTO main.instrument (nom, code, isin, type) VALUES (@nom, @code, @isin, @type)').run(v).lastInsertRowid);
}

export function updateInstrument(db: DB, id: number, b: InstrumentInput): void {
  const v = cleanInstrument(b);
  if (!db.prepare('UPDATE main.instrument SET nom = @nom, code = @code, isin = @isin, type = @type WHERE id = @id').run({ ...v, id }).changes)
    throw new PlacementError('Actif introuvable.');
}

export function deleteInstrument(db: DB, id: number): void {
  const n = db.prepare('SELECT COUNT(*) FROM position WHERE instrument_id = ?').pluck().get(id) as number;
  if (n) throw new PlacementError(`Cet actif est détenu sur ${n} compte${n > 1 ? 's' : ''} : retirez d’abord ces lignes.`);
  db.prepare('DELETE FROM main.instrument WHERE id = ?').run(id);
}

export function setPrice(db: DB, instrumentId: number, date: unknown, cours: unknown): void {
  const c = parseDecimal(cours);
  if (c == null || c < 0) throw new PlacementError('Cours illisible.');
  const d = checkDate(date);
  if (!db.prepare('SELECT 1 FROM instrument WHERE id = ?').get(instrumentId)) throw new PlacementError('Actif introuvable.');
  db.prepare(`INSERT INTO main.price_quote (instrument_id, date, cours) VALUES (?, ?, ?)
    ON CONFLICT (instrument_id, date) DO UPDATE SET cours = excluded.cours, source = 'manuel'`).run(instrumentId, d, c);
}

export function priceHistory(db: DB, instrumentId: number) {
  return db.prepare('SELECT id, date, cours, source FROM price_quote WHERE instrument_id = ? ORDER BY date DESC').all(instrumentId);
}

export interface PositionInput {
  account_id?: unknown;
  instrument_id?: unknown;
  quantite?: unknown;
  date?: unknown;
  note?: unknown;
}

/** Fixe la quantité détenue d'un actif sur un compte (crée la ligne ou la met à jour). */
export function setPosition(db: DB, b: PositionInput): number {
  const account_id = Number(b.account_id);
  const instrument_id = Number(b.instrument_id);
  if (!db.prepare('SELECT 1 FROM account WHERE id = ?').get(account_id)) throw new PlacementError('Compte introuvable.');
  if (!db.prepare('SELECT 1 FROM instrument WHERE id = ?').get(instrument_id)) throw new PlacementError('Actif introuvable.');
  const q = parseDecimal(b.quantite);
  if (q == null || q < 0) throw new PlacementError('Quantité illisible.');
  const date = checkDate(b.date);
  const note = b.note === undefined ? undefined : String(b.note ?? '').trim() || null;
  db.prepare(
    `INSERT INTO main.position (account_id, instrument_id, quantite, date, note) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (account_id, instrument_id) DO UPDATE SET quantite = excluded.quantite, date = excluded.date${note === undefined ? '' : ', note = excluded.note'}`,
  ).run(account_id, instrument_id, roundQty(q), date, note ?? null);
  return db.prepare('SELECT id FROM position WHERE account_id = ? AND instrument_id = ?').pluck().get(account_id, instrument_id) as number;
}

export function deletePosition(db: DB, id: number): void {
  db.prepare('DELETE FROM main.position WHERE id = ?').run(id);
}

/**
 * Arrête le suivi par positions d'un compte : ses lignes et ses liquidités sont retirées, il revient au suivi
 * par relevé. Les actifs et leurs cours restent (d'autres comptes peuvent les détenir).
 */
export function stopTracking(db: DB, accountId: number): number {
  if (!db.prepare('SELECT 1 FROM account WHERE id = ?').get(accountId)) throw new PlacementError('Compte introuvable.');
  return db.transaction(() => {
    const n = db.prepare('DELETE FROM main.position WHERE account_id = ?').run(accountId).changes;
    db.prepare('UPDATE main.account SET liquidites = NULL, liquidites_date = NULL WHERE id = ?').run(accountId);
    return n;
  })();
}

export function setCash(db: DB, accountId: number, montant: unknown, date: unknown): void {
  const c = Math.round(Number(montant));
  if (!Number.isFinite(c)) throw new PlacementError('Montant illisible.');
  const d = checkDate(date);
  if (!db.prepare('UPDATE main.account SET liquidites = ?, liquidites_date = ? WHERE id = ?').run(c, d, accountId).changes) throw new PlacementError('Compte introuvable.');
}
