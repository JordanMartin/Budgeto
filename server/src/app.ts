import Fastify, { type FastifyInstance } from 'fastify';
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
import type { Fetcher } from './domain/enablebanking.js';

/** `ebFetcher` : faux serveur Enable Banking des tests. */
export async function buildApp(db: DB, config: Config, { ebFetcher }: { ebFetcher?: Fetcher } = {}): Promise<FastifyInstance> {
  const app = Fastify({ logger: process.env.NODE_ENV !== 'test', bodyLimit: 50 * 1024 * 1024 });
  await app.register(cookie);

  app.get('/api/health', async () => ({ ok: true }));
  registerAuthRoutes(app, db, config);

  // Toutes les autres routes de l'API exigent une session.
  await app.register(async (api) => {
    // Chaque requête a sa portée : les niveaux d'accès aux comptes de l'utilisateur connecté (voir acces.ts).
    api.addHook('onRequest', (_req, _reply, done) => avecPortee(done));
    api.addHook('preHandler', requireAuth(db));
    registerApiRoutes(api, db);
    registerMembresRoutes(api, db, config);
    registerSourcesRoutes(api, db, config, ebFetcher);
    registerDemarrageRoutes(api, db);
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
