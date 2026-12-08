import type { DB } from '../db.js';
import { addDays } from './queries.js';
import { matchRecurring } from './recurring.js';
import { matchSettlements, pairTransfers, type CardOp } from './matching.js';
import { personneOf, titulairesByAccount } from './personnes.js';

interface TxRow {
  id: number;
  account_id: number;
  card_id: number | null;
  date_op: string;
  montant: number;
  libelle_brut: string;
  nature_op: string | null;
  carte_reglee: string | null;
  type_manuel: number;
  /** Autre compte choisi à la main : null = automatique, 0 = aucun (opération avec l'extérieur). */
  contrepartie_manuelle: number | null;
}

/** Écart maximal, en jours, entre les deux côtés d'un transfert désigné à la main. */
const ECART_PAIRE_MANUELLE = 10;
const jours = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;

/**
 * Recalcule les types automatiques de toutes les transactions (idempotent) :
 * règlements carte et leur rapprochement, intérêts, transferts internes (comptes suivis
 * puis placements externes), virements vers ou depuis un compte de passage, contrepartie de chaque opération,
 * puis la personne de chaque opération.
 * Les types et personnes fixés à la main, les paires confirmées par l'utilisateur et l'autre compte choisi à la main
 * (`contrepartie_manuelle`) sont conservés.
 */
export function reconcile(db: DB): void {
  db.transaction(() => {
    db.exec(`DELETE FROM main.settlement; UPDATE main."transaction" SET settlement_id = NULL;
      DELETE FROM main.transfer_link WHERE confirme = 0;
      UPDATE main."transaction" SET type = 'normal', sous_type = NULL WHERE type_manuel = 0;
      UPDATE main."transaction" SET contrepartie_id = NULL WHERE contrepartie_id IS NOT NULL;`);

    const all = db.prepare('SELECT id, account_id, card_id, date_op, montant, libelle_brut, nature_op, carte_reglee, type_manuel, contrepartie_manuelle FROM "transaction"').all() as TxRow[];
    const setTypeStmt = db.prepare('UPDATE main."transaction" SET type = ?, sous_type = ? WHERE id = ? AND type_manuel = 0');
    const setType = (type: string, sousType: string | null, id: number) => setTypeStmt.run(type, sousType, id);
    // Compte d'où vient l'argent d'un virement reçu : sert à rattacher l'opération à une personne.
    const origine = new Map<number, number>();
    // Autre compte de chaque opération (transfert, placement externe, compte de passage) : frontière des totaux.
    const contrepartie = new Map<number, number>();

    // 1. Intérêts des livrets : revenu d'épargne.
    for (const t of all) if (!t.card_id && t.nature_op === 'interet') setType('normal', 'interet', t.id);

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
      // Carte réglée : fournie par l'importeur, ou motif de libellé configuré sur la carte.
      const last4 = t.carte_reglee;
      const card =
        cards.find((c) => c.motif_reglement && t.libelle_brut.toUpperCase().includes(c.motif_reglement.toUpperCase())) ??
        (last4
          ? [(c: (typeof cards)[number]) => c.account_id === t.account_id && inService(c, t.date_op), (c: (typeof cards)[number]) => c.account_id === t.account_id, () => true]
              .map((ok) => cards.find((c) => c.last4 === last4 && ok(c)))
              .find(Boolean)
          : undefined);
      if (!card) continue;
      if (t.type_manuel === 0) setType('reglement_carte', null, t.id);
      neutral.add(t.id);
      settlementLines.set(card.id, [...(settlementLines.get(card.id) ?? []), { id: t.id, dateOp: t.date_op, montant: t.montant }]);
    }
    const insertSettlement = db.prepare('INSERT INTO main.settlement (card_id, transaction_id, statut) VALUES (?, ?, ?)');
    const linkOp = db.prepare('UPDATE main."transaction" SET settlement_id = ? WHERE id = ?');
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
    const accounts = db.prepare('SELECT id, nature, iban, motif_libelle, passage FROM account').all() as {
      id: number; nature: string; iban: string | null; motif_libelle: string | null; passage: number;
    }[];
    const byId = new Map(all.map((t) => [t.id, t]));
    const applyPair = (outId: number, inId: number) => {
      setType('transfert_interne', null, outId);
      setType('transfert_interne', null, inId);
      origine.set(inId, byId.get(outId)!.account_id);
      contrepartie.set(outId, byId.get(inId)!.account_id);
      contrepartie.set(inId, byId.get(outId)!.account_id);
      neutral.add(outId);
      neutral.add(inId);
    };
    const confirmed = db.prepare('SELECT tx_out_id, tx_in_id, external_account_id FROM transfer_link WHERE confirme = 1').all() as {
      tx_out_id: number; tx_in_id: number | null; external_account_id: number | null;
    }[];
    for (const l of confirmed) {
      if (l.tx_in_id && byId.has(l.tx_out_id) && byId.has(l.tx_in_id)) applyPair(l.tx_out_id, l.tx_in_id);
      else {
        const t = byId.get(l.tx_out_id);
        if (t) setType('transfert_interne', t.montant < 0 ? 'epargne' : 'rachat', t.id);
        if (t && l.external_account_id) contrepartie.set(t.id, l.external_account_id);
        neutral.add(l.tx_out_id);
      }
    }

    const insertLink = db.prepare('INSERT INTO main.transfer_link (tx_out_id, tx_in_id, external_account_id, confirme) VALUES (?, ?, ?, 0)');

    // 3 bis. Autre compte choisi à la main : il l'emporte sur l'appariement automatique et les motifs.
    //   - aucun (0) : opération avec l'extérieur, jamais un transfert interne ;
    //   - compte importé : transfert interne, apparié à l'opération inverse de ce compte la plus proche en date
    //     (son relevé peut manquer : l'opération reste alors un transfert interne sans vis-à-vis) ;
    //   - placement externe : épargne ; compte de passage : opération normale (dépense ou revenu).
    const fixees = new Set<number>();
    const accountById = new Map(accounts.map((a) => [a.id, a]));
    for (const t of all) {
      if (t.contrepartie_manuelle == null || t.card_id || neutral.has(t.id)) continue;
      if (t.contrepartie_manuelle === 0) {
        fixees.add(t.id);
        continue;
      }
      const a = accountById.get(t.contrepartie_manuelle);
      if (!a || a.id === t.account_id) continue; // compte supprimé : retour au calcul automatique
      fixees.add(t.id);
      if (a.nature === 'imported') {
        const vis = all
          .filter(
            (p) =>
              p.account_id === a.id && !p.card_id && !neutral.has(p.id) && p.montant === -t.montant &&
              (p.contrepartie_manuelle == null || p.contrepartie_manuelle === t.account_id) && jours(p.date_op, t.date_op) <= ECART_PAIRE_MANUELLE,
          )
          .sort((x, y) => jours(x.date_op, t.date_op) - jours(y.date_op, t.date_op))[0];
        if (vis) {
          const [outId, inId] = t.montant < 0 ? [t.id, vis.id] : [vis.id, t.id];
          insertLink.run(outId, inId, null);
          applyPair(outId, inId);
          fixees.add(vis.id);
        } else {
          setType('transfert_interne', null, t.id);
          if (t.montant > 0) origine.set(t.id, a.id);
          contrepartie.set(t.id, a.id);
          neutral.add(t.id);
        }
        continue;
      }
      contrepartie.set(t.id, a.id);
      if (a.passage) {
        if (t.montant > 0) origine.set(t.id, a.id);
        continue;
      }
      if (!t.type_manuel) {
        setType('transfert_interne', t.montant < 0 ? 'epargne' : 'rachat', t.id);
        insertLink.run(t.id, null, a.id);
      }
      neutral.add(t.id);
    }

    // 4. Appariement automatique entre comptes suivis (hors opérations carte).
    const candidates = all
      .filter((t) => !t.card_id && !neutral.has(t.id) && !fixees.has(t.id) && t.type_manuel === 0)
      .map((t) => ({ id: t.id, accountId: t.account_id, dateOp: t.date_op, montant: t.montant, libelle: t.libelle_brut, nature: t.nature_op }));
    for (const p of pairTransfers(candidates).pairs) {
      insertLink.run(p.outId, p.inId, null);
      applyPair(p.outId, p.inId);
    }

    // 5. Vers ou depuis un compte externe : IBAN ou motif de libellé.
    //    Placement (solde saisi) : mouvement neutre, compté en épargne.
    //    Compte de passage (un compte qui sert à payer un prêt, celui d'un proche…) : opération normale,
    //    dépense au départ, revenu à l'arrivée rattaché au titulaire de ce compte.
    const externals = accounts.filter((a) => a.nature === 'external' && (a.iban || a.motif_libelle));
    const norm = (x: string) => x.toUpperCase().replace(/\s/g, '');
    for (const t of all) {
      if (t.card_id || neutral.has(t.id) || fixees.has(t.id)) continue;
      const lib = norm(t.libelle_brut);
      const ext = externals.find((a) => (a.iban && lib.includes(norm(a.iban))) || (a.motif_libelle && lib.includes(norm(a.motif_libelle))));
      if (!ext) continue;
      contrepartie.set(t.id, ext.id);
      if (ext.passage) {
        if (t.montant > 0) origine.set(t.id, ext.id);
        continue;
      }
      if (t.type_manuel) continue;
      setType('transfert_interne', t.montant < 0 ? 'epargne' : 'rachat', t.id);
      insertLink.run(t.id, null, ext.id);
      neutral.add(t.id);
    }

    const setContrepartie = db.prepare('UPDATE main."transaction" SET contrepartie_id = ? WHERE id = ?');
    for (const [id, c] of contrepartie) setContrepartie.run(c, id);

    // 6. Personne de chaque opération (sauf choix à la main).
    const porteurs = new Map((db.prepare('SELECT id, porteur_id FROM card').all() as { id: number; porteur_id: number | null }[]).map((c) => [c.id, c.porteur_id]));
    const titulaires = titulairesByAccount(db);
    const setPersonne = db.prepare('UPDATE main."transaction" SET personne_id = ? WHERE id = ? AND personne_manuelle = 0');
    for (const t of all) setPersonne.run(personneOf({ account_id: t.account_id, card_id: t.card_id, origine: origine.get(t.id) }, porteurs, titulaires), t.id);
  })();
  // Charges fixes : leurs transactions dépendent des types (les mouvements neutres en sont exclus).
  matchRecurring(db);
}
