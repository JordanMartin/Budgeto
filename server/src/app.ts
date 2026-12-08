import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { DB } from './db.js';
import type { Config } from './config.js';
import { registerAuthRoutes, requireAuth } from './auth.js';
import { registerApiRoutes } from './routes.js';
import { registerMembresRoutes } from './membres.js';
import { avecPortee } from './acces.js';
import { registerSourcesRoutes } from './sources.js';
import { registerDemarrageRoutes } from './demarrage.js';
import { registerEspacesRoutes } from './espaces.js';
import { registerAdminRoutes } from './admin.js';
import type { Fetcher } from './domain/enablebanking.js';

/** Adresse sans les jetons qu'elle peut contenir (invitation). */
export const masquerJetons = (url: string) => url.replace(/(\/api\/auth\/invitation\/)[^/?#]+/, '$1***');

/** `ebFetcher` : faux serveur Enable Banking des tests ; `surRoute` : reçoit chaque route déclarée (tests). */
export async function buildApp(
  db: DB,
  config: Config,
  { ebFetcher, surRoute }: { ebFetcher?: Fetcher; surRoute?: (route: { method: string | string[]; url: string }) => void } = {},
): Promise<FastifyInstance> {
  const app = Fastify({
    logger:
      process.env.NODE_ENV !== 'test' && {
        // Le jeton d'une invitation est dans l'adresse : il ne doit pas finir dans les logs.
        serializers: {
          req: (req: FastifyRequest) => ({ method: req.method, url: masquerJetons(req.url), remoteAddress: req.ip }),
        },
      },
    bodyLimit: 50 * 1024 * 1024,
  });
  await app.register(cookie);
  if (surRoute) app.addHook('onRoute', (r) => surRoute({ method: r.method, url: r.url }));

  // Chaque requête a sa portée : son espace et les niveaux d'accès aux comptes de l'utilisateur connecté, posés à
  // l'authentification (voir acces.ts). Sans espace posé, toute lecture ou écriture de données échoue.
  app.addHook('onRequest', (_req, _reply, done) => avecPortee(done));
  app.get('/api/health', async () => ({ ok: true }));
  registerAuthRoutes(app, db, config);

  // Toutes les autres routes de l'API exigent une session.
  await app.register(async (api) => {
    api.addHook('preHandler', requireAuth(db));
    registerApiRoutes(api, db);
    registerMembresRoutes(api, db, config);
    registerSourcesRoutes(api, db, config, ebFetcher);
    registerDemarrageRoutes(api, db);
    registerEspacesRoutes(api, db);
    registerAdminRoutes(api, db, config);
  });

  if (config.webDist && existsSync(config.webDist)) {
    await app.register(fastifyStatic, { root: resolve(config.webDist), wildcard: false });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/')) return reply.code(404).send({ error: 'Route inconnue.' });
      return reply.sendFile('index.html');
    });
  }
  return app;
}
