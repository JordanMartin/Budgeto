import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { DB } from './db.js';
import type { Config } from './config.js';
import { createInvitation } from './auth.js';
import { comptesDe } from './domain/stats.js';
import { etapeDemarrage } from './domain/demarrage.js';

/**
 * Membres de l'espace ouvert : qui y a accès avec sa connexion, invitations, rôle « gestion » (inviter, retirer,
 * donner ce rôle), et les préférences de l'utilisateur connecté dans cet espace (sa personne, sa vue Moi / Foyer).
 * Tout ce qui suit vaut pour l'espace de la requête (espace()).
 */

export interface Membre {
  id: number;
  nom: string;
  utilisateur: { id: number; gestion: number; consultation: number; passkeys: number; derniere_connexion: string | null } | null;
  invitation: { id: number; expires_at: string; consultation: number } | null;
}

export function listMembres(db: DB): Membre[] {
  const personnes = db.prepare('SELECT id, nom FROM personne ORDER BY ordre, id').all() as { id: number; nom: string }[];
  const users = new Map(
    (
      db
        .prepare(
          `SELECT m.utilisateur_id AS id, m.personne_id, m.gestion, m.consultation,
            (SELECT COUNT(*) FROM credential c WHERE c.utilisateur_id = m.utilisateur_id) AS passkeys,
            (SELECT MAX(datetime(s.expires_at, '-30 days')) FROM session s WHERE s.utilisateur_id = m.utilisateur_id) AS derniere_connexion
           FROM membre m WHERE m.espace_id = espace() AND m.personne_id IS NOT NULL`,
        )
        .all() as { id: number; personne_id: number; gestion: number; consultation: number; passkeys: number; derniere_connexion: string | null }[]
    ).map((u) => [u.personne_id, u]),
  );
  const invitations = new Map(
    (
      db.prepare("SELECT id, personne_id, expires_at, consultation FROM invitation WHERE used_at IS NULL AND expires_at > datetime('now')").all() as {
        id: number;
        personne_id: number;
        expires_at: string;
        consultation: number;
      }[]
    ).map((i) => [i.personne_id, i]),
  );
  return personnes.map((p) => {
    const u = users.get(p.id);
    const i = invitations.get(p.id);
    return {
      ...p,
      utilisateur: u ? { id: u.id, gestion: u.gestion, consultation: u.consultation, passkeys: u.passkeys, derniere_connexion: u.derniere_connexion } : null,
      invitation: !u && i ? { id: i.id, expires_at: i.expires_at, consultation: i.consultation } : null,
    };
  });
}

const ROLES = ['gestion', 'membre', 'consultation'] as const;
type Role = (typeof ROLES)[number];

export function registerMembresRoutes(app: FastifyInstance, db: DB, config: Config) {
  const requireGestion = async (req: FastifyRequest, reply: FastifyReply) => {
    if (!req.utilisateur?.gestion) return reply.code(403).send({ error: 'Réservé aux membres qui gèrent l’espace.' });
  };
  const gestionnaires = () => db.prepare('SELECT COUNT(*) FROM membre WHERE espace_id = espace() AND gestion = 1').pluck().get() as number;
  /** Appartenance d'un utilisateur à l'espace courant. */
  const membre = (id: number) => db.prepare('SELECT gestion FROM membre WHERE espace_id = espace() AND utilisateur_id = ?').get(id) as { gestion: number } | undefined;

  // ---------------------------------------------------------------- Utilisateur connecté
  app.get('/api/moi', async (req) => {
    const u = req.utilisateur!;
    const nom = u.personne_id == null ? null : (db.prepare('SELECT nom FROM personne WHERE id = ?').pluck().get(u.personne_id) as string | null);
    // Utilisateurs sans personne (installation reprise) : ils choisissent parmi les personnes libres.
    const libres = u.personne_id == null
      ? db
          .prepare('SELECT id, nom FROM personne WHERE id NOT IN (SELECT personne_id FROM membre WHERE espace_id = espace() AND personne_id IS NOT NULL) ORDER BY ordre, id')
          .all()
      : [];
    // Comptes dont la personne est seule titulaire : le périmètre de la vue Moi (voir domain/perimetre.ts).
    const comptes = u.personne_id == null ? [] : comptesDe(db, u.personne_id).siens;
    const espace = u.espace_id == null ? null : (db.prepare('SELECT id, nom FROM espace WHERE id = ?').get(u.espace_id) as { id: number; nom: string });
    // Parcours de premier lancement à montrer (null : fini, passé ou consultation).
    const demarrage = etapeDemarrage(db, u);
    return { id: u.id, admin: u.admin, espace, personne_id: u.personne_id, personne: nom, gestion: u.gestion, consultation: u.consultation, vue: u.personne_id == null ? 'foyer' : u.vue, libres, comptes, demarrage };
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
        .prepare(
          'SELECT 1 FROM personne WHERE id = ? AND id NOT IN (SELECT personne_id FROM membre WHERE espace_id = espace() AND personne_id IS NOT NULL AND utilisateur_id <> ?)',
        )
        .get(b.personne_id, u.id);
      if (!libre) return reply.code(400).send({ error: 'Cette personne a déjà sa connexion.' });
      db.prepare('UPDATE membre SET personne_id = ? WHERE espace_id = espace() AND utilisateur_id = ?').run(b.personne_id, u.id);
    }
    if (b.vue !== undefined) db.prepare('UPDATE membre SET vue = ? WHERE espace_id = espace() AND utilisateur_id = ?').run(b.vue, u.id);
    return { ok: true };
  });

  // ---------------------------------------------------------------- Organisation du foyer
  /** « commun » : tout en commun ; « separe » : chacun ses comptes (un nouveau compte ne partage que ses totaux). */
  app.put<{ Body: { organisation?: string } }>('/api/foyer/organisation', { preHandler: requireGestion }, async (req, reply) => {
    const o = req.body?.organisation;
    if (o !== 'commun' && o !== 'separe') return reply.code(400).send({ error: 'Organisation inconnue.' });
    db.prepare("INSERT INTO main.setting (key, value) VALUES ('organisation_foyer', ?) ON CONFLICT (espace_id, key) DO UPDATE SET value = excluded.value").run(o);
    return { ok: true };
  });

  // ---------------------------------------------------------------- Membres
  app.get('/api/foyer/membres', async (req) => ({ moi: req.utilisateur!.id, gestion: req.utilisateur!.gestion, membres: listMembres(db) }));

  /** Invitation d'une personne ; par défaut en consultation (elle voit ce qui est partagé, sans rien modifier). */
  app.post<{ Body: { personne_id?: number; role?: string } }>('/api/foyer/invitations', { preHandler: requireGestion }, async (req, reply) => {
    const pid = Number(req.body?.personne_id);
    if (!db.prepare('SELECT 1 FROM personne WHERE id = ?').get(pid)) return reply.code(400).send({ error: 'Personne inconnue.' });
    if (db.prepare('SELECT 1 FROM membre WHERE espace_id = espace() AND personne_id = ?').get(pid))
      return reply.code(400).send({ error: 'Cette personne a déjà sa connexion.' });
    const role = req.body?.role ?? 'consultation';
    if (role !== 'consultation' && role !== 'membre') return reply.code(400).send({ error: 'Rôle inconnu.' });
    const { token, expires_at } = createInvitation(db, pid, req.utilisateur!.id, role === 'consultation');
    return { lien: `${config.origin}/#/invitation/${token}`, expires_at };
  });

  app.delete<{ Params: { id: string } }>('/api/foyer/invitations/:id', { preHandler: requireGestion }, async (req) => {
    db.prepare('DELETE FROM main.invitation WHERE id = ? AND used_at IS NULL').run(Number(req.params.id));
    return { ok: true };
  });

  /** Rôle d'un membre : gestion (règle l'espace, invite), membre (modifie ce qu'il voit), consultation (lecture seule). */
  app.patch<{ Params: { id: string }; Body: { gestion?: boolean; role?: string } }>('/api/foyer/membres/:id', { preHandler: requireGestion }, async (req, reply) => {
    const id = Number(req.params.id);
    const m = membre(id);
    if (!m) return reply.code(404).send({ error: 'Membre inconnu.' });
    const role = req.body?.role ?? (req.body?.gestion ? 'gestion' : 'membre');
    if (!ROLES.includes(role as Role)) return reply.code(400).send({ error: 'Rôle inconnu.' });
    const g = role === 'gestion' ? 1 : 0;
    if (m.gestion === 1 && g === 0 && gestionnaires() <= 1) return reply.code(400).send({ error: 'Il faut au moins un membre qui gère l’espace.' });
    db.prepare('UPDATE membre SET gestion = ?, consultation = ? WHERE espace_id = espace() AND utilisateur_id = ?').run(g, role === 'consultation' ? 1 : 0, id);
    return { ok: true };
  });

  /**
   * Retire un membre de l'espace : il n'y a plus accès (ses sessions ouvertes sur l'espace le quittent aussitôt).
   * Sa connexion reste, pour ses autres espaces ; la personne et ses opérations restent dans celui-ci.
   */
  app.delete<{ Params: { id: string } }>('/api/foyer/membres/:id', { preHandler: requireGestion }, async (req, reply) => {
    const id = Number(req.params.id);
    if (id === req.utilisateur!.id) return reply.code(400).send({ error: 'Vous ne pouvez pas retirer votre propre accès.' });
    if (!membre(id)) return reply.code(404).send({ error: 'Membre inconnu.' });
    const e = req.utilisateur!.espace_id;
    db.transaction(() => {
      db.prepare('DELETE FROM membre WHERE espace_id = ? AND utilisateur_id = ?').run(e, id);
      db.prepare('UPDATE session SET espace_id = NULL WHERE utilisateur_id = ? AND espace_id = ?').run(id, e);
      db.prepare('UPDATE utilisateur SET espace_id = NULL WHERE id = ? AND espace_id = ?').run(id, e);
    })();
    return { ok: true };
  });
}
