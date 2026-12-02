import { createHash, randomBytes } from 'node:crypto';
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

/**
 * Authentification par passkey (WebAuthn) : plusieurs passkeys enregistrables, plus des codes
 * de récupération à usage unique. Mono-utilisateur : la première passkey ne peut être
 * enregistrée que tant qu'aucune n'existe ; les suivantes nécessitent d'être connecté.
 */

const SESSION_COOKIE = 'bg_sid';
const CHALLENGE_COOKIE = 'bg_chal';
const SESSION_DAYS = 30;
const USER_ID = new TextEncoder().encode('budgeto-owner');

const challenges = new Map<string, { challenge: string; expires: number }>();

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const normalizeCode = (c: string) => c.replace(/[\s-]/g, '').toLowerCase();

function newRecoveryCodes(db: DB): string[] {
  const codes = Array.from({ length: 10 }, () => {
    const raw = randomBytes(6).toString('hex'); // 12 caractères hexadécimaux
    return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8)}`;
  });
  db.transaction(() => {
    db.prepare('DELETE FROM recovery_code').run();
    const ins = db.prepare('INSERT INTO recovery_code (hash) VALUES (?)');
    for (const c of codes) ins.run(sha256(normalizeCode(c)));
  })();
  return codes;
}

function hasCredentials(db: DB): boolean {
  return (db.prepare('SELECT COUNT(*) FROM credential').pluck().get() as number) > 0;
}

export function isAuthenticated(db: DB, req: FastifyRequest): boolean {
  const sid = req.cookies[SESSION_COOKIE];
  if (!sid) return false;
  const row = db.prepare("SELECT 1 FROM session WHERE id = ? AND expires_at > datetime('now')").get(sha256(sid));
  return !!row;
}

function startSession(db: DB, reply: FastifyReply, config: Config) {
  const sid = randomBytes(32).toString('base64url');
  db.prepare(`INSERT INTO session (id, expires_at) VALUES (?, datetime('now', '+${SESSION_DAYS} days'))`).run(sha256(sid));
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
  app.get('/api/auth/status', async (req) => ({
    authenticated: isAuthenticated(db, req),
    setupRequired: !hasCredentials(db),
  }));

  app.post('/api/auth/register/options', async (req, reply) => {
    if (hasCredentials(db) && !isAuthenticated(db, req)) return reply.code(401).send({ error: 'Connexion requise pour ajouter une passkey.' });
    const existing = db.prepare('SELECT id, transports FROM credential').all() as { id: string; transports: string | null }[];
    const options = await generateRegistrationOptions({
      rpName: 'Budgeto',
      rpID: config.rpId,
      userName: 'budgeto',
      userDisplayName: 'Budgeto',
      userID: USER_ID,
      attestationType: 'none',
      excludeCredentials: existing.map((c) => ({ id: c.id, transports: c.transports ? (JSON.parse(c.transports) as AuthenticatorTransport[]) : undefined })),
      authenticatorSelection: { residentKey: 'required', userVerification: 'preferred' },
    });
    storeChallenge(reply, options.challenge, config);
    return options;
  });

  app.post<{ Body: { response: any; nom?: string } }>('/api/auth/register/verify', async (req, reply) => {
    const first = !hasCredentials(db);
    if (!first && !isAuthenticated(db, req)) return reply.code(401).send({ error: 'Connexion requise pour ajouter une passkey.' });
    const expectedChallenge = takeChallenge(req);
    if (!expectedChallenge) return reply.code(400).send({ error: 'Demande expirée, recommencez.' });
    let verification;
    try {
      verification = await verifyRegistrationResponse({
        response: req.body.response,
        expectedChallenge,
        expectedOrigin: config.origin,
        expectedRPID: config.rpId,
        requireUserVerification: false,
      });
    } catch (e) {
      return reply.code(400).send({ error: (e as Error).message });
    }
    if (!verification.verified || !verification.registrationInfo) return reply.code(400).send({ error: 'Passkey refusée.' });
    const { credential } = verification.registrationInfo;
    db.prepare('INSERT INTO credential (id, public_key, counter, transports, nom) VALUES (?, ?, ?, ?, ?)').run(
      credential.id,
      Buffer.from(credential.publicKey),
      credential.counter,
      JSON.stringify(credential.transports ?? []),
      req.body.nom?.trim() || 'Passkey',
    );
    const recoveryCodes = first ? newRecoveryCodes(db) : undefined;
    if (first) startSession(db, reply, config);
    return { ok: true, recoveryCodes };
  });

  app.post('/api/auth/login/options', async (_req, reply) => {
    const options = await generateAuthenticationOptions({ rpID: config.rpId, userVerification: 'preferred' });
    storeChallenge(reply, options.challenge, config);
    return options;
  });

  app.post<{ Body: { response: any } }>('/api/auth/login/verify', async (req, reply) => {
    const expectedChallenge = takeChallenge(req);
    if (!expectedChallenge) return reply.code(400).send({ error: 'Demande expirée, recommencez.' });
    const cred = db.prepare('SELECT id, public_key, counter, transports FROM credential WHERE id = ?').get(req.body.response?.id) as
      | { id: string; public_key: Buffer; counter: number; transports: string | null }
      | undefined;
    if (!cred) return reply.code(401).send({ error: 'Passkey inconnue.' });
    try {
      const v = await verifyAuthenticationResponse({
        response: req.body.response,
        expectedChallenge,
        expectedOrigin: config.origin,
        expectedRPID: config.rpId,
        requireUserVerification: false,
        credential: {
          id: cred.id,
          publicKey: new Uint8Array(cred.public_key),
          counter: cred.counter,
          transports: cred.transports ? JSON.parse(cred.transports) : undefined,
        },
      });
      if (!v.verified) return reply.code(401).send({ error: 'Passkey refusée.' });
      db.prepare('UPDATE credential SET counter = ? WHERE id = ?').run(v.authenticationInfo.newCounter, cred.id);
    } catch (e) {
      return reply.code(401).send({ error: (e as Error).message });
    }
    startSession(db, reply, config);
    return { ok: true };
  });

  app.post<{ Body: { code: string } }>('/api/auth/recovery', async (req, reply) => {
    const hash = sha256(normalizeCode(String(req.body?.code ?? '')));
    const res = db.prepare("UPDATE recovery_code SET used_at = datetime('now') WHERE hash = ? AND used_at IS NULL").run(hash);
    if (res.changes !== 1) return reply.code(401).send({ error: 'Code de récupération invalide ou déjà utilisé.' });
    startSession(db, reply, config);
    return { ok: true };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    const sid = req.cookies[SESSION_COOKIE];
    if (sid) db.prepare('DELETE FROM session WHERE id = ?').run(sha256(sid));
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  });

  // Gestion des passkeys et codes (connecté).
  app.get('/api/auth/credentials', { preHandler: requireAuth(db) }, async () => ({
    credentials: db.prepare('SELECT id, nom, created_at FROM credential ORDER BY created_at').all(),
    recoveryCodesLeft: db.prepare('SELECT COUNT(*) FROM recovery_code WHERE used_at IS NULL').pluck().get(),
  }));
  app.delete<{ Params: { id: string } }>('/api/auth/credentials/:id', { preHandler: requireAuth(db) }, async (req, reply) => {
    if ((db.prepare('SELECT COUNT(*) FROM credential').pluck().get() as number) <= 1)
      return reply.code(400).send({ error: 'Impossible de supprimer la dernière passkey.' });
    db.prepare('DELETE FROM credential WHERE id = ?').run(req.params.id);
    return { ok: true };
  });
  app.post('/api/auth/recovery-codes', { preHandler: requireAuth(db) }, async () => ({ recoveryCodes: newRecoveryCodes(db) }));
}

export function requireAuth(db: DB) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    if (!isAuthenticated(db, req)) return reply.code(401).send({ error: 'Authentification requise.' });
  };
}
