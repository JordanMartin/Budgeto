import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { nomPropose } from '../src/domain/demarrage.js';
import { connecter, csvBrut, memoryDb, type Line } from './helpers.js';

const PERSO = '00040000001';
const JOINT = '00040000002';

/** Trois mois de relevés : salaire, loyer et box prélevés chaque mois, achats carte. */
function releves(): Line[] {
  const out: Line[] = [];
  for (const m of ['09', '10', '11']) {
    out.push({ op: `2026-${m}-01`, lib: 'VIR SEPA ACME SALAIRE', amount: 250000, num: PERSO, compte: 'BOURSOBANK' });
    out.push({ op: `2026-${m}-02`, lib: 'VIR SEPA VERS JOINT', amount: -90000, num: PERSO, compte: 'BOURSOBANK' });
    out.push({ op: `2026-${m}-02`, lib: 'VIR SEPA DE PERSO', amount: 90000, num: JOINT, compte: 'COMPTE JOINT' });
    out.push({ op: `2026-${m}-03`, lib: 'PRLV SEPA FONCIA LOYER', amount: -96000, num: JOINT, compte: 'COMPTE JOINT' });
    out.push({ op: `2026-${m}-12`, lib: 'PRLV SEPA FREE TELECOM', amount: -3999, num: PERSO, compte: 'BOURSOBANK' });
    out.push({ op: `2026-${m}-15`, lib: `CARTE ${m}/15 CARREFOUR CB*9211`, amount: -6432, num: '4810********9211', compte: 'BOURSOBANK' });
  }
  return out;
}

async function installationNeuve() {
  const db = memoryDb();
  const app = await buildApp(db, loadConfig({ ORIGIN: 'http://localhost:5173' }));
  // Premier utilisateur d'une installation neuve : gestionnaire, sans personne.
  const alex = await connecter(db, app, null, 1);
  const get = (url: string, cookies = alex.cookies) => app.inject({ method: 'GET', url, cookies }).then((r) => r.json());
  const send = (method: 'POST' | 'PUT' | 'DELETE', url: string, payload: object, cookies = alex.cookies) => app.inject({ method, url, cookies, payload: payload as Record<string, unknown> });
  return { db, app, alex, get, send };
}

describe('Premier lancement guidé', () => {
  it('propose un nom et un type d’après le libellé de la banque', () => {
    expect(nomPropose('COMPTE JOINT')).toEqual({ nom: 'Compte joint', type: 'courant' });
    expect(nomPropose('Livret A')).toEqual({ nom: 'Livret A', type: 'livret' });
    expect(nomPropose('LDDS')).toMatchObject({ type: 'livret' });
  });

  it('seul : le foyer se décrit en une étape, puis la source ; plus de parcours une fois fini', async () => {
    const { get, send } = await installationNeuve();
    expect((await get('/api/moi')).demarrage).toBe('foyer');
    expect((await send('POST', '/api/demarrage/foyer', { prenom: '' })).statusCode).toBe(400);
    expect((await send('POST', '/api/demarrage/foyer', { prenom: 'Alex' })).statusCode).toBe(200);
    expect(await get('/api/moi')).toMatchObject({ personne: 'Alex', demarrage: 'source', vue: 'foyer' });
    // Une seule fois.
    expect((await send('POST', '/api/demarrage/foyer', { prenom: 'Alex' })).statusCode).toBe(409);
    const liste = (await get('/api/demarrage')).liste;
    expect(liste.lignes.map((l: { id: string }) => l.id)).toEqual(['foyer', 'source', 'budget', 'epargne']);
    expect(liste.lignes[0]).toMatchObject({ fait: true, detail: 'Alex uniquement, sans foyer' });
    await send('POST', '/api/demarrage/fin', {});
    expect((await get('/api/moi')).demarrage).toBeNull();

    // Un nouvel espace (comme à l'inscription) : la personne existe déjà à son nom, le parcours reprend au foyer.
    const espace = await send('POST', '/api/espaces', { nom: 'Espace de test' });
    expect(espace.statusCode).toBe(200);
    const moi = await get('/api/moi');
    expect(moi).toMatchObject({ personne: 'Alex', demarrage: 'foyer', espace: { nom: 'Espace de test' } });
    expect((await send('POST', '/api/demarrage/foyer', { prenom: 'Alexandre', autres: ['Sam'], organisation: 'commun' })).statusCode).toBe(200);
    expect(await get('/api/moi')).toMatchObject({ personne: 'Alexandre', demarrage: 'source', vue: 'moi' });
  });

  it('foyer : comptes et carte créés sans question à l’import, puis « à qui » et charges fixes depuis la liste', async () => {
    const { db, app, alex, get, send } = await installationNeuve();
    await send('POST', '/api/demarrage/foyer', { prenom: 'Alex', autres: ['Sam'], organisation: 'separe' });
    expect(await get('/api/moi')).toMatchObject({ personne: 'Alex', vue: 'moi' });
    const files = [{ name: 'export.csv', content: csvBrut(releves()) }];

    // Les comptes inconnus bloquent l'import tant qu'ils ne sont pas configurés ; la configuration automatique les crée.
    expect((await get('/api/accounts')).length).toBe(0);
    const conf = (await send('POST', '/api/demarrage/configurer', { source: 'csv', files })).json();
    expect(conf.comptes.map((c: { nom: string }) => c.nom).sort()).toEqual(['Boursobank', 'Compte joint']);
    expect(conf.cartes).toHaveLength(0);
    expect(conf.restants).toBe(1); // la carte : deux comptes dans le fichier, compte débité inconnu
    const imp = await send('POST', '/api/import', { files });
    expect(imp.statusCode).toBe(409);

    // Fichier du seul compte perso : la carte va sur ce compte.
    const perso = releves().filter((l) => l.num !== JOINT);
    const conf2 = (await send('POST', '/api/demarrage/configurer', { source: 'csv', files: [{ name: 'perso.csv', content: csvBrut(perso) }] })).json();
    expect(conf2.cartes).toMatchObject([{ last4: '9211', compte: 'Boursobank' }]);
    expect((await send('POST', '/api/import', { files })).statusCode).toBe(200);

    const comptes = await get('/api/accounts');
    const alexId = (await get('/api/moi')).personne_id;
    for (const c of comptes) {
      expect(c.titulaires).toEqual([alexId]);
      expect(c.visibilite).toBe('totaux');
      expect(c.titulaires_a_confirmer).toBe(1);
    }
    expect((await get('/api/cards'))[0].porteur_id).toBe(alexId);

    // La liste : à qui, catégories, charges, inviter Sam.
    let liste = (await get('/api/demarrage')).liste;
    const ids = liste.lignes.map((l: { id: string }) => l.id);
    expect(ids).toEqual(expect.arrayContaining(['foyer', 'source', 'a-qui', 'charges', 'budget', 'epargne', 'inviter']));
    expect(liste.lignes.find((l: { id: string }) => l.id === 'a-qui')).toMatchObject({ fait: false, action: { ouvrir: 'a-qui' } });
    expect(liste.lignes.find((l: { id: string }) => l.id === 'inviter').titre).toBe('Inviter Sam');

    // À qui : le joint devient commun (visible en entier), le perso reste à Alex.
    const aConfirmer = await get('/api/demarrage/comptes');
    expect(aConfirmer).toHaveLength(2);
    const sam = db.prepare("SELECT id FROM personne WHERE nom = 'Sam'").pluck().get() as number;
    const joint = comptes.find((c: { numero: string }) => c.numero === JOINT);
    const persoId = comptes.find((c: { numero: string }) => c.numero === PERSO).id;
    expect((await send('PUT', '/api/demarrage/comptes', { comptes: [{ id: joint.id, titulaires: [] }] })).statusCode).toBe(400);
    expect(
      (await send('PUT', '/api/demarrage/comptes', { comptes: [{ id: joint.id, titulaires: [alexId, sam] }, { id: persoId, titulaires: [alexId] }] })).statusCode,
    ).toBe(200);
    const apres = await get('/api/accounts');
    expect(apres.find((c: { id: number }) => c.id === joint.id)).toMatchObject({ visibilite: 'tout', titulaires_a_confirmer: 0 });
    expect(apres.find((c: { id: number }) => c.id === persoId)).toMatchObject({ visibilite: 'totaux', titulaires_a_confirmer: 0 });
    liste = (await get('/api/demarrage')).liste;
    expect(liste.lignes.find((l: { id: string }) => l.id === 'a-qui').fait).toBe(true);

    // Charges fixes repérées : suivies d'un coup, partagées entre les titulaires du compte.
    const detectees = await get('/api/recurring/detect');
    const loyer = detectees.find((d: { motif: string }) => /FONCIA/.test(d.motif));
    expect(loyer).toBeTruthy();
    const autres = detectees.filter((d: { cle: string }) => d.cle !== loyer.cle).map((d: { cle: string }) => d.cle);
    expect((await send('POST', '/api/demarrage/charges', { cles: [loyer.cle], ignorer: autres })).json().creees).toBe(1);
    // Les décochées ne sont plus proposées : la ligne est faite.
    expect(await get('/api/recurring/detect')).toEqual([]);
    expect((await get('/api/demarrage')).liste.lignes.find((l: { id: string }) => l.id === 'charges').fait).toBe(true);
    const r = db.prepare("SELECT nom, montant_attendu, repartition FROM recurring WHERE libelle_valeur LIKE '%FONCIA%'").get() as { montant_attendu: number; repartition: string };
    expect(r.montant_attendu).toBe(96000);
    expect(JSON.parse(r.repartition)).toEqual({ Alex: 50, Sam: 50 });

    // Masquer la liste.
    await send('PUT', '/api/demarrage/liste', { masquee: true });
    expect((await get('/api/demarrage')).liste.masquee).toBe(true);

    // Sam, invité, ne décrit pas le foyer : il arrive sur la source, et ne règle pas les comptes d'Alex.
    const samU = await connecter(db, app, 'Sam', 0);
    expect((await get('/api/moi', samU.cookies)).demarrage).toBe('source');
    expect((await send('PUT', '/api/demarrage/comptes', { comptes: [{ id: persoId, titulaires: [sam] }] }, samU.cookies)).statusCode).toBe(403);
    expect((await send('POST', '/api/demarrage/configurer', { source: 'qonto' }, samU.cookies)).statusCode).toBe(403);
    void alex;
  });

  it('seul : « ne pas suivre » un compte le retire, et l’import suivant ne le reprend pas', async () => {
    const { get, send } = await installationNeuve();
    await send('POST', '/api/demarrage/foyer', { prenom: 'Alex' });
    const files = [{ name: 'export.csv', content: csvBrut(releves().filter((l) => !l.num.includes('*'))) }];
    await send('POST', '/api/demarrage/configurer', { source: 'csv', files });
    expect((await send('POST', '/api/import', { files })).statusCode).toBe(200);
    // Seul : la ligne « Vérifier vos comptes » propose de les écarter.
    let liste = (await get('/api/demarrage')).liste;
    expect(liste.lignes.find((l: { id: string }) => l.id === 'a-qui')).toMatchObject({ titre: 'Vérifier vos comptes', fait: false });
    const comptes = await get('/api/demarrage/comptes');
    expect(comptes).toHaveLength(2);
    const joint = comptes.find((c: { numero: string }) => c.numero === JOINT);
    const perso = comptes.find((c: { numero: string }) => c.numero === PERSO);
    const alex = (await get('/api/moi')).personne_id;
    expect((await send('PUT', '/api/demarrage/comptes', { comptes: [{ id: joint.id, exclure: true }, { id: perso.id, titulaires: [alex] }] })).statusCode).toBe(200);
    expect((await get('/api/accounts')).map((a: { numero: string }) => a.numero)).toEqual([PERSO]);
    expect(await get('/api/comptes-exclus')).toEqual([{ numero: JOINT, nom: 'Compte joint' }]);
    liste = (await get('/api/demarrage')).liste;
    expect(liste.lignes.find((l: { id: string }) => l.id === 'a-qui')).toBeUndefined();

    // Nouvel import du même fichier : le compte exclu n'est ni inconnu ni réimporté.
    const apercu = (await send('POST', '/api/import/preview', { files })).json();
    expect(apercu.comptesInconnus).toEqual([]);
    expect(apercu.pret).toBe(true);
    expect((await send('POST', '/api/import', { files })).statusCode).toBe(200);
    expect((await get('/api/accounts')).map((a: { numero: string }) => a.numero)).toEqual([PERSO]);

    // Suivi de nouveau : il redevient un compte à configurer.
    expect((await send('DELETE', `/api/comptes-exclus?numero=${JOINT}`, {})).statusCode).toBe(200);
    expect((await send('POST', '/api/import/preview', { files })).json().comptesInconnus).toHaveLength(1);
  });
});
