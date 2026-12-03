import type { DB } from '../db.js';
import { addDays } from './queries.js';
import { matchRecurring } from './recurring.js';
import { matchSettlements, pairTransfers, settlementLast4, type CardOp } from './matching.js';
import { COMMUN, contributionAuto } from './personnes.js';

interface TxRow {
  id: number;
  account_id: number;
  card_id: number | null;
  date_op: string;
  montant: number;
  libelle_brut: string;
  type_manuel: number;
}

/**
 * Recalcule les types automatiques de toutes les transactions (idempotent) :
 * règlements carte et leur rapprochement, intérêts, transferts internes (comptes suivis
 * puis comptes externes), contributions. Les types fixés à la main et les paires
 * confirmées par l'utilisateur sont conservés.
 */
export function reconcile(db: DB): void {
  db.transaction(() => {
    db.exec(`DELETE FROM settlement; UPDATE "transaction" SET settlement_id = NULL;
      DELETE FROM transfer_link WHERE confirme = 0;
      UPDATE "transaction" SET type = 'normal', sous_type = NULL, contributeur = NULL WHERE type_manuel = 0;`);

    const all = db.prepare('SELECT id, account_id, card_id, date_op, montant, libelle_brut, type_manuel FROM "transaction"').all() as TxRow[];
    const setType = db.prepare('UPDATE "transaction" SET type = ?, sous_type = ?, contributeur = ? WHERE id = ? AND type_manuel = 0');

    // 1. Intérêts des livrets : revenu d'épargne.
    for (const t of all) if (!t.card_id && /INTER\.?\s*BRUTS/i.test(t.libelle_brut)) setType.run('normal', 'interet', null, t.id);

    // 2. Règlements carte.
    // Les cartes en service passent avant les cartes expirées : une carte renouvelée garde souvent
    // ses 4 derniers chiffres, et le dernier règlement d'une carte finie arrive jusqu'à ~40 jours après.
    const cards = db.prepare('SELECT id, account_id, last4, motif_reglement, date_fin FROM card ORDER BY date_fin IS NOT NULL, date_fin DESC').all() as {
      id: number; account_id: number; last4: string; motif_reglement: string | null; date_fin: string | null;
    }[];
    const modes = db.prepare('SELECT card_id, mode, date_effet FROM card_mode ORDER BY date_effet').all() as {
      card_id: number; mode: 'deferred' | 'immediate'; date_effet: string;
    }[];
    const modeAt = (cardId: number, date: string) => {
      let m: 'deferred' | 'immediate' = 'deferred';
      for (const x of modes) if (x.card_id === cardId && x.date_effet <= date) m = x.mode;
      return m;
    };
    const inService = (c: { date_fin: string | null }, date: string) => !c.date_fin || addDays(c.date_fin, 40) >= date;
    const settlementLines = new Map<number, { id: number; dateOp: string; montant: number }[]>();
    const neutral = new Set<number>();
    for (const t of all) {
      if (t.card_id) continue;
      const last4 = settlementLast4(t.libelle_brut);
      const card =
        cards.find((c) => c.motif_reglement && t.libelle_brut.toUpperCase().includes(c.motif_reglement.toUpperCase())) ??
        (last4
          ? [(c: (typeof cards)[number]) => c.account_id === t.account_id && inService(c, t.date_op), (c: (typeof cards)[number]) => c.account_id === t.account_id, () => true]
              .map((ok) => cards.find((c) => c.last4 === last4 && ok(c)))
              .find(Boolean)
          : undefined);
      if (!card) continue;
      if (t.type_manuel === 0) setType.run('reglement_carte', null, null, t.id);
      neutral.add(t.id);
      settlementLines.set(card.id, [...(settlementLines.get(card.id) ?? []), { id: t.id, dateOp: t.date_op, montant: t.montant }]);
    }
    const insertSettlement = db.prepare('INSERT INTO settlement (card_id, transaction_id, statut) VALUES (?, ?, ?)');
    const linkOp = db.prepare('UPDATE "transaction" SET settlement_id = ? WHERE id = ?');
    for (const card of cards) {
      const lines = settlementLines.get(card.id) ?? [];
      const ops: CardOp[] = all
        .filter((t) => t.card_id === card.id && modeAt(card.id, t.date_op) === 'deferred')
        .map((t) => ({ id: t.id, dateOp: t.date_op, montant: t.montant }));
      for (const r of matchSettlements(ops, lines)) {
        const sid = Number(insertSettlement.run(card.id, r.settlementTxId, r.matched ? 'matched' : 'unmatched').lastInsertRowid);
        for (const opId of r.opIds) linkOp.run(sid, opId);
      }
    }

    // 3. Transferts confirmés à la main.
    const accounts = db.prepare('SELECT id, nature, iban, motif_libelle, proprietaire FROM account').all() as {
      id: number; nature: string; iban: string | null; motif_libelle: string | null; proprietaire: string | null;
    }[];
    const owner = new Map(accounts.map((a) => [a.id, a.proprietaire]));
    const auto = contributionAuto(db);
    const byId = new Map(all.map((t) => [t.id, t]));
    const applyPair = (outId: number, inId: number) => {
      const o = byId.get(outId)!;
      const i = byId.get(inId)!;
      setType.run('transfert_interne', null, null, outId);
      // Règle automatique (désactivable dans la configuration) : un virement d'un compte personnel vers
      // un compte commun est aussi une contribution du propriétaire du compte source. L'inverse n'en est pas une.
      const from = owner.get(o.account_id);
      const to = owner.get(i.account_id);
      if (auto && from && from !== COMMUN && to === COMMUN) setType.run('contribution', null, from, inId);
      else setType.run('transfert_interne', null, null, inId);
      neutral.add(outId);
      neutral.add(inId);
    };
    const confirmed = db.prepare('SELECT tx_out_id, tx_in_id, external_account_id FROM transfer_link WHERE confirme = 1').all() as {
      tx_out_id: number; tx_in_id: number | null; external_account_id: number | null;
    }[];
    for (const l of confirmed) {
      if (l.tx_in_id) applyPair(l.tx_out_id, l.tx_in_id);
      else {
        const t = byId.get(l.tx_out_id);
        if (t) setType.run('transfert_interne', t.montant < 0 ? 'epargne' : 'rachat', null, t.id);
        neutral.add(l.tx_out_id);
      }
    }

    // 4. Appariement automatique entre comptes suivis (hors opérations carte).
    const candidates = all
      .filter((t) => !t.card_id && !neutral.has(t.id) && t.type_manuel === 0)
      .map((t) => ({ id: t.id, accountId: t.account_id, dateOp: t.date_op, montant: t.montant, libelle: t.libelle_brut }));
    const insertLink = db.prepare('INSERT INTO transfer_link (tx_out_id, tx_in_id, external_account_id, confirme) VALUES (?, ?, ?, 0)');
    for (const p of pairTransfers(candidates).pairs) {
      insertLink.run(p.outId, p.inId, null);
      applyPair(p.outId, p.inId);
    }

    // 5. Vers ou depuis un compte externe : IBAN ou motif de libellé.
    const externals = accounts.filter((a) => a.nature === 'external' && (a.iban || a.motif_libelle));
    for (const t of all) {
      if (t.card_id || neutral.has(t.id) || t.type_manuel) continue;
      const lib = t.libelle_brut.toUpperCase().replace(/\s/g, '');
      const ext = externals.find(
        (a) =>
          (a.iban && lib.includes(a.iban.toUpperCase().replace(/\s/g, ''))) ||
          (a.motif_libelle && lib.includes(a.motif_libelle.toUpperCase().replace(/\s/g, ''))),
      );
      if (!ext) continue;
      setType.run('transfert_interne', t.montant < 0 ? 'epargne' : 'rachat', null, t.id);
      insertLink.run(t.id, null, ext.id);
      neutral.add(t.id);
    }

    // 6. Contributions par règles (virements reçus d'un compte non suivi, ex. celui d'une autre personne du foyer).
    const rules = db.prepare('SELECT account_id, motif, montant, contributeur FROM contribution_rule').all() as {
      account_id: number | null; motif: string; montant: number | null; contributeur: string;
    }[];
    for (const t of all) {
      if (t.card_id || neutral.has(t.id) || t.type_manuel || t.montant <= 0) continue;
      const rule = rules.find(
        (r) =>
          (r.account_id === null || r.account_id === t.account_id) &&
          t.libelle_brut.toUpperCase().startsWith(r.motif.toUpperCase()) &&
          (r.montant === null || r.montant === t.montant),
      );
      if (rule) setType.run('contribution', null, rule.contributeur, t.id);
    }
  })();
  // Charges fixes : leurs transactions dépendent des types (les mouvements neutres en sont exclus).
  matchRecurring(db);
}
