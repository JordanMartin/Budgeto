import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { commitImport } from '../src/domain/importer.js';
import { stats } from '../src/domain/stats.js';
import { listTransactions } from '../src/domain/queries.js';
import { connecter, createAccount, csvBrut, memoryDb } from './helpers.js';

const ALEX = '00040000031';
const SAM = '00040000032';
const JOINT = '00040000033';

/** Deux comptes perso, un joint ; un compte de passage pour l'enfant, encore sans motif de libellé. */
function foyer() {
  const db = memoryDb();
  const alex = createAccount(db, { numero: ALEX, nom: 'Courant Alex', titulaires: ['Alex'] });
  const sam = createAccount(db, { numero: SAM, nom: 'Courant Sam', titulaires: ['Sam'] });
  const joint = createAccount(db, { numero: JOINT, nom: 'Joint', titulaires: ['Alex', 'Sam'] });
  const enfant = createAccount(db, { nom: 'Compte Léo', nature: 'external', passage: true });
  const argentDePoche = Number(db.prepare("INSERT INTO main.category (nom) VALUES ('Enfants')").run().lastInsertRowid);
  db.prepare('UPDATE main.account SET categorie_id = ? WHERE id = ?').run(argentDePoche, enfant);
  commitImport(db, [
    {
      name: 'alex.csv',
      content: csvBrut([
        { op: '2026-11-01', lib: 'VIR SALAIRE ACME', amount: 280000, num: ALEX, compte: 'Banque', solde: 0 },
        { op: '2026-11-03', lib: 'VIR VERS JOINT', amount: -120000, num: ALEX, compte: 'Banque', solde: 0 },
        { op: '2026-11-12', lib: 'VIR ARGENT POCHE LEO', amount: -3000, num: ALEX, compte: 'Banque', solde: 0 },
      ]),
    },
    {
      name: 'sam.csv',
      content: csvBrut([
        { op: '2026-11-01', lib: 'VIR SALAIRE GLOBEX', amount: 260000, num: SAM, compte: 'Banque', solde: 0 },
        { op: '2026-11-04', lib: 'VIR VERS JOINT', amount: -110000, num: SAM, compte: 'Banque', solde: 0 },
        { op: '2026-11-20', lib: 'RETRAIT DAB 20/11/26 PARIS', amount: -5000, num: SAM, compte: 'Banque', solde: 0 },
      ]),
    },
    {
      name: 'joint.csv',
      content: csvBrut([
        { op: '2026-11-03', lib: 'VIR DE ALEX', amount: 120000, num: JOINT, compte: 'Banque', solde: 0 },
        { op: '2026-11-04', lib: 'VIR DE SAM', amount: 110000, num: JOINT, compte: 'Banque', solde: 0 },
        { op: '2026-11-24', lib: 'VERSEMENT ESPECES', amount: 5000, num: JOINT, compte: 'Banque', solde: 0 },
      ]),
    },
  ]);
  const tx = (lib: string, compte: number) =>
    db.prepare('SELECT id FROM "transaction" WHERE libelle_brut = ? AND account_id = ?').pluck().get(lib, compte) as number;
  const ligne = (id: number) =>
    db.prepare('SELECT type, contrepartie_id, contrepartie_manuelle, category_id FROM "transaction" WHERE id = ?').get(id) as Record<string, unknown>;
  return { db, alex, sam, joint, enfant, argentDePoche, tx, ligne };
}

async function app(db: ReturnType<typeof memoryDb>, nom = 'Alex') {
  const a = await buildApp(db, loadConfig({ ORIGIN: 'http://localhost:5173' }));
  const { cookies } = await connecter(db, a, nom, 1);
  return {
    patch: (id: number, payload: object) => a.inject({ method: 'PATCH', url: `/api/transactions/${id}`, cookies, payload }),
    get: (url: string) => a.inject({ method: 'GET', url, cookies }),
  };
}

describe('autre compte d’une opération', () => {
  it('est calculé et renvoyé avec la liste : l’autre côté d’un transfert, rien pour un salaire', () => {
    const { db, alex, joint, tx } = foyer();
    const rows = listTransactions(db, { types: ['normal', 'transfert_interne'], from: '2026-11-01', to: '2026-11-30' }).rows as Record<string, any>[];
    const vers = rows.find((r) => r.id === tx('VIR VERS JOINT', alex))!;
    expect(vers).toMatchObject({ contrepartie_id: joint, contrepartie_nom: 'Joint', contrepartie_nature: 'imported', contrepartie_masquee: 0, contrepartie_manuelle: null });
    expect(rows.find((r) => r.id === tx('VIR SALAIRE ACME', alex))).toMatchObject({ contrepartie_id: null, contrepartie_nom: null });
    // Filtre : les opérations vers ou depuis le joint, puis celles sans autre compte.
    const versJoint = listTransactions(db, { types: ['normal', 'transfert_interne'], contreparties: [joint] }).rows.map((r: any) => r.libelle_brut);
    expect(versJoint.sort()).toEqual(['VIR VERS JOINT', 'VIR VERS JOINT']);
    const aucun = listTransactions(db, { types: ['normal', 'transfert_interne'], contreparties: [null] }).rows.map((r: any) => r.libelle_brut);
    expect(aucun).toContain('VIR SALAIRE ACME');
    expect(aucun).not.toContain('VIR DE ALEX');
  });

  it('désigné à la main vers un compte importé : apparie l’opération inverse la plus proche, neutre en Foyer', async () => {
    const { db, sam, joint, tx, ligne } = foyer();
    const retrait = tx('RETRAIT DAB 20/11/26 PARIS', sam);
    const versement = tx('VERSEMENT ESPECES', joint);
    // Avant : un retrait (dépense) et un versement (revenu), pas un transfert.
    expect(ligne(retrait)).toMatchObject({ type: 'normal', contrepartie_id: null });
    const avant = stats(db, { from: '2026-11', to: '2026-11' }).total;
    const { patch } = await app(db);
    expect((await patch(retrait, { contrepartie_id: joint })).statusCode).toBe(200);
    expect(ligne(retrait)).toMatchObject({ type: 'transfert_interne', contrepartie_id: joint, contrepartie_manuelle: joint });
    expect(ligne(versement)).toMatchObject({ type: 'transfert_interne', contrepartie_id: sam, contrepartie_manuelle: null });
    const apres = stats(db, { from: '2026-11', to: '2026-11' }).total;
    expect(apres.depenses).toBe(avant.depenses - 5000);
    expect(apres.revenus).toBe(avant.revenus - 5000);
    // Retour au calcul automatique.
    await patch(retrait, { contrepartie_id: 'auto' });
    expect(ligne(retrait)).toMatchObject({ type: 'normal', contrepartie_id: null, contrepartie_manuelle: null });
    expect(ligne(versement)).toMatchObject({ type: 'normal' });
  });

  it('« aucun » : un virement apparié redevient une opération avec l’extérieur, des deux côtés', async () => {
    const { db, alex, joint, tx, ligne } = foyer();
    const vers = tx('VIR VERS JOINT', alex);
    const recu = tx('VIR DE ALEX', joint);
    const avant = stats(db, { from: '2026-11', to: '2026-11' }).total;
    const { patch } = await app(db);
    await patch(vers, { contrepartie_id: null });
    expect(ligne(vers)).toMatchObject({ type: 'normal', contrepartie_id: null, contrepartie_manuelle: 0 });
    expect(ligne(recu)).toMatchObject({ type: 'normal', contrepartie_id: null });
    const apres = stats(db, { from: '2026-11', to: '2026-11' }).total;
    expect(apres.depenses).toBe(avant.depenses + 120000);
    expect(apres.revenus).toBe(avant.revenus + 120000);
  });

  it('vers un compte de passage, avec motif : le compte reconnaît désormais ce libellé', async () => {
    const { db, alex, enfant, argentDePoche, tx, ligne } = foyer();
    const poche = tx('VIR ARGENT POCHE LEO', alex);
    const { patch } = await app(db);
    expect((await patch(poche, { contrepartie_id: enfant, motif: 'ARGENT POCHE LEO' })).statusCode).toBe(200);
    expect(db.prepare('SELECT motif_libelle FROM account WHERE id = ?').pluck().get(enfant)).toBe('ARGENT POCHE LEO');
    // Le motif porte l'opération : pas de choix à la main à retenir ; elle reste une dépense, catégorie du compte.
    expect(ligne(poche)).toEqual({ type: 'normal', contrepartie_id: enfant, contrepartie_manuelle: null, category_id: argentDePoche });
    expect(stats(db, { from: '2026-11', to: '2026-11' }).depenses.find((c) => c.id === argentDePoche)?.total).toBe(3000);
  });

  it('refuse un compte invisible, le compte de l’opération lui-même, une opération carte', async () => {
    const { db, alex, sam, joint, tx } = foyer();
    db.prepare("UPDATE main.account SET visibilite = 'prive' WHERE id = ?").run(sam);
    const { patch } = await app(db);
    expect((await patch(tx('VIR VERS JOINT', alex), { contrepartie_id: sam })).statusCode).toBe(400);
    expect((await patch(tx('VIR VERS JOINT', alex), { contrepartie_id: alex })).statusCode).toBe(400);
    expect((await patch(tx('VIR VERS JOINT', alex), { contrepartie_id: joint })).statusCode).toBe(200);
  });

  it('ne dit rien d’un compte privé : nom et identifiant masqués, filtre sans effet', async () => {
    const { db, sam, joint, tx } = foyer();
    db.prepare("UPDATE main.account SET visibilite = 'prive' WHERE id = ?").run(sam);
    const { get, patch } = await app(db);
    const rows = (await get(`/api/transactions?accounts=${joint}&types=normal,transfert_interne`)).json().rows as Record<string, unknown>[];
    const deSam = rows.find((r) => r.id === tx('VIR DE SAM', joint))!;
    expect(deSam).toMatchObject({ contrepartie_id: null, contrepartie_nom: null, contrepartie_masquee: 1 });
    expect((await get(`/api/transactions?contreparties=${sam}&types=normal,transfert_interne`)).json().total).toBe(0);
    // La réponse d'une modification masque aussi l'autre compte.
    const r = (await patch(tx('VIR DE SAM', joint), { note: 'ok' })).json();
    expect(r).toMatchObject({ contrepartie_id: null, contrepartie_masquee: 1 });
  });
});
