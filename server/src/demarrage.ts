import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { DB } from './db.js';
import { acces } from './acces.js';
import { previewImport, type UploadedFile } from './domain/importer.js';
import { previewQonto, QontoError } from './domain/qonto.js';
import { titulairesByAccount } from './domain/personnes.js';
import { comptesExclus, normNumero, retirerExclu } from './domain/exclus.js';
import { listConnexions, setCompteIgnore } from './domain/enablebanking.js';
import { setQontoIgnore } from './domain/suppression.js';
import {
  adopterCharges, comptesAConfirmer, configurerConnexion, configurerInconnus, confirmerTitulaires, decrireFoyer, DemarrageError, etapeDemarrage, exclureCompte, finirDemarrage,
  listeDemarrage, masquerListe,
} from './domain/demarrage.js';

/**
 * Premier lancement guidé (voir domain/demarrage.ts) : le parcours (foyer, première source), la configuration
 * automatique des comptes à l'import, et la liste « Pour bien démarrer » de l'accueil.
 */
export function registerDemarrageRoutes(app: FastifyInstance, db: DB) {
  const gestion = (req: FastifyRequest) => !!req.utilisateur?.gestion;
  /** Régler un compte (ses titulaires) : un membre qui gère le foyer, ou un titulaire du compte. */
  const peutRegler = (req: FastifyRequest) => {
    const t = titulairesByAccount(db);
    const moi = req.utilisateur?.personne_id;
    return (id: number) => gestion(req) || (moi != null && (t.get(id) ?? []).includes(moi));
  };
  const fail = (reply: FastifyReply, e: unknown) => {
    if (e instanceof DemarrageError) return reply.code(400).send({ error: e.message });
    if (e instanceof QontoError) return reply.code(e.status === 409 ? 409 : 502).send({ error: e.message });
    throw e;
  };

  app.get('/api/demarrage', async (req) => {
    const u = req.utilisateur!;
    // Consultation : rien à régler, pas de liste.
    if (u.consultation) return { etape: null, liste: { masquee: true, lignes: [], faites: 0 } };
    return { etape: etapeDemarrage(db, u), liste: listeDemarrage(db, u, peutRegler(req)) };
  });

  app.post<{ Body: { prenom?: string; autres?: string[]; organisation?: string } }>('/api/demarrage/foyer', async (req, reply) => {
    const u = req.utilisateur!;
    if (etapeDemarrage(db, u) !== 'foyer') return reply.code(409).send({ error: 'Le foyer est déjà décrit : modifiez-le dans Configuration.' });
    try {
      return decrireFoyer(db, u, req.body ?? {});
    } catch (e) {
      return fail(reply, e);
    }
  });

  app.post('/api/demarrage/fin', async (req) => {
    finirDemarrage(db, req.utilisateur!.id);
    return { ok: true };
  });

  app.put<{ Body: { masquee?: boolean } }>('/api/demarrage/liste', async (req) => {
    masquerListe(db, req.utilisateur!.id, !!req.body?.masquee);
    return { ok: true };
  });

  /**
   * Crée les comptes et cartes inconnus d'une source avec les valeurs par défaut, avant l'import. Fichiers : tout
   * membre (comme l'import) ; Qonto et banques : réglages du foyer, réservés à la gestion.
   */
  app.post<{ Body: { source?: string; files?: UploadedFile[]; id?: number } }>('/api/demarrage/configurer', async (req, reply) => {
    const b = req.body ?? {};
    const personne = req.utilisateur?.personne_id ?? null;
    try {
      if (b.source === 'csv') return configurerInconnus(db, previewImport(db, b.files ?? []), personne);
      if (!gestion(req)) return reply.code(403).send({ error: 'Réservé aux membres qui gèrent le foyer.' });
      if (b.source === 'qonto') return configurerInconnus(db, await previewQonto(db), personne);
      if (b.source === 'eb') return configurerConnexion(db, Number(b.id), personne);
      return reply.code(400).send({ error: 'Source inconnue.' });
    } catch (e) {
      return fail(reply, e);
    }
  });

  app.get('/api/demarrage/comptes', async (req) => comptesAConfirmer(db, peutRegler(req)));

  /**
   * Comptes vérifiés : ses titulaires (`titulaires` vide n'est pas accepté, un compte est à quelqu'un), ou
   * `exclure` : ne pas le suivre (compte et opérations retirés, plus repris par aucune source).
   */
  app.put<{ Body: { comptes?: { id: number; titulaires?: number[]; exclure?: boolean }[] } }>('/api/demarrage/comptes', async (req, reply) => {
    const regler = peutRegler(req);
    const comptes = req.body?.comptes ?? [];
    for (const c of comptes) {
      if (acces(c.id) < 2 || !regler(c.id)) return reply.code(403).send({ error: 'Seuls les titulaires du compte, ou un membre qui gère le foyer, règlent ce compte.' });
      if (!c.exclure && (!Array.isArray(c.titulaires) || !c.titulaires.length)) return reply.code(400).send({ error: 'Choisissez à qui est chaque compte.' });
    }
    try {
      for (const c of comptes) {
        if (c.exclure) exclureCompte(db, Number(c.id));
        else confirmerTitulaires(db, c.id, c.titulaires!.map(Number));
      }
      return { ok: true };
    } catch (e) {
      return fail(reply, e);
    }
  });

  /** Comptes et cartes exclus (« ne pas suivre ») : la liste, et les suivre de nouveau au prochain import. */
  app.get('/api/comptes-exclus', async (req) => (gestion(req) ? comptesExclus(db) : []));
  app.delete<{ Querystring: { numero?: string } }>('/api/comptes-exclus', async (req, reply) => {
    if (!gestion(req)) return reply.code(403).send({ error: 'Réservé aux membres qui gèrent l’espace.' });
    const numero = String(req.query.numero ?? '');
    retirerExclu(db, numero);
    // Banques : le compte n'est plus ignoré par la connexion.
    for (const c of listConnexions(db)) if (c.comptes_ignores.some((x) => normNumero(x) === normNumero(numero))) setCompteIgnore(db, c.id, numero, false);
    setQontoIgnore(db, numero, false);
    return { ok: true };
  });

  app.post<{ Body: { cles?: string[]; ignorer?: string[] } }>('/api/demarrage/charges', async (req) => ({
    creees: adopterCharges(db, (req.body?.cles ?? []).map(String), (req.body?.ignorer ?? []).map(String)),
  }));
}
