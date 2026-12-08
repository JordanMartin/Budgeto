import type { DB } from '../db.js';

export interface SplitPart {
  montant: number; // centimes, même signe que la transaction
  category_id: number | null;
  note?: string | null;
}

export class SplitError extends Error {}

export function getSplits(db: DB, txId: number) {
  return db
    .prepare(
      `SELECT s.id, s.montant, s.category_id, s.note, c.nom AS categorie_nom, p.nom AS categorie_parent_nom, COALESCE(c.couleur, p.couleur) AS categorie_couleur
       FROM transaction_split s LEFT JOIN category c ON c.id = s.category_id LEFT JOIN category p ON p.id = c.parent_id
       WHERE s.transaction_id = ? ORDER BY s.rang, s.id`,
    )
    .all(txId);
}

/**
 * Découpe une transaction en parts (au moins deux), dont la somme égale son montant au centime.
 * Une liste vide supprime le découpage : la transaction reprend sa catégorie.
 */
export function setSplits(db: DB, txId: number, parts: SplitPart[]): void {
  const tx = db.prepare('SELECT montant FROM "transaction" WHERE id = ?').get(txId) as { montant: number } | undefined;
  if (!tx) throw new SplitError('Transaction inconnue.');
  if (parts.length === 1) throw new SplitError('Un découpage compte au moins deux parts.');
  if (parts.length) {
    for (const p of parts) {
      if (!Number.isInteger(p.montant) || p.montant === 0) throw new SplitError('Chaque part a un montant non nul.');
      if (Math.sign(p.montant) !== Math.sign(tx.montant)) throw new SplitError('Les parts ont le même sens que la transaction.');
    }
    const sum = parts.reduce((s, p) => s + p.montant, 0);
    if (sum !== tx.montant) throw new SplitError(`La somme des parts (${(sum / 100).toFixed(2)}) diffère du montant (${(tx.montant / 100).toFixed(2)}).`);
  }
  db.transaction(() => {
    db.prepare('DELETE FROM main.transaction_split WHERE transaction_id = ?').run(txId);
    const ins = db.prepare('INSERT INTO main.transaction_split (transaction_id, rang, montant, category_id, note) VALUES (?, ?, ?, ?, ?)');
    parts.forEach((p, i) => ins.run(txId, i, p.montant, p.category_id || null, p.note?.trim() || null));
  })();
}
