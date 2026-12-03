import { describe, expect, it } from 'vitest';
import { cancelImport, commitImport, previewImport } from '../src/domain/importer.js';
import { accounts360, anomalies, listTransactions } from '../src/domain/queries.js';
import { reconcile } from '../src/domain/reconcile.js';
import { buildDiagnostic, maskLabel } from '../src/domain/diagnostic.js';
import { pairTransfers } from '../src/domain/matching.js';
import { createAccount, createCard, csvBrut, csvLivret, memoryDb, type Line } from './helpers.js';

const PERSO = '00040000001';
const JOINT = '00040000002';
const LIVRET = '00040000003';

const persoLines: Line[] = [
  { op: '2026-07-06', lib: 'VIR SEPA NOTAIRE', amount: -400000, num: PERSO, compte: 'BoursoBank', solde: 200000 },
  { op: '2026-07-06', lib: 'VIR SEPA NOTAIRE', amount: -400000, num: PERSO, compte: 'BoursoBank', solde: 200000 },
  { op: '2026-07-01', lib: 'VIR SALAIRE ACME', amount: 1000000, num: PERSO, compte: 'BoursoBank', solde: 1000000 },
  { op: '2026-07-03', lib: 'CARTE 02/07/26 BOULANGERIE CB*9211', cat: 'Courses', parent: 'Alimentation', amount: -350, num: '4810********9211', compte: 'ULTIM' },
];

describe('import', () => {
  it('propose de configurer les comptes et cartes inconnus avant d’importer', () => {
    const db = memoryDb();
    const p = previewImport(db, [{ name: 'perso.csv', content: csvBrut(persoLines) }]);
    expect(p.pret).toBe(false);
    expect(p.comptesInconnus.map((c) => c.numero)).toEqual([PERSO]);
    expect(p.cartesInconnues).toMatchObject([{ last4: '9211', parentNumero: PERSO }]);
    expect(() => commitImport(db, [{ name: 'perso.csv', content: csvBrut(persoLines) }])).toThrow();
  });

  it('réimporter un fichier ajoute 0 transaction ; les 2 × −4 000 € restent 2 lignes', () => {
    const db = memoryDb();
    const acc = createAccount(db, { numero: PERSO, nom: 'Compte perso' });
    createCard(db, acc, '4810********9211');
    const file = { name: 'perso.csv', content: csvBrut(persoLines) };
    const first = commitImport(db, [file]);
    expect(first.preview.total.nouvelles).toBe(4);
    const again = previewImport(db, [file]);
    expect(again.total).toMatchObject({ nouvelles: 0, ignorees: 4 });
    // La version « livret » (ou Excel) du même fichier est reconnue identique.
    expect(previewImport(db, [{ name: 'perso-excel.csv', content: csvLivret(persoLines) }]).total.nouvelles).toBe(0);
    commitImport(db, [file]);
    const n = db.prepare('SELECT COUNT(*) FROM "transaction" WHERE montant = -400000').pluck().get();
    expect(n).toBe(2);
  });

  it('un export qui chevauche n’ajoute que les nouvelles opérations', () => {
    const db = memoryDb();
    createAccount(db, { numero: PERSO, nom: 'Compte perso' });
    const lines = persoLines.slice(0, 3);
    commitImport(db, [{ name: 'a.csv', content: csvBrut(lines.slice(1)) }]);
    const p = previewImport(db, [{ name: 'b.csv', content: csvBrut(lines) }]);
    // Le second −4 000 € est de rang 1 dans b.csv mais rang 0 dans a.csv : le rang suit le fichier.
    expect(p.total.nouvelles).toBe(1);
  });

  it('annule un import et ses transactions', () => {
    const db = memoryDb();
    const acc = createAccount(db, { numero: PERSO, nom: 'Compte perso' });
    createCard(db, acc, '4810********9211');
    const { batches } = commitImport(db, [{ name: 'perso.csv', content: csvBrut(persoLines) }]);
    cancelImport(db, batches[0]);
    expect(db.prepare('SELECT COUNT(*) FROM "transaction"').pluck().get()).toBe(0);
    expect(db.prepare('SELECT statut FROM import_batch').pluck().get()).toBe('cancelled');
  });

  it('crée les catégories depuis celles de Bourso et rattache l’achat carte à sa date d’achat', () => {
    const db = memoryDb();
    const acc = createAccount(db, { numero: PERSO, nom: 'Compte perso' });
    createCard(db, acc, '4810********9211');
    commitImport(db, [{ name: 'perso.csv', content: csvBrut(persoLines) }]);
    const tx = db.prepare("SELECT t.date_budget, c.nom, p.nom AS parent FROM \"transaction\" t JOIN category c ON c.id = t.category_id JOIN category p ON p.id = c.parent_id WHERE t.card_id IS NOT NULL").get();
    expect(tx).toEqual({ date_budget: '2026-07-02', nom: 'Courses', parent: 'Alimentation' });
  });
});

describe('débit différé', () => {
  function setup(mode: 'deferred' | 'immediate' = 'deferred') {
    const db = memoryDb();
    const joint = createAccount(db, { numero: JOINT, nom: 'Compte joint' });
    const card = createCard(db, joint, '4810********6565', mode);
    return { db, joint, card };
  }
  const card = (op: string, achat: string, amount: number, lib = 'MAGASIN'): Line => ({
    op,
    lib: `${amount > 0 ? 'AVOIR' : 'CARTE'} ${achat.slice(8, 10)}/${achat.slice(5, 7)}/${achat.slice(2, 4)} ${lib} CB*6565`,
    amount,
    num: '4810********6565',
    compte: 'BoursoBank (joint)',
  });
  const account = (op: string, lib: string, amount: number, solde = 0): Line => ({ op, lib, amount, num: JOINT, compte: 'BoursoBank (joint)', solde });

  // Cycle du 01/12/2026 : opérations comptées du 29/10 au 26/11 ; celles du 27/11 au 01/12 passent au cycle suivant.
  const cycle: Line[] = [
    card('2026-10-29', '2026-10-28', -100000),
    card('2026-11-06', '2026-11-05', 1198, 'VINTED'),
    card('2026-11-15', '2026-11-14', -22980),
    card('2026-11-26', '2026-11-25', -10000),
    card('2026-11-28', '2026-11-27', -5000),
    card('2026-12-01', '2026-11-30', -8423, 'CARREFOUR'),
    account('2026-12-01', 'Relevé différé Carte 4810********6565', -132980),
    account('2026-12-01', 'Crédit Carte 4810********6565', 1198),
  ];

  it('rapproche les deux lignes du 01/12 (débit et avoir) par montant, pas par mois', () => {
    const { db } = setup();
    commitImport(db, [{ name: 'joint.csv', content: csvBrut(cycle) }]);
    const s = db.prepare('SELECT t.montant, s.statut, (SELECT COUNT(*) FROM "transaction" o WHERE o.settlement_id = s.id) AS nb FROM settlement s JOIN "transaction" t ON t.id = s.transaction_id ORDER BY t.montant').all();
    expect(s).toEqual([
      { montant: -132980, statut: 'matched', nb: 3 },
      { montant: 1198, statut: 'matched', nb: 1 },
    ]);
    // Les opérations du 28/11 et du 01/12 restent en-cours.
    const pending = db.prepare('SELECT SUM(montant) FROM "transaction" WHERE card_id IS NOT NULL AND settlement_id IS NULL').pluck().get();
    expect(pending).toBe(-13423);
  });

  it('ne compte aucune opération carte deux fois dans les totaux', () => {
    const { db } = setup();
    commitImport(db, [{ name: 'joint.csv', content: csvBrut(cycle) }]);
    const r = listTransactions(db, {});
    expect(r.rows.every((t: any) => t.type !== 'reglement_carte')).toBe(true);
    expect(r.totaux.somme).toBe(-100000 + 1198 - 22980 - 10000 - 5000 - 8423);
    expect(r.serie).toBeUndefined();
  });

  it('donne la série jour par jour de la sélection, mouvements internes exclus', () => {
    const { db } = setup();
    commitImport(db, [{ name: 'joint.csv', content: csvBrut(cycle) }]);
    const { serie, totaux } = listTransactions(db, { serie: true });
    expect(serie!.map((p) => p.date)).toEqual([...serie!.map((p) => p.date)].sort());
    expect(serie!.find((p) => p.date === '2026-11-05')).toEqual({ date: '2026-11-05', depenses: 0, revenus: 1198 });
    expect(serie!.reduce((s, p) => s + p.depenses, 0)).toBe(totaux.depenses);
    expect(serie!.reduce((s, p) => s + p.revenus, 0)).toBe(totaux.revenus);
  });

  it('rattache un achat du 30/11 compté le 01/12 au budget de novembre', () => {
    const { db } = setup();
    commitImport(db, [{ name: 'joint.csv', content: csvBrut(cycle) }]);
    const nov = listTransactions(db, { from: '2026-11-01', to: '2026-11-30', q: 'carrefour' });
    expect(nov.total).toBe(1);
  });

  it('signale un règlement non rapproché en début d’historique', () => {
    const { db } = setup();
    commitImport(db, [{ name: 'joint.csv', content: csvBrut([card('2026-11-15', '2026-11-14', -5000), account('2026-12-01', 'Relevé différé Carte 4810********6565', -23989)]) }]);
    const a = anomalies(db, '2026-12-02').filter((x) => x.kind === 'reglement_non_rapproche');
    expect(a).toHaveLength(1);
    expect(a[0].data).toMatchObject({ last4: '6565', montant: -23989 });
    const ctx = buildDiagnostic(db, { ref: '2026-12-02' }).anomalies.find((x) => x.kind === 'reglement_non_rapproche')!.contexte as any;
    expect(ctx.reglement.montant).toBe(-23989);
    expect(ctx.operations_carte).toMatchObject([{ montant: -5000, settlement_id: null }]);
  });

  it('accepte des opérations orphelines en début d’historique puis rapproche les cycles suivants', () => {
    const { db } = setup();
    const lines = [
      card('2026-09-20', '2026-09-19', -1111), // cycle réglé le 01/10, dont le reste précède l'import
      account('2026-10-01', 'Relevé différé Carte 4810********6565', -9999),
      card('2026-10-05', '2026-10-04', -2000),
      card('2026-10-20', '2026-10-19', -3000),
      account('2026-11-01', 'Relevé différé Carte 4810********6565', -5000),
    ];
    commitImport(db, [{ name: 'joint.csv', content: csvBrut(lines) }]);
    const st = db.prepare('SELECT t.date_op, s.statut FROM settlement s JOIN "transaction" t ON t.id = s.transaction_id ORDER BY t.date_op').all();
    expect(st).toEqual([
      { date_op: '2026-10-01', statut: 'unmatched' },
      { date_op: '2026-11-01', statut: 'matched' },
    ]);
  });

  it('respecte le passage d’une carte en débit immédiat à une date donnée', () => {
    const { db, card: cardId } = setup();
    db.prepare("INSERT INTO card_mode (card_id, mode, date_effet) VALUES (?, 'immediate', '2026-11-01')").run(cardId);
    const lines = [
      card('2026-10-10', '2026-10-09', -2000),
      account('2026-11-01', 'Relevé différé Carte 4810********6565', -2000),
      card('2026-11-10', '2026-11-09', -3000),
    ];
    commitImport(db, [{ name: 'joint.csv', content: csvBrut(lines) }]);
    const st = db.prepare('SELECT statut FROM settlement').pluck().all();
    expect(st).toEqual(['matched']);
    const after = db.prepare("SELECT settlement_id, type FROM \"transaction\" WHERE date_op = '2026-11-10'").get();
    expect(after).toEqual({ settlement_id: null, type: 'normal' });
  });
});

describe('transferts et personnes', () => {
  function setup() {
    const db = memoryDb();
    const perso = createAccount(db, { numero: PERSO, nom: 'Compte perso', titulaires: ['Alex'] });
    const joint = createAccount(db, { numero: JOINT, nom: 'Compte joint', titulaires: ['Alex', 'Sam'] });
    const livret = createAccount(db, { numero: LIVRET, nom: 'Livret A', titulaires: ['Alex'], groupe: 'epargne', type: 'livret' });
    return { db, perso, joint, livret };
  }
  const types = (db: ReturnType<typeof memoryDb>) =>
    db
      .prepare(
        `SELECT libelle_brut AS lib, account_id AS acc, type, sous_type AS st, p.nom AS p
         FROM "transaction" t LEFT JOIN personne p ON p.id = t.personne_id ORDER BY t.id`,
      )
      .all();

  it('apparie les virements entre comptes suivis et les exclut des totaux', () => {
    const { db, perso, livret } = setup();
    commitImport(db, [
      { name: 'perso.csv', content: csvBrut([{ op: '2026-11-14', lib: 'VIR Livret A', amount: -50000, num: PERSO, compte: 'BoursoBank', solde: 0 }]) },
      { name: 'livret.csv', content: csvLivret([{ op: '2026-11-15', lib: 'VIR Regularisation du compte BoursoB', amount: 50000, num: LIVRET, compte: 'LIVRET A', solde: 50000 }]) },
    ]);
    expect(types(db)).toEqual([
      { lib: 'VIR Livret A', acc: perso, type: 'transfert_interne', st: null, p: 'Alex' },
      { lib: 'VIR Regularisation du compte BoursoB', acc: livret, type: 'transfert_interne', st: null, p: 'Alex' },
    ]);
    expect(listTransactions(db, {}).total).toBe(0);
  });

  it('un virement perso → joint est un transfert interne rattaché au titulaire du compte d’origine', () => {
    const { db } = setup();
    commitImport(db, [
      { name: 'perso.csv', content: csvBrut([{ op: '2026-11-28', lib: 'VIR Vers joint', amount: -120000, num: PERSO, compte: 'BoursoBank', solde: 0 }]) },
      { name: 'joint.csv', content: csvBrut([{ op: '2026-11-28', lib: 'VIR Regularisation du compte BoursoB', amount: 120000, num: JOINT, compte: 'BoursoBank (joint)', solde: 0 }]) },
    ]);
    const t = types(db) as any[];
    expect(t.map((x) => [x.type, x.p])).toEqual([['transfert_interne', 'Alex'], ['transfert_interne', 'Alex']]);
    const alex = db.prepare("SELECT id FROM personne WHERE nom = 'Alex'").pluck().get() as number;
    expect(listTransactions(db, { personnes: [alex], types: ['transfert_interne'] }).total).toBe(2);
  });

  it('un virement joint → perso reste partagé côté joint', () => {
    const { db } = setup();
    commitImport(db, [
      { name: 'joint.csv', content: csvBrut([{ op: '2026-11-28', lib: 'VIR Remboursement courses', amount: -5000, num: JOINT, compte: 'BoursoBank (joint)', solde: 0 }]) },
      { name: 'perso.csv', content: csvBrut([{ op: '2026-11-28', lib: 'VIR Remboursement courses', amount: 5000, num: PERSO, compte: 'BoursoBank', solde: 0 }]) },
    ]);
    expect((types(db) as any[]).map((t) => [t.type, t.p])).toEqual([['transfert_interne', null], ['transfert_interne', 'Alex']]);
  });

  it('signale une paire ambiguë au lieu de choisir', () => {
    const { db } = setup();
    commitImport(db, [
      { name: 'perso.csv', content: csvBrut([{ op: '2026-11-14', lib: 'VIR 500', amount: -50000, num: PERSO, compte: 'BoursoBank', solde: 0 }]) },
      { name: 'joint.csv', content: csvBrut([{ op: '2026-11-15', lib: 'VIR Regularisation du compte BoursoB', amount: 50000, num: JOINT, compte: 'BoursoBank (joint)', solde: 0 }]) },
      { name: 'livret.csv', content: csvLivret([{ op: '2026-11-14', lib: 'VIR Regularisation du compte BoursoB', amount: 50000, num: LIVRET, compte: 'LIVRET A', solde: 0 }]) },
    ]);
    expect((types(db) as any[]).every((t) => t.type === 'normal')).toBe(true);
    const a = anomalies(db, '2026-12-02').filter((x) => x.kind === 'transfert_ambigu');
    expect(a).toHaveLength(1);
    expect((a[0].data.candidats as unknown[]).length).toBe(2);
    const ctx = buildDiagnostic(db, { ref: '2026-12-02' }).anomalies.find((x) => x.kind === 'transfert_ambigu')!.contexte as any;
    expect(ctx.operations).toHaveLength(3);
  });

  it('un virement venant d’un compte non suivi est un revenu rattaché à son titulaire', () => {
    const { db } = setup();
    createAccount(db, { nom: 'Compte de Sam', nature: 'external', motif: 'VIR Virement depuis CCP', titulaires: ['Sam'], nonSuivi: true });
    commitImport(db, [{ name: 'joint.csv', content: csvBrut([{ op: '2026-11-28', lib: 'VIR Virement depuis CCP', amount: 90000, num: JOINT, compte: 'BoursoBank (joint)', solde: 0 }]) }]);
    expect(types(db)[0]).toMatchObject({ type: 'normal', p: 'Sam' });
    expect(listTransactions(db, {}).totaux.revenus).toBe(90000);
  });

  it('une opération carte est rattachée au porteur, même sur un compte joint', () => {
    const { db, joint } = setup();
    createCard(db, joint, '4810********6465', 'immediate', 'Sam');
    commitImport(db, [
      {
        name: 'joint.csv',
        content: csvBrut([
          { op: '2026-11-20', lib: 'CARTE 20/11/26 MONOPRIX CB*6465', amount: -3000, num: '4810********6465', compte: 'ULTIM' },
          { op: '2026-11-21', lib: 'PRLV SEPA EDF', amount: -8000, num: JOINT, compte: 'BoursoBank (joint)', solde: 0 },
        ]),
      },
    ]);
    expect((types(db) as any[]).map((t) => t.p)).toEqual(['Sam', null]);
    // Choix à la main : conservé au prochain rapprochement.
    const alex = db.prepare("SELECT id FROM personne WHERE nom = 'Alex'").pluck().get();
    db.prepare("UPDATE \"transaction\" SET personne_id = ?, personne_manuelle = 1 WHERE libelle_brut LIKE 'PRLV%'").run(alex);
    reconcile(db);
    expect((types(db) as any[]).map((t) => t.p)).toEqual(['Sam', 'Alex']);
  });

  it('reconnaît un versement vers un compte externe (épargne) par motif de libellé', () => {
    const { db } = setup();
    createAccount(db, { nom: 'PEA', nature: 'external', groupe: 'placement', motif: 'PEA BOURSO' });
    commitImport(db, [{ name: 'perso.csv', content: csvBrut([{ op: '2026-11-10', lib: 'VIR PEA BOURSO 1234', amount: -30000, num: PERSO, compte: 'BoursoBank', solde: 0 }]) }]);
    expect(types(db)[0]).toMatchObject({ type: 'transfert_interne', st: 'epargne' });
  });
});

describe('contrôle des soldes', () => {
  it('lit le solde Bourso à la date de valeur, opérations cumulées par date d’opération', () => {
    const db = memoryDb();
    createAccount(db, { numero: PERSO, nom: 'Compte perso' });
    // Cas réel : un virement passé le lundi 30 avec valeur au samedi 28 porte le solde du 28, sans lui-même.
    const lines: Line[] = [
      { op: '2026-12-01', lib: 'PRLV FREE', amount: -1000, num: PERSO, compte: 'BoursoBank', solde: 157000 },
      { op: '2026-11-30', val: '2026-11-28', lib: 'VIR INST ALEX', amount: 60000, num: PERSO, compte: 'BoursoBank', solde: 98000 },
      { op: '2026-11-27', lib: 'PRLV EDF', amount: -2000, num: PERSO, compte: 'BoursoBank', solde: 98000 },
      { op: '2026-11-25', lib: 'OUVERTURE', amount: 100000, num: PERSO, compte: 'BoursoBank', solde: 100000 },
    ];
    commitImport(db, [{ name: 'perso.csv', content: csvBrut(lines) }]);
    expect(anomalies(db, '2026-12-02').filter((a) => a.kind === 'ecart_solde')).toEqual([]);
    expect(db.prepare("SELECT date, montant FROM balance_snapshot WHERE date = '2026-11-28'").get()).toEqual({ date: '2026-11-28', montant: 98000 });

    const db2 = memoryDb();
    createAccount(db2, { numero: PERSO, nom: 'Compte perso' });
    const missing = lines.map((l) => (l.lib === 'PRLV FREE' ? { ...l, solde: 156000 } : l));
    commitImport(db2, [{ name: 'perso.csv', content: csvBrut(missing) }]);
    const gaps = anomalies(db2, '2026-12-02').filter((a) => a.kind === 'ecart_solde');
    expect(gaps).toHaveLength(1);
    expect(gaps[0].data).toMatchObject({ date: '2026-12-01', attendu: 156000, calcule: 157000, ecart: -1000 });
  });

  it('exporte un diagnostic avec la trace du solde et les lignes du fichier', () => {
    const db = memoryDb();
    createAccount(db, { numero: PERSO, nom: 'Compte perso' });
    const lines: Line[] = [
      { op: '2026-11-25', lib: 'OUVERTURE', amount: 100000, num: PERSO, compte: 'BoursoBank', solde: 100000 },
      { op: '2026-11-28', lib: 'PRLV FREE MOBILE 123456789012', amount: -1000, num: PERSO, compte: 'BoursoBank', solde: 98000 },
    ];
    commitImport(db, [{ name: 'perso.csv', content: csvBrut(lines) }]);
    const diag = buildDiagnostic(db, { ref: '2026-12-02', masquerLibelles: true });
    expect(diag.resume.par_type).toEqual({ ecart_solde: 1 });
    const ctx = diag.anomalies[0].contexte as any;
    expect(ctx.trace).toMatchObject([{ date: '2026-11-25', ecart: 0 }, { date: '2026-11-28', solde_csv: 98000, calcule: 99000, ecart: -1000 }]);
    const free = ctx.operations.find((o: any) => o.montant === -1000);
    expect(free).toMatchObject({ solde_csv: 98000, rang_fichier: 1 });
    expect(free.libelle_brut).toBe('PRLV F••• M••••• …9012');
    expect(diag.comptes[0].numero).toBe('…0001');
    expect(maskLabel('CARTE 02/07/26 BOULANGERIE CB*9211')).toBe('CARTE 02/07/26 B•••••• CB*9211');
  });

  describe('appariement des virements (cas réels du 2026-12-02)', () => {
    const t = (id: number, accountId: number, dateOp: string, montant: number, libelle: string) => ({ id, accountId, dateOp, montant, libelle });
    it('ignore un prélèvement du même montant', () => {
      const r = pairTransfers([
        t(1, 1, '2026-05-15', -10000, 'VIR Regularisation du compte BoursoBank'),
        t(2, 1, '2026-05-15', -10000, 'PRLV SEPA ASSOCIATION'),
        t(3, 2, '2026-05-15', 10000, 'VIR Regularisation du compte BoursoBank'),
      ]);
      expect(r).toEqual({ pairs: [{ outId: 1, inId: 3 }], ambiguous: [] });
    });
    it('préfère le même libellé, même tronqué, puis la date la plus proche', () => {
      const r = pairTransfers([
        t(1, 3, '2025-07-15', -20000, 'VIR Regularisation du compte BoursoBank'),
        t(2, 3, '2025-07-14', -20000, 'VIR Virement interne depuis LIVRET DD'),
        t(3, 1, '2025-07-15', 20000, 'VIR Regularisation du compte BoursoBank'),
        t(4, 1, '2025-07-14', 20000, 'VIR Virement interne depuis LIVRET D'),
        t(5, 1, '2025-11-03', -50000, 'VIR Regularisation du compte BoursoBank'),
        t(6, 1, '2025-11-05', -50000, 'VIR Regularisation du compte BoursoBank'),
        t(7, 2, '2025-11-05', 50000, 'VIR Regularisation du compte BoursoBank'),
        t(8, 2, '2025-11-03', 50000, 'VIR Regularisation du compte BoursoBank'),
      ]);
      expect(r.ambiguous).toEqual([]);
      expect(r.pairs).toEqual(expect.arrayContaining([{ outId: 1, inId: 3 }, { outId: 2, inId: 4 }, { outId: 5, inId: 8 }, { outId: 6, inId: 7 }]));
    });
    it('apparie deux virements identiques du livret vers deux comptes', () => {
      const r = pairTransfers([
        t(1, 3, '2025-06-02', -100000, 'VIR Virement interne depuis LIVRET DD'),
        t(2, 3, '2025-06-02', -100000, 'VIR Virement interne depuis LIVRET DD'),
        t(3, 1, '2025-06-02', 100000, 'VIR Virement interne depuis LIVRET D'),
        t(4, 2, '2025-06-02', 100000, 'VIR Virement interne depuis LIVRET D'),
      ]);
      expect(r.ambiguous).toEqual([]);
      expect(r.pairs).toHaveLength(2);
    });
  });

  it('une carte renouvelée avec les mêmes 4 chiffres : règlements sur la nouvelle, l’ancienne disparaît des Comptes', () => {
    const db = memoryDb();
    const acc = createAccount(db, { numero: PERSO, nom: 'Compte perso' });
    const old = createCard(db, acc, '4810********9211');
    const neu = createCard(db, acc, '4971********9211');
    db.prepare("UPDATE card SET date_fin = '2026-03-31' WHERE id = ?").run(old);
    const lines: Line[] = [
      { op: '2026-05-31', lib: 'Relevé différé Carte 4971********9211', amount: -2500, num: PERSO, compte: 'BoursoBank', solde: 0 },
      { op: '2026-05-10', lib: 'CARTE 09/05/26 BOULANGERIE CB*9211', amount: -2500, num: '4971********9211', compte: 'ULTIM' },
    ];
    commitImport(db, [{ name: 'perso.csv', content: csvBrut(lines) }]);
    expect(db.prepare('SELECT card_id FROM settlement').pluck().all()).toEqual([neu]);
    expect(anomalies(db, '2026-06-02').filter((a) => a.tone !== 'success')).toEqual([]);
    reconcile(db);
    const cartes = accounts360(db, '2026-06-02').groupes.flatMap((g: any) => g.comptes).flatMap((c: any) => c.cartes);
    expect(cartes.map((c: any) => c.id)).toEqual([neu]);
  });
});
