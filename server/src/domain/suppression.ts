import type { DB } from '../db.js';
import { reconcile } from './reconcile.js';

/**
 * Suppression d'un compte et de tout ce qui n'a de sens que pour lui.
 *
 * Supprimé : ses opérations (avec leurs découpages et liens de virement), ses relevés de solde, ses positions,
 * ses cartes, les règles de catégorisation qui ne visent que lui, les charges détectées écartées
 * sur ce compte, et les imports devenus vides.
 * Conservé : les charges fixes rattachées au compte (elles perdent leur compte), les règles de catégorisation qui
 * portent aussi sur un libellé (elles s'appliquent alors à tous les comptes), les titres et leurs cours.
 * Les opérations des autres comptes qui étaient des virements vers ce compte sont recalculées.
 */

export interface ImpactSuppression {
  compte: { id: number; nom: string; nature: string; iban: string | null };
  operations: number;
  releves: number;
  positions: number;
  cartes: number;
  /** Exceptions de marchands du carnet qui ne valaient que pour ce compte : supprimées avec lui. */
  exceptionsMarchands: number;
  /** Charges ou revenus fixes payés depuis ce compte : conservés, sans compte. */
  chargesFixes: number;
  /** Opérations d'autres comptes reconnues comme virements vers ce compte (via son IBAN ou son motif). */
  virementsLies: number;
  imports: number;
  /** IBAN du compte quand ses opérations viennent de la synchronisation Qonto. */
  qonto: string | null;
}

const normIban = (s: string | null | undefined) => (s ?? '').replace(/\s/g, '').toUpperCase();

const cartesDe = (db: DB, accountId: number) => db.prepare('SELECT id FROM card WHERE account_id = ?').pluck().all(accountId) as number[];

/** Ce que la suppression du compte retire ; null si le compte n'existe pas. */
export function impactSuppression(db: DB, accountId: number): ImpactSuppression | null {
  const a = db.prepare('SELECT id, nom, nature, iban, numero FROM account WHERE id = ?').get(accountId) as
    | { id: number; nom: string; nature: string; iban: string | null; numero: string | null }
    | undefined;
  if (!a) return null;
  const count = (sql: string, ...p: unknown[]) => db.prepare(sql).pluck().get(...p) as number;
  const viaQonto = count(
    `SELECT COUNT(*) FROM "transaction" t JOIN import_batch b ON b.id = t.import_batch_id WHERE t.account_id = ? AND b.format = 'qonto-api'`,
    accountId,
  );
  return {
    compte: { id: a.id, nom: a.nom, nature: a.nature, iban: a.iban },
    operations: count('SELECT COUNT(*) FROM "transaction" WHERE account_id = ?', accountId),
    releves: count('SELECT COUNT(*) FROM balance_snapshot WHERE account_id = ?', accountId),
    positions: count('SELECT COUNT(*) FROM position WHERE account_id = ?', accountId),
    cartes: count('SELECT COUNT(*) FROM card WHERE account_id = ?', accountId),
    exceptionsMarchands: count('SELECT COUNT(*) FROM marchand_exception WHERE account_id = ?', accountId),
    chargesFixes: count('SELECT COUNT(*) FROM recurring WHERE account_id = ?', accountId),
    virementsLies: count(
      `SELECT COUNT(*) FROM transfer_link l JOIN "transaction" t ON t.id = l.tx_out_id
       WHERE l.external_account_id = ? OR (t.account_id <> ? AND l.tx_in_id IN (SELECT id FROM "transaction" WHERE account_id = ?))`,
      accountId, accountId, accountId,
    ),
    imports: count(
      `SELECT COUNT(*) FROM import_batch b WHERE EXISTS (SELECT 1 FROM "transaction" t WHERE t.import_batch_id = b.id AND t.account_id = ?)
       AND NOT EXISTS (SELECT 1 FROM "transaction" t WHERE t.import_batch_id = b.id AND t.account_id <> ?)`,
      accountId, accountId,
    ),
    qonto: viaQonto ? normIban(a.iban || a.numero) || null : null,
  };
}

// ---------------------------------------------------------------------------
// Comptes Qonto écartés de la synchronisation
// ---------------------------------------------------------------------------

const QONTO_IGNORES = 'qonto_comptes_ignores';

/** IBAN des comptes Qonto que la synchronisation laisse de côté. */
export function qontoIgnores(db: DB): string[] {
  const v = db.prepare('SELECT value FROM setting WHERE key = ?').pluck().get(QONTO_IGNORES) as string | undefined;
  try {
    const list = v ? JSON.parse(v) : [];
    return Array.isArray(list) ? list.map((x) => normIban(String(x))).filter(Boolean) : [];
  } catch {
    return [];
  }
}

export function setQontoIgnore(db: DB, iban: string, ignore: boolean) {
  const n = normIban(iban);
  if (!n) return;
  const list = new Set(qontoIgnores(db));
  if (ignore) list.add(n);
  else list.delete(n);
  if (list.size) db.prepare('INSERT INTO main.setting (key, value) VALUES (?, ?) ON CONFLICT (espace_id, key) DO UPDATE SET value = excluded.value').run(QONTO_IGNORES, JSON.stringify([...list]));
  else db.prepare('DELETE FROM main.setting WHERE key = ?').run(QONTO_IGNORES);
}

// ---------------------------------------------------------------------------
// Suppression
// ---------------------------------------------------------------------------

/**
 * Supprime le compte et ses données. `ignorerQonto` : la synchronisation Qonto ne le reprendra plus
 * (sinon, elle le présentera de nouveau comme un compte à configurer).
 */
export function supprimerCompte(db: DB, accountId: number, { ignorerQonto = false } = {}): ImpactSuppression | null {
  const impact = impactSuppression(db, accountId);
  if (!impact) return null;
  db.transaction(() => {
    const cards = cartesDe(db, accountId);
    const inCards = cards.length ? `(${cards.join(',')})` : '(NULL)';
    const txIds = `(SELECT id FROM "transaction" WHERE account_id = ${Number(accountId)})`;
    const batches = db
      .prepare('SELECT DISTINCT import_batch_id FROM "transaction" WHERE account_id = ? AND import_batch_id IS NOT NULL')
      .pluck()
      .all(accountId) as number[];

    // Liens qui pointent vers ce compte ou ses opérations (les opérations des autres comptes restent).
    db.prepare('DELETE FROM main.transfer_link WHERE external_account_id = ?').run(accountId);
    db.exec(`DELETE FROM main.transfer_link WHERE tx_out_id IN ${txIds} OR tx_in_id IN ${txIds}`);
    db.exec(`DELETE FROM main.settlement WHERE card_id IN ${inCards} OR transaction_id IN ${txIds}`);
    db.exec(`UPDATE main."transaction" SET settlement_id = NULL WHERE settlement_id IS NOT NULL AND settlement_id NOT IN (SELECT id FROM settlement)`);
    // Une opération carte rangée sur un autre compte garde sa ligne, sans carte.
    db.prepare(`UPDATE main."transaction" SET card_id = NULL WHERE card_id IN ${inCards} AND account_id <> ?`).run(accountId);

    db.prepare('DELETE FROM main."transaction" WHERE account_id = ?').run(accountId);
    db.exec(`DELETE FROM main.card WHERE id IN ${inCards}`);
    db.prepare('UPDATE main.recurring SET account_id = NULL WHERE account_id = ?').run(accountId);
    // Charges détectées écartées sur ce compte : clé « [+]compte|motif ».
    db.prepare("DELETE FROM main.recurring_ignore WHERE cle LIKE ? OR cle LIKE ?").run(`${accountId}|%`, `+${accountId}|%`);

    // balance_snapshot, position, account_titulaire, exceptions de marchands : supprimés en cascade.
    db.prepare('DELETE FROM main.account WHERE id = ?').run(accountId);

    // Imports devenus vides (leurs relevés de solde partent avec eux).
    const empty = db.prepare('DELETE FROM main.import_batch WHERE id = ? AND NOT EXISTS (SELECT 1 FROM "transaction" WHERE import_batch_id = ?)');
    for (const b of batches) empty.run(b, b);

    if (ignorerQonto && impact.qonto) setQontoIgnore(db, impact.qonto, true);
  })();
  // Les virements des autres comptes vers celui-ci redeviennent des opérations ordinaires.
  reconcile(db);
  return impact;
}
