import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { DB } from './db.js';
import type { Config } from './config.js';
import { createInvitation } from './auth.js';
import { comptesDe } from './domain/stats.js';
import { etapeDemarrage } from './domain/demarrage.js';

/**
 * Membres du foyer : qui a une connexion, invitations, rôle « gestion » (inviter, retirer, donner ce rôle),
 * et les préférences de l'utilisateur connecté (sa personne, sa vue Moi / Foyer).
 */

export interface Membre {
  id: number;
  nom: string;
  utilisateur: { id: number; gestion: number; passkeys: number; derniere_connexion: string | null } | null;
  invitation: { id: number; expires_at: string } | null;
}

export function listMembres(db: DB): Membre[] {
  const personnes = db.prepare('SELECT id, nom FROM personne ORDER BY ordre, id').all() as { id: number; nom: string }[];
  const users = new Map(
    (
      db
        .prepare(
          `SELECT u.id, u.personne_id, u.gestion,
            (SELECT COUNT(*) FROM credential c WHERE c.utilisateur_id = u.id) AS passkeys,
            (SELECT MAX(datetime(s.expires_at, '-30 days')) FROM session s WHERE s.utilisateur_id = u.id) AS derniere_connexion
           FROM utilisateur u WHERE u.personne_id IS NOT NULL`,
        )
        .all() as { id: number; personne_id: number; gestion: number; passkeys: number; derniere_connexion: string | null }[]
    ).map((u) => [u.personne_id, u]),
  );
  const invitations = new Map(
    (
      db.prepare("SELECT id, personne_id, expires_at FROM invitation WHERE used_at IS NULL AND expires_at > datetime('now')").all() as {
        id: number;
        personne_id: number;
        expires_at: string;
      }[]
    ).map((i) => [i.personne_id, i]),
  );
  return personnes.map((p) => {
    const u = users.get(p.id);
    const i = invitations.get(p.id);
    return {
      ...p,
      utilisateur: u ? { id: u.id, gestion: u.gestion, passkeys: u.passkeys, derniere_connexion: u.derniere_connexion } : null,
      invitation: !u && i ? { id: i.id, expires_at: i.expires_at } : null,
    };
  });
}

export function registerMembresRoutes(app: FastifyInstance, db: DB, config: Config) {
  const requireGestion = async (req: FastifyRequest, reply: FastifyReply) => {
    if (!req.utilisateur?.gestion) return reply.code(403).send({ error: 'Réservé aux membres qui gèrent le foyer.' });
  };
  const gestionnaires = () => db.prepare('SELECT COUNT(*) FROM utilisateur WHERE gestion = 1').pluck().get() as number;

  // ---------------------------------------------------------------- Utilisateur connecté
  app.get('/api/moi', async (req) => {
    const u = req.utilisateur!;
    const nom = u.personne_id == null ? null : (db.prepare('SELECT nom FROM personne WHERE id = ?').pluck().get(u.personne_id) as string | null);
    // Utilisateurs sans personne (installation reprise) : ils choisissent parmi les personnes libres.
    const libres = u.personne_id == null
      ? db.prepare('SELECT id, nom FROM personne WHERE id NOT IN (SELECT personne_id FROM utilisateur WHERE personne_id IS NOT NULL) ORDER BY ordre, id').all()
      : [];
    // Comptes dont la personne est seule titulaire : le périmètre de la vue Moi (voir domain/perimetre.ts).
    const comptes = u.personne_id == null ? [] : comptesDe(db, u.personne_id).siens;
    // Parcours de premier lancement à montrer (null : fini ou passé).
    const demarrage = etapeDemarrage(db, u);
    return { id: u.id, personne_id: u.personne_id, personne: nom, gestion: u.gestion, vue: u.personne_id == null ? 'foyer' : u.vue, libres, comptes, demarrage };
  });

  app.patch<{ Body: { vue?: string; personne_id?: number } }>('/api/moi', async (req, reply) => {
    const u = req.utilisateur!;
    const b = req.body ?? {};
    if (b.vue !== undefined) {
      if (b.vue !== 'moi' && b.vue !== 'foyer') return reply.code(400).send({ error: 'Vue inconnue.' });
      if (b.vue === 'moi' && u.personne_id == null && b.personne_id == null) return reply.code(400).send({ error: 'Choisissez d’abord qui vous êtes dans le foyer.' });
    }
    if (b.personne_id !== undefined) {
      // Choix de sa personne : seulement tant qu'on n'en a pas (ensuite, un gestionnaire la modifie).
      if (u.personne_id != null && u.personne_id !== b.personne_id) return reply.code(400).send({ error: 'Votre personne est déjà choisie.' });
      const libre = db
        .prepare('SELECT 1 FROM personne WHERE id = ? AND id NOT IN (SELECT personne_id FROM utilisateur WHERE personne_id IS NOT NULL AND id <> ?)')
        .get(b.personne_id, u.id);
      if (!libre) return reply.code(400).send({ error: 'Cette personne a déjà sa connexion.' });
      db.prepare('UPDATE utilisateur SET personne_id = ? WHERE id = ?').run(b.personne_id, u.id);
    }
    if (b.vue !== undefined) db.prepare('UPDATE utilisateur SET vue = ? WHERE id = ?').run(b.vue, u.id);
    return { ok: true };
  });

  // ---------------------------------------------------------------- Organisation du foyer
  /** « commun » : tout en commun ; « separe » : chacun ses comptes (un nouveau compte ne partage que ses totaux). */
  app.put<{ Body: { organisation?: string } }>('/api/foyer/organisation', { preHandler: requireGestion }, async (req, reply) => {
    const o = req.body?.organisation;
    if (o !== 'commun' && o !== 'separe') return reply.code(400).send({ error: 'Organisation inconnue.' });
    db.prepare("INSERT INTO setting (key, value) VALUES ('organisation_foyer', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(o);
    return { ok: true };
  });

  // ---------------------------------------------------------------- Membres
  app.get('/api/foyer/membres', async (req) => ({ moi: req.utilisateur!.id, gestion: req.utilisateur!.gestion, membres: listMembres(db) }));

  app.post<{ Body: { personne_id?: number } }>('/api/foyer/invitations', { preHandler: requireGestion }, async (req, reply) => {
    const pid = Number(req.body?.personne_id);
    if (!db.prepare('SELECT 1 FROM personne WHERE id = ?').get(pid)) return reply.code(400).send({ error: 'Personne inconnue.' });
    if (db.prepare('SELECT 1 FROM utilisateur WHERE personne_id = ?').get(pid)) return reply.code(400).send({ error: 'Cette personne a déjà sa connexion.' });
    const { token, expires_at } = createInvitation(db, pid, req.utilisateur!.id);
    return { lien: `${config.origin}/#/invitation/${token}`, expires_at };
  });

  app.delete<{ Params: { id: string } }>('/api/foyer/invitations/:id', { preHandler: requireGestion }, async (req) => {
    db.prepare('DELETE FROM invitation WHERE id = ? AND used_at IS NULL').run(Number(req.params.id));
    return { ok: true };
  });

  app.patch<{ Params: { id: string }; Body: { gestion?: boolean } }>('/api/foyer/membres/:id', { preHandler: requireGestion }, async (req, reply) => {
    const id = Number(req.params.id);
    if (!db.prepare('SELECT 1 FROM utilisateur WHERE id = ?').get(id)) return reply.code(404).send({ error: 'Membre inconnu.' });
    const g = req.body?.gestion ? 1 : 0;
    const cur = db.prepare('SELECT gestion FROM utilisateur WHERE id = ?').pluck().get(id) as number;
    if (cur === 1 && g === 0 && gestionnaires() <= 1) return reply.code(400).send({ error: 'Il faut au moins un membre qui gère le foyer.' });
    db.prepare('UPDATE utilisateur SET gestion = ? WHERE id = ?').run(g, id);
    return { ok: true };
  });

  /** Retire la connexion d'un membre (ses passkeys, sessions et codes) ; la personne et ses opérations restent. */
  app.delete<{ Params: { id: string } }>('/api/foyer/membres/:id', { preHandler: requireGestion }, async (req, reply) => {
    const id = Number(req.params.id);
    if (id === req.utilisateur!.id) return reply.code(400).send({ error: 'Vous ne pouvez pas retirer votre propre connexion.' });
    const u = db.prepare('SELECT gestion FROM utilisateur WHERE id = ?').get(id) as { gestion: number } | undefined;
    if (!u) return reply.code(404).send({ error: 'Membre inconnu.' });
    db.transaction(() => {
      db.prepare('DELETE FROM credential WHERE utilisateur_id = ?').run(id);
      db.prepare('DELETE FROM session WHERE utilisateur_id = ?').run(id);
      db.prepare('DELETE FROM recovery_code WHERE utilisateur_id = ?').run(id);
      db.prepare('DELETE FROM utilisateur WHERE id = ?').run(id);
    })();
    return { ok: true };
  });
}
