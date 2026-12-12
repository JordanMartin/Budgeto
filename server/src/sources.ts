import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { DB } from './db.js';
import type { Config } from './config.js';
import { parseBoursoCsv } from './domain/csv.js';
import {
  CHEMIN_RETOUR, checkPrivateKey, completeAuthorization, ebApplication, EbClient, EnableBankingError, getApplication, getConnexion, listAspsps,
  listConnexions, removeAllConnexions, removeConnexion, saveEbApplication, startAuthorization, syncConnexion, type Connexion, type Fetcher,
} from './domain/enablebanking.js';
import { annulerImport, importerLignes, type ResultatImport } from './domain/importer.js';
import { enregistrerComptesQonto, qontoCredentials, QontoError, saveQontoCredentials, syncQonto, type Fetcher as QontoFetcher } from './domain/qonto.js';

/**
 * Comptes et sources d'opérations : banques connectées (Enable Banking), Qonto, fichiers CSV. Tout se règle
 * depuis l'écran Comptes : connecter une source, choisir les comptes suivis, synchroniser, lire les soldes.
 * Les écritures sont réservées au rôle « édition » (voir requireAuth).
 */

const FORMAT_CSV = 'csv-bourso';
const TAILLE_CSV_MAX = 20 * 1024 * 1024;

export function registerSourcesRoutes(app: FastifyInstance, db: DB, config: Config, fetcher?: Fetcher) {
  const redirectUrl = new URL(CHEMIN_RETOUR, config.origin).toString();
  const qontoFetcher = fetcher as unknown as QontoFetcher | undefined;
  const edition = (req: FastifyRequest) => req.utilisateur?.role === 'edition';
  const oui = (v: unknown) => ['1', 'true'].includes(String(v));
  const psu = (req: FastifyRequest) => ({
    ip: String(req.headers['x-real-ip'] ?? req.ip ?? '') || undefined,
    userAgent: String(req.headers['user-agent'] ?? '') || undefined,
  });
  const client = (req: FastifyRequest) => {
    const a = ebApplication(db);
    if (!a) throw new EnableBankingError('La connexion aux banques n’est pas configurée : renseignez l’application Enable Banking dans Comptes.', 409);
    return new EbClient(a, fetcher, psu(req));
  };
  const fail = (reply: FastifyReply, e: unknown) => {
    if (e instanceof EnableBankingError || e instanceof QontoError) {
      const s = e.status ?? 502;
      return reply.code([400, 404, 409, 429].includes(s) ? s : 502).send({ error: e.message });
    }
    throw e;
  };
  const vueConnexion = (c: Connexion) => ({
    id: c.id, banque: c.banque, pays: c.pays, psu_type: c.psu_type, etat: c.etat, valide_jusqu_au: c.valide_jusqu_au,
    derniere_synchro: c.derniere_synchro, derniere_erreur: c.derniere_erreur,
  });

  // ---------------------------------------------------------------- Comptes

  app.get('/api/comptes', async (req) => {
    const eb = ebApplication(db);
    const qonto = qontoCredentials(db);
    const comptes = db
      .prepare(
        `SELECT a.id, a.nom, a.numero, a.institution, a.source, a.connexion_id, a.carte, a.suivi, a.solde, a.solde_date, a.solde_manuel, a.derniere_synchro,
           (SELECT COUNT(*) FROM "transaction" t WHERE t.compte_id = a.id) AS operations,
           (SELECT MAX(t.date) FROM "transaction" t WHERE t.compte_id = a.id) AS derniere_operation
         FROM compte a ORDER BY a.suivi DESC, a.carte, a.institution COLLATE NOCASE, a.nom COLLATE NOCASE`,
      )
      .all();
    return {
      comptes,
      connexions: listConnexions(db).map(vueConnexion),
      eb: { configure: !!eb, source: eb?.source ?? null, appId: edition(req) ? (eb?.appId ?? null) : null, redirectUrl },
      qonto: { configure: !!qonto, source: qonto?.source ?? null, login: edition(req) ? (qonto?.login ?? null) : null },
      imports: db.prepare('SELECT id, source, nom, importe_le, periode_min, periode_max, nb_nouvelles, nb_doublons FROM import_lot ORDER BY id DESC LIMIT 30').all(),
    };
  });

  app.patch<{ Params: { id: string }; Body: { nom?: string; solde?: number | null; solde_date?: string } }>('/api/comptes/:id', async (req, reply) => {
    const id = Number(req.params.id);
    if (!db.prepare('SELECT 1 FROM compte WHERE id = ?').get(id)) return reply.code(404).send({ error: 'Compte introuvable.' });
    const b = req.body ?? {};
    if (b.nom !== undefined) {
      const nom = String(b.nom).trim();
      if (!nom || nom.length > 60) return reply.code(400).send({ error: 'Donnez un nom au compte (60 caractères au plus).' });
      db.prepare('UPDATE main.compte SET nom = ? WHERE id = ?').run(nom, id);
    }
    if (b.solde !== undefined) {
      if (b.solde !== null && !Number.isInteger(b.solde)) return reply.code(400).send({ error: 'Solde illisible.' });
      const date = /^\d{4}-\d{2}-\d{2}$/.test(String(b.solde_date ?? '')) ? b.solde_date : new Date().toISOString().slice(0, 10);
      db.prepare('UPDATE main.compte SET solde = ?, solde_date = ?, solde_manuel = ? WHERE id = ?').run(b.solde, b.solde === null ? null : date, b.solde === null ? 0 : 1, id);
    }
    return { ok: true };
  });

  /**
   * Choix des comptes suivis. Suivre un compte : ses opérations arrivent à la synchronisation suivante. Ne plus
   * le suivre : ses opérations sont supprimées (elles reviennent si on le suit de nouveau).
   */
  app.post<{ Body: { suivre?: number[]; nePlusSuivre?: number[] } }>('/api/comptes/suivi', async (req) => {
    const ids = (v: unknown) => (Array.isArray(v) ? v.map(Number).filter(Number.isInteger) : []);
    let supprimees = 0;
    db.transaction(() => {
      for (const id of ids(req.body?.suivre)) db.prepare('UPDATE main.compte SET suivi = 1 WHERE id = ?').run(id);
      for (const id of ids(req.body?.nePlusSuivre)) {
        supprimees += db.prepare('DELETE FROM main."transaction" WHERE compte_id = ?').run(id).changes;
        db.prepare('UPDATE main.compte SET suivi = 0, solde = NULL, solde_date = NULL, solde_manuel = 0, derniere_synchro = NULL WHERE id = ?').run(id);
      }
      db.prepare('DELETE FROM main.import_lot WHERE id NOT IN (SELECT import_lot_id FROM "transaction" WHERE import_lot_id IS NOT NULL)').run();
    })();
    return { ok: true, supprimees };
  });

  /** Supprime un compte et ses opérations. Un compte servi par une source connectée se retire en cessant de le suivre. */
  app.delete<{ Params: { id: string } }>('/api/comptes/:id', async (req, reply) => {
    const id = Number(req.params.id);
    const c = db.prepare('SELECT source, connexion_id FROM compte WHERE id = ?').get(id) as { source: string; connexion_id: number | null } | undefined;
    if (!c) return reply.code(404).send({ error: 'Compte introuvable.' });
    if (c.connexion_id != null || (c.source === 'qonto' && qontoCredentials(db)))
      return reply.code(409).send({ error: 'Ce compte vient d’une source connectée : cessez de le suivre, ou retirez la source.' });
    db.transaction(() => {
      db.prepare('DELETE FROM main.compte WHERE id = ?').run(id);
      db.prepare('DELETE FROM main.import_lot WHERE id NOT IN (SELECT import_lot_id FROM "transaction" WHERE import_lot_id IS NOT NULL)').run();
    })();
    return { ok: true };
  });

  // ---------------------------------------------------------------- Synchronisation

  /** Synchronise toutes les sources connectées ; une source en erreur n'empêche pas les autres. */
  app.post('/api/synchroniser', async (req) => {
    const uid = req.utilisateur!.id;
    const sources: { nom: string; resultat?: ResultatImport; avertissement?: string | null; erreur?: string }[] = [];
    const eb = ebApplication(db);
    if (eb)
      for (const c of listConnexions(db)) {
        if (!db.prepare('SELECT 1 FROM compte WHERE connexion_id = ? AND suivi = 1').get(c.id)) continue;
        try {
          const { avertissement, ...resultat } = await syncConnexion(db, new EbClient(eb, fetcher, psu(req)), c.id, uid);
          sources.push({ nom: c.banque, resultat, avertissement });
        } catch (e) {
          if (!(e instanceof EnableBankingError)) throw e;
          sources.push({ nom: c.banque, erreur: e.message });
        }
      }
    if (qontoCredentials(db) && db.prepare("SELECT 1 FROM compte WHERE source = 'qonto' AND suivi = 1").get())
      try {
        sources.push({ nom: 'Qonto', resultat: await syncQonto(db, qontoFetcher, uid) });
      } catch (e) {
        if (!(e instanceof QontoError)) throw e;
        sources.push({ nom: 'Qonto', erreur: e.message });
      }
    return { sources, nouvelles: sources.reduce((n, s) => n + (s.resultat?.nouvelles ?? 0), 0) };
  });

  // ---------------------------------------------------------------- Fichiers CSV

  app.post<{ Body: { fichiers?: { nom?: string; contenu?: string }[] } }>('/api/import/csv', async (req, reply) => {
    const fichiers = Array.isArray(req.body?.fichiers) ? req.body!.fichiers! : [];
    if (!fichiers.length) return reply.code(400).send({ error: 'Aucun fichier reçu.' });
    const out = [];
    for (const f of fichiers.slice(0, 20)) {
      const nom = String(f?.nom ?? 'fichier.csv').slice(0, 120);
      const contenu = String(f?.contenu ?? '');
      if (contenu.length > TAILLE_CSV_MAX) {
        out.push({ nom, erreur: 'Fichier trop volumineux.' });
        continue;
      }
      const parsed = parseBoursoCsv(contenu);
      if (!parsed.rows.length) {
        out.push({ nom, erreur: parsed.errors.length ? `Fichier illisible (ligne ${parsed.errors[0].line} : ${parsed.errors[0].message}).` : 'Aucune opération dans ce fichier.' });
        continue;
      }
      const resultat = importerLignes(db, { source: 'csv', nom, format: FORMAT_CSV, rows: parsed.rows, utilisateurId: req.utilisateur!.id, creerComptes: true });
      out.push({ nom, resultat, lignesIllisibles: parsed.errors.length });
    }
    return { fichiers: out, nouvelles: out.reduce((n, f) => n + (f.resultat?.nouvelles ?? 0), 0) };
  });

  /** Annule un import : ses opérations sont supprimées. */
  app.delete<{ Params: { id: string } }>('/api/imports/:id', async (req) => ({ ok: true, supprimees: annulerImport(db, Number(req.params.id)) }));

  // ---------------------------------------------------------------- Banques (Enable Banking)

  app.put<{ Body: { appId?: string; privateKey?: string } }>('/api/enablebanking/application', async (req, reply) => {
    const actuelle = ebApplication(db);
    if (actuelle?.source === 'env') return reply.code(409).send({ error: 'L’application est fournie par la configuration du serveur (variables d’environnement).' });
    const appId = String(req.body?.appId ?? '').trim();
    const privateKey = String(req.body?.privateKey ?? '').trim();
    if (!appId || !privateKey) return reply.code(400).send({ error: 'Identifiant de l’application et clé privée obligatoires.' });
    try {
      checkPrivateKey(privateKey);
      // On vérifie la clé auprès d'Enable Banking avant de l'enregistrer.
      const info = await getApplication(new EbClient({ appId, privateKey }, fetcher));
      // Les sessions appartiennent à l'ancienne application : elles sont closes avec elle (les opérations restent).
      const retirees = actuelle && actuelle.appId !== appId ? await removeAllConnexions(db, new EbClient(actuelle, fetcher, psu(req))) : 0;
      saveEbApplication(db, { appId, privateKey });
      return { ok: true, nom: info.name, environnement: info.environment, retourDeclare: info.redirect_urls.includes(redirectUrl), redirectUrl, connexionsRetirees: retirees };
    } catch (e) {
      return fail(reply, e);
    }
  });

  /** Oublie l'application Enable Banking : toutes les banques sont retirées avec elle. */
  app.delete<{ Querystring: { supprimer_comptes?: string } }>('/api/enablebanking/application', async (req, reply) => {
    const a = ebApplication(db);
    if (a?.source === 'env') return reply.code(409).send({ error: 'L’application est fournie par la configuration du serveur (variables d’environnement).' });
    const connexions = await removeAllConnexions(db, a ? new EbClient(a, fetcher, psu(req)) : null, { supprimerComptes: oui(req.query.supprimer_comptes) });
    saveEbApplication(db, null);
    return { ok: true, connexions };
  });

  app.get<{ Querystring: { pays?: string } }>('/api/enablebanking/banques', async (req, reply) => {
    if (!edition(req)) return reply.code(403).send({ error: 'Vous consultez cet espace : vous ne pouvez rien y modifier.' });
    try {
      return await listAspsps(client(req), String(req.query.pays || 'FR').slice(0, 2));
    } catch (e) {
      return fail(reply, e);
    }
  });

  app.post<{ Body: { banque?: string; pays?: string; psuType?: string } }>('/api/enablebanking/connexions', async (req, reply) => {
    const banque = String(req.body?.banque ?? '').trim();
    if (!banque) return reply.code(400).send({ error: 'Choisissez une banque.' });
    try {
      return await startAuthorization(db, client(req), { banque, pays: String(req.body?.pays || 'FR'), psuType: req.body?.psuType, redirectUrl, utilisateurId: req.utilisateur!.id });
    } catch (e) {
      return fail(reply, e);
    }
  });

  app.post<{ Params: { id: string } }>('/api/enablebanking/connexions/:id/renouveler', async (req, reply) => {
    const c = getConnexion(db, Number(req.params.id));
    if (!c) return reply.code(404).send({ error: 'Connexion introuvable.' });
    try {
      return await startAuthorization(db, client(req), { banque: c.banque, pays: c.pays, psuType: c.psu_type, redirectUrl, connexionId: c.id });
    } catch (e) {
      return fail(reply, e);
    }
  });

  /** Retour de la banque : l'application relaie le code reçu sur l'adresse de retour. Les comptes donnés sont enregistrés, non suivis. */
  app.post<{ Body: { code?: string; state?: string; error?: string; error_description?: string } }>('/api/enablebanking/retour', async (req, reply) => {
    const { code, state, error, error_description } = req.body ?? {};
    if (error || !code || !state) {
      if (state) db.prepare('DELETE FROM main.connexion_bancaire WHERE jeton_retour = ? AND session_id IS NULL').run(String(state));
      if (state) db.prepare('UPDATE main.connexion_bancaire SET jeton_retour = NULL WHERE jeton_retour = ?').run(String(state));
      return reply.code(400).send({ error: String(error_description || error || 'La banque n’a pas autorisé l’accès.').slice(0, 300) });
    }
    try {
      const c = await completeAuthorization(db, client(req), { code: String(code), state: String(state) });
      return { ...vueConnexion(c), aChoisir: db.prepare('SELECT COUNT(*) FROM compte WHERE connexion_id = ? AND suivi = 0').pluck().get(c.id) };
    } catch (e) {
      return fail(reply, e);
    }
  });

  app.delete<{ Params: { id: string }; Querystring: { supprimer_comptes?: string } }>('/api/enablebanking/connexions/:id', async (req) => {
    const a = ebApplication(db);
    await removeConnexion(db, a ? new EbClient(a, fetcher, psu(req)) : null, Number(req.params.id), { supprimerComptes: oui(req.query.supprimer_comptes) });
    return { ok: true };
  });

  // ---------------------------------------------------------------- Qonto

  app.put<{ Body: { login?: string; secret?: string } }>('/api/qonto/identifiants', async (req, reply) => {
    if (qontoCredentials(db)?.source === 'env') return reply.code(409).send({ error: 'Les identifiants Qonto sont fournis par la configuration du serveur (variables d’environnement).' });
    const login = String(req.body?.login ?? '').trim();
    const secret = String(req.body?.secret ?? '').trim();
    if (!login || !secret) return reply.code(400).send({ error: 'Identifiant et clé secrète obligatoires.' });
    try {
      // Les identifiants sont vérifiés auprès de Qonto avant d'être enregistrés.
      const comptes = await enregistrerComptesQonto(db, qontoFetcher, { login, secret });
      saveQontoCredentials(db, { login, secret });
      return { ok: true, comptes };
    } catch (e) {
      return fail(reply, e);
    }
  });

  /** Comptes Qonto relus (identifiants de l'environnement, nouveau compte ouvert chez Qonto). */
  app.post('/api/qonto/comptes', async (_req, reply) => {
    try {
      return { ok: true, comptes: await enregistrerComptesQonto(db, qontoFetcher) };
    } catch (e) {
      return fail(reply, e);
    }
  });

  app.delete<{ Querystring: { supprimer_comptes?: string } }>('/api/qonto/identifiants', async (req, reply) => {
    if (qontoCredentials(db)?.source === 'env') return reply.code(409).send({ error: 'Les identifiants Qonto sont fournis par la configuration du serveur (variables d’environnement).' });
    db.transaction(() => {
      saveQontoCredentials(db, null);
      db.prepare(`DELETE FROM main.compte WHERE source = 'qonto'${oui(req.query.supprimer_comptes) ? '' : ' AND suivi = 0'}`).run();
    })();
    return { ok: true };
  });
}
