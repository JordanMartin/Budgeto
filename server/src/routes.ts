import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { DB } from './db.js';
import { CategorieError, creerCategorie, listerCategories, modifierCategorie, supprimerCategorie, usageCategories } from './domain/categories.js';
import { apercuRegle, creerRegle, listerRegles, modifierRegle, RegleError, supprimerRegle } from './domain/regles.js';
import { etendue, stats } from './domain/stats.js';
import {
  accepterPropositions, classer, ClassementError, exporterCsv, groupesAClasser, groupesTransactions, lireTransaction, listerTransactions, modifierTransactions, type Filtres,
} from './domain/transactions.js';

/** API des données de l'espace ouvert : catégories, règles, opérations, classement, statistiques, accueil. */

const liste = (v: unknown): number[] | undefined => {
  const s = typeof v === 'string' ? v : '';
  const ids = s.split(',').map((x) => x.trim()).filter(Boolean).map(Number).filter(Number.isInteger);
  return ids.length ? ids : undefined;
};
const dateIso = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);
const periode = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}(-\d{2})?$/.test(v) ? v : undefined);
const nombre = (v: unknown) => (v === undefined || v === '' || !Number.isFinite(Number(v)) ? undefined : Number(v));

type Query = Record<string, string | undefined>;

function filtres(q: Query): Filtres {
  const un = <T extends string>(v: unknown, valeurs: readonly T[]): T | undefined => (valeurs.includes(v as T) ? (v as T) : undefined);
  return {
    q: q.q?.slice(0, 200),
    comptes: liste(q.comptes),
    categories: liste(q.categories),
    exact: q.exact === '1',
    du: dateIso(q.du),
    au: dateIso(q.au),
    etat: un(q.etat, ['a_classer', 'classees', 'ignorees', 'comptees'] as const),
    sens: un(q.sens, ['debit', 'credit'] as const),
    famille: un(q.famille, ['depense', 'revenu', 'epargne'] as const),
    min: nombre(q.min),
    max: nombre(q.max),
    regle: nombre(q.regle),
    lot: nombre(q.lot),
    cle: q.cle,
  };
}

/** Étapes du démarrage rapide, dans l'ordre. `manuel` : l'utilisateur peut la cocher lui-même. */
const ETAPES = ['source', 'classer', 'internes', 'analyse'] as const;
type Etape = (typeof ETAPES)[number];

export function registerApiRoutes(app: FastifyInstance, db: DB) {
  const fail = (reply: FastifyReply, e: unknown) => {
    if (e instanceof RegleError || e instanceof CategorieError || e instanceof ClassementError) return reply.code(400).send({ error: e.message });
    throw e;
  };
  const reglage = (cle: string) => db.prepare('SELECT value FROM setting WHERE key = ?').pluck().get(cle) as string | undefined;
  const regler = (cle: string, valeur: string) =>
    db.prepare('INSERT INTO main.setting (key, value) VALUES (?, ?) ON CONFLICT (espace_id, key) DO UPDATE SET value = excluded.value').run(cle, valeur);
  const aClasser = () => db.prepare('SELECT COUNT(*) FROM "transaction" WHERE category_id IS NULL AND ignoree = 0').pluck().get() as number;

  /** Données de référence de l'espace, chargées une fois par écran. */
  app.get('/api/meta', async () => ({
    comptes: db.prepare('SELECT id, nom, carte, institution FROM compte WHERE suivi = 1 ORDER BY carte, nom COLLATE NOCASE').all(),
    categories: listerCategories(db),
    aClasser: aClasser(),
    ...etendue(db),
  }));

  // ---------------------------------------------------------------- Catégories

  app.get('/api/categories', async () => ({ categories: listerCategories(db), usage: usageCategories(db) }));
  app.post<{ Body: Record<string, unknown> }>('/api/categories', async (req, reply) => {
    try {
      return { id: creerCategorie(db, req.body ?? {}) };
    } catch (e) {
      return fail(reply, e);
    }
  });
  app.patch<{ Params: { id: string }; Body: Record<string, unknown> }>('/api/categories/:id', async (req, reply) => {
    try {
      modifierCategorie(db, Number(req.params.id), req.body ?? {});
      return { ok: true };
    } catch (e) {
      return fail(reply, e);
    }
  });
  /** `vers` : catégorie qui reprend les opérations et les règles ; sans elle, les opérations redeviennent à classer. */
  app.delete<{ Params: { id: string }; Querystring: { vers?: string } }>('/api/categories/:id', async (req, reply) => {
    try {
      supprimerCategorie(db, Number(req.params.id), req.query.vers ? Number(req.query.vers) : null);
      return { ok: true };
    } catch (e) {
      return fail(reply, e);
    }
  });

  // ---------------------------------------------------------------- Règles

  app.get('/api/regles', async () => {
    const usage = new Map(
      (db.prepare('SELECT regle_id AS id, COUNT(*) AS nb, SUM(montant) AS total FROM "transaction" WHERE regle_id IS NOT NULL GROUP BY regle_id').all() as { id: number; nb: number; total: number }[]).map(
        (u) => [u.id, u],
      ),
    );
    return { regles: listerRegles(db).map((r) => ({ ...r, nb: usage.get(r.id)?.nb ?? 0, total: usage.get(r.id)?.total ?? 0 })) };
  });
  app.post<{ Body: Record<string, unknown> }>('/api/regles', async (req, reply) => {
    try {
      return creerRegle(db, (req.body ?? {}) as any);
    } catch (e) {
      return fail(reply, e);
    }
  });
  /** Ce que prendrait la règle saisie (lecture seule, en POST pour porter les conditions). */
  app.post<{ Body: Record<string, unknown> }>('/api/regles/apercu', async (req, reply) => {
    try {
      return apercuRegle(db, (req.body ?? {}) as any);
    } catch (e) {
      return fail(reply, e);
    }
  });
  app.put<{ Params: { id: string }; Body: Record<string, unknown> }>('/api/regles/:id', async (req, reply) => {
    try {
      return modifierRegle(db, Number(req.params.id), (req.body ?? {}) as any);
    } catch (e) {
      return fail(reply, e);
    }
  });
  app.delete<{ Params: { id: string } }>('/api/regles/:id', async (req) => supprimerRegle(db, Number(req.params.id)));

  // ---------------------------------------------------------------- Opérations

  app.get<{ Querystring: Query }>('/api/transactions', async (req) =>
    listerTransactions(db, filtres(req.query), { page: nombre(req.query.page), parPage: nombre(req.query.parPage), tri: req.query.tri }),
  );
  app.get<{ Querystring: Query }>('/api/transactions/export.csv', async (req, reply) => {
    reply.header('content-type', 'text/csv; charset=utf-8').header('content-disposition', `attachment; filename="budgeto-operations-${new Date().toISOString().slice(0, 10)}.csv"`);
    return exporterCsv(db, filtres(req.query));
  });
  app.get<{ Querystring: Query }>('/api/transactions/groupes', async (req) => groupesTransactions(db, filtres(req.query)));
  app.get<{ Params: { id: string } }>('/api/transactions/:id', async (req, reply) => lireTransaction(db, Number(req.params.id)) ?? reply.code(404).send({ error: 'Opération introuvable.' }));
  /** Modifie une ou plusieurs opérations à la main : catégorie, ignorer, retour à l'automatique, libellé, note. */
  app.post<{ Body: { ids?: number[]; category_id?: number | null; ignoree?: boolean; auto?: boolean; libelle_perso?: string | null; note?: string | null } }>(
    '/api/transactions/modifier',
    async (req, reply) => {
      const { ids, ...m } = req.body ?? {};
      if (!Array.isArray(ids) || !ids.length) return reply.code(400).send({ error: 'Aucune opération choisie.' });
      try {
        return { modifiees: modifierTransactions(db, ids, m), aClasser: aClasser() };
      } catch (e) {
        return fail(reply, e);
      }
    },
  );

  // ---------------------------------------------------------------- À classer

  app.get<{ Querystring: Query }>('/api/a-classer', async (req) => groupesAClasser(db, filtres(req.query)));
  app.post<{ Body: Record<string, unknown> }>('/api/a-classer', async (req, reply) => {
    try {
      return { ...classer(db, (req.body ?? {}) as any), aClasser: aClasser() };
    } catch (e) {
      return fail(reply, e);
    }
  });
  /** Accepte les propositions (toutes, ou celles des groupes donnés) : une règle par groupe. */
  app.post<{ Body: { cles?: string[] } }>('/api/a-classer/propositions', async (req) => ({
    ...accepterPropositions(db, Array.isArray(req.body?.cles) ? req.body!.cles!.map(String) : undefined),
    aClasser: aClasser(),
  }));

  // ---------------------------------------------------------------- Analyse et budget

  app.get<{ Querystring: Query }>('/api/stats', async (req, reply) => {
    const from = periode(req.query.from);
    const to = periode(req.query.to);
    if (!from || !to || from > to) return reply.code(400).send({ error: 'Période illisible.' });
    return stats(db, { from, to, comptes: liste(req.query.comptes), categories: liste(req.query.categories), q: req.query.q?.slice(0, 200) });
  });

  // ---------------------------------------------------------------- Accueil et démarrage rapide

  const etapes = (req: FastifyRequest) => {
    const cochees = new Set<string>(JSON.parse(reglage('demarrage_etapes') ?? '[]'));
    const operations = db.prepare('SELECT COUNT(*) FROM "transaction"').pluck().get() as number;
    const restant = aClasser();
    const fait: Record<Etape, boolean> = {
      source: operations > 0,
      classer: operations > 0 && restant === 0,
      internes: cochees.has('internes') || !!db.prepare("SELECT 1 FROM regle WHERE action = 'ignorer'").get(),
      analyse: cochees.has('analyse'),
    };
    const masque = db.prepare('SELECT demarrage_masque FROM membre WHERE espace_id = ? AND utilisateur_id = ?').pluck().get(req.utilisateur!.espace_id, req.utilisateur!.id) as number;
    return { etapes: ETAPES.map((cle) => ({ cle, fait: fait[cle] })), termine: ETAPES.every((e) => fait[e]), masque: !!masque, operations, aClasser: restant };
  };

  app.get('/api/accueil', async (req) => ({
    demarrage: etapes(req),
    dernieres: listerTransactions(db, {}, { parPage: 10 }).lignes,
    comptes: db.prepare('SELECT id, nom, carte, solde, solde_date FROM compte WHERE suivi = 1 ORDER BY carte, nom COLLATE NOCASE').all(),
    derniereSynchro: db.prepare('SELECT MAX(importe_le) FROM import_lot').pluck().get() as string | null,
  }));

  /** Coche (ou décoche) une étape du démarrage rapide que l'application ne peut pas constater seule. */
  app.post<{ Body: { cle?: string; fait?: boolean } }>('/api/demarrage/etape', async (req, reply) => {
    const cle = String(req.body?.cle ?? '');
    if (!['internes', 'analyse'].includes(cle)) return reply.code(400).send({ error: 'Étape inconnue.' });
    const cochees = new Set<string>(JSON.parse(reglage('demarrage_etapes') ?? '[]'));
    if (req.body?.fait === false) cochees.delete(cle);
    else cochees.add(cle);
    regler('demarrage_etapes', JSON.stringify([...cochees]));
    return { ok: true };
  });

  /** Premier lancement passé (« Plus tard ») : l'assistant ne s'ouvre plus d'office. */
  app.post('/api/demarrage/passer', async () => {
    regler('premier_lancement_passe', '1');
    return { ok: true };
  });
}
