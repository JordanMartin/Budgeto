import { describe, expect, it } from 'vitest';
import { looksLikeQonto, parseAmountAny, parseDateAny, parseQontoCsv } from '../src/domain/qonto.js';
import { detectFormat } from '../src/domain/formats.js';
import { commitImport, previewImport } from '../src/domain/importer.js';
import { listTransactions } from '../src/domain/queries.js';
import { createAccount, csvBrut, memoryDb } from './helpers.js';

/** Export complet Qonto en anglais (séparateur virgule), tel que décrit par l'aide Qonto. */
const EN = [
  'Status,Settlement date (UTC),Operation date (UTC),Total amount (incl. VAT),Currency,Counterparty name,Payment method,Initiator,Team,Category,Note,Reference,Attachment,Transaction ID',
  'settled,02-12-2026 08:14:02,30-11-2026 19:42:10,-42.90,EUR,Carrefour Market,card,Sam Doe,,groceries,,,,tx-0001',
  'settled,01-12-2026 09:00:00,01-12-2026 09:00:00,"2,500.00",EUR,ACME SAS,transfer,,,,Salaire novembre,SALAIRE NOV,,tx-0002',
  'settled,03-12-2026 06:00:00,03-12-2026 06:00:00,-61.20,EUR,EDF,direct_debit,,,utility,,FACTURE 123,,tx-0003',
  'processing,,03-12-2026 12:00:00,-15.00,EUR,Uber,card,Sam Doe,,transport,,,,tx-0004',
  'declined,,02-12-2026 12:00:00,-99.00,EUR,Boutique,card,Sam Doe,,other_expense,,,,tx-0005',
  'settled,04-12-2026 10:00:00,04-12-2026 10:00:00,-9.00,EUR,Qonto,subscription_fees,,,fees,,,,tx-0006',
].join('\n');

/** Même chose en français (point-virgule, virgule décimale), avec un IBAN de compte. */
const FR = [
  "﻿Statut;Date de la valeur (UTC);Date de l'opération (UTC);Montant total (TTC);Devise;Nom de la contrepartie;Moyen de paiement;Catégorie;Note;Référence;ID de la transaction;IBAN;Nom du compte",
  'Exécuté;02/12/2026 08:14;30/11/2026 19:42;-42,90;EUR;Carrefour Market;Carte;Courses;;;tx-0001;FR76 1695 8000 0100 0000 0000 001;Compte principal',
  'Exécuté;01/12/2026 09:00;01/12/2026 09:00;2 500,00;EUR;ACME SAS;Virement;;;SALAIRE NOV;tx-0002;FR76 1695 8000 0100 0000 0000 001;Compte principal',
  'En cours;;03/12/2026 12:00;-15,00;EUR;Uber;Carte;Transport;;;tx-0004;FR76 1695 8000 0100 0000 0000 001;Compte principal',
].join('\r\n');

describe('lecture des exports Qonto', () => {
  it('reconnaît le format sur l’en-tête, pas sur le nom', () => {
    expect(looksLikeQonto(EN)).toBe(true);
    expect(looksLikeQonto(FR)).toBe(true);
    expect(detectFormat(EN).id).toBe('qonto');
    expect(detectFormat(csvBrut([{ op: '2026-12-01', lib: 'VIR X', amount: 100, num: '1', compte: 'x' }])).id).toBe('boursorama');
  });

  it('lit montants et dates dans leurs variantes', () => {
    expect(parseAmountAny('-42.90')).toBe(-4290);
    expect(parseAmountAny('2,500.00')).toBe(250000);
    expect(parseAmountAny('2 500,00')).toBe(250000);
    expect(parseAmountAny('-1.234,5')).toBe(-123450);
    expect(parseAmountAny('-29,9 €')).toBe(-2990);
    expect(parseAmountAny('12')).toBe(1200);
    expect(() => parseAmountAny('abc')).toThrow();
    expect(parseDateAny('30-11-2026 19:42:10')).toBe('2026-11-30');
    expect(parseDateAny('30/11/2026')).toBe('2026-11-30');
    expect(parseDateAny('2026-11-30T19:42:10.000Z')).toBe('2026-11-30');
    expect(() => parseDateAny('31-02-2026')).toThrow();
  });

  it('écarte les opérations en cours ou refusées et normalise les libellés', () => {
    const r = parseQontoCsv(EN);
    expect(r.errors).toEqual([]);
    expect(r.format).toBe('qonto');
    expect(r.ecartees).toBe(2);
    expect(r.rows).toHaveLength(4);
    const [carte, salaire, edf, frais] = r.rows;
    expect(carte).toMatchObject({
      dateOp: '2026-12-02', dateValeur: '2026-12-02', dateAchat: '2026-11-30', montant: -4290,
      libelle: 'CARTE Carrefour Market', libelleSuggere: 'Carrefour Market', categorie: 'Groceries', numero: '', isCard: false, idExterne: 'tx-0001',
    });
    expect(salaire).toMatchObject({ montant: 250000, libelle: 'VIR ACME SAS SALAIRE NOV', commentaire: 'Salaire novembre', dateAchat: null, categorie: null });
    expect(edf.libelle).toBe('PRLV EDF FACTURE 123');
    expect(frais.libelle).toBe('FRAIS Qonto');
  });

  it('lit l’export français et le compte par son IBAN', () => {
    const r = parseQontoCsv(FR);
    expect(r.errors).toEqual([]);
    expect(r.ecartees).toBe(1);
    expect(r.rows.map((x) => x.montant)).toEqual([-4290, 250000]);
    expect(r.rows[0]).toMatchObject({ numero: 'FR7616958000010000000000001', libelleCompte: 'Compte principal', categorie: 'Courses', dateAchat: '2026-11-30' });
  });

  it('signale une ligne illisible sans bloquer les autres', () => {
    const r = parseQontoCsv(EN.replace('-61.20', '-6x1'));
    expect(r.errors).toHaveLength(1);
    expect(r.rows).toHaveLength(3);
  });
});

describe('import Qonto', () => {
  it('demande le compte quand le fichier ne le nomme pas, puis le propose au fichier suivant', () => {
    const db = memoryDb();
    const qonto = createAccount(db, { nom: 'Compte pro' });
    const file = { name: 'export.csv', content: EN };
    const p = previewImport(db, [file]);
    expect(p.fichiers[0]).toMatchObject({ banque: 'Qonto', compteAChoisir: true, accountId: null, nouvelles: 4, ecartees: 2 });
    expect(p.comptesInconnus).toEqual([]);
    expect(p.pret).toBe(false);
    expect(() => commitImport(db, [file])).toThrow();

    commitImport(db, [{ ...file, accountId: qonto }]);
    const txs = listTransactions(db, { types: ['normal', 'transfert_interne', 'reglement_carte'] }).rows as Record<string, unknown>[];
    expect(txs).toHaveLength(4);
    const carte = txs.find((t) => t.montant === -4290)!;
    expect(carte).toMatchObject({ account_id: qonto, card_id: null, date_budget: '2026-11-30', libelle_brut: 'CARTE Carrefour Market' });

    // Réimport : le compte est repris du dernier import Qonto, et rien n'est en double (identifiants Qonto).
    const again = previewImport(db, [file]);
    expect(again.fichiers[0].accountId).toBe(qonto);
    expect(again.pret).toBe(true);
    expect(again.total).toMatchObject({ nouvelles: 0, ignorees: 4 });
  });

  it('reconnaît le compte par son IBAN, ou le propose à la configuration', () => {
    const db = memoryDb();
    const file = { name: 'releve.csv', content: FR };
    const p = previewImport(db, [file]);
    expect(p.comptesInconnus).toEqual([
      { numero: 'FR7616958000010000000000001', libelleCompte: 'Compte principal', fichier: 'releve.csv', institution: 'Qonto' },
    ]);
    const acc = createAccount(db, { nom: 'Pro', iban: 'FR76 1695 8000 0100 0000 0000 001' });
    const ok = previewImport(db, [file]);
    expect(ok.pret).toBe(true);
    expect(ok.fichiers[0].comptes[0]).toMatchObject({ accountId: acc, nom: 'Pro' });
    commitImport(db, [file]);
    expect(db.prepare('SELECT COUNT(*) FROM "transaction" WHERE account_id = ?').pluck().get(acc)).toBe(2);
  });

  it('n’apparie pas un paiement carte avec un virement d’un autre compte', () => {
    const db = memoryDb();
    const qonto = createAccount(db, { nom: 'Pro' });
    const perso = createAccount(db, { numero: '00040000001', nom: 'Perso' });
    commitImport(db, [
      { name: 'q.csv', content: EN, accountId: qonto },
      { name: 'b.csv', content: csvBrut([{ op: '2026-12-02', lib: 'VIR SEPA REMBOURSEMENT', amount: 4290, num: '00040000001', compte: 'BoursoBank', solde: 4290 }]) },
    ]);
    const types = db.prepare('SELECT type FROM "transaction" WHERE account_id IN (?, ?)').pluck().all(qonto, perso);
    expect(types.every((t) => t === 'normal')).toBe(true);
  });
});

describe('solde d’un compte sans solde dans ses fichiers', () => {
  it('part du solde saisi à la main et suit les imports', async () => {
    const { recomputeBalances } = await import('../src/domain/soldes.js');
    const { accounts360 } = await import('../src/domain/queries.js');
    const db = memoryDb();
    const acc = createAccount(db, { nom: 'Pro' });
    commitImport(db, [{ name: 'q.csv', content: EN, accountId: acc }]);
    // Saisie du solde au 02/12 (fin de journée) : 1 000 €.
    db.prepare("INSERT INTO balance_snapshot (account_id, date, montant, source) VALUES (?, '2026-12-02', 100000, 'manual')").run(acc);
    recomputeBalances(db);
    const snaps = db.prepare('SELECT date, montant, source FROM balance_snapshot WHERE account_id = ? ORDER BY date').all(acc);
    expect(snaps).toEqual([
      { date: '2026-12-01', montant: 100000 + 4290, source: 'computed' },
      { date: '2026-12-02', montant: 100000, source: 'manual' },
      { date: '2026-12-03', montant: 100000 - 6120, source: 'computed' },
      { date: '2026-12-04', montant: 100000 - 6120 - 900, source: 'computed' },
    ]);
    const item = accounts360(db, '2026-12-05').groupes.flatMap((g) => g.comptes).find((c) => c.id === acc)!;
    expect(item.solde).toBe(100000 - 6120 - 900);
  });
});
