export interface Config {
  port: number;
  host: string;
  dbFile: string;
  /** Origine exacte vue par le navigateur (WebAuthn la vérifie), ex. http://localhost:5173. */
  origin: string;
  /** Domaine de la passkey (RP ID), ex. localhost ou budgeto.example.fr. */
  rpId: string;
  webDist: string | null;
}

export function loadConfig(env = process.env): Config {
  const origin = env.ORIGIN ?? 'http://localhost:5173';
  return {
    port: Number(env.PORT ?? 3000),
    host: env.HOST ?? '127.0.0.1',
    dbFile: env.DB_FILE ?? 'data/budgeto.db',
    origin,
    rpId: env.RP_ID ?? new URL(origin).hostname,
    webDist: env.WEB_DIST ?? null,
  };
}
