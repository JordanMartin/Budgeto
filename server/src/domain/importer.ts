import type { DB } from '../db.js';
import { fingerprints, parseBoursoCsv, type CsvRow, type ParseResult } from './csv.js';
import { categorize } from './marchands.js';
import { bilanImport } from './revue.js';
import { appliquerCorrespondances, codeCategorie } from './correspondances.js';
import { reconcile } from './reconcile.js';
import { normNumero, numerosExclus } from './exclus.js';

export interface UploadedFile {
  name: string;
  content: string;
}

export interface FilePreview {
  name: string;
  format: string;
  /** Banque d'origine (proposée comme institution d'un nouveau compte). */
  banque: string;
  periodeMin: string | null;
  periodeMax: string | null;
  comptes: { numero: string; libelleCompte: string; accountId: number | null; nom: string | null }[];
  cartes: { numero: string; last4: string; libelleCompte: string; cardId: number | null; nom: string | null }[];
  nouvelles: number;
  ignorees: number;
  erreurs: { line: number; message: string }[];
}

export interface UnknownAccount {
  numero: string;
  libelleCompte: string;
  fichier: string;
  institution: string;
}
export interface UnknownCard {
  numero: string;
  last4: string;
  libelleCompte: string;
  fichier: string;
  /** Compte parent déduit du fichier (le seul compte non carte qu'il contient). */
  parentNumero: string | null;
  parentAccountId: number | null;
}

export interface ImportPreview {
  fichiers: FilePreview[];
  total: { nouvelles: number; ignorees: number; periodeMin: string | null; periodeMax: string | null };
  comptesInconnus: UnknownAccount[];
  cartesInconnues: UnknownCard[];
  pret: boolean;
}

/** Une source d'opérations déjà lue : un fichier CSV, ou une synchronisation par API. */
export interface ImportSource {
  name: string;
  banque: string;
  parsed: ParseResult;
}

/** Les fichiers déposés sont des exports Boursorama. */
export function csvSources(files: UploadedFile[]): ImportSource[] {
  return files.map((f) => ({ name: f.name, banque: 'BoursoBank', parsed: parseBoursoCsv(f.content) }));
}

interface Analysed {
  source: ImportSource;
  rows: CsvRow[];
  prints: string[];
  isNew: boolean[];
  preview: FilePreview;
}

/** Compte importé par son numéro, ou par son IBAN (sans espaces) pour une source qui identifie les comptes ainsi. */
const ACCOUNT_BY_NUMERO = `SELECT id, nom FROM account WHERE numero = @n
  OR (@n <> '' AND UPPER(REPLACE(iban, ' ', '')) = @n) ORDER BY numero = @n DESC LIMIT 1`;

function analyse(db: DB, toutes: ImportSource[]): { analysed: Analysed[]; preview: ImportPreview } {
  // Comptes et cartes exclus (« ne pas suivre ») : leurs lignes sont laissées de côté, quelle que soit la source.
  const exclus = numerosExclus(db);
  const sources = exclus.size
    ? toutes
        .map((s) => ({ ...s, parsed: { ...s.parsed, rows: s.parsed.rows.filter((r) => !exclus.has(normNumero(r.numero))) } }))
        .filter((s, i) => s.parsed.rows.length > 0 || toutes[i].parsed.rows.length === 0)
    : toutes;
  const accountByNumero = db.prepare(ACCOUNT_BY_NUMERO);
  const cardByNumero = db.prepare('SELECT id, nom FROM card WHERE numero_masque = ?');
  const printExists = db.prepare('SELECT 1 FROM "transaction" WHERE empreinte = ?').pluck();
  const seenInBatch = new Set<string>();
  const unknownAccounts = new Map<string, UnknownAccount>();
  const unknownCards = new Map<string, UnknownCard>();
  const analysed: Analysed[] = [];

  for (const source of sources) {
    const { parsed } = source;
    const file = { name: source.name };
    const prints = fingerprints(parsed.rows);
    const isNew = prints.map((p) => {
      if (seenInBatch.has(p) || printExists.get(p)) return false;
      seenInBatch.add(p);
      return true;
    });
    const comptes = new Map<string, FilePreview['comptes'][number]>();
    const cartes = new Map<string, FilePreview['cartes'][number]>();
    for (const r of parsed.rows) {
      if (r.isCard) {
        if (!cartes.has(r.numero)) {
          const c = cardByNumero.get(r.numero) as { id: number; nom: string } | undefined;
          cartes.set(r.numero, { numero: r.numero, last4: r.last4!, libelleCompte: r.libelleCompte, cardId: c?.id ?? null, nom: c?.nom ?? null });
        }
      } else if (!comptes.has(r.numero)) {
        const a = accountByNumero.get({ n: r.numero }) as { id: number; nom: string } | undefined;
        comptes.set(r.numero, { numero: r.numero, libelleCompte: r.libelleCompte, accountId: a?.id ?? null, nom: a?.nom ?? null });
      }
    }
    // Une carte n'indique pas son compte parent : il est déduit du fichier.
    const parents = [...comptes.values()];
    const parent = parents.length === 1 ? parents[0] : null;
    for (const c of comptes.values())
      if (!c.accountId) unknownAccounts.set(c.numero, { numero: c.numero, libelleCompte: c.libelleCompte, fichier: file.name, institution: source.banque });
    for (const c of cartes.values())
      if (!c.cardId)
        unknownCards.set(c.numero, {
          numero: c.numero,
          last4: c.last4,
          libelleCompte: c.libelleCompte,
          fichier: file.name,
          parentNumero: parent?.numero ?? null,
          parentAccountId: parent?.accountId ?? null,
        });

    const dates = parsed.rows.map((r) => r.dateOp).sort();
    const nouvelles = isNew.filter(Boolean).length;
    analysed.push({
      source,
      rows: parsed.rows,
      prints,
      isNew,
      preview: {
        name: file.name,
        format: parsed.format,
        banque: source.banque,
        periodeMin: dates[0] ?? null,
        periodeMax: dates[dates.length - 1] ?? null,
        comptes: [...comptes.values()],
        cartes: [...cartes.values()],
        nouvelles,
        ignorees: parsed.rows.length - nouvelles,
        erreurs: parsed.errors,
      },
    });
  }
  const all = analysed.map((a) => a.preview);
  const mins = all.map((p) => p.periodeMin).filter(Boolean).sort() as string[];
  const maxs = all.map((p) => p.periodeMax).filter(Boolean).sort() as string[];
  return {
    analysed,
    preview: {
      fichiers: all,
      total: {
        nouvelles: all.reduce((s, p) => s + p.nouvelles, 0),
        ignorees: all.reduce((s, p) => s + p.ignorees, 0),
        periodeMin: mins[0] ?? null,
        periodeMax: maxs[maxs.length - 1] ?? null,
      },
      comptesInconnus: [...unknownAccounts.values()],
      cartesInconnues: [...unknownCards.values()],
      pret: unknownAccounts.size === 0 && unknownCards.size === 0,
    },
  };
}

/** Aperçu avant validation : rien n'est enregistré. */
export function previewImport(db: DB, files: UploadedFile[]): ImportPreview {
  return previewSources(db, csvSources(files));
}

export function previewSources(db: DB, sources: ImportSource[]): ImportPreview {
  return analyse(db, sources).preview;
}

export class ImportError extends Error {}

/** Enregistre les fichiers (un import tracé par fichier), puis relance les rapprochements. */
export interface ImportResult {
  batches: number[];
  preview: ImportPreview;
  /** Ce que le carnet a classé, ce qui est proposé, ce qui reste à classer parmi les opérations importées. */
  categorisation?: ReturnType<typeof bilanImport>;
}

export function commitImport(db: DB, files: UploadedFile[]): ImportResult {
  return commitSources(db, csvSources(files));
}

export function commitSources(db: DB, sources: ImportSource[]): ImportResult {
  const run = db.transaction(() => {
    const { analysed, preview } = analyse(db, sources);
    if (!preview.pret) throw new ImportError('Des comptes ou cartes sont inconnus : configurez-les avant d’importer.');
    const accountByNumero = db.prepare(ACCOUNT_BY_NUMERO);
    const card = db.prepare('SELECT id, account_id FROM card WHERE numero_masque = ?');
    const insertBatch = db.prepare(
      'INSERT INTO main.import_batch (nom_fichier, format, periode_min, periode_max, nb_nouvelles, nb_ignorees) VALUES (?, ?, ?, ?, ?, ?)',
    );
    const insertTx = db.prepare(`INSERT INTO main."transaction"
      (account_id, card_id, import_batch_id, date_op, date_valeur, date_achat, date_budget, montant, libelle_brut, libelle_suggere, nature_op, carte_reglee,
       categorie_source, categorie_code, category_id, note, pointage, empreinte, solde_csv, rang_fichier)
      VALUES (@account_id, @card_id, @batch, @date_op, @date_valeur, @date_achat, @date_budget, @montant, @libelle_brut, @libelle_suggere, @nature_op, @carte_reglee,
       @categorie_source, @categorie_code, @category_id, @note, @pointage, @empreinte, @solde_csv, @rang_fichier)`);
    const upsertSnapshot = db.prepare(`INSERT INTO main.balance_snapshot (account_id, date, montant, source, import_batch_id)
      VALUES (?, ?, ?, 'csv', ?) ON CONFLICT (account_id, date, source) DO UPDATE SET montant = excluded.montant`);

    const batches: number[] = [];
    for (const a of analysed) {
      const p = a.preview;
      const batch = Number(insertBatch.run(p.name, p.format, p.periodeMin, p.periodeMax, p.nouvelles, p.ignorees).lastInsertRowid);
      batches.push(batch);
      a.rows.forEach((r, i) => {
        let accId: number;
        let cardId: number | null = null;
        if (r.isCard) {
          const c = card.get(r.numero) as { id: number; account_id: number };
          cardId = c.id;
          accId = c.account_id;
        } else {
          accId = (accountByNumero.get({ n: r.numero }) as { id: number }).id;
          // Le solde de la ligne est celui de sa date de valeur (voir CsvRow.solde et checkBalances).
          if (r.solde !== null) upsertSnapshot.run(accId, r.dateValeur ?? r.dateOp, r.solde, batch);
        }
        if (!a.isNew[i]) return;
        const cat = codeCategorie(r);
        insertTx.run({
          account_id: accId,
          card_id: cardId,
          batch,
          date_op: r.dateOp,
          date_valeur: r.dateValeur,
          date_achat: r.dateAchat,
          date_budget: r.dateAchat ?? r.dateOp,
          montant: r.montant,
          libelle_brut: r.libelle,
          libelle_suggere: r.libelleSuggere,
          nature_op: r.nature,
          carte_reglee: r.carteReglee,
          // Catégorie de la source, gardée brute : la table de correspondances la traduit en catégorie de l'application.
          categorie_source: cat?.source ?? null,
          categorie_code: cat?.code ?? null,
          category_id: null,
          note: r.commentaire,
          pointage: r.pointage === null ? null : r.pointage ? 1 : 0,
          empreinte: a.prints[i],
          solde_csv: r.solde,
          rang_fichier: i,
        });
      });
    }
    noterComptesImport(db, batches);
    reconcile(db);
    // Catégories : correspondances des catégories de la source, puis carnet de marchands et propositions.
    appliquerCorrespondances(db);
    categorize(db);
    return { batches, preview, categorisation: bilanImport(db, batches) };
  });
  return run();
}

/**
 * Retient les comptes touchés par des imports (opérations ou soldes) : c'est sur eux que se règlent
 * la visibilité de l'import dans l'historique et le droit de l'annuler, même une fois annulé.
 */
export function noterComptesImport(db: DB, batches: number[]): void {
  const ins = db.prepare(`INSERT OR IGNORE INTO main.import_batch_compte (batch_id, account_id)
    SELECT @b, account_id FROM "transaction" WHERE import_batch_id = @b
    UNION SELECT @b, account_id FROM balance_snapshot WHERE import_batch_id = @b`);
  for (const b of batches) ins.run({ b });
}

/** Annule un import : supprime ses transactions et ses soldes, puis relance les rapprochements. */
export function cancelImport(db: DB, batchId: number): void {
  db.transaction(() => {
    const ids = db.prepare('SELECT id FROM "transaction" WHERE import_batch_id = ?').pluck().all(batchId) as number[];
    if (ids.length) {
      const list = ids.join(',');
      db.exec(`DELETE FROM main.settlement WHERE transaction_id IN (${list})`);
      db.exec(`UPDATE main."transaction" SET settlement_id = NULL WHERE settlement_id NOT IN (SELECT id FROM settlement)`);
      db.exec(`DELETE FROM main.transfer_link WHERE tx_out_id IN (${list}) OR tx_in_id IN (${list})`);
    }
    db.prepare('DELETE FROM main."transaction" WHERE import_batch_id = ?').run(batchId);
    db.prepare('DELETE FROM main.balance_snapshot WHERE import_batch_id = ?').run(batchId);
    db.prepare("UPDATE main.import_batch SET statut = 'cancelled' WHERE id = ?").run(batchId);
    reconcile(db);
  })();
}
