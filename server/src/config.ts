import { randomBytes } from 'node:crypto';

export interface Config {
  port: number;
  host: string;
  dbFile: string;
  /** Origine exacte vue par le navigateur (WebAuthn la vérifie), ex. http://localhost:5173. */
  origin: string;
  /** Domaine de la passkey (RP ID), ex. localhost ou budgeto.example.fr. */
  rpId: string;
  webDist: string | null;
  /**
   * Code exigé pour créer la toute première passkey (le premier compte devient administrateur de l'instance).
   * null : pas de code (essai sur localhost). Sur un vrai domaine sans SETUP_TOKEN, un code est tiré au
   * démarrage et écrit dans les logs de l'API.
   */
  setupToken: string | null;
  /** Inscription sans lien (INSCRIPTION_LIBRE=1) : chacun peut créer son compte et son espace. Sinon, sur lien de l'administrateur. */
  inscriptionLibre: boolean;
}

const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]']);

export function loadConfig(env = process.env): Config {
  const origin = env.ORIGIN || 'http://localhost:5173';
  const setupToken = env.SETUP_TOKEN?.trim() || (LOCAL.has(new URL(origin).hostname) ? null : randomBytes(9).toString('base64url'));
  return {
    port: Number(env.PORT ?? 3000),
    host: env.HOST ?? '127.0.0.1',
    dbFile: env.DB_FILE ?? 'data/budgeto.db',
    origin,
    rpId: env.RP_ID || new URL(origin).hostname,
    webDist: env.WEB_DIST ?? null,
    setupToken,
    inscriptionLibre: /^(1|true|oui|yes)$/i.test(env.INSCRIPTION_LIBRE ?? ''),
  };
}
