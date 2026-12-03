// Export de diagnostic des anomalies : chaque anomalie avec les données qui permettent
// de comprendre son origine (opérations voisines, soldes du fichier, candidats, cartes).
import type { Database as DB } from 'better-sqlite3';
import { TRANSFER_WINDOW_DAYS } from './matching.js';
import { addDays, anomalies, today, type Anomaly } from './queries.js';

export interface DiagnosticOptions {
  /** Remplace les libellés par une forme masquée qui garde leur structure (préfixes Bourso, dates, longueur). */
  masquerLibelles?: boolean;
  ref?: string;
}

const KEEP_WORDS = new Set([
  'CARTE', 'AVOIR', 'VIR', 'VIREMENT', 'SEPA', 'INST', 'INSTANTANE', 'PRLV', 'PRELEVEMENT', 'RETRAIT', 'DAB', 'CB', 'RELEVE', 'DIFFERE',
  'REMBOURSEMENT', 'INTERETS', 'INTERET', 'FRAIS', 'COTISATION', 'CHEQUE', 'REMISE', 'DE', 'DU', 'VERS', 'A', 'EN', 'PAR', 'ET', 'LA', 'LE',
]);

/** Masque les suites de 6 chiffres ou plus (IBAN, numéros de carte ou de contrat) en gardant les 4 derniers. */
export function maskNumbers(s: string): string {
  return s.replace(/[A-Z]{2}\d{2}(?:\s?[A-Z0-9]{4}){3,}/g, (m) => 'IBAN…' + m.replace(/\s/g, '').slice(-4)).replace(/\d{6,}/g, (m) => '…' + m.slice(-4));
}

/** Libellé masqué : mots-clés bancaires, dates et montants conservés, autres mots réduits à leur initiale. */
export function maskLabel(s: string): string {
  return maskNumbers(s).replace(/[\p{L}][\p{L}'’.-]*/gu, (w) => (KEEP_WORDS.has(w.toUpperCase()) ? w : w[0] + '•'.repeat(Math.min(w.length - 1, 6))));
}

const last4 = (v: string | null) => (v ? '…' + v.replace(/\s/g, '').slice(-4) : null);

interface TxRow {
  id: number;
  account_id: number;
  card_id: number | null;
  import_batch_id: number | null;
  rang_fichier: number | null;
  date_op: string;
  date_valeur: string | null;
  date_achat: string | null;
  montant: number;
  solde_csv: number | null;
  libelle_brut: string;
  type: string;
  sous_type: string | null;
  personne_id: number | null;
  personne_manuelle: number;
  type_manuel: number;
  settlement_id: number | null;
}

const TX_COLS = `id, account_id, card_id, import_batch_id, rang_fichier, date_op, date_valeur, date_achat, montant, solde_csv, libelle_brut,
  type, sous_type, personne_id, personne_manuelle, type_manuel, settlement_id`;

export function buildDiagnostic(db: DB, opts: DiagnosticOptions = {}) {
  const ref = opts.ref ?? today();
  const label = (s: string | null) => (s == null ? s : opts.masquerLibelles ? maskLabel(s) : maskNumbers(s));
  const tx = (t: TxRow) => ({ ...t, libelle_brut: label(t.libelle_brut) });
  const txSql = (where: string) => db.prepare(`SELECT ${TX_COLS} FROM "transaction" WHERE ${where} ORDER BY date_op, import_batch_id, rang_fichier, id`);

  const list = anomalies(db, ref);
  const parType: Record<string, number> = {};
  for (const a of list) parType[a.kind] = (parType[a.kind] ?? 0) + 1;

  const comptes = (db.prepare('SELECT * FROM account ORDER BY id').all() as Record<string, any>[]).map((a) => ({
    id: a.id,
    nom: a.nom,
    nature: a.nature,
    type: a.type,
    groupe_360: a.groupe_360,
    titulaires: db.prepare('SELECT personne_id FROM account_titulaire WHERE account_id = ?').pluck().all(a.id),
    non_suivi: a.non_suivi,
    numero: last4(a.numero),
    iban: last4(a.iban),
    motif_libelle: a.motif_libelle,
    actif: a.actif,
    stats: db
      .prepare(
        `SELECT COUNT(*) AS nb, MIN(date_op) AS du, MAX(date_op) AS au, SUM(card_id IS NOT NULL) AS nb_carte,
          SUM(date_valeur IS NOT NULL AND date_valeur <> date_op) AS nb_valeur_decalee, SUM(solde_csv IS NOT NULL) AS nb_avec_solde_csv
         FROM "transaction" WHERE account_id = ?`,
      )
      .get(a.id),
    soldes_csv: db.prepare("SELECT COUNT(*) AS nb, MIN(date) AS du, MAX(date) AS au FROM balance_snapshot WHERE account_id = ? AND source = 'csv'").get(a.id),
  }));
  const cartes = (db.prepare('SELECT * FROM card ORDER BY id').all() as Record<string, any>[]).map((k) => ({
    id: k.id,
    account_id: k.account_id,
    nom: k.nom,
    last4: k.last4,
    motif_reglement: k.motif_reglement,
    modes: db.prepare('SELECT mode, date_effet FROM card_mode WHERE card_id = ? ORDER BY date_effet').all(k.id),
    stats: db
      .prepare(
        `SELECT COUNT(*) AS nb, MIN(date_op) AS du, MAX(date_op) AS au, SUM(settlement_id IS NULL) AS nb_non_reglees,
          SUM(CASE WHEN settlement_id IS NULL THEN montant ELSE 0 END) AS total_non_regle FROM "transaction" WHERE card_id = ?`,
      )
      .get(k.id),
  }));
  const imports = db.prepare('SELECT id, nom_fichier, format, importe_le, periode_min, periode_max, nb_nouvelles, nb_ignorees, statut FROM import_batch ORDER BY id').all();

  const contexte = (a: Anomaly): Record<string, unknown> => {
    const d = a.data as Record<string, any>;
    switch (a.kind) {
      case 'ecart_solde': {
        const snaps = db.prepare("SELECT date, montant, import_batch_id FROM balance_snapshot WHERE account_id = ? AND source = 'csv' ORDER BY date").all(d.accountId) as {
          date: string; montant: number; import_batch_id: number;
        }[];
        const all = txSql('account_id = ? AND card_id IS NULL').all(d.accountId) as TxRow[];
        // Le même contrôle recalculé selon trois conventions, pour voir laquelle colle aux soldes Bourso.
        const sum = (key: (t: TxRow) => string, upTo: string) => all.reduce((s, t) => (key(t) <= upTo ? s + t.montant : s), 0);
        const valeur = (t: TxRow) => t.date_valeur ?? t.date_op;
        const operation = (t: TxRow) => t.date_op;
        const a0 = snaps[0];
        const trace = snaps.map((s) => {
          const parValeur = a0.montant - sum(valeur, a0.date) + sum(valeur, s.date);
          const parOperation = a0.montant - sum(operation, a0.date) + sum(operation, s.date);
          return { date: s.date, solde_csv: s.montant, calcule: parOperation, ecart: s.montant - parOperation, calcule_date_valeur: parValeur, ecart_date_valeur: s.montant - parValeur };
        });
        const i = snaps.findIndex((s) => s.date === d.date);
        const from = addDays(snaps[Math.max(0, i - 1)]?.date ?? d.date, -7);
        const to = addDays(d.date, 7);
        return {
          explication: 'trace : solde CSV (à la date de valeur des lignes) et solde recalculé en cumulant par date d’opération (calcule, convention Bourso) ou par date de valeur (calcule_date_valeur), ancrés sur le premier solde. operations : opérations du compte (hors carte) autour de l’écart, avec le solde de leur ligne dans le fichier.',
          fenetre: { du: from, au: to },
          trace,
          operations: (txSql('account_id = ? AND card_id IS NULL AND (date_op BETWEEN ? AND ? OR date_valeur BETWEEN ? AND ?)').all(d.accountId, from, to, from, to) as TxRow[]).map(tx),
          operations_carte_du_compte: (txSql('account_id = ? AND card_id IS NOT NULL AND date_op BETWEEN ? AND ?').all(d.accountId, from, to) as TxRow[]).map(tx),
        };
      }
      case 'reglement_non_rapproche': {
        const s = db.prepare('SELECT s.id, s.transaction_id FROM settlement s WHERE s.id = ?').get(Number(a.id.split('-')[1])) as { id: number; transaction_id: number };
        const reglement = txSql('id = ?').get(s.transaction_id) as TxRow;
        const from = addDays(reglement.date_op, -75);
        return {
          explication: 'reglement : ligne de débit différé. operations_carte : opérations de la carte sur 75 jours avant le règlement (settlement_id nul = non rattachée). autres_reglements : règlements de la même carte sur la période.',
          reglement: tx(reglement),
          operations_carte: (txSql('card_id = ? AND date_op BETWEEN ? AND ?').all(d.cardId, from, addDays(reglement.date_op, 10)) as TxRow[]).map(tx),
          autres_reglements: db
            .prepare(
              `SELECT s.id, s.statut, t.date_op, t.montant, (SELECT COUNT(*) FROM "transaction" o WHERE o.settlement_id = s.id) AS nb
               FROM settlement s JOIN "transaction" t ON t.id = s.transaction_id WHERE s.card_id = ? AND t.date_op BETWEEN ? AND ? ORDER BY t.date_op`,
            )
            .all(d.cardId, addDays(reglement.date_op, -120), addDays(reglement.date_op, 60)),
        };
      }
      case 'transfert_ambigu': {
        const ids = [d.sortie.id, ...d.candidats.map((c: { id: number }) => c.id)];
        const rows = (txSql(`id IN (${ids.map(() => '?').join(',')})`).all(...ids) as TxRow[]).map(tx);
        // Sorties concurrentes : autres débits de même montant qui visent les mêmes crédits.
        const concurrentes = (txSql('montant = ? AND id <> ? AND card_id IS NULL AND date_op BETWEEN ? AND ?').all(
          d.sortie.montant, d.sortie.id, addDays(d.sortie.date, -2 * TRANSFER_WINDOW_DAYS), addDays(d.sortie.date, 2 * TRANSFER_WINDOW_DAYS),
        ) as TxRow[]).map(tx);
        return {
          explication: `Une sortie a plusieurs crédits possibles (même montant, autre compte, ±${TRANSFER_WINDOW_DAYS} jours), ou un crédit est visé par plusieurs sorties.`,
          operations: rows,
          sorties_concurrentes: concurrentes,
          liens_existants: db.prepare(`SELECT * FROM transfer_link WHERE tx_out_id IN (${ids.map(() => '?').join(',')}) OR tx_in_id IN (${ids.map(() => '?').join(',')})`).all(...ids, ...ids),
        };
      }
      case 'charge_absente':
      case 'charge_montant': {
        const charge = db.prepare('SELECT id, nom, libelle_op, libelle_valeur, account_id, montant_attendu, tolerance, jour, periodicite, mois_debut, mois_fin FROM recurring WHERE id = ?').get(d.recurringId) as Record<string, unknown>;
        return {
          explication: 'charge : configuration de la charge fixe. rattachees : ses transactions sur 6 mois avant l’échéance. Une échéance cherche la transaction rattachée la plus proche de sa date prévue, à moins d’une demi-période.',
          charge: { ...charge, libelle_valeur: label(charge.libelle_valeur as string) },
          rattachees: (txSql('recurring_id = ? AND date_budget BETWEEN ? AND ?').all(d.recurringId, addDays(d.prevue, -183), addDays(d.prevue, 45)) as TxRow[]).map(tx),
        };
      }
      case 'cours_ancien':
        return { cours: db.prepare('SELECT date, cours, source FROM price_quote WHERE instrument_id = ? ORDER BY date DESC LIMIT 12').all(d.instrumentId) };
      case 'releve_ancien':
        return { releves: db.prepare('SELECT date, montant, source FROM balance_snapshot WHERE account_id = ? ORDER BY date').all(d.accountId) };
      default:
        return {};
    }
  };

  const sanitize = (a: Anomaly): Anomaly => {
    if ((a.kind === 'charge_absente' || a.kind === 'charge_montant') && (a.data as any).transaction)
      return { ...a, data: { ...a.data, transaction: { ...(a.data as any).transaction, libelle: label((a.data as any).transaction.libelle) } } };
    if (a.kind !== 'transfert_ambigu') return a;
    const data = a.data as Record<string, any>;
    const leg = (l: { libelle: string }) => ({ ...l, libelle: label(l.libelle) });
    return { ...a, data: { ...data, sortie: leg(data.sortie), candidats: data.candidats.map(leg) } };
  };

  return {
    format: 'budgeto-diagnostic/1',
    genere_le: new Date().toISOString(),
    date_reference: ref,
    libelles_masques: !!opts.masquerLibelles,
    resume: { total: list.length, ouvertes: list.filter((a) => a.tone !== 'success').length, par_type: parType },
    parametres: { fenetre_transfert_jours: TRANSFER_WINDOW_DAYS, controle_solde: 'solde CSV à la date de valeur, opérations cumulées par date d’opération, ancré sur le premier solde' },
    comptes,
    cartes,
    imports,
    anomalies: list.filter((a) => a.tone !== 'success').map((a) => ({ ...sanitize(a), contexte: contexte(a) })),
  };
}
