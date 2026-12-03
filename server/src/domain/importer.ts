import type { DB } from '../db.js';
import { fingerprints, type CsvRow } from './csv.js';
import { detectFormat } from './formats.js';
import { categorize } from './rules.js';
import { ensureCategory } from './categories.js';
import { reconcile } from './reconcile.js';
import { recomputeBalances } from './soldes.js';

export interface UploadedFile {
  name: string;
  content: string;
  /** Compte choisi pour un fichier qui ne dit pas à quel compte il appartient. */
  accountId?: number | null;
}

export interface FilePreview {
  name: string;
  format: string;
  /** Banque reconnue d'après le contenu du fichier. */
  banque: string;
  /** Le fichier ne nomme pas son compte : il faut le choisir (accountId = choix ou suggestion). */
  compteAChoisir: boolean;
  accountId: number | null;
  /** Opérations lues mais écartées (en cours, refusées, annulées). */
  ecartees: number;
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
  /** Institution proposée pour le nouveau compte (la banque du fichier). */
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

interface Analysed {
  file: UploadedFile;
  rows: CsvRow[];
  prints: string[];
  isNew: boolean[];
  preview: FilePreview;
  /** Compte de toutes les lignes, pour un fichier qui ne nomme pas son compte. */
  compteFixe: number | null;
}

function analyse(db: DB, files: UploadedFile[]): { analysed: Analysed[]; preview: ImportPreview } {
  const accountByNumero = db.prepare(
    "SELECT id, nom FROM account WHERE numero = @n OR (@n <> '' AND UPPER(REPLACE(iban, ' ', '')) = @n) ORDER BY numero = @n DESC LIMIT 1",
  );
  const importedAccount = db.prepare("SELECT id, nom FROM account WHERE id = ? AND nature = 'imported'");
  // Compte du dernier import encore valide de ce format : proposé par défaut au fichier suivant.
  const lastAccountOfFormat = db
    .prepare(
      `SELECT t.account_id FROM "transaction" t JOIN import_batch b ON b.id = t.import_batch_id
       WHERE b.format = ? AND b.statut = 'imported' ORDER BY b.id DESC LIMIT 1`,
    )
    .pluck();
  const cardByNumero = db.prepare('SELECT id, nom FROM card WHERE numero_masque = ?');
  const printExists = db.prepare('SELECT 1 FROM "transaction" WHERE empreinte = ?').pluck();
  const seenInBatch = new Set<string>();
  const unknownAccounts = new Map<string, UnknownAccount>();
  const unknownCards = new Map<string, UnknownCard>();
  const analysed: Analysed[] = [];

  for (const file of files) {
    const fmt = detectFormat(file.content);
    const parsed = fmt.parse(file.content);
    const compteAChoisir = !fmt.compteDansFichier(parsed);
    let compteFixe: { id: number; nom: string } | null = null;
    if (compteAChoisir) {
      const wanted = file.accountId ?? (lastAccountOfFormat.get(parsed.format) as number | undefined) ?? null;
      compteFixe = wanted ? ((importedAccount.get(wanted) as { id: number; nom: string } | undefined) ?? null) : null;
      // L'empreinte doit distinguer deux comptes sans numéro.
      if (compteFixe) for (const r of parsed.rows) r.numero = `#${compteFixe.id}`;
    }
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
      } else if (compteAChoisir) {
        if (!comptes.has('')) comptes.set('', { numero: '', libelleCompte: r.libelleCompte, accountId: compteFixe?.id ?? null, nom: compteFixe?.nom ?? null });
      } else if (!comptes.has(r.numero)) {
        const a = accountByNumero.get({ n: r.numero }) as { id: number; nom: string } | undefined;
        comptes.set(r.numero, { numero: r.numero, libelleCompte: r.libelleCompte, accountId: a?.id ?? null, nom: a?.nom ?? null });
      }
    }
    // Une carte n'indique pas son compte parent : il est déduit du fichier.
    const parents = [...comptes.values()];
    const parent = parents.length === 1 ? parents[0] : null;
    if (!compteAChoisir)
      for (const c of comptes.values())
        if (!c.accountId) unknownAccounts.set(c.numero, { numero: c.numero, libelleCompte: c.libelleCompte, fichier: file.name, institution: fmt.banque });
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
      file,
      rows: parsed.rows,
      prints,
      isNew,
      compteFixe: compteFixe?.id ?? null,
      preview: {
        name: file.name,
        format: parsed.format,
        banque: fmt.banque,
        compteAChoisir,
        accountId: compteFixe?.id ?? null,
        ecartees: parsed.ecartees ?? 0,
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
      pret: unknownAccounts.size === 0 && unknownCards.size === 0 && all.every((f) => !f.compteAChoisir || f.accountId !== null || f.nouvelles === 0),
    },
  };
}

/** Aperçu avant validation : rien n'est enregistré. */
export function previewImport(db: DB, files: UploadedFile[]): ImportPreview {
  return analyse(db, files).preview;
}

export class ImportError extends Error {}

/** Enregistre les fichiers (un import tracé par fichier), puis relance les rapprochements. */
export function commitImport(db: DB, files: UploadedFile[]): { batches: number[]; preview: ImportPreview } {
  const run = db.transaction(() => {
    const { analysed, preview } = analyse(db, files);
    if (!preview.pret) throw new ImportError('Des comptes ou cartes sont inconnus : configurez-les (ou choisissez le compte du fichier) avant d’importer.');
    const accountId = db
      .prepare("SELECT id FROM account WHERE numero = @n OR (@n <> '' AND UPPER(REPLACE(iban, ' ', '')) = @n) ORDER BY numero = @n DESC LIMIT 1")
      .pluck();
    const card = db.prepare('SELECT id, account_id FROM card WHERE numero_masque = ?');
    const insertBatch = db.prepare(
      'INSERT INTO import_batch (nom_fichier, format, periode_min, periode_max, nb_nouvelles, nb_ignorees) VALUES (?, ?, ?, ?, ?, ?)',
    );
    const insertTx = db.prepare(`INSERT INTO "transaction"
      (account_id, card_id, import_batch_id, date_op, date_valeur, date_achat, date_budget, montant, libelle_brut, libelle_suggere,
       categorie_import_id, category_id, note, pointage, empreinte, solde_csv, rang_fichier)
      VALUES (@account_id, @card_id, @batch, @date_op, @date_valeur, @date_achat, @date_budget, @montant, @libelle_brut, @libelle_suggere,
       @categorie_import_id, @category_id, @note, @pointage, @empreinte, @solde_csv, @rang_fichier)`);
    const upsertSnapshot = db.prepare(`INSERT INTO balance_snapshot (account_id, date, montant, source, import_batch_id)
      VALUES (?, ?, ?, 'csv', ?) ON CONFLICT (account_id, date, source) DO NOTHING`);

    const known = new Map<string, number>();
    const importCategory = (parent: string | null, nom: string) => {
      const key = `${parent ?? ''}\u0000${nom}`;
      let id = known.get(key);
      if (id === undefined) known.set(key, (id = ensureCategory(db, parent, nom)));
      return id;
    };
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
          accId = a.compteFixe ?? (accountId.get({ n: r.numero }) as number);
          // Le solde de la ligne est celui de sa date de valeur (voir checkBalances).
          if (r.solde !== null) upsertSnapshot.run(accId, r.dateValeur ?? r.dateOp, r.solde, batch);
        }
        if (!a.isNew[i]) return;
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
          // La catégorie du fichier devient tout de suite une catégorie de l'application : rien ne garde la trace de la banque.
          categorie_import_id: r.categorie ? importCategory(r.categorieParente, r.categorie) : null,
          category_id: null,
          note: r.commentaire,
          pointage: r.pointage === null ? null : r.pointage ? 1 : 0,
          empreinte: a.prints[i],
          solde_csv: r.solde,
          rang_fichier: i,
        });
      });
    }
    reconcile(db);
    recomputeBalances(db);
    // Catégories : règles, puis catégorie d'import.
    categorize(db);
    return { batches, preview };
  });
  return run();
}

/** Annule un import : supprime ses transactions et ses soldes, puis relance les rapprochements. */
export function cancelImport(db: DB, batchId: number): void {
  db.transaction(() => {
    const ids = db.prepare('SELECT id FROM "transaction" WHERE import_batch_id = ?').pluck().all(batchId) as number[];
    if (ids.length) {
      const list = ids.join(',');
      db.exec(`DELETE FROM settlement WHERE transaction_id IN (${list})`);
      db.exec(`UPDATE "transaction" SET settlement_id = NULL WHERE settlement_id NOT IN (SELECT id FROM settlement)`);
      db.exec(`DELETE FROM transfer_link WHERE tx_out_id IN (${list}) OR tx_in_id IN (${list})`);
    }
    db.prepare('DELETE FROM "transaction" WHERE import_batch_id = ?').run(batchId);
    db.prepare('DELETE FROM balance_snapshot WHERE import_batch_id = ?').run(batchId);
    db.prepare("UPDATE import_batch SET statut = 'cancelled' WHERE id = ?").run(batchId);
    reconcile(db);
    recomputeBalances(db);
  })();
}
