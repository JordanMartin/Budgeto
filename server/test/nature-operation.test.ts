import { describe, expect, it } from 'vitest';
import { carteRegleeBourso, completerNatureOperations, natureBourso, parseBoursoCsv } from '../src/domain/csv.js';
import { reconcile } from '../src/domain/reconcile.js';
import type { DB } from '../src/db.js';
import { createAccount, createCard, csvBrut, memoryDb } from './helpers.js';

/** Opération insérée telle qu'un importeur quelconque la fournirait (nature et carte réglée comprises). */
function op(
  db: DB,
  o: { account: number; card?: number; date: string; montant: number; libelle: string; nature?: string | null; carteReglee?: string | null },
): number {
  return Number(
    db
      .prepare(
        `INSERT INTO main."transaction" (account_id, card_id, date_op, date_budget, montant, libelle_brut, nature_op, carte_reglee, empreinte)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(o.account, o.card ?? null, o.date, o.date, o.montant, o.libelle, o.nature ?? null, o.carteReglee ?? null, `${Math.random()}`).lastInsertRowid,
  );
}
const typeOf = (db: DB, id: number) => db.prepare('SELECT type, sous_type FROM "transaction" WHERE id = ?').get(id);

describe('importeur Bourso : nature des opérations', () => {
  it('déduit la nature des conventions de libellé Bourso', () => {
    expect(natureBourso('PRLV SEPA EDF CLIENTS PARTICULIERS')).toBe('prelevement');
    expect(natureBourso('CARTE 30/11/26 CARREFOUR CB*9211')).toBe('carte');
    expect(natureBourso('AVOIR 05/11/26 VINTED CB*9211')).toBe('avoir_carte');
    expect(natureBourso('RETRAIT DAB 02/11/26 PARIS')).toBe('retrait');
    expect(natureBourso('CHQ. 1234567')).toBe('cheque');
    expect(natureBourso('CHEQUE 1234567')).toBe('cheque');
    expect(natureBourso('REMISE CHEQUE 0012')).toBe('remise_cheque');
    expect(natureBourso('VIR SEPA SALAIRE ACME')).toBe('virement');
    expect(natureBourso('*INTER.BRUTS 2026')).toBe('interet');
    expect(natureBourso('Relevé différé Carte 4810********6565')).toBe('reglement_carte');
    expect(natureBourso('Crédit Carte 4810********6565')).toBe('reglement_carte');
    expect(natureBourso('COTISATION ULTIM')).toBeNull();
    expect(carteRegleeBourso('Relevé différé Carte 4810********6565')).toBe('6565');
    expect(carteRegleeBourso('VIR SEPA CARTE GRISE')).toBeNull();
  });

  it('le fichier Bourso donne la nature et la carte réglée de chaque ligne', () => {
    const { rows } = parseBoursoCsv(
      csvBrut([
        { op: '2026-11-05', lib: 'Relevé différé Carte 4810********6565', amount: -12000, num: '00040000001', compte: 'BoursoBank', solde: 0 },
        { op: '2026-11-06', lib: 'PRLV SEPA FREE MOBILE', amount: -1999, num: '00040000001', compte: 'BoursoBank', solde: 0 },
        { op: '2026-11-07', lib: 'CARTE 06/11/26 BOULANGERIE CB*6565', amount: -450, num: '4810********6565', compte: 'BoursoBank', solde: 0 },
      ]),
    );
    expect(rows.map((r) => [r.nature, r.carteReglee])).toEqual([
      ['reglement_carte', '6565'],
      ['prelevement', null],
      ['carte', null],
    ]);
  });

  it('complète les opérations importées avant la nature (reprise des données)', () => {
    const db = memoryDb();
    const acc = createAccount(db, { numero: '00040000001', nom: 'Perso' });
    const a = op(db, { account: acc, date: '2026-11-05', montant: -12000, libelle: 'Relevé différé Carte 4810********6565' });
    const b = op(db, { account: acc, date: '2026-11-06', montant: -1999, libelle: 'PRLV SEPA FREE MOBILE' });
    const c = op(db, { account: acc, date: '2026-11-06', montant: 500, libelle: 'VIR X', nature: 'interet' });
    completerNatureOperations(db);
    const get = (id: number) => db.prepare('SELECT nature_op, carte_reglee FROM "transaction" WHERE id = ?').get(id);
    expect(get(a)).toEqual({ nature_op: 'reglement_carte', carte_reglee: '6565' });
    expect(get(b)).toEqual({ nature_op: 'prelevement', carte_reglee: null });
    // Une nature déjà connue n'est pas recalculée.
    expect(get(c)).toEqual({ nature_op: 'interet', carte_reglee: null });
  });
});

describe('rapprochement indépendant de la banque', () => {
  it('reconnaît un règlement carte par la carte réglée, jamais par le libellé', () => {
    const db = memoryDb();
    const acc = createAccount(db, { numero: '00040000001', nom: 'Joint' });
    const card = createCard(db, acc, '4810********6565');
    const achat1 = op(db, { account: acc, card, date: '2026-10-10', montant: -3000, libelle: 'BOULANGERIE', nature: 'carte' });
    const achat2 = op(db, { account: acc, card, date: '2026-10-20', montant: -9000, libelle: 'LIBRAIRIE', nature: 'carte' });
    // Autre banque : libellé sans rapport avec les conventions Bourso.
    const reglement = op(db, { account: acc, date: '2026-11-02', montant: -12000, libelle: 'DEBIT MENSUEL CB', nature: 'reglement_carte', carteReglee: '6565' });
    // Libellé au format Bourso mais sans carte réglée fournie par l'importeur : opération ordinaire.
    const leurre = op(db, { account: acc, date: '2026-11-03', montant: -700, libelle: 'Relevé différé Carte 4810********6565' });
    reconcile(db);
    expect(typeOf(db, reglement)).toEqual({ type: 'reglement_carte', sous_type: null });
    expect(typeOf(db, leurre)).toEqual({ type: 'normal', sous_type: null });
    expect(db.prepare('SELECT statut FROM settlement WHERE transaction_id = ?').pluck().get(reglement)).toBe('matched');
    const regles = db.prepare('SELECT id FROM "transaction" WHERE settlement_id IS NOT NULL ORDER BY id').pluck().all();
    expect(regles).toEqual([achat1, achat2]);
  });

  it('reconnaît les intérêts par leur nature', () => {
    const db = memoryDb();
    const livret = createAccount(db, { numero: '00040000002', nom: 'Livret', groupe: 'epargne', type: 'livret' });
    const interets = op(db, { account: livret, date: '2026-12-31', montant: 31250, libelle: 'Intérêts créditeurs 2026', nature: 'interet' });
    const leurre = op(db, { account: livret, date: '2026-12-31', montant: 100, libelle: '*INTER.BRUTS 2026', nature: 'virement' });
    reconcile(db);
    expect(typeOf(db, interets)).toEqual({ type: 'normal', sous_type: 'interet' });
    expect(typeOf(db, leurre)).toEqual({ type: 'normal', sous_type: null });
  });

  it('écarte des virements internes les prélèvements et paiements carte d’après leur nature', () => {
    const db = memoryDb();
    const a = createAccount(db, { numero: '00040000001', nom: 'A' });
    const b = createAccount(db, { numero: '00040000003', nom: 'B' });
    // Le libellé dit PRLV, la nature dit virement : c'est un virement.
    const sortie = op(db, { account: a, date: '2026-11-10', montant: -20000, libelle: 'PRLV VERS B', nature: 'virement' });
    const entree = op(db, { account: b, date: '2026-11-10', montant: 20000, libelle: 'PRLV VERS B', nature: 'virement' });
    // Le libellé dit VIR, la nature dit prélèvement : jamais apparié.
    const prlv = op(db, { account: a, date: '2026-11-15', montant: -5000, libelle: 'VIR ABONNEMENT', nature: 'prelevement' });
    const credit = op(db, { account: b, date: '2026-11-15', montant: 5000, libelle: 'VIR ABONNEMENT', nature: 'virement' });
    reconcile(db);
    expect(typeOf(db, sortie)).toEqual({ type: 'transfert_interne', sous_type: null });
    expect(typeOf(db, entree)).toEqual({ type: 'transfert_interne', sous_type: null });
    expect(typeOf(db, prlv)).toEqual({ type: 'normal', sous_type: null });
    expect(typeOf(db, credit)).toEqual({ type: 'normal', sous_type: null });
  });
});
