import type { DB } from '../db.js';

/**
 * Soldes des comptes importés dont les fichiers ne donnent pas de solde (export Qonto, par exemple).
 * Le dernier solde saisi à la main sert d'ancre : on en déduit un solde calculé à chaque date
 * d'opération, avant comme après, pour que le solde du compte suive les imports.
 * Les comptes dont les fichiers donnent des soldes (source « csv ») ne sont pas touchés.
 */
export function recomputeBalances(db: DB): void {
  const accounts = db
    .prepare(
      `SELECT a.id FROM account a WHERE a.nature = 'imported'
       AND NOT EXISTS (SELECT 1 FROM balance_snapshot s WHERE s.account_id = a.id AND s.source = 'csv')`,
    )
    .pluck()
    .all() as number[];
  const anchorOf = db.prepare("SELECT date, montant FROM balance_snapshot WHERE account_id = ? AND source = 'manual' ORDER BY date DESC LIMIT 1");
  const days = db.prepare('SELECT date_op AS date, SUM(montant) AS total FROM "transaction" WHERE account_id = ? AND card_id IS NULL GROUP BY date_op ORDER BY date_op');
  const clear = db.prepare("DELETE FROM balance_snapshot WHERE account_id = ? AND source = 'computed'");
  const insert = db.prepare("INSERT OR IGNORE INTO balance_snapshot (account_id, date, montant, source) VALUES (?, ?, ?, 'computed')");
  db.transaction(() => {
    for (const id of accounts) {
      clear.run(id);
      const anchor = anchorOf.get(id) as { date: string; montant: number } | undefined;
      if (!anchor) continue;
      const list = days.all(id) as { date: string; total: number }[];
      // Après l'ancre : on ajoute les opérations jour après jour.
      let solde = anchor.montant;
      for (const d of list.filter((x) => x.date > anchor.date)) insert.run(id, d.date, (solde += d.total));
      // Avant l'ancre : on retire les opérations postérieures à chaque date.
      solde = anchor.montant;
      const before = list.filter((x) => x.date <= anchor.date).reverse();
      before.forEach((d, i) => {
        if (i > 0 || d.date < anchor.date) insert.run(id, d.date, solde);
        solde -= d.total;
      });
    }
  })();
}
