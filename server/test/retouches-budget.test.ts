import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { setBudget } from '../src/domain/budgets.js';
import { commitImport } from '../src/domain/importer.js';
import { createProjet, etatProjet, getProjet, pilotageAnnee } from '../src/domain/pilotage.js';
import { createRecurring } from '../src/domain/recurring.js';
import { categoriesDesLignes, connecter, createAccount, csvBrut, memoryDb } from './helpers.js';

const ALEX = '00040000051';
const SAM = '00040000052';
const PRIVE = '00040000053';
const JOINT = '00040000054';

/**
 * Alex et Sam : Courant Sam partagé en totaux seulement (deux charges fixes), un compte privé de Sam qui fait des
 * courses, un joint qui en fait aussi. Données d'octobre à début décembre 2026.
 */
async function foyer() {
  const db = memoryDb();
  createAccount(db, { numero: ALEX, nom: 'Courant Alex', titulaires: ['Alex'] });
  const sam = createAccount(db, { numero: SAM, nom: 'Courant Sam', titulaires: ['Sam'] });
  const prive = createAccount(db, { numero: PRIVE, nom: 'Perso Sam', titulaires: ['Sam'] });
  createAccount(db, { numero: JOINT, nom: 'Joint', titulaires: ['Alex', 'Sam'] });
  db.prepare("UPDATE main.account SET visibilite = 'totaux' WHERE id = ?").run(sam);
  db.prepare("UPDATE main.account SET visibilite = 'prive' WHERE id = ?").run(prive);
  const l = (num: string, op: string, lib: string, amount: number, cat = '', parent = '') => ({ op, lib, amount, num, compte: 'Banque', solde: 0, cat, parent });
  categoriesDesLignes(db, [{ cat: 'Téléphone', parent: 'Abonnements' }, { cat: 'Assurance', parent: 'Transports' }, { cat: 'Courses', parent: 'Alimentation' }]);
  commitImport(db, [
    { name: 'a.csv', content: csvBrut([l(ALEX, '2026-10-01', 'VIR SALAIRE ACME', 280000), l(ALEX, '2026-11-01', 'VIR SALAIRE ACME', 280000)]) },
    {
      name: 's.csv',
      content: csvBrut([
        l(SAM, '2026-11-03', 'PRLV FREE MOBILE', -1999, 'Téléphone', 'Abonnements'),
        l(SAM, '2026-11-04', 'PRLV ASSURANCE AUTO', -4800, 'Assurance', 'Transports'),
      ]),
    },
    { name: 'p.csv', content: csvBrut([l(PRIVE, '2026-11-12', 'CB MONOPRIX', -9000, 'Courses', 'Alimentation')]) },
    { name: 'j.csv', content: csvBrut([l(JOINT, '2026-11-14', 'CB CARREFOUR', -20000, 'Courses', 'Alimentation'), l(JOINT, '2026-12-02', 'CB CARREFOUR', -5000, 'Courses', 'Alimentation')]) },
  ]);
  const alim = db.prepare("SELECT id FROM category WHERE nom = 'Alimentation'").pluck().get() as number;
  setBudget(db, alim, '2026-10', 50000);
  createRecurring(db, { nom: 'Free Mobile', libelle_valeur: 'FREE MOBILE', account_id: sam, montant_attendu: 1999, jour: 3 });
  createRecurring(db, { nom: 'Assurance auto', libelle_valeur: 'ASSURANCE AUTO', account_id: sam, montant_attendu: 4800, jour: 4 });
  const app = await buildApp(db, loadConfig({ ORIGIN: 'http://localhost:5173' }));
  const alex = await connecter(db, app, 'Alex', 1);
  const samU = await connecter(db, app, 'Sam');
  const get = async (who: { cookies: Record<string, string> }, url: string) => (await app.inject({ method: 'GET', url, cookies: who.cookies })).json();
  return { db, app, alex, sam: samU, get, samId: sam, priveId: prive };
}

describe('retouches du Budget', () => {
  it('un projet sans date n’est jamais « en retard » : il dit dans combien de mois il sera prêt', () => {
    const db = memoryDb();
    const id = createProjet(db, { nom: 'Vélo', montant: 120000, part: 10000, mois_debut: '2026-09' });
    const e = etatProjet(db, getProjet(db, id)!, '2026-11');
    expect(e).toMatchObject({ statut: 'en_cours', misDeCote: 30000, manque: 0, pretDans: 9 });
    const date = createProjet(db, { nom: 'Noël', montant: 40000, part: 5000, mois_debut: '2026-09', mois_cible: '2026-12' });
    expect(etatProjet(db, getProjet(db, date)!, '2026-11')).toMatchObject({ statut: 'en_retard', manque: 20000, pretDans: null });
  });

  it('un achat sur un compte privé ne consomme pas d’enveloppe du foyer : chaque membre voit la même', async () => {
    const { alex, sam, get } = await foyer();
    for (const who of [alex, sam]) {
      const b = await get(who, '/api/budgets?mois=2026-11');
      expect(b.lignes.find((x: { nom: string }) => x.nom === 'Alimentation')).toMatchObject({ depense: 20000 });
    }
  });

  it('les charges fixes d’un compte vu en totaux seulement forment une ligne anonyme', async () => {
    const { alex, sam, get, samId } = await foyer();
    const vu = await get(alex, '/api/recurring?mois=2026-11');
    const lignes = vu.charges.filter((c: { account_id: number }) => c.account_id === samId);
    expect(lignes).toHaveLength(1);
    expect(lignes[0]).toMatchObject({ id: -samId, nom: 'Charges fixes · Courant Sam', regroupees: 2, category_id: null, libelle_valeur: null, montant_attendu: 6799 });
    expect(lignes[0].echeance).toMatchObject({ statut: 'payee', paye: 6799, transactions: [], transaction: null });
    expect(JSON.stringify(vu)).not.toMatch(/FREE|Free Mobile|ASSURANCE|Assurance/);
    expect(vu.total).toMatchObject({ attendu: 6799, paye: 6799 });
    const meta = await get(alex, '/api/meta');
    expect(JSON.stringify(meta.charges)).not.toMatch(/Free Mobile|Assurance/);
    // Sam, titulaire, garde le détail.
    const sien = await get(sam, '/api/recurring?mois=2026-11');
    expect(sien.charges.map((c: { nom: string }) => c.nom).sort()).toEqual(['Assurance auto', 'Free Mobile']);
  });

  it('vue Année : les mois sans données et le mois en cours sont distingués', () => {
    const db = memoryDb();
    createAccount(db, { numero: ALEX, nom: 'Courant Alex', titulaires: ['Alex'] });
    commitImport(db, [
      { name: 'a.csv', content: csvBrut([{ op: '2026-06-01', lib: 'VIR SALAIRE', amount: 200000, num: ALEX, compte: 'Banque', solde: 0 }, { op: '2026-12-01', lib: 'VIR SALAIRE', amount: 200000, num: ALEX, compte: 'Banque', solde: 0 }]) },
    ]);
    const a = pilotageAnnee(db, 2026, '2026-12-03');
    expect(a.mois.slice(0, 5).every((m) => m.etat === 'vide')).toBe(true);
    expect(a.mois[5].etat).toBe('reel');
    expect(a.mois[11].etat).toBe('en_cours');
    expect(a.total).toMatchObject({ moisReels: 7, moisTermines: 6, premierMois: '2026-06', revenus: 400000 });
    expect(a.enveloppes.every((e) => e.mois.slice(0, 5).every((m) => !m.reel))).toBe(true);
  });

  it('vue Moi : /api/moi donne les comptes de la personne (le périmètre d’Analyse et Transactions)', async () => {
    const { alex, sam, get, samId, priveId } = await foyer();
    expect((await get(alex, '/api/moi')).comptes).toHaveLength(1);
    expect((await get(sam, '/api/moi')).comptes.sort()).toEqual([samId, priveId].sort());
  });
});
