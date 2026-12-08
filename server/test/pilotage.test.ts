import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { setBudget } from '../src/domain/budgets.js';
import { commitImport } from '../src/domain/importer.js';
import { createProjet, etatProjet, financer, getProjet, pilotageAnnee, pilotageMois, setObjectifEpargne } from '../src/domain/pilotage.js';
import { createRecurring } from '../src/domain/recurring.js';
import { connecter, createAccount, csvBrut, memoryDb, type Line } from './helpers.js';

const JOINT = '00040000031';
const REF = '2026-11-18';
const l = (op: string, lib: string, amount: number): Line => ({ op, lib, amount, num: JOINT, compte: 'Joint', solde: 0 });

/**
 * Compte joint, octobre et novembre 2026 : salaire 3 000 € le 1er, loyer 1 000 € le 5.
 * Novembre : deux courses (enveloppe Alimentation 500 €), un restaurant hors budget, un lave-linge de 449 € hors enveloppe.
 * Objectif d'épargne 500 €, projet « Cadeaux de Noël » 600 € (100 € par mois depuis juillet, pour décembre).
 */
function setup() {
  const db = memoryDb();
  db.prepare("INSERT INTO main.personne (nom, ordre) VALUES ('Alex', 1), ('Sam', 2)").run();
  const joint = createAccount(db, { numero: JOINT, nom: 'Joint', titulaires: ['Alex', 'Sam'] });
  const lignes: Line[] = [];
  for (const m of ['10', '11']) {
    lignes.push(l(`2026-${m}-01`, 'VIR SEPA RECU ACME SALAIRE', 300000), l(`2026-${m}-05`, 'PRLV SEPA LOYER AGENCE', -100000));
  }
  lignes.push(l('2026-11-08', 'PRLV COURSES MARCHE', -20000), l('2026-11-15', 'PRLV COURSES MARCHE BIS', -20000));
  lignes.push(l('2026-11-10', 'PRLV RESTAURANT', -6000), l('2026-11-12', 'PRLV DARTY LAVE LINGE', -44900));
  commitImport(db, [{ name: 'joint.csv', content: csvBrut(lignes) }]);
  const cat = (nom: string) => Number(db.prepare('INSERT INTO main.category (nom) VALUES (?)').run(nom).lastInsertRowid);
  const alim = cat('Alimentation');
  const loisirs = cat('Loisirs');
  const maison = cat('Maison');
  const set = (motif: string, c: number) => db.prepare('UPDATE main."transaction" SET category_id = ?, category_source = \'manual\' WHERE libelle_brut LIKE ?').run(c, `%${motif}%`);
  set('COURSES', alim);
  set('RESTAURANT', loisirs);
  set('DARTY', maison);
  createRecurring(db, { nom: 'Salaire', sens: 'credit', libelle_valeur: 'ACME SALAIRE', account_id: joint, montant_attendu: 300000 });
  createRecurring(db, { nom: 'Loyer', libelle_valeur: 'LOYER AGENCE', account_id: joint, montant_attendu: 100000 });
  setBudget(db, alim, '2026-10', 50000);
  setObjectifEpargne(db, '2026-11', 50000);
  const noel = createProjet(db, { nom: 'Cadeaux de Noël', icone: 'gift', montant: 60000, part: 10000, mois_debut: '2026-07', mois_cible: '2026-12' });
  const darty = db.prepare("SELECT id FROM \"transaction\" WHERE libelle_brut LIKE '%DARTY%'").pluck().get() as number;
  return { db, joint, noel, darty, maison };
}

describe('pilotage du mois', () => {
  it('répartit les revenus en pots et calcule le reste à vivre', () => {
    const { db, darty } = setup();
    const p = pilotageMois(db, '2026-11', REF);
    expect(p.revenus.total).toBe(300000);
    expect(p.pots.charges).toMatchObject({ prevu: 100000, paye: 100000, reste: 0 });
    expect(p.pots.enveloppes).toMatchObject({ prevu: 50000, depense: 40000, reste: 10000, depassement: 0 });
    expect(p.pots.projets.part).toBe(10000);
    expect(p.pots.projets.solde).toBe(50000);
    expect(p.pots.epargne.objectif).toBe(50000);
    // Libre prévu : 3 000 − 1 000 − 500 − 100 − 500 = 900 €, moins 509 € hors budget (restaurant + lave-linge).
    expect(p.pots.libre).toMatchObject({ prevu: 90000, horsBudget: 50900, reste: 39100 });
    expect(p.resteAVivre.montant).toBe(49100);
    expect(p.resteAVivre.montant).toBe(p.resteAVivre.enveloppes + p.resteAVivre.libre);
    // Le lave-linge est un achat ponctuel à traiter ; le restaurant (60 €) reste sous le seuil.
    expect(p.aTraiter.achats.map((a) => a.id)).toEqual([darty]);
    expect(p.projets.find((x) => x.nom === 'Cadeaux de Noël')).toMatchObject({ statut: 'a_l_heure', partMois: 10000, misDeCote: 50000, manque: 0 });
  });

  it('étale un achat ponctuel : il sort du mois et un projet se reconstitue', () => {
    const { db, darty } = setup();
    expect(financer(db, darty, 'etale', { mois: 3 })).toBeNull();
    const p = pilotageMois(db, '2026-11', REF);
    expect(p.aTraiter.achats).toEqual([]);
    expect(p.pots.libre.horsBudget).toBe(6000);
    expect(p.resteAVivre.montant).toBe(94000);
    const etale = p.projets.find((x) => x.type === 'etalement')!;
    expect(etale).toMatchObject({ montant: 44900, part: 14967, mois_debut: '2026-12', mois_cible: '2027-02', solde: -44900, statut: 'a_reconstituer' });
    // En décembre, la part de l'étalement s'ajoute à celle de Noël.
    expect(pilotageMois(db, '2026-12', REF).pots.projets.part).toBe(10000 + 14967);
    const fev = etatProjet(db, getProjet(db, etale.id)!, '2027-02');
    expect(fev).toMatchObject({ solde: 0, statut: 'reconstitue' });
  });

  it('paie un achat ponctuel avec un projet, ou le prend sur l’épargne', () => {
    const { db, darty, noel } = setup();
    financer(db, darty, 'etale', { mois: 3 });
    expect(financer(db, darty, 'projet', { projetId: noel })).toBeNull();
    // L'étalement précédent disparaît.
    expect(db.prepare("SELECT COUNT(*) FROM projet WHERE type = 'etalement'").pluck().get()).toBe(0);
    const p = pilotageMois(db, '2026-11', REF);
    expect(p.projets.find((x) => x.id === noel)).toMatchObject({ depense: 44900, solde: 50000 - 44900, statut: 'utilise' });
    expect(p.pots.projets.achats).toBe(44900);

    financer(db, darty, 'epargne');
    const e = pilotageMois(db, '2026-11', REF);
    expect(e.pots.epargne.prise).toBe(44900);
    expect(e.pots.libre.horsBudget).toBe(6000);
    // Garder dans le mois : l'achat compte de nouveau, mais n'est plus proposé.
    financer(db, darty, 'mois');
    const m = pilotageMois(db, '2026-11', REF);
    expect(m.pots.libre.horsBudget).toBe(50900);
    expect(m.aTraiter.achats).toEqual([]);
    // Annuler le choix : de nouveau à traiter.
    financer(db, darty, null);
    expect(pilotageMois(db, '2026-11', REF).aTraiter.achats).toHaveLength(1);
  });

  it('refuse un projet inconnu ou un étalement hors limites', () => {
    const { db, darty } = setup();
    expect(financer(db, darty, 'projet', { projetId: 999 })).toBe('Projet introuvable.');
    expect(financer(db, darty, 'etale', { mois: 0 })).toMatch(/1 à 36/);
  });

  it('estime la fin du mois au rythme des dépenses courantes', () => {
    const { db } = setup();
    const p = pilotageMois(db, '2026-11', REF);
    // 909 € de dépenses courantes en 18 jours → 1 515 € sur 30 jours.
    expect(p.resteAVivre.fin).toBe(49100 - (Math.round((90900 * 30) / 18) - 90900));
    expect(p.resteAVivre.avancement).toBeCloseTo(18 / 30);
    // Mois passé : la fin est le reste à vivre.
    const oct = pilotageMois(db, '2026-10', REF);
    expect(oct.resteAVivre.fin).toBe(oct.resteAVivre.montant);
  });
});

describe('pilotage de l’année', () => {
  it('donne chaque mois revenus, fixes, courant, achats ponctuels et solde', () => {
    const { db, darty, noel } = setup();
    financer(db, darty, 'projet', { projetId: noel });
    const a = pilotageAnnee(db, 2026, REF);
    expect(a.mois).toHaveLength(12);
    const oct = a.mois[9];
    expect(oct).toMatchObject({ prevu: false, revenus: 300000, fixes: 100000, courant: 0, achats: 0, commun: 0, solde: 200000 });
    const nov = a.mois[10];
    expect(nov).toMatchObject({ prevu: false, revenus: 300000, fixes: 100000, courant: 46000, achats: 44900 });
    expect(nov.solde).toBe(300000 - 100000 - 46000 - 44900);
    const dec = a.mois[11];
    // Décembre est prévu ; Noël a déjà servi, il n'est plus un achat attendu.
    expect(dec).toMatchObject({ prevu: true, revenus: 300000, fixes: 100000, courant: 50000, achats: 0 });
    expect(a.total.nbAchats).toBe(1);
    // Objectif face à l'épargne réelle sur les mois passés (novembre), et sur toute l'année.
    expect(a.total.objectifEpargne).toBe(50000);
    expect(a.total.objectifEpargneAnnee).toBe(2 * 50000);
    expect(a.projets.map((p) => p.nom)).toContain('Cadeaux de Noël');
    const alim = a.enveloppes.find((e) => e.nom === 'Alimentation')!;
    expect(alim.mois[10]).toMatchObject({ budget: 50000, depense: 40000, reel: true });
    expect(alim.mois[11].reel).toBe(false);
  });

  it('compte un achat ponctuel encore à traiter dans les achats, pas dans le courant', () => {
    const { db } = setup();
    const nov = pilotageAnnee(db, 2026, REF).mois[10];
    expect(nov).toMatchObject({ courant: 46000, achats: 44900 });
    expect(pilotageAnnee(db, 2026, REF).total.nbAchats).toBe(1);
  });
});

describe('API du pilotage', () => {
  it('crée un projet, finance un achat et pose l’objectif d’épargne', async () => {
    const { db, darty } = setup();
    const app = await buildApp(db, loadConfig({ ORIGIN: 'http://localhost:5173' }));
    const { cookies } = await connecter(db, app, 'Alex', 1);
    const post = await app.inject({ method: 'POST', url: '/api/projets', cookies, payload: { nom: 'Vélo', icone: 'bike', montant: '1 200', part: 10000, mois_debut: '2026-11', mois_cible: '2027-06' } });
    expect(post.statusCode).toBe(200);
    const id = post.json().id;
    expect((await app.inject({ method: 'POST', url: '/api/projets', cookies, payload: { nom: '', montant: 100, part: 1, mois_debut: '2026-11' } })).statusCode).toBe(400);
    const fin = await app.inject({ method: 'POST', url: `/api/transactions/${darty}/financement`, cookies, payload: { choix: 'projet', projet_id: id } });
    expect(fin.statusCode).toBe(200);
    await app.inject({ method: 'PUT', url: '/api/budget/epargne', cookies, payload: { mois_debut: '2026-11', montant: '300' } });
    const p = (await app.inject({ method: 'GET', url: '/api/budget/pilotage?mois=2026-11', cookies })).json();
    expect(p.pots.epargne.objectif).toBe(30000);
    expect(p.projets.find((x: { id: number }) => x.id === id)).toMatchObject({ montant: 120000, depense: 44900 });
    expect((await app.inject({ method: 'PUT', url: '/api/budget/reglages', cookies, payload: { seuil: '500' } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/budget/pilotage?mois=2026-11', cookies })).json().seuil).toBe(50000);
    expect((await app.inject({ method: 'GET', url: '/api/budget/annee?annee=2026', cookies })).statusCode).toBe(200);
    expect((await app.inject({ method: 'PATCH', url: `/api/projets/${id}`, cookies, payload: { cloture: '2026-12' } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'DELETE', url: `/api/projets/${id}`, cookies })).statusCode).toBe(200);
    // Le projet supprimé rend l'achat à traiter.
    expect(db.prepare('SELECT financement FROM "transaction" WHERE id = ?').pluck().get(darty)).toBeNull();
  });
});
