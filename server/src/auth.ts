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
import { poserAcces } from './acces.js';
import { ipClient, Limiteur } from './limiteur.js';

/**
 * Authentification par passkey (WebAuthn) : plusieurs passkeys par utilisateur, plus des codes
 * de récupération à usage unique. Plusieurs utilisateurs par foyer, chacun rattaché à une personne :
 *  - la toute première passkey crée le premier utilisateur (gestionnaire du foyer), avec le code
 *    d'installation quand il y en a un (config.setupToken) ;
 *  - les membres suivants arrivent par une invitation (lien à usage unique) ;
 *  - un utilisateur connecté peut ajouter ses propres passkeys.
 */

const SESSION_COOKIE = 'bg_sid';
const CHALLENGE_COOKIE = 'bg_chal';
const SESSION_DAYS = 30;
const INVITATION_HOURS = 48;

export interface Utilisateur {
  id: number;
  personne_id: number | null;
  gestion: number;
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

/** Utilisateur de la session en cours, ou null. */
export function currentUser(db: DB, req: FastifyRequest): Utilisateur | null {
  const sid = req.cookies[SESSION_COOKIE];
  if (!sid) return null;
  return (
    (db
      .prepare(
        `SELECT u.id, u.personne_id, u.gestion, u.vue FROM session s JOIN utilisateur u ON u.id = s.utilisateur_id
         WHERE s.id = ? AND s.expires_at > datetime('now')`,
      )
      .get(sha256(sid)) as Utilisateur | undefined) ?? null
  );
}

export function isAuthenticated(db: DB, req: FastifyRequest): boolean {
  return currentUser(db, req) !== null;
}

/** Crée un utilisateur. Le premier du foyer est gestionnaire. */
function createUtilisateur(db: DB, personneId: number | null): number {
  const first = (db.prepare('SELECT COUNT(*) FROM utilisateur').pluck().get() as number) === 0;
  // Foyer d'une seule personne : le premier utilisateur la représente d'office.
  const seule = first && personneId == null ? ((db.prepare('SELECT MIN(id) FROM personne HAVING COUNT(*) = 1').pluck().get() as number | undefined) ?? null) : personneId;
  return Number(db.prepare('INSERT INTO utilisateur (personne_id, gestion) VALUES (?, ?)').run(seule, first ? 1 : 0).lastInsertRowid);
}

/** Invitation valide (non utilisée, non expirée) correspondant au jeton, ou null. */
function findInvitation(db: DB, token: unknown): { id: number; personne_id: number; nom: string; expires_at: string } | null {
  if (typeof token !== 'string' || !token) return null;
  return (
    (db
      .prepare(
        `SELECT i.id, i.personne_id, p.nom, i.expires_at FROM invitation i JOIN personne p ON p.id = i.personne_id
         WHERE i.token_hash = ? AND i.used_at IS NULL AND i.expires_at > datetime('now')
           AND NOT EXISTS (SELECT 1 FROM utilisateur u WHERE u.personne_id = i.personne_id)`,
      )
      .get(sha256(token)) as { id: number; personne_id: number; nom: string; expires_at: string } | undefined) ?? null
  );
}

/** Crée une invitation pour une personne du foyer : renvoie le jeton (montré une seule fois). */
export function createInvitation(db: DB, personneId: number, parId: number): { token: string; expires_at: string } {
  const token = randomBytes(24).toString('base64url');
  db.prepare('DELETE FROM main.invitation WHERE personne_id = ? AND used_at IS NULL').run(personneId);
  db.prepare(`INSERT INTO main.invitation (token_hash, personne_id, cree_par, expires_at) VALUES (?, ?, ?, datetime('now', '+${INVITATION_HOURS} hours'))`).run(
    sha256(token),
    personneId,
    parId,
  );
  const expires_at = db.prepare('SELECT expires_at FROM invitation WHERE token_hash = ?').pluck().get(sha256(token)) as string;
  return { token, expires_at };
}

function startSession(db: DB, reply: FastifyReply, config: Config, utilisateurId: number) {
  const sid = randomBytes(32).toString('base64url');
  db.prepare(`INSERT INTO session (id, expires_at, utilisateur_id) VALUES (?, datetime('now', '+${SESSION_DAYS} days'), ?)`).run(sha256(sid), utilisateurId);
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
  }));

  /**
   * Pour qui la passkey est créée : l'utilisateur connecté, l'invité (jeton d'invitation valide),
   * ou le tout premier utilisateur quand aucune passkey n'existe encore.
   */
  const registrant = (req: FastifyRequest, invitation: unknown, setupCode: unknown) => {
    const me = currentUser(db, req);
    if (me) return { kind: 'self' as const, me };
    const inv = findInvitation(db, invitation);
    if (inv) return { kind: 'invitation' as const, inv };
    if (!hasCredentials(db) && codeInstallationOk(setupCode)) return { kind: 'first' as const };
    return null;
  };
  /** Refus de création de passkey : compte comme un échec, avec un message adapté au premier lancement. */
  const refusInscription = (req: FastifyRequest, reply: FastifyReply) => {
    echec(req);
    const premier = !hasCredentials(db);
    return reply.code(401).send({ error: premier ? 'Code d’installation incorrect.' : 'Connexion requise pour ajouter une passkey.' });
  };
  const personneNom = (id: number | null) => (id == null ? null : ((db.prepare('SELECT nom FROM personne WHERE id = ?').pluck().get(id) as string | undefined) ?? null));

  app.get<{ Params: { token: string } }>('/api/auth/invitation/:token', async (req, reply) => {
    if (bloque(req, reply)) return;
    const inv = findInvitation(db, req.params.token);
    if (!inv) echec(req);
    if (!inv) return reply.code(404).send({ error: 'Invitation invalide, expirée ou déjà utilisée.' });
    return { personne: inv.nom, expires_at: inv.expires_at };
  });

  app.post<{ Body: { invitation?: string; setupCode?: string } | undefined }>('/api/auth/register/options', async (req, reply) => {
    if (bloque(req, reply)) return;
    const who = registrant(req, req.body?.invitation, req.body?.setupCode);
    if (!who) return refusInscription(req, reply);
    const personneId = who.kind === 'self' ? who.me.personne_id : who.kind === 'invitation' ? who.inv.personne_id : null;
    const nom = personneNom(personneId);
    // Le premier utilisateur garde l'identifiant historique (passkeys créées avant le multi-utilisateur).
    const key = who.kind === 'first' || (who.kind === 'self' && who.me.id === 1) ? 'budgeto-owner' : `budgeto-p${personneId ?? 'x'}`;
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

  app.post<{ Body: { response: any; nom?: string; invitation?: string; setupCode?: string } }>('/api/auth/register/verify', async (req, reply) => {
    if (bloque(req, reply)) return;
    const who = registrant(req, req.body.invitation, req.body.setupCode);
    if (!who) return refusInscription(req, reply);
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
    const now = registrant(req, req.body.invitation, req.body.setupCode);
    if (!now || now.kind !== who.kind) return reply.code(409).send({ error: 'Demande dépassée, recommencez.' });
    const utilisateurId = db.transaction(() => {
      const id = who.kind === 'self' ? who.me.id : createUtilisateur(db, who.kind === 'invitation' ? who.inv.personne_id : null);
      if (who.kind === 'invitation') db.prepare("UPDATE main.invitation SET used_at = datetime('now') WHERE id = ?").run(who.inv.id);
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
    if (fresh) startSession(db, reply, config, utilisateurId);
    return { ok: true, recoveryCodes };
  });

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
    // Code sans utilisateur (installation antérieure au multi-utilisateur) : il revient au gestionnaire.
    const utilisateurId =
      row.utilisateur_id ??
      ((db.prepare('SELECT id FROM utilisateur WHERE gestion = 1 ORDER BY id LIMIT 1').pluck().get() as number | undefined) ?? createUtilisateur(db, null));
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

/** Exige une session ; l'utilisateur connecté est alors disponible dans `req.utilisateur`. */
export function requireAuth(db: DB) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    const u = currentUser(db, req);
    if (!u) return reply.code(401).send({ error: 'Authentification requise.' });
    req.utilisateur = u;
    poserAcces(db, u.personne_id);
  };
}
