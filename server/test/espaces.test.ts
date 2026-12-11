import { describe, expect, it } from 'vitest';
import { avecEspace } from '../src/acces.js';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { commitImport } from '../src/domain/importer.js';
import { TABLES_ESPACE } from '../src/schema-espaces.js';
import { connecter, createAccount, createCard, csvBrut, memoryDb } from './helpers.js';

/**
 * Étanchéité entre espaces : deux foyers indépendants dans la même base. Bob (espace B) appelle chaque route de
 * l'API, y compris avec les identifiants des données de l'espace A, et ne doit jamais rien en lire ni en changer.
 * Les routes sont relevées à leur déclaration : une nouvelle route est couverte d'office.
 */

/** Marqueurs présents uniquement dans les données de l'espace A. */
const MARQUEURS = ['zorglub', '9876543', '98765,43', '98765.43', '1234567', '12345,67', '5555123', '7777333', '5151'];

const NUM_A = '00040000071';
const NUM_B = '00040000081';

async function deuxEspaces() {
  const db = memoryDb();
  const routes: { method: string; url: string }[] = [];
  const app = await buildApp(db, loadConfig({ ORIGIN: 'http://localhost:5173' }), {
    surRoute: (r) => {
      for (const m of [r.method].flat()) if (m !== 'HEAD') routes.push({ method: m, url: r.url });
    },
  });

  // Espace A (1) : de quoi remplir chaque table, avec des marqueurs partout.
  const compte = createAccount(db, { numero: NUM_A, nom: 'Zorglub-Compte', titulaires: ['Zorglub-Personne'] });
  const externe = createAccount(db, { nom: 'Zorglub-Externe', nature: 'external', iban: 'FR76ZORGLUB', motif: 'VIR ZORGLUB-EXT' });
  const carte = createCard(db, compte, '4810********5151', 'deferred', 'Zorglub-Personne');
  const cat = Number(db.prepare("INSERT INTO main.category (nom) VALUES ('Zorglub-Cat')").run().lastInsertRowid);
  db.prepare("INSERT INTO main.category_cle (cle, category_id) VALUES ('zorglub.cle', ?)").run(cat);
  const line = (op: string, lib: string, amount: number) => ({ op, lib, amount, num: NUM_A, compte: 'Zorglub', solde: 7777333, cat: 'Zorglub-Cat', parent: 'Zorglub-Cat' });
  commitImport(db, [
    {
      name: 'zorglub.csv',
      content: csvBrut([
        line('2026-11-03', 'CARTE 03/11/26 ZORGLUB-ACHAT CB*5151', -9876543),
        line('2026-11-04', 'VIR ZORGLUB-SALAIRE', 1234567),
        line('2026-11-05', 'PRLV ZORGLUB-ENERGIE', -4321),
      ]),
    },
  ]);
  const tx = db.prepare("SELECT id FROM \"transaction\" WHERE libelle_brut LIKE '%ZORGLUB-ACHAT%'").pluck().get() as number;
  const tx2 = db.prepare("SELECT id FROM \"transaction\" WHERE libelle_brut LIKE '%ZORGLUB-SALAIRE%'").pluck().get() as number;
  db.prepare("UPDATE main.\"transaction\" SET note = 'Zorglub-Note', category_id = ?, category_source = 'manual' WHERE id = ?").run(cat, tx);
  const split = Number(db.prepare("INSERT INTO main.transaction_split (transaction_id, rang, montant, category_id, note) VALUES (?, 1, -9876543, ?, 'Zorglub-Part')").run(tx, cat).lastInsertRowid);
  const personne = db.prepare("SELECT id FROM personne WHERE nom = 'Zorglub-Personne'").pluck().get() as number;
  const rec = Number(
    db.prepare("INSERT INTO main.recurring (nom, libelle_op, libelle_valeur, account_id, category_id, montant_attendu) VALUES ('Zorglub-Charge', 'contient', 'ZORGLUB-ENERGIE', ?, ?, -5555123)").run(compte, cat)
      .lastInsertRowid,
  );
  db.prepare("INSERT INTO main.recurring_ignore (cle) VALUES ('zorglub-ignore')").run();
  db.prepare("INSERT INTO main.budget (category_id, personne_id, mois_debut, montant) VALUES (?, 0, '2026-01', 5555123)").run(cat);
  const projet = Number(db.prepare("INSERT INTO main.projet (nom, icone, type, montant, part, mois_debut) VALUES ('Zorglub-Projet', 'star', 'projet', 5555123, 555512, '2026-11')").run().lastInsertRowid);
  db.prepare("INSERT INTO main.objectif_epargne (personne_id, mois_debut, montant) VALUES (0, '2026-01', 5555123)").run();
  const marchand = Number(db.prepare("INSERT INTO main.marchand (nom, enseigne, categorie_id, origine) VALUES ('Zorglub-Marchand', 'Zorglub-Enseigne', ?, 'manuel')").run(cat).lastInsertRowid);
  db.prepare("INSERT INTO main.marchand_alias (cle, marchand_id) VALUES ('zorglub-alias', ?)").run(marchand);
  db.prepare("INSERT INTO main.marchand_exception (marchand_id, sens, categorie_id) VALUES (?, 'debit', ?)").run(marchand, cat);
  db.prepare("INSERT INTO main.correspondance_categorie (source, code, category_id) VALUES ('bourso', 'Zorglub-Code', ?)").run(cat);
  db.prepare("INSERT INTO main.rule (nom, conditions, actions) VALUES ('Zorglub-Regle', '{\"libelle\":{\"op\":\"contient\",\"valeur\":\"ZORGLUB\"}}', '{}')").run();
  db.prepare("INSERT INTO main.setting (key, value) VALUES ('qonto_login', 'zorglub-login'), ('qonto_secret', 'zorglub-secret'), ('qonto_ignores', '[\"FR76ZORGLUB\"]')").run();
  const connexion = Number(
    db.prepare("INSERT INTO main.connexion_bancaire (banque, pays, etat, comptes, comptes_ignores) VALUES ('Zorglub-Banque', 'FR', 'active', '[]', '[\"ZORGLUB-IGN\"]')").run().lastInsertRowid,
  );
  const instrument = Number(db.prepare("INSERT INTO main.instrument (nom, code, isin, type) VALUES ('Zorglub-ETF', 'ZRG', 'FR0ZORGLUB', 'etf')").run().lastInsertRowid);
  const position = Number(db.prepare("INSERT INTO main.position (account_id, instrument_id, quantite, date) VALUES (?, ?, 5555123, '2026-11-01')").run(compte, instrument).lastInsertRowid);
  db.prepare("INSERT INTO main.price_quote (instrument_id, date, cours, source) VALUES (?, '2026-11-01', 7777333, 'manual')").run(instrument);
  db.prepare("INSERT INTO main.balance_snapshot (account_id, date, montant, source) VALUES (?, '2026-11-30', 7777333, 'manual')").run(compte);
  const batch = db.prepare('SELECT id FROM import_batch').pluck().get() as number;
  const mode = db.prepare('SELECT id FROM card_mode WHERE card_id = ?').pluck().get(carte) as number;
  const alice = await connecter(db, app, 'Zorglub-Personne', 1, 1);
  const invite = await app.inject({ method: 'POST', url: '/api/personnes', cookies: alice.cookies, payload: { nom: 'Zorglub-Invite' } });
  const invitePid = invite.json().id as number;
  const lien = (await app.inject({ method: 'POST', url: '/api/foyer/invitations', cookies: alice.cookies, payload: { personne_id: invitePid } })).json().lien as string;
  const invitation = db.prepare('SELECT id FROM invitation').pluck().get() as number;

  // Espace B (2) : Bob, un compte, une opération.
  db.prepare("INSERT INTO espace (id, nom) VALUES (2, 'Espace de Bob')").run();
  avecEspace(2, () => {
    createAccount(db, { numero: NUM_B, nom: 'Compte Bob', titulaires: ['Bob'] });
    db.prepare("INSERT INTO main.category (nom) VALUES ('Courses')").run();
    commitImport(db, [{ name: 'bob.csv', content: csvBrut([{ op: '2026-11-06', lib: 'CARTE 06/11/26 BOULANGERIE CB*1111', amount: -420, num: NUM_B, compte: 'Bob', solde: 0 }]) }]);
  });
  const bob = await connecter(db, app, null, 1, 2);
  db.prepare("UPDATE membre SET personne_id = (SELECT id FROM main.personne WHERE nom = 'Bob' AND espace_id = 2) WHERE utilisateur_id = ?").run(bob.uid);

  const ids = { compte, externe, carte, cat, tx, tx2, split, personne, rec, projet, marchand, connexion, instrument, position, batch, mode, invitation, alice: alice.uid };
  return { db, app, routes, alice, bob, ids, lien };
}

/** Toutes les lignes de l'espace A (tables d'espace et appartenances), pour vérifier que rien n'a bougé. */
function photoA(db: ReturnType<typeof memoryDb>) {
  const photo: Record<string, unknown[]> = {};
  for (const t of TABLES_ESPACE) photo[t] = db.prepare(`SELECT * FROM main."${t}" WHERE espace_id = 1 ORDER BY rowid`).all();
  photo.membre = db.prepare('SELECT * FROM membre WHERE espace_id = 1 ORDER BY utilisateur_id').all();
  photo.espace = db.prepare('SELECT * FROM espace WHERE id = 1').all();
  return photo;
}

const contientA = (body: string) => MARQUEURS.find((m) => body.toLowerCase().includes(m));

describe('espaces', () => {
  it('chaque espace ne voit que ses données', async () => {
    const { app, alice, bob } = await deuxEspaces();
    const tx = async (cookies: Record<string, string>) => (await app.inject({ method: 'GET', url: '/api/transactions?from=2026-11-01&to=2026-11-30', cookies })).json();
    expect(JSON.stringify(await tx(alice.cookies))).toContain('ZORGLUB-ACHAT');
    const b = JSON.stringify(await tx(bob.cookies));
    expect(b).toContain('BOULANGERIE');
    expect(contientA(b)).toBeUndefined();
  });

  it('aucune route ne laisse lire ni modifier les données d’un autre espace, même avec leurs identifiants', async () => {
    const f = await deuxEspaces();
    const avant = photoA(f.db);
    const i = f.ids;
    // Identifiant de l'espace A pour chaque paramètre, d'après le segment qui le précède.
    const parSegment: Record<string, string | number> = {
      accounts: i.compte, cards: i.carte, modes: i.mode, categories: i.cat, transactions: i.tx, splits: i.split, recurring: i.rec,
      personnes: i.personne, imports: i.batch, marchands: i.marchand, projets: i.projet, instruments: i.instrument, positions: i.position,
      membres: i.alice, invitations: i.invitation, connexions: i.connexion, espaces: 1, ignores: 'FR76ZORGLUB',
      // Le lien d'invitation est la clé d'entrée voulue (voir le test dédié) : ici, un jeton inconnu.
      invitation: 'jeton-inconnu',
    };
    const remplir = (url: string) =>
      url.replace(/\/([^/]+)\/:(\w+)/g, (_m, seg: string, param: string) => `/${seg}/${encodeURIComponent(String(parSegment[seg] ?? (param === 'numero' ? 'ZORGLUB-IGN' : i.tx)))}`);
    // Corps « à tout faire » : chaque champ désigne une donnée de l'espace A.
    const corps = {
      nom: 'Pirate', montant: 1, montant_attendu: 1, category_id: i.cat, categorie_id: i.cat, account_id: i.compte, accounts: [i.compte], ids: [i.tx, i.tx2],
      transaction_ids: [i.tx], personne_id: i.personne, titulaires: [i.personne], porteur_id: i.personne, card_id: i.carte, recurring_id: i.rec, projet_id: i.projet,
      cible: i.cat, into: i.cat, cible_id: i.cat, target: i.cat, marchand_id: i.marchand, instrument_id: i.instrument, contrepartie_id: i.externe, outId: i.tx, inId: i.tx2,
      mois: '2026-11', gestion: true, visibilite: 'tout', parent_id: i.cat, quantite: 1, date: '2026-11-01', cours: 1, source: 'bourso', code: 'Zorglub-Code',
      vue: 'foyer', iban: 'FR76PIRATE', numero: 'PIRATE-IGN', invitation: f.lien.split('/').pop(), personne: 'Pirate', groupes: [`m:${i.marchand}`],
    };
    const lectures = [
      `/api/transactions?accounts=${i.compte}`, `/api/transactions?categories=${i.cat}`, `/api/transactions?personnes=${i.personne}`, `/api/transactions?q=ZORGLUB`,
      `/api/stats?from=2026-11&to=2026-11&accounts=${i.compte}`, `/api/transactions/groupes?accounts=${i.compte}`, `/api/accounts/${i.compte}/balances`,
    ];
    const vues: string[] = [];
    for (const r of [...f.routes.filter((r) => r.method === 'GET'), ...lectures.map((url) => ({ method: 'GET', url }))]) {
      const url = remplir(r.url);
      const res = await f.app.inject({ method: 'GET', url, cookies: f.bob.cookies });
      expect(res.statusCode, `GET ${url}`).toBeLessThan(500);
      expect(contientA(res.body), `GET ${url} renvoie une donnée de l’espace A`).toBeUndefined();
      vues.push(url);
    }
    // Écritures : déconnexion et passkeys à part (elles portent sur la connexion de Bob, pas sur un espace).
    const ecritures = f.routes.filter((r) => r.method !== 'GET' && !/^\/api\/auth\/(logout|login|register|recovery)/.test(r.url));
    for (const r of ecritures) {
      const url = remplir(r.url);
      const res = await f.app.inject({ method: r.method as 'POST', url, cookies: f.bob.cookies, payload: corps });
      expect(contientA(res.body), `${r.method} ${url} renvoie une donnée de l’espace A`).toBeUndefined();
      // Bob reste dans son espace (ouvrir l'espace A lui est refusé).
      const moi = (await f.app.inject({ method: 'GET', url: '/api/moi', cookies: f.bob.cookies })).json();
      expect(moi.espace?.id, `${r.method} ${url} a changé l’espace de Bob`).not.toBe(1);
      if (moi.espace?.id !== 2) await f.app.inject({ method: 'POST', url: '/api/espaces/2/ouvrir', cookies: f.bob.cookies });
    }
    expect(ecritures.length).toBeGreaterThan(60);
    expect(vues.length).toBeGreaterThan(50);
    expect(photoA(f.db)).toEqual(avant);
    // Alice voit toujours tout son espace.
    const a = await f.app.inject({ method: 'GET', url: '/api/transactions?from=2026-11-01&to=2026-11-30', cookies: f.alice.cookies });
    expect(a.body).toContain('ZORGLUB-ACHAT');
  });

  it('les tâches de fond (rapprochement, catégories) ne touchent que leur espace', async () => {
    const f = await deuxEspaces();
    const avant = photoA(f.db);
    const { reconcile } = await import('../src/domain/reconcile.js');
    const { categorize } = await import('../src/domain/marchands.js');
    avecEspace(2, () => {
      reconcile(f.db);
      categorize(f.db);
      f.db.prepare('DELETE FROM main.settlement').run();
      f.db.prepare('UPDATE main."transaction" SET note = NULL').run();
    });
    expect(photoA(f.db)).toEqual(avant);
    // Écrire dans un autre espace est refusé, lire hors de toute portée aussi.
    expect(() => avecEspace(2, () => f.db.prepare("INSERT INTO main.category (nom, espace_id) VALUES ('x', 1)").run())).toThrow(/espace courant/);
  });

  it('crée un espace professionnel avec le jeu de catégories pro', async () => {
    const f = await deuxEspaces();
    const cree = await f.app.inject({ method: 'POST', url: '/api/espaces', cookies: f.alice.cookies, payload: { nom: 'Ma société', personne: 'Alice', categories: 'pro' } });
    expect(cree.statusCode).toBe(200);
    const noms = (await f.app.inject({ method: 'GET', url: '/api/meta', cookies: f.alice.cookies })).json().categories.map((c: { nom: string }) => c.nom);
    expect(noms).toContain('URSSAF et cotisations sociales');
    expect(noms).toContain('Sous-traitance et prestataires');
    expect(noms).not.toContain('Logement');
  });

  it('crée un espace, y entre seul, passe de l’un à l’autre', async () => {
    const f = await deuxEspaces();
    const post = (url: string, payload?: object) => f.app.inject({ method: 'POST', url, cookies: f.alice.cookies, payload });
    expect((await post('/api/espaces', { nom: '' })).statusCode).toBe(400);
    const cree = await post('/api/espaces', { nom: 'Mes comptes perso', personne: 'Alice' });
    expect(cree.statusCode).toBe(200);
    const id = cree.json().id as number;
    const moi = (await f.app.inject({ method: 'GET', url: '/api/moi', cookies: f.alice.cookies })).json();
    expect(moi).toMatchObject({ espace: { id, nom: 'Mes comptes perso' }, personne: 'Alice', gestion: 1 });
    // Espace neuf : catégories par défaut, aucune donnée de l'espace A.
    const meta = (await f.app.inject({ method: 'GET', url: '/api/meta', cookies: f.alice.cookies })).json();
    expect(meta.accounts).toEqual([]);
    expect(meta.categories.length).toBeGreaterThan(50);
    expect(contientA(JSON.stringify(meta))).toBeUndefined();
    expect(meta.categories.some((c: { nom: string }) => c.nom === 'Logement')).toBe(true);
    const espaces = (await f.app.inject({ method: 'GET', url: '/api/espaces', cookies: f.alice.cookies })).json().espaces;
    expect(espaces.map((e: { id: number; courant: boolean }) => [e.id, e.courant])).toEqual([
      [1, false],
      [id, true],
    ]);
    expect((await post('/api/espaces/2/ouvrir')).statusCode).toBe(404);
    expect((await post('/api/espaces/1/ouvrir')).statusCode).toBe(200);
    const tx = await f.app.inject({ method: 'GET', url: '/api/transactions?from=2026-11-01&to=2026-11-30', cookies: f.alice.cookies });
    expect(tx.body).toContain('ZORGLUB-ACHAT');
    // Seul membre de son nouvel espace : elle ne peut pas le quitter.
    await post(`/api/espaces/${id}/ouvrir`);
    expect((await f.app.inject({ method: 'DELETE', url: '/api/espaces/courant/moi', cookies: f.alice.cookies })).statusCode).toBe(400);
  });

  it('une invitation acceptée avec sa connexion existante ajoute l’espace, sans seconde connexion', async () => {
    const f = await deuxEspaces();
    const token = f.lien.split('/').pop()!;
    const info = (await f.app.inject({ method: 'GET', url: `/api/auth/invitation/${token}` })).json();
    expect(info).toMatchObject({ personne: 'Zorglub-Invite', espace: 'Mon espace' });
    // Sans session : refus (Bob doit d'abord se connecter avec sa passkey).
    expect((await f.app.inject({ method: 'POST', url: `/api/auth/invitation/${token}/accepter` })).statusCode).toBe(401);
    const ok = await f.app.inject({ method: 'POST', url: `/api/auth/invitation/${token}/accepter`, cookies: f.bob.cookies });
    expect(ok.json()).toEqual({ ok: true, espace_id: 1 });
    const moi = (await f.app.inject({ method: 'GET', url: '/api/moi', cookies: f.bob.cookies })).json();
    expect(moi).toMatchObject({ espace: { id: 1 }, personne: 'Zorglub-Invite', gestion: 0 });
    const espaces = (await f.app.inject({ method: 'GET', url: '/api/espaces', cookies: f.bob.cookies })).json().espaces;
    expect(espaces.map((e: { id: number }) => e.id)).toEqual([2, 1]);
    // L'invitation ne sert qu'une fois.
    expect((await f.app.inject({ method: 'POST', url: `/api/auth/invitation/${token}/accepter`, cookies: f.bob.cookies })).statusCode).toBe(404);
    // Bob peut repartir dans son espace, puis quitter celui d'Alice.
    await f.app.inject({ method: 'POST', url: '/api/espaces/1/ouvrir', cookies: f.bob.cookies });
    expect((await f.app.inject({ method: 'DELETE', url: '/api/espaces/courant/moi', cookies: f.bob.cookies })).statusCode).toBe(200);
    const apres = (await f.app.inject({ method: 'GET', url: '/api/moi', cookies: f.bob.cookies })).json();
    expect(apres.espace.id).toBe(2);
  });

  it('reprend une base existante : ses données et ses utilisateurs forment le premier espace', async () => {
    const f = await deuxEspaces();
    const espaceDe = (t: string) => f.db.prepare(`SELECT DISTINCT espace_id FROM main."${t}" WHERE espace_id = 1`).pluck().all();
    for (const t of ['account', 'transaction', 'category', 'personne']) expect(espaceDe(t)).toEqual([1]);
    // Unicités propres à l'espace : B peut avoir une personne et une catégorie du même nom que dans A.
    avecEspace(2, () => {
      f.db.prepare("INSERT INTO main.personne (nom) VALUES ('Zorglub-Personne')").run();
      f.db.prepare("INSERT INTO main.setting (key, value) VALUES ('qonto_login', 'autre')").run();
    });
  });
});

describe('identifiants bancaires de l’instance', () => {
  it('ceux de l’environnement ne servent qu’au premier espace', async () => {
    const f = await deuxEspaces();
    const { qontoCredentials } = await import('../src/domain/qonto.js');
    const { ebApplication } = await import('../src/domain/enablebanking.js');
    const env = { QONTO_LOGIN: 'l', QONTO_SECRET_KEY: 's', ENABLE_BANKING_APP_ID: 'a', ENABLE_BANKING_PRIVATE_KEY: 'k' };
    expect(avecEspace(1, () => qontoCredentials(f.db, env))?.source).toBe('env');
    expect(avecEspace(1, () => ebApplication(f.db, env))?.source).toBe('env');
    expect(avecEspace(2, () => qontoCredentials(f.db, env))).toBeNull();
    expect(avecEspace(2, () => ebApplication(f.db, env))).toBeNull();
  });
});

describe('rôle consultation', () => {
  /** Bob rejoint l'espace A par l'invitation, en consultation (rôle par défaut d'une invitation). */
  async function consultation() {
    const f = await deuxEspaces();
    const token = f.lien.split('/').pop()!;
    expect((await f.app.inject({ method: 'GET', url: `/api/auth/invitation/${token}` })).json()).toMatchObject({ consultation: true });
    expect((await f.app.inject({ method: 'POST', url: `/api/auth/invitation/${token}/accepter`, cookies: f.bob.cookies })).statusCode).toBe(200);
    return f;
  }

  it('l’invité ne peut rien modifier : toute écriture est refusée, quelle que soit la route', async () => {
    const f = await consultation();
    const moi = (await f.app.inject({ method: 'GET', url: '/api/moi', cookies: f.bob.cookies })).json();
    expect(moi).toMatchObject({ espace: { id: 1 }, consultation: 1, gestion: 0 });
    const avant = photoA(f.db);
    // Restent permis : sa connexion, ses espaces, ses préférences.
    const permises = /^\/api\/(auth\/|admin\/|espaces(\/:id\/ouvrir|\/courant\/moi)?$|moi$)/;
    const ecritures = f.routes.filter((r) => r.method !== 'GET' && !permises.test(r.url));
    expect(ecritures.length).toBeGreaterThan(60);
    for (const r of ecritures) {
      const url = r.url.replace(/:(\w+)/g, '1');
      const res = await f.app.inject({ method: r.method as 'POST', url, cookies: f.bob.cookies, payload: { nom: 'Pirate', montant: 1, ids: [1] } });
      expect(res.statusCode, `${r.method} ${url}`).toBe(403);
      expect(res.json().code, `${r.method} ${url}`).toBe('consultation');
    }
    // Les lectures n'écrivent rien non plus.
    for (const r of f.routes.filter((r) => r.method === 'GET')) {
      const res = await f.app.inject({ method: 'GET', url: r.url.replace(/:(\w+)/g, '1'), cookies: f.bob.cookies });
      expect(res.statusCode, `GET ${r.url}`).toBeLessThan(500);
    }
    expect(photoA(f.db)).toEqual(avant);
    // Ce qui reste permis fonctionne.
    expect((await f.app.inject({ method: 'PATCH', url: '/api/moi', cookies: f.bob.cookies, payload: { vue: 'moi' } })).statusCode).toBe(200);
    expect((await f.app.inject({ method: 'POST', url: '/api/espaces/2/ouvrir', cookies: f.bob.cookies })).statusCode).toBe(200);
    // Dans son propre espace, Bob écrit normalement.
    expect((await f.app.inject({ method: 'POST', url: '/api/personnes', cookies: f.bob.cookies, payload: { nom: 'Camille' } })).statusCode).toBe(200);
  });

  it('l’invité voit les comptes partagés, pas les comptes privés', async () => {
    const f = await consultation();
    const comptes = async () => ((await f.app.inject({ method: 'GET', url: '/api/meta', cookies: f.bob.cookies })).json().accounts as { id: number }[]).map((a) => a.id);
    f.db.prepare("UPDATE main.account SET visibilite = 'prive' WHERE id = ?").run(f.ids.compte);
    expect(await comptes()).not.toContain(f.ids.compte);
    const tx = await f.app.inject({ method: 'GET', url: '/api/transactions?from=2026-11-01&to=2026-11-30', cookies: f.bob.cookies });
    expect(tx.body).not.toContain('ZORGLUB-ACHAT');
    f.db.prepare("UPDATE main.account SET visibilite = 'tout' WHERE id = ?").run(f.ids.compte);
    expect(await comptes()).toContain(f.ids.compte);
    const tx2 = await f.app.inject({ method: 'GET', url: '/api/transactions?from=2026-11-01&to=2026-11-30', cookies: f.bob.cookies });
    expect(tx2.body).toContain('ZORGLUB-ACHAT');
  });

  it('le gestionnaire choisit le rôle à l’invitation et peut le changer', async () => {
    const f = await deuxEspaces();
    const post = (url: string, payload: object) => f.app.inject({ method: 'POST', url, cookies: f.alice.cookies, payload });
    const p = (await post('/api/personnes', { nom: 'Sam' })).json().id as number;
    expect((await post('/api/foyer/invitations', { personne_id: p, role: 'pirate' })).statusCode).toBe(400);
    const lien = (await post('/api/foyer/invitations', { personne_id: p, role: 'membre' })).json().lien as string;
    await f.app.inject({ method: 'POST', url: `/api/auth/invitation/${lien.split('/').pop()}/accepter`, cookies: f.bob.cookies });
    expect((await f.app.inject({ method: 'GET', url: '/api/moi', cookies: f.bob.cookies })).json()).toMatchObject({ consultation: 0, gestion: 0 });
    const membres = (await f.app.inject({ method: 'GET', url: '/api/foyer/membres', cookies: f.alice.cookies })).json().membres;
    expect(membres.find((m: { id: number }) => m.id === p).utilisateur).toMatchObject({ consultation: 0, gestion: 0 });
    const role = (r: string) => f.app.inject({ method: 'PATCH', url: `/api/foyer/membres/${f.bob.uid}`, cookies: f.alice.cookies, payload: { role: r } });
    expect((await role('consultation')).statusCode).toBe(200);
    expect((await f.app.inject({ method: 'POST', url: '/api/personnes', cookies: f.bob.cookies, payload: { nom: 'X' } })).statusCode).toBe(403);
    expect((await role('gestion')).statusCode).toBe(200);
    expect((await f.app.inject({ method: 'GET', url: '/api/moi', cookies: f.bob.cookies })).json()).toMatchObject({ consultation: 0, gestion: 1 });
  });
});
