import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { DB } from './db.js';
import type { Config } from './config.js';
import { avecEspace, avecSysteme } from './acces.js';
import { ajouterMembre, createInvitation, ouvrirEspace, roleValide } from './auth.js';
import { installerCategoriesParDefaut, jeuValide, type JeuCategories } from './domain/categories-defaut.js';
import { TABLES_ESPACE } from './schema-espaces.js';
import { REGLAGES_SECRETS } from './secrets.js';

/**
 * Espaces et membres. Un espace a ses comptes, ses opérations, ses catégories et ses règles. Un utilisateur peut
 * être membre de plusieurs espaces et passe de l'un à l'autre ; tout ce qu'il lit et écrit est limité à l'espace
 * ouvert (voir acces.ts). Deux rôles : « édition » (tout faire, y compris inviter et supprimer l'espace) et
 * « consultation » (lecture seule, appliquée par requireAuth).
 */

export interface EspaceResume {
  id: number;
  nom: string;
  role: string;
  membres: number;
  courant: boolean;
}

const NOM_MAX = 60;

/** Espaces dont l'utilisateur est membre, le plus ancien d'abord. */
export function espacesDe(db: DB, utilisateurId: number, courant: number | null): EspaceResume[] {
  const rows = db
    .prepare(
      `SELECT e.id, e.nom, m.role, (SELECT COUNT(*) FROM membre x WHERE x.espace_id = e.id) AS membres
       FROM membre m JOIN espace e ON e.id = m.espace_id WHERE m.utilisateur_id = ? ORDER BY m.rowid`,
    )
    .all(utilisateurId) as Omit<EspaceResume, 'courant'>[];
  return rows.map((r) => ({ ...r, courant: r.id === courant }));
}

/** Crée un espace dont l'utilisateur est membre en édition, avec le jeu de catégories choisi (personnel ou pro). */
export function creerEspace(db: DB, utilisateurId: number, nom: string, jeu: JeuCategories = 'personnel'): number {
  return db.transaction(() => {
    const id = Number(db.prepare('INSERT INTO espace (nom, jeu, cree_par) VALUES (?, ?, ?)').run(nom, jeu, utilisateurId).lastInsertRowid);
    ajouterMembre(db, id, utilisateurId, 'edition');
    avecEspace(id, () => installerCategoriesParDefaut(db, jeu));
    return id;
  })();
}

const nomValide = (v: unknown) => {
  const nom = typeof v === 'string' ? v.trim() : '';
  return nom && nom.length <= NOM_MAX ? nom : null;
};

export function registerEspacesRoutes(app: FastifyInstance, db: DB, config: Config) {
  const requireEdition = async (req: FastifyRequest, reply: FastifyReply) => {
    if (req.utilisateur?.role !== 'edition') return reply.code(403).send({ error: 'Vous consultez cet espace : vous ne pouvez rien y modifier.', code: 'consultation' });
  };
  const autresEditeurs = (espaceId: number, utilisateurId: number) =>
    db.prepare("SELECT COUNT(*) FROM membre WHERE espace_id = ? AND role = 'edition' AND utilisateur_id <> ?").pluck().get(espaceId, utilisateurId) as number;

  /** L'utilisateur connecté et l'espace ouvert. */
  app.get('/api/moi', async (req) => {
    const u = req.utilisateur!;
    const nom = db.prepare('SELECT nom FROM utilisateur WHERE id = ?').pluck().get(u.id) as string | null;
    if (u.espace_id == null) return { id: u.id, nom, admin: u.admin, espace: null, role: u.role, premierLancement: false };
    const espace = db.prepare('SELECT id, nom, jeu FROM espace WHERE id = ?').get(u.espace_id) as { id: number; nom: string; jeu: string };
    // Premier lancement : espace sans aucun compte, tant que l'assistant n'a pas été passé.
    const premierLancement =
      u.role === 'edition' && !db.prepare('SELECT 1 FROM compte LIMIT 1').get() && !db.prepare("SELECT 1 FROM setting WHERE key = 'premier_lancement_passe'").get();
    return { id: u.id, nom, admin: u.admin, espace, role: u.role, premierLancement };
  });

  /** Ses préférences : son prénom, le démarrage rapide masqué dans l'espace ouvert. */
  app.patch<{ Body: { nom?: string; demarrage_masque?: boolean } }>('/api/moi', async (req, reply) => {
    const u = req.utilisateur!;
    if (req.body?.nom !== undefined) {
      const nom = nomValide(req.body.nom);
      if (!nom) return reply.code(400).send({ error: `Indiquez votre prénom (${NOM_MAX} caractères au plus).` });
      db.prepare('UPDATE utilisateur SET nom = ? WHERE id = ?').run(nom, u.id);
    }
    if (req.body?.demarrage_masque !== undefined && u.espace_id != null)
      db.prepare('UPDATE membre SET demarrage_masque = ? WHERE espace_id = ? AND utilisateur_id = ?').run(req.body.demarrage_masque ? 1 : 0, u.espace_id, u.id);
    return { ok: true };
  });

  // ---------------------------------------------------------------- Espaces

  app.get('/api/espaces', async (req) => {
    const u = req.utilisateur!;
    return { espaces: espacesDe(db, u.id, u.espace_id) };
  });

  /** Nouvel espace, ouvert aussitôt. `categories` : jeu de catégories installé, « personnel » (défaut) ou « pro ». */
  app.post<{ Body: { nom?: string; categories?: string } }>('/api/espaces', async (req, reply) => {
    const u = req.utilisateur!;
    const nom = nomValide(req.body?.nom);
    if (!nom) return reply.code(400).send({ error: `Donnez un nom à l’espace (${NOM_MAX} caractères au plus).` });
    const id = creerEspace(db, u.id, nom, jeuValide(req.body?.categories));
    ouvrirEspace(db, req, id);
    return { id };
  });

  /** Ouvre un autre de ses espaces dans cette session. */
  app.post<{ Params: { id: string } }>('/api/espaces/:id/ouvrir', async (req, reply) => {
    if (!ouvrirEspace(db, req, Number(req.params.id))) return reply.code(404).send({ error: 'Espace introuvable.' });
    return { ok: true };
  });

  /** Export de l'espace ouvert : toutes ses tables en JSON, sans les secrets bancaires ni les jetons. */
  app.get('/api/espaces/courant/export', { preHandler: requireEdition }, async (req, reply) => {
    const espace = db.prepare('SELECT id, nom, jeu, created_at FROM espace WHERE id = ?').get(req.utilisateur!.espace_id) as { id: number; nom: string };
    const tables: Record<string, unknown[]> = {};
    for (const t of TABLES_ESPACE) {
      if (t === 'invitation') continue;
      tables[t] = db.prepare(`SELECT * FROM main."${t}" WHERE espace_id = ? ORDER BY rowid`).all(espace.id);
    }
    tables.setting = (tables.setting as { key: string }[]).filter((s) => !(REGLAGES_SECRETS as readonly string[]).includes(s.key));
    // Session et jeton de la banque : ils donnent accès aux comptes, ils ne sortent pas.
    tables.connexion_bancaire = (tables.connexion_bancaire as Record<string, unknown>[]).map(({ session_id: _s, jeton_retour: _j, jeton_expire_le: _e, comptes: _c, ...c }) => c);
    const nomFichier = `budgeto-${espace.nom.normalize('NFD').replace(/[^\w-]+/g, '-').replace(/^-|-$/g, '').toLowerCase() || 'espace'}-${new Date().toISOString().slice(0, 10)}.json`;
    reply.header('content-disposition', `attachment; filename="${nomFichier}"`);
    return { format: 'budgeto-espace', version: 2, exporte_le: new Date().toISOString(), espace, tables };
  });

  /** Renomme l'espace ouvert. */
  app.patch<{ Body: { nom?: string } }>('/api/espaces/courant', { preHandler: requireEdition }, async (req, reply) => {
    const nom = nomValide(req.body?.nom);
    if (!nom) return reply.code(400).send({ error: `Donnez un nom à l’espace (${NOM_MAX} caractères au plus).` });
    db.prepare('UPDATE espace SET nom = ? WHERE id = ?').run(nom, req.utilisateur!.espace_id);
    return { ok: true };
  });

  /** Supprime l'espace ouvert et toutes ses données. Le nom de l'espace est redemandé en confirmation. */
  app.delete<{ Body: { confirmation?: string } }>('/api/espaces/courant', { preHandler: requireEdition }, async (req, reply) => {
    const id = req.utilisateur!.espace_id!;
    const nom = db.prepare('SELECT nom FROM espace WHERE id = ?').pluck().get(id) as string;
    if ((req.body?.confirmation ?? '').trim() !== nom) return reply.code(400).send({ error: 'Saisissez le nom exact de l’espace pour confirmer.' });
    // Hors portée d'espace : la suppression en cascade traverse les données de cet espace.
    avecSysteme(() => db.prepare('DELETE FROM espace WHERE id = ?').run(id));
    return { ok: true };
  });

  /** Quitter l'espace ouvert : ses données restent aux autres membres. */
  app.delete('/api/espaces/courant/moi', async (req, reply) => {
    const u = req.utilisateur!;
    const e = u.espace_id!;
    const autres = db.prepare('SELECT COUNT(*) FROM membre WHERE espace_id = ? AND utilisateur_id <> ?').pluck().get(e, u.id) as number;
    if (!autres) return reply.code(400).send({ error: 'Vous êtes le seul membre de cet espace : supprimez-le plutôt.' });
    if (u.role === 'edition' && !autresEditeurs(e, u.id)) return reply.code(400).send({ error: 'Donnez d’abord le rôle « édition » à un autre membre.' });
    db.transaction(() => {
      db.prepare('DELETE FROM membre WHERE espace_id = ? AND utilisateur_id = ?').run(e, u.id);
      db.prepare('UPDATE session SET espace_id = NULL WHERE utilisateur_id = ? AND espace_id = ?').run(u.id, e);
      db.prepare('UPDATE utilisateur SET espace_id = NULL WHERE id = ? AND espace_id = ?').run(u.id, e);
    })();
    return { ok: true };
  });

  // ---------------------------------------------------------------- Membres et invitations

  app.get('/api/membres', async (req) => {
    const u = req.utilisateur!;
    const membres = db
      .prepare('SELECT m.utilisateur_id AS id, u.nom, m.role, m.created_at FROM membre m JOIN utilisateur u ON u.id = m.utilisateur_id WHERE m.espace_id = ? ORDER BY m.rowid')
      .all(u.espace_id) as { id: number; nom: string | null; role: string; created_at: string }[];
    const invitations =
      u.role === 'edition'
        ? db.prepare("SELECT id, role, note, expires_at FROM invitation WHERE used_at IS NULL AND expires_at > datetime('now') ORDER BY id DESC").all()
        : [];
    return { membres: membres.map((m) => ({ ...m, moi: m.id === u.id })), invitations };
  });

  /** Lien d'invitation à usage unique (48 h), avec un rôle. Le lien n'est montré qu'ici. */
  app.post<{ Body: { role?: string; note?: string } }>('/api/membres/invitations', { preHandler: requireEdition }, async (req, reply) => {
    const note = typeof req.body?.note === 'string' ? req.body.note.trim() : '';
    if (note.length > 80) return reply.code(400).send({ error: 'Note trop longue (80 caractères au plus).' });
    const { id, token, expires_at } = createInvitation(db, roleValide(req.body?.role), note || null, req.utilisateur!.id);
    return { id, lien: `${config.origin}/#/invitation/${token}`, expires_at };
  });

  app.delete<{ Params: { id: string } }>('/api/membres/invitations/:id', { preHandler: requireEdition }, async (req) => {
    db.prepare('DELETE FROM main.invitation WHERE id = ? AND used_at IS NULL').run(Number(req.params.id));
    return { ok: true };
  });

  /** Change le rôle d'un membre. Un espace garde toujours au moins un membre en édition. */
  app.patch<{ Params: { id: string }; Body: { role?: string } }>('/api/membres/:id', { preHandler: requireEdition }, async (req, reply) => {
    const e = req.utilisateur!.espace_id!;
    const id = Number(req.params.id);
    const role = roleValide(req.body?.role);
    if (role === 'consultation' && !autresEditeurs(e, id)) return reply.code(400).send({ error: 'L’espace doit garder au moins un membre en édition.' });
    const r = db.prepare('UPDATE membre SET role = ? WHERE espace_id = ? AND utilisateur_id = ?').run(role, e, id);
    if (!r.changes) return reply.code(404).send({ error: 'Membre introuvable.' });
    return { ok: true };
  });

  /** Retire un membre de l'espace (pour se retirer soi-même : « quitter l'espace »). */
  app.delete<{ Params: { id: string } }>('/api/membres/:id', { preHandler: requireEdition }, async (req, reply) => {
    const u = req.utilisateur!;
    const id = Number(req.params.id);
    if (id === u.id) return reply.code(400).send({ error: 'Pour partir, utilisez « Quitter l’espace ».' });
    db.transaction(() => {
      db.prepare('DELETE FROM membre WHERE espace_id = ? AND utilisateur_id = ?').run(u.espace_id, id);
      db.prepare('UPDATE session SET espace_id = NULL WHERE utilisateur_id = ? AND espace_id = ?').run(id, u.espace_id);
      db.prepare('UPDATE utilisateur SET espace_id = NULL WHERE id = ? AND espace_id = ?').run(id, u.espace_id);
    })();
    return { ok: true };
  });
}
