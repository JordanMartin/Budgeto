import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { DB } from './db.js';
import type { Config } from './config.js';
import { avecSysteme } from './acces.js';
import { createInscription } from './auth.js';

/**
 * Administration de l'instance (utilisateur admin, le premier inscrit) : liens d'inscription à usage unique,
 * liste des espaces et suppression d'un espace avec toutes ses données. L'administrateur ne lit pas les données
 * des espaces dont il n'est pas membre : seulement leur nom, leurs membres et leur volume.
 */

export function registerAdminRoutes(app: FastifyInstance, db: DB, config: Config) {
  const requireAdmin = async (req: FastifyRequest, reply: FastifyReply) => {
    if (!req.utilisateur?.admin) return reply.code(403).send({ error: 'Réservé à l’administrateur de l’instance.' });
  };

  app.get('/api/admin/espaces', { preHandler: requireAdmin }, async () => ({
    inscriptionLibre: config.inscriptionLibre,
    espaces: db
      .prepare(
        `SELECT e.id, e.nom, e.created_at,
           (SELECT COUNT(*) FROM membre m WHERE m.espace_id = e.id) AS membres,
           (SELECT group_concat(u.nom, ', ') FROM membre m JOIN utilisateur u ON u.id = m.utilisateur_id WHERE m.espace_id = e.id AND m.role = 'edition') AS editeurs,
           (SELECT COUNT(*) FROM main."transaction" t WHERE t.espace_id = e.id) AS operations,
           (SELECT MAX(s.expires_at) FROM session s WHERE s.espace_id = e.id) AS derniere_session
         FROM espace e ORDER BY e.id`,
      )
      .all(),
  }));

  app.get('/api/admin/inscriptions', { preHandler: requireAdmin }, async () =>
    db
      .prepare(
        `SELECT i.id, i.note, i.expires_at, i.used_at, i.created_at, u.nom AS inscrit,
           CASE WHEN i.used_at IS NOT NULL THEN 'utilise' WHEN i.expires_at <= datetime('now') THEN 'expire' ELSE 'actif' END AS etat
         FROM inscription i LEFT JOIN utilisateur u ON u.id = i.utilisateur_id ORDER BY i.id DESC LIMIT 50`,
      )
      .all(),
  );

  app.post<{ Body: { note?: string } }>('/api/admin/inscriptions', { preHandler: requireAdmin }, async (req, reply) => {
    const note = typeof req.body?.note === 'string' ? req.body.note.trim() : '';
    if (note.length > 80) return reply.code(400).send({ error: 'Note trop longue (80 caractères au plus).' });
    const { token, expires_at, id } = createInscription(db, req.utilisateur!.id, note || null);
    return { id, lien: `${config.origin}/#/inscription/${token}`, expires_at };
  });

  app.delete<{ Params: { id: string } }>('/api/admin/inscriptions/:id', { preHandler: requireAdmin }, async (req) => {
    db.prepare('DELETE FROM inscription WHERE id = ? AND used_at IS NULL').run(Number(req.params.id));
    return { ok: true };
  });

  /** Supprime un espace et toutes ses données. Le nom de l'espace est redemandé en confirmation. */
  app.delete<{ Params: { id: string }; Body: { confirmation?: string } }>('/api/admin/espaces/:id', { preHandler: requireAdmin }, async (req, reply) => {
    const id = Number(req.params.id);
    const e = db.prepare('SELECT id, nom FROM espace WHERE id = ?').get(id) as { id: number; nom: string } | undefined;
    if (!e) return reply.code(404).send({ error: 'Espace inconnu.' });
    if ((req.body?.confirmation ?? '').trim() !== e.nom) return reply.code(400).send({ error: 'Saisissez le nom exact de l’espace pour confirmer.' });
    // Hors portée d'espace : la suppression en cascade traverse les données de cet espace.
    avecSysteme(() => db.prepare('DELETE FROM espace WHERE id = ?').run(id));
    return { ok: true };
  });
}
