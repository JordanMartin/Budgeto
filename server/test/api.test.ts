import { describe, expect, it } from 'vitest';
import { avecEspace } from '../src/acces.js';
import { appDeTest, categorie, connecter, csv, memoryDb } from './helpers.js';

const FICHIER = csv([
  { op: '2026-11-02', lib: 'CARTE 01/11/26 CARREFOUR MARKET CB*9211', montant: '-42,50', num: '00040001', compte: 'Compte courant', solde: '1500.00', cat: 'Supermarché', parent: 'Alimentation' },
  { op: '2026-11-05', lib: 'VIR SEPA LIVRET A', montant: '-300,00', num: '00040001', compte: 'Compte courant', solde: '1200.00' },
  { op: '2026-11-05', lib: 'VIR SEPA DEPUIS COMPTE COURANT', montant: '300,00', num: '00040002', compte: 'Livret A', solde: '5300.00' },
  { op: '2026-11-07', lib: 'CARTE 06/11/26 SNCF INTERNET', montant: '-61,00', num: '4810********6565', compte: 'Compte courant' },
]);

async function contexte() {
  const db = memoryDb();
  const app = await appDeTest(db);
  const moi = await connecter(db, app);
  const appel = (method: string, url: string, payload?: unknown, cookies = moi.cookies) => app.inject({ method: method as 'GET', url, payload: payload as object, cookies });
  return { db, app, moi, appel };
}

describe('API : import de fichiers et comptes', () => {
  it('chaque identifiant de compte du fichier devient un compte suivi ; réimporter ne double rien', async () => {
    const { appel } = await contexte();
    const r = await appel('POST', '/api/import/csv', { fichiers: [{ nom: 'export.csv', contenu: FICHIER }] });
    expect(r.json()).toMatchObject({ nouvelles: 4, fichiers: [{ resultat: { nouvelles: 4, doublons: 0, comptesCrees: ['Compte courant', 'Livret A', 'Carte 6565'] } }] });
    const { comptes, imports } = (await appel('GET', '/api/comptes')).json();
    expect(comptes.map((c: any) => [c.nom, c.carte, c.suivi, c.solde, c.operations])).toEqual([['Compte courant', 0, 1, 120000, 2], ['Livret A', 0, 1, 530000, 1], ['Carte 6565', 1, 1, null, 1]]);
    expect(imports).toHaveLength(1);
    expect((await appel('POST', '/api/import/csv', { fichiers: [{ nom: 'export.csv', contenu: FICHIER }] })).json()).toMatchObject({ nouvelles: 0, fichiers: [{ resultat: { doublons: 4 } }] });
    expect((await appel('POST', '/api/import/csv', { fichiers: [{ nom: 'vide.csv', contenu: 'rien' }] })).json().fichiers[0].erreur).toBeTruthy();
  });

  it('la catégorie de la banque n’est qu’une proposition, acceptée en un clic avec sa règle', async () => {
    const { db, appel } = await contexte();
    await appel('POST', '/api/import/csv', { fichiers: [{ nom: 'export.csv', contenu: FICHIER }] });
    const { groupes, nb } = (await appel('GET', '/api/a-classer')).json();
    expect(nb).toBe(4);
    const carrefour = groupes.find((g: any) => g.cle === 'CARREFOUR MARKET');
    expect(carrefour.proposition).toMatchObject({ category_id: categorie(db, 'alimentation.courses'), origine: 'banque' });
    expect(groupes.find((g: any) => g.cle === 'SNCF INTERNET').proposition).toMatchObject({ origine: 'annuaire' });
    const r = (await appel('POST', '/api/a-classer/propositions', {})).json();
    expect(r).toMatchObject({ operations: 2, regles: 2, aClasser: 2 });
    expect((await appel('GET', '/api/regles')).json().regles.map((x: any) => x.nb)).toEqual([1, 1]);
  });

  it('ne plus suivre un compte supprime ses opérations ; ses lignes sont ensuite écartées', async () => {
    const { appel } = await contexte();
    await appel('POST', '/api/import/csv', { fichiers: [{ nom: 'export.csv', contenu: FICHIER }] });
    const livret = (await appel('GET', '/api/comptes')).json().comptes.find((c: any) => c.nom === 'Livret A');
    expect((await appel('POST', '/api/comptes/suivi', { nePlusSuivre: [livret.id] })).json()).toMatchObject({ supprimees: 1 });
    expect((await appel('GET', '/api/transactions')).json().nb).toBe(3);
    expect((await appel('GET', '/api/meta')).json().comptes).toHaveLength(2);
    expect((await appel('POST', '/api/import/csv', { fichiers: [{ nom: 'export.csv', contenu: FICHIER }] })).json().fichiers[0].resultat).toMatchObject({ nouvelles: 0, ecartees: 1 });
    expect((await appel('DELETE', `/api/comptes/${livret.id}`)).statusCode).toBe(200);
    expect((await appel('PATCH', '/api/comptes/1', { nom: 'Principal', solde: 99900 })).statusCode).toBe(200);
    expect((await appel('GET', '/api/comptes')).json().comptes[0]).toMatchObject({ nom: 'Principal', solde: 99900, solde_manuel: 1 });
  });

  it('annuler un import supprime ses opérations', async () => {
    const { appel } = await contexte();
    await appel('POST', '/api/import/csv', { fichiers: [{ nom: 'export.csv', contenu: FICHIER }] });
    const lot = (await appel('GET', '/api/comptes')).json().imports[0];
    expect((await appel('DELETE', `/api/imports/${lot.id}`)).json()).toMatchObject({ supprimees: 4 });
    expect((await appel('GET', '/api/transactions')).json().nb).toBe(0);
  });
});

describe('API : catégories, opérations, accueil', () => {
  it('catégories : création, famille portée par le niveau 1, suppression avec reprise', async () => {
    const { db, appel } = await contexte();
    await appel('POST', '/api/import/csv', { fichiers: [{ nom: 'export.csv', contenu: FICHIER }] });
    const id = (await appel('POST', '/api/categories', { nom: 'Mouvements', famille: 'epargne' })).json().id;
    const sous = (await appel('POST', '/api/categories', { nom: 'PEA', parent_id: id, famille: 'revenu' })).json().id;
    expect((await appel('POST', '/api/categories', { nom: 'mouvements' })).statusCode).toBe(400);
    await appel('POST', '/api/a-classer', { cles: ['LIVRET A'], category_id: sous, regle: true });
    await appel('PATCH', `/api/categories/${id}`, { famille: 'depense' });
    expect(db.prepare('SELECT famille FROM category WHERE id = ?').pluck().get(sous)).toBe('depense');
    const epargne = categorie(db, 'epargne');
    expect((await appel('DELETE', `/api/categories/${id}?vers=${epargne}`)).statusCode).toBe(200);
    expect(db.prepare('SELECT category_id FROM regle').pluck().all()).toEqual([epargne]);
    expect((await appel('GET', '/api/transactions?categories=' + epargne)).json().nb).toBe(1);
    expect((await appel('DELETE', `/api/categories/${epargne}`)).statusCode).toBe(200);
    expect(db.prepare('SELECT COUNT(*) FROM regle').pluck().get()).toBe(0);
    expect((await appel('GET', '/api/a-classer')).json().nb).toBe(4);
  });

  it('opérations : modifier, note recherchée, export, statistiques', async () => {
    const { db, appel } = await contexte();
    await appel('POST', '/api/import/csv', { fichiers: [{ nom: 'export.csv', contenu: FICHIER }] });
    const r = await appel('POST', '/api/transactions/modifier', { ids: [1, 4], category_id: categorie(db, 'transports.train'), note: 'week-end à Lyon' });
    expect(r.json()).toMatchObject({ modifiees: 2, aClasser: 2 });
    expect((await appel('GET', '/api/transactions?q=lyon')).json().nb).toBe(2);
    expect((await appel('POST', '/api/transactions/modifier', { ids: [2, 3], ignoree: true })).json().aClasser).toBe(0);
    const s = (await appel('GET', '/api/stats?from=2026-11&to=2026-11')).json();
    expect(s.total).toEqual({ depenses: 10350, revenus: 0, epargne: 0, reste: -10350 });
    expect((await appel('GET', '/api/stats?from=2026-13&to=x')).statusCode).toBe(400);
    const exp = await appel('GET', '/api/transactions/export.csv?etat=comptees');
    expect(exp.headers['content-type']).toContain('text/csv');
    expect(exp.body.split('\r\n').filter(Boolean)).toHaveLength(3);
    expect((await appel('GET', '/api/transactions/1')).json()).toMatchObject({ categorie_nom: 'Train', categorie_parent_nom: 'Transports', origine: 'manuel', famille: 'depense' });
  });

  it('accueil : démarrage rapide suivi par l’application, étapes cochées à la main, masquage', async () => {
    const { appel } = await contexte();
    expect((await appel('GET', '/api/moi')).json()).toMatchObject({ role: 'edition', premierLancement: true, espace: { nom: 'Maison', jeu: 'personnel' } });
    let a = (await appel('GET', '/api/accueil')).json();
    expect(a.demarrage.etapes.map((e: any) => e.fait)).toEqual([false, false, false, false]);
    await appel('POST', '/api/import/csv', { fichiers: [{ nom: 'export.csv', contenu: FICHIER }] });
    await appel('POST', '/api/demarrage/etape', { cle: 'analyse' });
    await appel('POST', '/api/regles', { conditions: [[{ op: 'contient', valeur: 'LIVRET A' }]], action: 'ignorer' });
    a = (await appel('GET', '/api/accueil')).json();
    expect(a.demarrage.etapes).toEqual([{ cle: 'source', fait: true }, { cle: 'classer', fait: false }, { cle: 'internes', fait: true }, { cle: 'analyse', fait: true }]);
    expect(a.dernieres).toHaveLength(4);
    expect((await appel('GET', '/api/moi')).json().premierLancement).toBe(false);
    await appel('PATCH', '/api/moi', { demarrage_masque: true });
    expect((await appel('GET', '/api/accueil')).json().demarrage.masque).toBe(true);
    expect((await appel('POST', '/api/demarrage/etape', { cle: 'source' })).statusCode).toBe(400);
  });
});

describe('API : membres, rôles et espaces', () => {
  it('consultation : lecture seule partout, préférences permises', async () => {
    const { db, app, appel } = await contexte();
    await appel('POST', '/api/import/csv', { fichiers: [{ nom: 'export.csv', contenu: FICHIER }] });
    const inv = await connecter(db, app, { nouveau: 'Camille', role: 'consultation' });
    const lire = (url: string) => app.inject({ method: 'GET', url, cookies: inv.cookies });
    const ecrire = (method: string, url: string, payload: unknown = {}) => app.inject({ method: method as 'POST', url, payload: payload as object, cookies: inv.cookies });
    expect((await lire('/api/transactions')).json().nb).toBe(4);
    expect((await lire('/api/comptes')).json().eb.appId).toBeNull();
    expect((await lire('/api/membres')).json().invitations).toEqual([]);
    for (const [m, u] of [
      ['POST', '/api/a-classer'], ['POST', '/api/regles'], ['POST', '/api/transactions/modifier'], ['POST', '/api/import/csv'], ['POST', '/api/comptes/suivi'],
      ['POST', '/api/categories'], ['DELETE', '/api/categories/1'], ['POST', '/api/membres/invitations'], ['PATCH', '/api/espaces/courant'], ['DELETE', '/api/espaces/courant'],
      ['PUT', '/api/qonto/identifiants'], ['PUT', '/api/enablebanking/application'], ['POST', '/api/synchroniser'], ['DELETE', '/api/imports/1'], ['PATCH', '/api/membres/1'],
    ])
      expect((await ecrire(m, u)).statusCode, `${m} ${u}`).toBe(403);
    expect((await lire('/api/enablebanking/banques')).statusCode).toBe(403);
    expect((await lire('/api/espaces/courant/export')).statusCode).toBe(403);
    expect((await ecrire('PATCH', '/api/moi', { demarrage_masque: true })).statusCode).toBe(200);
  });

  it('invitation avec un rôle ; un espace garde un membre en édition', async () => {
    const { db, app, appel } = await contexte();
    const lien = (await appel('POST', '/api/membres/invitations', { role: 'consultation', note: 'Pour Camille' })).json().lien as string;
    const token = lien.split('/').pop()!;
    expect((await app.inject({ method: 'GET', url: `/api/auth/invitation/${token}` })).json()).toMatchObject({ espace: 'Maison', role: 'consultation' });
    const autre = await connecter(db, app, { nouveau: 'Camille', espaceId: 0 });
    expect((await app.inject({ method: 'POST', url: `/api/auth/invitation/${token}/accepter`, cookies: autre.cookies })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: `/api/auth/invitation/${token}` })).statusCode).toBe(404);
    expect((await appel('GET', '/api/membres')).json().membres.map((m: any) => [m.nom, m.role, m.moi])).toEqual([['Alex', 'edition', true], ['Camille', 'consultation', false]]);
    expect((await appel('PATCH', '/api/membres/1', { role: 'consultation' })).statusCode).toBe(400);
    expect((await appel('DELETE', '/api/espaces/courant/moi')).statusCode).toBe(400);
    expect((await appel('PATCH', `/api/membres/${autre.uid}`, { role: 'edition' })).statusCode).toBe(200);
    expect((await appel('DELETE', '/api/espaces/courant/moi')).statusCode).toBe(200);
    expect((await appel('GET', '/api/transactions')).statusCode).toBe(409);
  });

  it('les espaces sont étanches : données, règles et identifiants d’un autre espace hors d’atteinte', async () => {
    const { db, app, appel } = await contexte();
    await appel('POST', '/api/import/csv', { fichiers: [{ nom: 'export.csv', contenu: FICHIER }] });
    const autre = await connecter(db, app, { nouveau: 'Dom', espaceId: 0 });
    const chez = (method: string, url: string, payload?: unknown) => app.inject({ method: method as 'GET', url, payload: payload as object, cookies: autre.cookies });
    const id = (await chez('POST', '/api/espaces', { nom: 'Société', categories: 'pro' })).json().id;
    expect((await chez('GET', '/api/moi')).json().espace).toMatchObject({ id, jeu: 'pro' });
    expect((await chez('GET', '/api/transactions')).json().nb).toBe(0);
    expect((await chez('GET', '/api/comptes')).json().comptes).toEqual([]);
    expect((await chez('GET', '/api/transactions/1')).statusCode).toBe(404);
    // Écritures visant les lignes de l'espace 1 : sans effet.
    await chez('POST', '/api/transactions/modifier', { ids: [1, 2], ignoree: true });
    await chez('POST', '/api/comptes/suivi', { nePlusSuivre: [1] });
    await chez('DELETE', '/api/comptes/1');
    await chez('DELETE', '/api/imports/1');
    expect((await chez('POST', '/api/regles', { conditions: [[{ op: 'contient', valeur: 'CARREFOUR' }]], category_id: categorie(db, 'alimentation') })).statusCode).toBe(400);
    expect((await chez('POST', `/api/espaces/1/ouvrir`)).statusCode).toBe(404);
    expect((await appel('GET', '/api/transactions?etat=ignorees')).json().nb).toBe(0);
    expect((await appel('GET', '/api/transactions')).json().nb).toBe(4);
    // Supprimer son espace ne touche pas l'autre.
    expect((await chez('DELETE', '/api/espaces/courant', { confirmation: 'Maison' })).statusCode).toBe(400);
    expect((await chez('DELETE', '/api/espaces/courant', { confirmation: 'Société' })).statusCode).toBe(200);
    expect((await appel('GET', '/api/transactions')).json().nb).toBe(4);
    expect(avecEspace(1, () => db.prepare('SELECT COUNT(*) FROM category').pluck().get())).toBeGreaterThan(50);
  });

  it('sans session : 401 ; export de l’espace sans secrets', async () => {
    const { db, app, appel } = await contexte();
    for (const u of ['/api/transactions', '/api/moi', '/api/comptes', '/api/stats?from=2026-11&to=2026-11']) expect((await app.inject({ method: 'GET', url: u })).statusCode).toBe(401);
    db.prepare("INSERT INTO main.setting (key, value) VALUES ('qonto_secret', 'x'), ('qonto_login', 'l')").run();
    const exp = (await appel('GET', '/api/espaces/courant/export')).json();
    expect(exp.tables.setting.map((s: any) => s.key)).toEqual(['qonto_login']);
    expect(exp.tables.invitation).toBeUndefined();
  });
});
