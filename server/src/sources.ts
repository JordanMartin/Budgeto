import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { DB } from './db.js';
import type { Config } from './config.js';
import { ImportError } from './domain/importer.js';
import { acces } from './acces.js';
import {
  CHEMIN_RETOUR, checkPrivateKey, comptesConnexion, completeAuthorization, completerComptes, estCarte, setCarteLiee, ebApplication, EbClient, EnableBankingError, getApplication, getConnexion, listAspsps,
  listConnexions, previewConnexion, removeAllConnexions, removeConnexion, saveEbApplication, setCompteIgnore, startAuthorization, syncConnexion, type Connexion, type Fetcher,
} from './domain/enablebanking.js';

/**
 * Sources d'import par agrégateur bancaire (Enable Banking). Connecter une banque, renouveler ou
 * retirer une connexion et régler l'application sont réservés aux membres qui gèrent le foyer ;
 * tout membre synchronise une connexion existante (comme Qonto).
 */
export function registerSourcesRoutes(app: FastifyInstance, db: DB, config: Config, fetcher?: Fetcher) {
  const redirectUrl = new URL(CHEMIN_RETOUR, config.origin).toString();
  const gestion = (req: FastifyRequest) => !!req.utilisateur?.gestion;
  const refuseHorsGestion = (req: FastifyRequest, reply: FastifyReply) =>
    gestion(req) ? null : reply.code(403).send({ error: 'Réservé aux membres qui gèrent le foyer.' });
  const psu = (req: FastifyRequest) => ({
    ip: String(req.headers['x-real-ip'] ?? req.ip ?? '') || undefined,
    userAgent: String(req.headers['user-agent'] ?? '') || undefined,
  });
  const client = (req: FastifyRequest) => {
    const a = ebApplication(db);
    if (!a) throw new EnableBankingError('Enable Banking n’est pas configuré : renseignez l’application dans les sources d’import.', 409);
    return new EbClient(a, fetcher, psu(req));
  };
  const fail = (reply: FastifyReply, e: unknown) => {
    if (e instanceof EnableBankingError) {
      const s = e.status ?? 502;
      return reply.code([400, 404, 409, 429].includes(s) ? s : 502).send({ error: e.message });
    }
    if (e instanceof ImportError) return reply.code(409).send({ error: e.message });
    throw e;
  };
  /** Un membre qui ne gère pas le foyer voit les connexions, pas le détail des comptes autorisés. */
  const vue = (req: FastifyRequest, c: Connexion) => {
    const comptes = comptesConnexion(db, c);
    const base = {
      id: c.id, banque: c.banque, pays: c.pays, psu_type: c.psu_type, etat: c.etat, valide_jusqu_au: c.valide_jusqu_au,
      derniere_synchro: c.derniere_synchro, derniere_erreur: c.derniere_erreur, nbComptes: c.comptes.length - c.comptes_ignores.length,
      /** Comptes ni rattachés à un compte de Budgeto, ni ignorés : à configurer avant de synchroniser. */
      nbAConfigurer: comptes.filter((a) => !a.accountId && !a.cardId && !a.ignore).length,
    };
    if (!gestion(req)) return base;
    const nomDe = db.prepare('SELECT nom FROM account WHERE id = ?').pluck();
    const carteNom = db.prepare('SELECT nom FROM card WHERE id = ?').pluck();
    return {
      ...base,
      // Le nom d'un compte rattaché (ou d'une carte et de son compte) n'est donné qu'à qui le voit.
      comptes: comptes.map((a) => {
        const compte = a.accountId ?? a.carteCompteId;
        const voit = !!compte && acces(compte) >= 1;
        return {
          ...a,
          compteNom: voit ? (nomDe.get(compte) as string) : null,
          carteNom: a.cardId && voit ? (carteNom.get(a.cardId) as string) : null,
        };
      }),
      comptes_ignores: c.comptes_ignores,
    };
  };

  app.get('/api/enablebanking', async (req) => {
    const a = ebApplication(db);
    // Connexions d'avant la reconnaissance des cartes : on demande une fois à la banque lesquels de leurs
    // comptes sont des cartes (sans bloquer l'écran si la banque ne répond pas).
    if (a && gestion(req))
      for (const c of listConnexions(db)) await completerComptes(db, new EbClient(a, fetcher, psu(req)), c).catch(() => undefined);
    return {
      configure: !!a,
      source: a?.source ?? null,
      appId: gestion(req) ? (a?.appId ?? null) : null,
      redirectUrl,
      connexions: listConnexions(db).map((c) => vue(req, c)),
    };
  });

  app.put<{ Body: { appId?: string; privateKey?: string } }>('/api/enablebanking/application', async (req, reply) => {
    if (refuseHorsGestion(req, reply)) return;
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
      const retirees = actuelle && actuelle.appId !== appId ? (await removeAllConnexions(db, new EbClient(actuelle, fetcher, psu(req)))).connexions : 0;
      saveEbApplication(db, { appId, privateKey });
      return { ok: true, nom: info.name, environnement: info.environment, retourDeclare: info.redirect_urls.includes(redirectUrl), redirectUrl, connexionsRetirees: retirees };
    } catch (e) {
      return fail(reply, e);
    }
  });
  /** Déconnecte Enable Banking : toutes les banques sont retirées, puis l'application oubliée. */
  app.delete<{ Querystring: { supprimer_operations?: string } }>('/api/enablebanking/application', async (req, reply) => {
    if (refuseHorsGestion(req, reply)) return;
    const a = ebApplication(db);
    if (a?.source === 'env') return reply.code(409).send({ error: 'L’application est fournie par la configuration du serveur (variables d’environnement).' });
    const r = await removeAllConnexions(db, a ? new EbClient(a, fetcher, psu(req)) : null, { supprimerOperations: ['1', 'true'].includes(String(req.query.supprimer_operations)) });
    saveEbApplication(db, null);
    return { ok: true, ...r };
  });

  app.get<{ Querystring: { pays?: string } }>('/api/enablebanking/banques', async (req, reply) => {
    if (refuseHorsGestion(req, reply)) return;
    try {
      return await listAspsps(client(req), String(req.query.pays || 'FR').slice(0, 2));
    } catch (e) {
      return fail(reply, e);
    }
  });

  app.post<{ Body: { banque?: string; pays?: string; psuType?: string } }>('/api/enablebanking/connexions', async (req, reply) => {
    if (refuseHorsGestion(req, reply)) return;
    const banque = String(req.body?.banque ?? '').trim();
    if (!banque) return reply.code(400).send({ error: 'Choisissez une banque.' });
    try {
      return await startAuthorization(db, client(req), {
        banque, pays: String(req.body?.pays || 'FR'), psuType: req.body?.psuType, redirectUrl, utilisateurId: req.utilisateur?.id ?? null,
      });
    } catch (e) {
      return fail(reply, e);
    }
  });
  app.post<{ Params: { id: string } }>('/api/enablebanking/connexions/:id/renouveler', async (req, reply) => {
    if (refuseHorsGestion(req, reply)) return;
    const c = getConnexion(db, Number(req.params.id));
    if (!c) return reply.code(404).send({ error: 'Connexion introuvable.' });
    try {
      return await startAuthorization(db, client(req), { banque: c.banque, pays: c.pays, psuType: c.psu_type, redirectUrl, connexionId: c.id });
    } catch (e) {
      return fail(reply, e);
    }
  });
  /** Retour de la banque : l'application relaie le code reçu sur l'adresse de retour. */
  app.post<{ Body: { code?: string; state?: string; error?: string; error_description?: string } }>('/api/enablebanking/retour', async (req, reply) => {
    if (refuseHorsGestion(req, reply)) return;
    const { code, state, error, error_description } = req.body ?? {};
    if (error || !code || !state) {
      if (state) db.prepare("DELETE FROM main.connexion_bancaire WHERE jeton_retour = ? AND session_id IS NULL").run(state);
      if (state) db.prepare('UPDATE main.connexion_bancaire SET jeton_retour = NULL WHERE jeton_retour = ?').run(state);
      return reply.code(400).send({ error: error_description || error || 'La banque n’a pas autorisé l’accès.' });
    }
    try {
      return vue(req, await completeAuthorization(db, client(req), { code, state }));
    } catch (e) {
      return fail(reply, e);
    }
  });
  app.delete<{ Params: { id: string }; Querystring: { supprimer_operations?: string } }>('/api/enablebanking/connexions/:id', async (req, reply) => {
    if (refuseHorsGestion(req, reply)) return;
    const a = ebApplication(db);
    const r = await removeConnexion(db, a ? new EbClient(a, fetcher, psu(req)) : null, Number(req.params.id), {
      supprimerOperations: ['1', 'true'].includes(String(req.query.supprimer_operations)),
    });
    return { ok: true, ...r };
  });
  app.post<{ Params: { id: string }; Body: { numero?: string } }>('/api/enablebanking/connexions/:id/ignores', async (req, reply) => {
    if (refuseHorsGestion(req, reply)) return;
    const numero = String(req.body?.numero ?? '').trim();
    if (!numero) return reply.code(400).send({ error: 'Numéro de compte obligatoire.' });
    setCompteIgnore(db, Number(req.params.id), numero, true);
    return { ok: true };
  });
  app.delete<{ Params: { id: string; numero: string } }>('/api/enablebanking/connexions/:id/ignores/:numero', async (req, reply) => {
    if (refuseHorsGestion(req, reply)) return;
    setCompteIgnore(db, Number(req.params.id), req.params.numero, false);
    return { ok: true };
  });

  /**
   * Carte de Budgeto d'un compte carte de la banque : une carte existante (`cardId`), une nouvelle carte
   * sur un compte (`nouvelle`), ou aucune (`cardId: null`, la carte redevient à configurer).
   */
  app.put<{ Params: { id: string }; Body: { numero?: string; cardId?: number | null; nouvelle?: { account_id?: number; nom?: string; porteur_id?: number | null; mode?: string } } }>(
    '/api/enablebanking/connexions/:id/cartes',
    async (req, reply) => {
      if (refuseHorsGestion(req, reply)) return;
      const c = getConnexion(db, Number(req.params.id));
      const numero = String(req.body?.numero ?? '');
      const ref = c?.comptes.find((x) => x.numero === numero);
      if (!c || !ref) return reply.code(404).send({ error: 'Compte de la connexion introuvable.' });
      const carte = estCarte(ref);
      if (!carte) return reply.code(400).send({ error: 'Ce compte n’est pas une carte.' });
      const n = req.body?.nouvelle;
      if (n) {
        const accountId = Number(n.account_id);
        if (!accountId || acces(accountId) < 2) return reply.code(400).send({ error: 'Choisissez le compte débité par la carte.' });
        if (n.porteur_id != null && !db.prepare('SELECT 1 FROM personne WHERE id = ?').get(n.porteur_id))
          return reply.code(400).send({ error: 'Porteur inconnu.' });
        const last4 = carte.last4 ?? '';
        const existe = db.prepare('SELECT id FROM card WHERE numero_masque = ?').pluck().get(numero) as number | undefined;
        const cardId = existe ?? Number(db.prepare('INSERT INTO main.card (account_id, last4, numero_masque, nom, libelle_compte, porteur_id) VALUES (?, ?, ?, ?, ?, ?)')
          .run(accountId, last4, numero, String(n.nom || '').trim() || `Carte … ${last4 || ref.nom}`, ref.nom, n.porteur_id ?? null).lastInsertRowid);
        if (!existe)
          db.prepare('INSERT INTO main.card_mode (card_id, mode, date_effet) VALUES (?, ?, ?)').run(cardId, n.mode === 'immediate' ? 'immediate' : 'deferred', '1900-01-01');
        setCarteLiee(db, c.id, numero, cardId);
        return { ok: true, cardId };
      }
      const cardId = req.body?.cardId == null ? null : Number(req.body.cardId);
      if (cardId != null) {
        const acc = db.prepare('SELECT account_id FROM card WHERE id = ?').pluck().get(cardId) as number | undefined;
        if (acc == null || acces(acc) < 2) return reply.code(404).send({ error: 'Carte introuvable.' });
      }
      setCarteLiee(db, c.id, numero, cardId);
      return { ok: true, cardId };
    },
  );
  app.post<{ Params: { id: string }; Querystring: { cache?: string } }>('/api/enablebanking/connexions/:id/preview', async (req, reply) => {
    try {
      return await previewConnexion(db, client(req), Number(req.params.id), { fresh: !['1', 'true'].includes(String(req.query.cache)) });
    } catch (e) {
      return fail(reply, e);
    }
  });
  app.post<{ Params: { id: string } }>('/api/enablebanking/connexions/:id/sync', async (req, reply) => {
    try {
      const r = await syncConnexion(db, client(req), Number(req.params.id));
      const set = db.prepare('UPDATE main.import_batch SET utilisateur_id = ? WHERE id = ?');
      for (const b of r.batches) set.run(req.utilisateur?.id ?? null, b);
      return { nouvelles: r.nouvelles, batches: r.batches, categorisation: r.categorisation, avertissement: r.avertissement };
    } catch (e) {
      return fail(reply, e);
    }
  });
}
