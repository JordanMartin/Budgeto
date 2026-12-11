import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { DB } from './db.js';
import { avecEspace } from './acces.js';
import { ajouterMembre, ouvrirEspace } from './auth.js';
import { installerCategoriesParDefaut, jeuValide, type JeuCategories } from './domain/categories-defaut.js';
import { categorize, convertirRegles } from './domain/marchands.js';
import { reconcile } from './domain/reconcile.js';
import { TABLES_ESPACE } from './schema-espaces.js';
import { REGLAGES_SECRETS } from './secrets.js';

/**
 * Espaces : chacun a ses comptes, ses opérations et toute leur organisation. Un utilisateur peut être membre de
 * plusieurs espaces (le sien, celui d'un proche qui l'a invité) et passe de l'un à l'autre ; tout ce qu'il lit et
 * écrit est limité à l'espace ouvert (voir acces.ts).
 */

export interface EspaceResume {
  id: number;
  nom: string;
  gestion: number;
  membres: number;
  courant: boolean;
}

const NOM_MAX = 60;

/** Espaces dont l'utilisateur est membre, le plus ancien d'abord. */
export function espacesDe(db: DB, utilisateurId: number, courant: number | null): EspaceResume[] {
  const rows = db
    .prepare(
      `SELECT e.id, e.nom, m.gestion, (SELECT COUNT(*) FROM membre x WHERE x.espace_id = e.id) AS membres
       FROM membre m JOIN espace e ON e.id = m.espace_id WHERE m.utilisateur_id = ? ORDER BY m.rowid`,
    )
    .all(utilisateurId) as Omit<EspaceResume, 'courant'>[];
  return rows.map((r) => ({ ...r, courant: r.id === courant }));
}

/** Tâches de démarrage d'un espace : catégories par défaut d'un espace neuf, carnet, catégories, rapprochement. */
export function preparerEspace(db: DB, espaceId: number) {
  avecEspace(espaceId, () => {
    installerCategoriesParDefaut(db);
    // Les anciennes règles deviennent des marchands du carnet (une fois) ; le calcul des catégories suit le code.
    convertirRegles(db);
    categorize(db);
    // Les règles de rapprochement évoluent avec le code : on les réapplique à chaque démarrage.
    reconcile(db);
  });
}

/**
 * Crée un espace dont l'utilisateur est gestionnaire. Il y est représenté par une personne à son nom (vue Moi),
 * et l'espace reçoit le jeu de catégories par défaut choisi (personnel ou professionnel).
 */
export function creerEspace(db: DB, utilisateurId: number, nom: string, nomPersonne: string | null, jeu: JeuCategories = 'personnel'): number {
  return db.transaction(() => {
    const id = Number(db.prepare('INSERT INTO espace (nom, cree_par) VALUES (?, ?)').run(nom, utilisateurId).lastInsertRowid);
    avecEspace(id, () => {
      const personneId = nomPersonne ? Number(db.prepare('INSERT INTO main.personne (nom, ordre) VALUES (?, 1)').run(nomPersonne).lastInsertRowid) : null;
      ajouterMembre(db, id, utilisateurId, personneId, true);
      installerCategoriesParDefaut(db, jeu);
    });
    return id;
  })();
}

const nomValide = (v: unknown) => {
  const nom = typeof v === 'string' ? v.trim() : '';
  return nom && nom.length <= NOM_MAX ? nom : null;
};

export function registerEspacesRoutes(app: FastifyInstance, db: DB) {
  const requireGestion = async (req: FastifyRequest, reply: FastifyReply) => {
    if (!req.utilisateur?.gestion) return reply.code(403).send({ error: 'Réservé aux membres qui gèrent l’espace.' });
  };

  app.get('/api/espaces', async (req) => {
    const u = req.utilisateur!;
    return { espaces: espacesDe(db, u.id, u.espace_id) };
  });

  /**
   * Nouvel espace, ouvert aussitôt. Le créateur y est représenté par une personne (son nom, ou celui donné).
   * `categories` : jeu de catégories installé, « personnel » (défaut) ou « pro ».
   */
  app.post<{ Body: { nom?: string; personne?: string; categories?: string } }>('/api/espaces', async (req, reply) => {
    const u = req.utilisateur!;
    const nom = nomValide(req.body?.nom);
    if (!nom) return reply.code(400).send({ error: `Donnez un nom à l’espace (${NOM_MAX} caractères au plus).` });
    const connu = db.prepare('SELECT nom FROM utilisateur WHERE id = ?').pluck().get(u.id) as string | null;
    const personne = nomValide(req.body?.personne) ?? connu;
    if (!personne) return reply.code(400).send({ error: 'Indiquez votre prénom : il vous représente dans l’espace.' });
    const id = creerEspace(db, u.id, nom, personne, jeuValide(req.body?.categories));
    if (!connu) db.prepare('UPDATE utilisateur SET nom = ? WHERE id = ?').run(personne, u.id);
    ouvrirEspace(db, req, id);
    return { id };
  });

  /** Ouvre un autre de ses espaces dans cette session. */
  app.post<{ Params: { id: string } }>('/api/espaces/:id/ouvrir', async (req, reply) => {
    if (!ouvrirEspace(db, req, Number(req.params.id))) return reply.code(404).send({ error: 'Espace introuvable.' });
    return { ok: true };
  });

  /** Renomme l'espace ouvert. */
  /**
   * Export de l'espace ouvert (gestion) : toutes ses tables en JSON, sans les secrets bancaires. Les comptes privés
   * d'autres membres en font partie : c'est la sauvegarde de l'espace, réservée à qui le gère.
   */
  app.get('/api/espaces/courant/export', { preHandler: requireGestion }, async (req, reply) => {
    const espace = db.prepare('SELECT id, nom, created_at FROM espace WHERE id = ?').get(req.utilisateur!.espace_id) as { id: number; nom: string };
    const tables: Record<string, unknown[]> = {};
    // Lecture de toutes les lignes de l'espace, quelle que soit leur visibilité pour la personne qui exporte.
    for (const t of TABLES_ESPACE) tables[t] = db.prepare(`SELECT * FROM main."${t}" WHERE espace_id = ? ORDER BY rowid`).all(espace.id);
    tables.setting = (tables.setting as { key: string }[]).filter((s) => !(REGLAGES_SECRETS as readonly string[]).includes(s.key));
    const nomFichier = `budgeto-${espace.nom.normalize('NFD').replace(/[^\w-]+/g, '-').replace(/^-|-$/g, '').toLowerCase() || 'espace'}-${new Date().toISOString().slice(0, 10)}.json`;
    reply.header('content-disposition', `attachment; filename="${nomFichier}"`);
    return { format: 'budgeto-espace', version: 1, exporte_le: new Date().toISOString(), espace, tables };
  });

  app.patch<{ Body: { nom?: string } }>('/api/espaces/courant', { preHandler: requireGestion }, async (req, reply) => {
    const nom = nomValide(req.body?.nom);
    if (!nom) return reply.code(400).send({ error: `Donnez un nom à l’espace (${NOM_MAX} caractères au plus).` });
    db.prepare('UPDATE espace SET nom = ? WHERE id = ?').run(nom, req.utilisateur!.espace_id);
    return { ok: true };
  });

  /** Quitter l'espace ouvert : ses données restent aux autres membres. */
  app.delete('/api/espaces/courant/moi', async (req, reply) => {
    const u = req.utilisateur!;
    const e = u.espace_id!;
    const autres = db.prepare('SELECT COUNT(*) FROM membre WHERE espace_id = ? AND utilisateur_id <> ?').pluck().get(e, u.id) as number;
    if (!autres) return reply.code(400).send({ error: 'Vous êtes le seul membre de cet espace : il ne peut pas rester sans personne.' });
    const gestionnaires = db.prepare('SELECT COUNT(*) FROM membre WHERE espace_id = ? AND gestion = 1 AND utilisateur_id <> ?').pluck().get(e, u.id) as number;
    if (u.gestion && !gestionnaires) return reply.code(400).send({ error: 'Confiez d’abord la gestion de l’espace à un autre membre.' });
    db.transaction(() => {
      db.prepare('DELETE FROM membre WHERE espace_id = ? AND utilisateur_id = ?').run(e, u.id);
      db.prepare('UPDATE session SET espace_id = NULL WHERE utilisateur_id = ? AND espace_id = ?').run(u.id, e);
      db.prepare('UPDATE utilisateur SET espace_id = NULL WHERE id = ? AND espace_id = ?').run(u.id, e);
    })();
    return { ok: true };
  });
}
