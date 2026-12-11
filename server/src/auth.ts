import { creerEspace } from './espaces.js';
import { jeuValide } from './domain/categories-defaut.js';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticatorTransport,
} from '@simplewebauthn/server';
import type { DB } from './db.js';
import type { Config } from './config.js';
import { avecEspace, poserAcces, poserEspace } from './acces.js';
import { ipClient, Limiteur } from './limiteur.js';

/**
 * Authentification par passkey (WebAuthn) : plusieurs passkeys par utilisateur, plus des codes
 * de récupération à usage unique. Un utilisateur a une seule connexion et peut être membre de plusieurs
 * espaces (table membre) ; dans chacun il représente une personne (vue Moi) :
 *  - la toute première passkey de l'instance crée le premier utilisateur, gestionnaire du premier espace,
 *    avec le code d'installation quand il y en a un (config.setupToken) ;
 *  - une invitation (lien à usage unique) fait entrer dans un espace : en créant sa connexion, ou avec la sienne
 *    si on en a déjà une ;
 *  - un utilisateur connecté peut ajouter ses propres passkeys, créer un espace et passer de l'un à l'autre.
 * La session retient l'espace ouvert ; l'utilisateur, le dernier utilisé (rouvert à la connexion suivante).
 */

const SESSION_COOKIE = 'bg_sid';
const CHALLENGE_COOKIE = 'bg_chal';
const SESSION_DAYS = 30;
const INVITATION_HOURS = 48;

export interface Utilisateur {
  id: number;
  /** Espace ouvert dans cette session ; null si l'utilisateur n'est membre d'aucun espace. */
  espace_id: number | null;
  /** Ce qui suit vaut pour l'espace ouvert. */
  personne_id: number | null;
  gestion: number;
  /** 1 : administrateur de l'instance (liens d'inscription, liste et suppression des espaces). */
  admin: number;
  /** 1 : rôle « consultation » (lecture seule dans l'espace ouvert). */
  consultation: number;
  vue: 'moi' | 'foyer';
}

declare module 'fastify' {
  interface FastifyRequest {
    utilisateur?: Utilisateur;
  }
}

/** Identifiant WebAuthn de l'utilisateur : stable, pour que le gestionnaire de passkeys range ses passkeys ensemble. */
const userHandle = (key: string) => new TextEncoder().encode(key);

const challenges = new Map<string, { challenge: string; expires: number }>();

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const normalizeCode = (c: string) => c.replace(/[\s-]/g, '').toLowerCase();

function newRecoveryCodes(db: DB, utilisateurId: number): string[] {
  const codes = Array.from({ length: 10 }, () => {
    const raw = randomBytes(6).toString('hex'); // 12 caractères hexadécimaux
    return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8)}`;
  });
  db.transaction(() => {
    db.prepare('DELETE FROM recovery_code WHERE utilisateur_id = ? OR utilisateur_id IS NULL').run(utilisateurId);
    const ins = db.prepare('INSERT INTO recovery_code (hash, utilisateur_id) VALUES (?, ?)');
    for (const c of codes) ins.run(sha256(normalizeCode(c)), utilisateurId);
  })();
  return codes;
}

function hasCredentials(db: DB): boolean {
  return (db.prepare('SELECT COUNT(*) FROM credential').pluck().get() as number) > 0;
}

type Appartenance = { personne_id: number | null; gestion: number; consultation: number; vue: 'moi' | 'foyer' };
const appartenance = (db: DB, espaceId: number, utilisateurId: number) =>
  db.prepare('SELECT personne_id, gestion, consultation, vue FROM membre WHERE espace_id = ? AND utilisateur_id = ?').get(espaceId, utilisateurId) as Appartenance | undefined;

/** Utilisateur de la session en cours, ou null. L'espace ouvert est celui de la session, s'il en est toujours membre. */
export function currentUser(db: DB, req: FastifyRequest): Utilisateur | null {
  const sid = req.cookies[SESSION_COOKIE];
  if (!sid) return null;
  const s = db
    .prepare(
      `SELECT s.id AS sid, s.espace_id AS session_espace, u.id, u.admin, u.espace_id AS dernier_espace FROM session s JOIN utilisateur u ON u.id = s.utilisateur_id
       WHERE s.id = ? AND s.expires_at > datetime('now')`,
    )
    .get(sha256(sid)) as { sid: string; session_espace: number | null; id: number; admin: number; dernier_espace: number | null } | undefined;
  if (!s) return null;
  // Espace de la session, sinon le dernier utilisé, sinon le premier dont il est membre.
  const candidats = [s.session_espace, s.dernier_espace].filter((e): e is number => e != null);
  let espaceId = candidats.find((e) => appartenance(db, e, s.id)) ?? null;
  espaceId ??= (db.prepare('SELECT espace_id FROM membre WHERE utilisateur_id = ? ORDER BY created_at, espace_id LIMIT 1').pluck().get(s.id) as number | undefined) ?? null;
  if (espaceId !== s.session_espace) db.prepare('UPDATE session SET espace_id = ? WHERE id = ?').run(espaceId, s.sid);
  const m = espaceId == null ? undefined : appartenance(db, espaceId, s.id);
  return { id: s.id, admin: s.admin, espace_id: espaceId, personne_id: m?.personne_id ?? null, gestion: m?.gestion ?? 0, consultation: m?.consultation ?? 0, vue: m?.vue ?? 'foyer' };
}

export function isAuthenticated(db: DB, req: FastifyRequest): boolean {
  return currentUser(db, req) !== null;
}

/** Ouvre un espace dans la session en cours (l'utilisateur doit en être membre) ; il devient son dernier espace. */
export function ouvrirEspace(db: DB, req: FastifyRequest, espaceId: number): boolean {
  const sid = req.cookies[SESSION_COOKIE];
  const u = req.utilisateur;
  if (!sid || !u || !appartenance(db, espaceId, u.id)) return false;
  db.prepare('UPDATE session SET espace_id = ? WHERE id = ?').run(espaceId, sha256(sid));
  db.prepare('UPDATE utilisateur SET espace_id = ? WHERE id = ?').run(espaceId, u.id);
  return true;
}

/** Fait entrer un utilisateur dans un espace, pour y représenter une personne (ou personne). */
export function ajouterMembre(db: DB, espaceId: number, utilisateurId: number, personneId: number | null, gestion: boolean, consultation = false) {
  db.prepare('INSERT INTO membre (espace_id, utilisateur_id, personne_id, gestion, consultation) VALUES (?, ?, ?, ?, ?)').run(
    espaceId,
    utilisateurId,
    personneId,
    gestion ? 1 : 0,
    consultation && !gestion ? 1 : 0,
  );
}

const nomPersonne = (db: DB, personneId: number | null) =>
  personneId == null ? null : ((db.prepare('SELECT nom FROM main.personne WHERE id = ?').pluck().get(personneId) as string | undefined) ?? null);

/** Crée un utilisateur, membre d'un espace : le premier de l'instance est gestionnaire du premier espace. */
function createUtilisateur(db: DB, entree: { premier: true } | { espaceId: number; personneId: number }): number {
  let espaceId: number;
  let personneId: number | null;
  if ('premier' in entree) {
    // Installation neuve ou reprise : le premier espace existe (migration 029) ; recréé s'il a été supprimé.
    espaceId =
      (db.prepare('SELECT MIN(id) FROM espace').pluck().get() as number | null) ??
      Number(db.prepare("INSERT INTO espace (nom) VALUES ('Mon espace')").run().lastInsertRowid);
    // Foyer d'une seule personne : le premier utilisateur la représente d'office.
    personneId = (db.prepare('SELECT MIN(id) FROM main.personne WHERE espace_id = ? HAVING COUNT(*) = 1').pluck().get(espaceId) as number | undefined) ?? null;
  } else ({ espaceId, personneId } = entree);
  // Le tout premier utilisateur administre l'instance.
  const id = Number(
    db.prepare('INSERT INTO utilisateur (nom, espace_id, admin) VALUES (?, ?, ?)').run(nomPersonne(db, personneId), espaceId, 'premier' in entree ? 1 : 0).lastInsertRowid,
  );
  ajouterMembre(db, espaceId, id, personneId, 'premier' in entree);
  return id;
}

export interface InvitationValide {
  id: number;
  espace_id: number;
  espace: string;
  personne_id: number;
  nom: string;
  expires_at: string;
  consultation: number;
}

/** Invitation valide (non utilisée, non expirée, personne encore sans connexion), ou null. Tous espaces confondus. */
export function findInvitation(db: DB, token: unknown): InvitationValide | null {
  if (typeof token !== 'string' || !token) return null;
  return (
    (db
      .prepare(
        `SELECT i.id, i.espace_id, e.nom AS espace, i.personne_id, p.nom, i.expires_at, i.consultation
         FROM main.invitation i JOIN main.personne p ON p.id = i.personne_id JOIN espace e ON e.id = i.espace_id
         WHERE i.token_hash = ? AND i.used_at IS NULL AND i.expires_at > datetime('now')
           AND NOT EXISTS (SELECT 1 FROM membre m WHERE m.espace_id = i.espace_id AND m.personne_id = i.personne_id)`,
      )
      .get(sha256(token)) as InvitationValide | undefined) ?? null
  );
}

/** Utilise une invitation : l'utilisateur entre dans l'espace, pour la personne invitée. */
function utiliserInvitation(db: DB, inv: InvitationValide, utilisateurId: number) {
  ajouterMembre(db, inv.espace_id, utilisateurId, inv.personne_id, false, inv.consultation === 1);
  avecEspace(inv.espace_id, () => db.prepare("UPDATE main.invitation SET used_at = datetime('now') WHERE id = ?").run(inv.id));
}

/** Crée une invitation pour une personne de l'espace courant : renvoie le jeton (montré une seule fois). */
export function createInvitation(db: DB, personneId: number, parId: number, consultation = false): { token: string; expires_at: string } {
  const token = randomBytes(24).toString('base64url');
  db.prepare('DELETE FROM main.invitation WHERE personne_id = ? AND used_at IS NULL').run(personneId);
  db.prepare(`INSERT INTO main.invitation (token_hash, personne_id, cree_par, consultation, expires_at) VALUES (?, ?, ?, ?, datetime('now', '+${INVITATION_HOURS} hours'))`,
  ).run(sha256(token), personneId, parId, consultation ? 1 : 0);
  const expires_at = db.prepare('SELECT expires_at FROM invitation WHERE token_hash = ?').pluck().get(sha256(token)) as string;
  return { token, expires_at };
}

const INSCRIPTION_JOURS = 7;
const NOM_MAX = 60;

/** Lien d'inscription valide (non utilisé, non expiré), ou null. */
export function findInscription(db: DB, token: unknown): { id: number } | null {
  if (typeof token !== 'string' || !token || token === 'libre') return null;
  return (
    (db.prepare("SELECT id FROM inscription WHERE token_hash = ? AND used_at IS NULL AND expires_at > datetime('now')").get(sha256(token)) as { id: number } | undefined) ?? null
  );
}

/** Crée un lien d'inscription : renvoie le jeton (montré une seule fois). */
export function createInscription(db: DB, parId: number, note: string | null): { token: string; expires_at: string; id: number } {
  const token = randomBytes(24).toString('base64url');
  const id = Number(
    db
      .prepare(`INSERT INTO inscription (token_hash, note, cree_par, expires_at) VALUES (?, ?, ?, datetime('now', '+${INSCRIPTION_JOURS} days'))`)
      .run(sha256(token), note, parId).lastInsertRowid,
  );
  const expires_at = db.prepare('SELECT expires_at FROM inscription WHERE id = ?').pluck().get(id) as string;
  return { token, expires_at, id };
}

const texte = (v: unknown) => {
  const t = typeof v === 'string' ? v.trim() : '';
  return t && t.length <= NOM_MAX ? t : null;
};

function startSession(db: DB, reply: FastifyReply, config: Config, utilisateurId: number, espaceId: number | null = null) {
  const sid = randomBytes(32).toString('base64url');
  db.prepare(`INSERT INTO session (id, expires_at, utilisateur_id, espace_id) VALUES (?, datetime('now', '+${SESSION_DAYS} days'), ?, ?)`).run(
    sha256(sid),
    utilisateurId,
    espaceId,
  );
  if (espaceId != null) db.prepare('UPDATE utilisateur SET espace_id = ? WHERE id = ?').run(espaceId, utilisateurId);
  db.prepare("DELETE FROM session WHERE expires_at <= datetime('now')").run();
  reply.setCookie(SESSION_COOKIE, sid, {
    path: '/',
    httpOnly: true,
    sameSite: 'strict',
    secure: config.origin.startsWith('https://'),
    maxAge: SESSION_DAYS * 86400,
  });
}

function storeChallenge(reply: FastifyReply, challenge: string, config: Config) {
  const key = randomBytes(16).toString('base64url');
  const now = Date.now();
  for (const [k, v] of challenges) if (v.expires < now) challenges.delete(k);
  challenges.set(key, { challenge, expires: now + 5 * 60_000 });
  reply.setCookie(CHALLENGE_COOKIE, key, { path: '/api/auth', httpOnly: true, sameSite: 'strict', secure: config.origin.startsWith('https://'), maxAge: 300 });
}

function takeChallenge(req: FastifyRequest): string | null {
  const key = req.cookies[CHALLENGE_COOKIE];
  if (!key) return null;
  const c = challenges.get(key);
  challenges.delete(key);
  return c && c.expires > Date.now() ? c.challenge : null;
}

export function registerAuthRoutes(app: FastifyInstance, db: DB, config: Config) {
  if (config.setupToken && !hasCredentials(db))
    app.log.warn(`Aucune passkey enregistrée. Code d'installation à saisir pour créer le premier compte : ${config.setupToken}`);

  const limiteur = new Limiteur();
  /** Répond 429 si ce client (ou l'ensemble des clients) a épuisé ses essais. */
  const bloque = (req: FastifyRequest, reply: FastifyReply) =>
    limiteur.bloque(ipClient(req)) ? reply.code(429).send({ error: 'Trop d’essais. Réessayez dans quelques minutes.' }) : null;
  const echec = (req: FastifyRequest) => limiteur.echec(ipClient(req));
  const codeInstallationOk = (code: unknown) => {
    if (!config.setupToken) return true;
    const a = Buffer.from(sha256(String(code ?? '').trim()));
    return timingSafeEqual(a, Buffer.from(sha256(config.setupToken)));
  };

  app.get('/api/auth/status', async (req) => ({
    authenticated: isAuthenticated(db, req),
    setupRequired: !hasCredentials(db),
    setupCodeRequired: !hasCredentials(db) && !!config.setupToken,
    inscriptionLibre: config.inscriptionLibre && hasCredentials(db),
  }));

  /** Lien d'inscription : encore valable ? (page d'inscription) */
  app.get<{ Params: { token: string } }>('/api/auth/inscription/:token', async (req, reply) => {
    if (bloque(req, reply)) return;
    if (findInscription(db, req.params.token)) return { ok: true };
    echec(req);
    return reply.code(404).send({ error: 'Lien d’inscription invalide, expiré ou déjà utilisé.' });
  });

  /**
   * Pour qui la passkey est créée : l'utilisateur connecté, l'invité (jeton d'invitation valide),
   * ou le tout premier utilisateur quand aucune passkey n'existe encore.
   */
  const registrant = (req: FastifyRequest, invitation: unknown, setupCode: unknown, inscription?: unknown) => {
    const me = currentUser(db, req);
    if (me) return { kind: 'self' as const, me };
    const inv = findInvitation(db, invitation);
    if (inv) return { kind: 'invitation' as const, inv };
    if (!hasCredentials(db)) return codeInstallationOk(setupCode) ? { kind: 'first' as const } : null;
    // Nouveau compte, avec son propre espace : sur lien de l'administrateur, ou librement si l'instance l'ouvre.
    const ins = findInscription(db, inscription);
    if (ins) return { kind: 'inscription' as const, ins };
    if (inscription === 'libre' && config.inscriptionLibre) return { kind: 'inscription' as const, ins: null };
    return null;
  };
  // Inscriptions libres : 5 par adresse et 50 au total par heure, contre la création de comptes en masse.
  const inscriptions = new Limiteur(5, 50, 60 * 60_000);
  /** Refus de création de passkey : compte comme un échec, avec un message adapté au premier lancement. */
  const refusInscription = (req: FastifyRequest, reply: FastifyReply) => {
    echec(req);
    const premier = !hasCredentials(db);
    return reply.code(401).send({ error: premier ? 'Code d’installation incorrect.' : 'Connexion requise pour ajouter une passkey.' });
  };
  app.get<{ Params: { token: string } }>('/api/auth/invitation/:token', async (req, reply) => {
    if (bloque(req, reply)) return;
    const inv = findInvitation(db, req.params.token);
    if (!inv) echec(req);
    if (!inv) return reply.code(404).send({ error: 'Invitation invalide, expirée ou déjà utilisée.' });
    return { personne: inv.nom, espace: inv.espace, consultation: inv.consultation === 1, expires_at: inv.expires_at };
  });

  /** Invitation acceptée avec sa connexion existante : on entre dans l'espace, qui devient l'espace ouvert. */
  app.post<{ Params: { token: string } }>('/api/auth/invitation/:token/accepter', async (req, reply) => {
    if (bloque(req, reply)) return;
    const me = currentUser(db, req);
    if (!me) return reply.code(401).send({ error: 'Connectez-vous d’abord avec votre passkey.' });
    const inv = findInvitation(db, req.params.token);
    if (!inv) {
      echec(req);
      return reply.code(404).send({ error: 'Invitation invalide, expirée ou déjà utilisée.' });
    }
    if (appartenance(db, inv.espace_id, me.id)) return reply.code(409).send({ error: `Vous êtes déjà membre de l’espace « ${inv.espace} ».` });
    db.transaction(() => utiliserInvitation(db, inv, me.id))();
    req.utilisateur = me;
    ouvrirEspace(db, req, inv.espace_id);
    return { ok: true, espace_id: inv.espace_id };
  });

  app.post<{ Body: { invitation?: string; setupCode?: string; inscription?: string; prenom?: string } | undefined }>('/api/auth/register/options', async (req, reply) => {
    if (bloque(req, reply)) return;
    const who = registrant(req, req.body?.invitation, req.body?.setupCode, req.body?.inscription);
    if (!who) return refusInscription(req, reply);
    if (who.kind === 'inscription' && !who.ins && inscriptions.bloque(ipClient(req)))
      return reply.code(429).send({ error: 'Trop d’inscriptions depuis cette adresse. Réessayez plus tard.' });
    const nom =
      who.kind === 'self'
        ? (db.prepare('SELECT nom FROM utilisateur WHERE id = ?').pluck().get(who.me.id) as string | null)
        : who.kind === 'invitation'
          ? who.inv.nom
          : who.kind === 'inscription'
            ? texte(req.body?.prenom)
            : null;
    // Le premier utilisateur garde l'identifiant historique (passkeys créées avant le multi-utilisateur) ; un nouvel
    // utilisateur reçoit un identifiant aléatoire (il n'a pas encore de numéro).
    const key =
      who.kind === 'first' || (who.kind === 'self' && who.me.id === 1)
        ? 'budgeto-owner'
        : who.kind === 'self'
          ? `budgeto-u${who.me.id}`
          : `budgeto-${randomBytes(9).toString('base64url')}`;
    const existing = (
      who.kind === 'self' ? db.prepare('SELECT id, transports FROM credential WHERE utilisateur_id = ?').all(who.me.id) : []
    ) as { id: string; transports: string | null }[];
    const options = await generateRegistrationOptions({
      rpName: 'Budgeto',
      rpID: config.rpId,
      userName: nom ? `budgeto · ${nom}` : 'budgeto',
      userDisplayName: nom ? `Budgeto · ${nom}` : 'Budgeto',
      userID: userHandle(key),
      attestationType: 'none',
      excludeCredentials: existing.map((c) => ({ id: c.id, transports: c.transports ? (JSON.parse(c.transports) as AuthenticatorTransport[]) : undefined })),
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    });
    storeChallenge(reply, options.challenge, config);
    return options;
  });

  app.post<{ Body: { response: any; nom?: string; invitation?: string; setupCode?: string; inscription?: string; prenom?: string; espace?: string; categories?: string } }>(
    '/api/auth/register/verify',
    async (req, reply) => {
    if (bloque(req, reply)) return;
    const who = registrant(req, req.body.invitation, req.body.setupCode, req.body.inscription);
    if (!who) return refusInscription(req, reply);
    const prenom = texte(req.body.prenom);
    if (who.kind === 'inscription' && !prenom) return reply.code(400).send({ error: 'Votre prénom est obligatoire (60 caractères au plus).' });
    const expectedChallenge = takeChallenge(req);
    if (!expectedChallenge) return reply.code(400).send({ error: 'Demande expirée, recommencez.' });
    let verification;
    try {
      verification = await verifyRegistrationResponse({
        response: req.body.response,
        expectedChallenge,
        expectedOrigin: config.origin,
        expectedRPID: config.rpId,
        requireUserVerification: true,
      });
    } catch (e) {
      return reply.code(400).send({ error: (e as Error).message });
    }
    if (!verification.verified || !verification.registrationInfo) return reply.code(400).send({ error: 'Passkey refusée.' });
    const { credential } = verification.registrationInfo;
    // Revérifié après l'attente WebAuthn : une invitation ne sert qu'une fois, la première passkey aussi.
    const now = registrant(req, req.body.invitation, req.body.setupCode, req.body.inscription);
    if (!now || now.kind !== who.kind) return reply.code(409).send({ error: 'Demande dépassée, recommencez.' });
    let nouvelEspace: number | null = null;
    const utilisateurId = db.transaction(() => {
      let id: number;
      if (who.kind === 'self') id = who.me.id;
      else if (who.kind === 'first') id = createUtilisateur(db, { premier: true });
      else if (who.kind === 'inscription') {
        id = Number(db.prepare('INSERT INTO utilisateur (nom) VALUES (?)').run(prenom).lastInsertRowid);
        nouvelEspace = creerEspace(db, id, texte(req.body.espace) ?? `Espace de ${prenom}`, prenom, jeuValide(req.body.categories));
        db.prepare('UPDATE utilisateur SET espace_id = ? WHERE id = ?').run(nouvelEspace, id);
        if (who.ins) db.prepare("UPDATE inscription SET used_at = datetime('now'), utilisateur_id = ? WHERE id = ?").run(id, who.ins.id);
      } else {
        id = Number(db.prepare('INSERT INTO utilisateur (nom, espace_id) VALUES (?, ?)').run(who.inv.nom, who.inv.espace_id).lastInsertRowid);
        utiliserInvitation(db, who.inv, id);
      }
      db.prepare('INSERT INTO credential (id, public_key, counter, transports, nom, utilisateur_id) VALUES (?, ?, ?, ?, ?, ?)').run(
        credential.id,
        Buffer.from(credential.publicKey),
        credential.counter,
        JSON.stringify(credential.transports ?? []),
        req.body.nom?.trim() || 'Passkey',
        id,
      );
      return id;
    })();
    const fresh = who.kind !== 'self';
    const recoveryCodes = fresh ? newRecoveryCodes(db, utilisateurId) : undefined;
    if (who.kind === 'inscription' && !who.ins) inscriptions.echec(ipClient(req));
    if (fresh) startSession(db, reply, config, utilisateurId, who.kind === 'invitation' ? who.inv.espace_id : nouvelEspace);
    return { ok: true, recoveryCodes };
    },
  );

  app.post('/api/auth/login/options', async (_req, reply) => {
    const options = await generateAuthenticationOptions({ rpID: config.rpId, userVerification: 'required' });
    storeChallenge(reply, options.challenge, config);
    return options;
  });

  app.post<{ Body: { response: any } }>('/api/auth/login/verify', async (req, reply) => {
    if (bloque(req, reply)) return;
    const expectedChallenge = takeChallenge(req);
    if (!expectedChallenge) return reply.code(400).send({ error: 'Demande expirée, recommencez.' });
    const cred = db.prepare('SELECT id, public_key, counter, transports, utilisateur_id FROM credential WHERE id = ?').get(req.body.response?.id) as
      | { id: string; public_key: Buffer; counter: number; transports: string | null; utilisateur_id: number | null }
      | undefined;
    if (!cred || cred.utilisateur_id == null) {
      echec(req);
      return reply.code(401).send({ error: 'Passkey inconnue.' });
    }
    try {
      const v = await verifyAuthenticationResponse({
        response: req.body.response,
        expectedChallenge,
        expectedOrigin: config.origin,
        expectedRPID: config.rpId,
        requireUserVerification: true,
        credential: {
          id: cred.id,
          publicKey: new Uint8Array(cred.public_key),
          counter: cred.counter,
          transports: cred.transports ? JSON.parse(cred.transports) : undefined,
        },
      });
      if (!v.verified) {
        echec(req);
        return reply.code(401).send({ error: 'Passkey refusée.' });
      }
      db.prepare('UPDATE credential SET counter = ? WHERE id = ?').run(v.authenticationInfo.newCounter, cred.id);
    } catch (e) {
      echec(req);
      return reply.code(401).send({ error: (e as Error).message });
    }
    startSession(db, reply, config, cred.utilisateur_id);
    return { ok: true };
  });

  app.post<{ Body: { code: string } }>('/api/auth/recovery', async (req, reply) => {
    if (bloque(req, reply)) return;
    const hash = sha256(normalizeCode(String(req.body?.code ?? '')));
    const row = db.prepare('SELECT id, utilisateur_id FROM recovery_code WHERE hash = ? AND used_at IS NULL').get(hash) as
      | { id: number; utilisateur_id: number | null }
      | undefined;
    if (!row) {
      echec(req);
      return reply.code(401).send({ error: 'Code de récupération invalide ou déjà utilisé.' });
    }
    db.prepare("UPDATE recovery_code SET used_at = datetime('now') WHERE id = ?").run(row.id);
    // Code sans utilisateur (installation antérieure au multi-utilisateur) : il revient au premier gestionnaire.
    const utilisateurId =
      row.utilisateur_id ??
      ((db.prepare('SELECT utilisateur_id FROM membre WHERE gestion = 1 ORDER BY espace_id, created_at LIMIT 1').pluck().get() as number | undefined) ??
        createUtilisateur(db, { premier: true }));
    startSession(db, reply, config, utilisateurId);
    return { ok: true };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    const sid = req.cookies[SESSION_COOKIE];
    if (sid) db.prepare('DELETE FROM session WHERE id = ?').run(sha256(sid));
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  });

  // Gestion de ses propres passkeys et codes (connecté).
  app.get('/api/auth/credentials', { preHandler: requireAuth(db) }, async (req) => ({
    credentials: db.prepare('SELECT id, nom, created_at FROM credential WHERE utilisateur_id = ? ORDER BY created_at').all(req.utilisateur!.id),
    recoveryCodesLeft: db.prepare('SELECT COUNT(*) FROM recovery_code WHERE used_at IS NULL AND utilisateur_id = ?').pluck().get(req.utilisateur!.id),
  }));
  app.delete<{ Params: { id: string } }>('/api/auth/credentials/:id', { preHandler: requireAuth(db) }, async (req, reply) => {
    const uid = req.utilisateur!.id;
    if ((db.prepare('SELECT COUNT(*) FROM credential WHERE utilisateur_id = ?').pluck().get(uid) as number) <= 1)
      return reply.code(400).send({ error: 'Impossible de supprimer votre dernière passkey.' });
    db.prepare('DELETE FROM credential WHERE id = ? AND utilisateur_id = ?').run(req.params.id, uid);
    return { ok: true };
  });
  app.post('/api/auth/recovery-codes', { preHandler: requireAuth(db) }, async (req) => ({ recoveryCodes: newRecoveryCodes(db, req.utilisateur!.id) }));
}

/**
 * Écritures permises en consultation : sa connexion (passkeys, codes, déconnexion), ses espaces (en créer un, passer
 * de l'un à l'autre, quitter celui-ci) et ses préférences dans l'espace (sa personne, sa vue).
 */
const ECRITURES_CONSULTATION = [/^\/api\/auth\//, /^\/api\/admin\//, /^\/api\/espaces(\?|$)/, /^\/api\/espaces\/\d+\/ouvrir(\?|$)/, /^\/api\/espaces\/courant\/moi(\?|$)/, /^\/api\/moi(\?|$)/];

/** Routes utilisables sans espace ouvert (utilisateur membre d'aucun espace) : les siennes et la création d'un espace. */
const SANS_ESPACE = [/^\/api\/auth\//, /^\/api\/admin\//, /^\/api\/espaces(\/|$|\?)/, /^\/api\/moi(\?|$)/];

/**
 * Exige une session ; l'utilisateur connecté est alors disponible dans `req.utilisateur`, et la requête travaille
 * dans l'espace ouvert (données de cet espace seulement, comptes selon leur visibilité pour sa personne).
 */
export function requireAuth(db: DB) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    const u = currentUser(db, req);
    if (!u) return reply.code(401).send({ error: 'Authentification requise.' });
    req.utilisateur = u;
    if (u.espace_id == null) {
      if (SANS_ESPACE.some((r) => r.test(req.url))) return;
      return reply.code(409).send({ error: 'Vous n’êtes membre d’aucun espace : créez le vôtre.', code: 'sans_espace' });
    }
    if (u.consultation) {
      const lecture = req.method === 'GET' || req.method === 'HEAD';
      if (!lecture && !ECRITURES_CONSULTATION.some((r) => r.test(req.url)))
        return reply.code(403).send({ error: 'Vous consultez cet espace : vous ne pouvez rien y modifier.', code: 'consultation' });
    }
    poserEspace(u.espace_id);
    poserAcces(db, u.personne_id);
  };
}
