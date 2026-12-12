import type { FastifyInstance } from 'fastify';
import type { DB } from './db.js';
import { cancelImport, commitImport, ImportError, previewImport, type UploadedFile } from './domain/importer.js';
import { reconcile } from './domain/reconcile.js';
import { impactSuppression, qontoIgnores, setQontoIgnore, supprimerCompte } from './domain/suppression.js';
import { fetchBankAccounts, previewQonto, QontoError, qontoCredentials, saveQontoCredentials, syncQonto, type Fetcher } from './domain/qonto.js';
import { buildDiagnostic } from './domain/diagnostic.js';
import { accounts360, anomalies, CONTREPARTIE_COLONNES, exportTransactionsCsv, groupTransactions, listTransactions, TX_SORTS, type TxFilters, type TxSort } from './domain/queries.js';
import { parseAmountFr } from './domain/csv.js';
import { suggestPattern } from './domain/rules.js';
import { apercuConditions, apprendre, categorize, createMarchand, deleteMarchand, fusionnerMarchands, listMarchands, MarchandError, marchandVisible, updateMarchand, type MarchandInput } from './domain/marchands.js';
import { annulerRevue, aValider, classerReste, groupesARevoir, validerRevue, type DecisionRevue, type FiltresRevue } from './domain/revue.js';
import { ANNUAIRE, categoriesParCle } from './domain/annuaire.js';
import { getSplits, setSplits, SplitError, type SplitPart } from './domain/splits.js';
import { budgetHistory, budgetsForMonth, setBudget, activeBudgets } from './domain/budgets.js';
import { alimentation, stats } from './domain/stats.js';
import {
  type Sens, createRecurring, deleteRecurring, detectRecurring, getRecurring, ignoreDetected, matchRecurring, previewRecurring, recurringOverview, updateRecurring, validateRecurring,
  type RecurringInput,
} from './domain/recurring.js';
import { monthBalance } from './domain/balance.js';
import {
  createProjet, deleteProjet, etatProjet, financer, getProjet, listProjets, pilotageAnnee, pilotageMois, seuilAchatPonctuel, setObjectifEpargne, setSeuilAchatPonctuel,
  updateProjet, validateProjet, type Financement, type ProjetInput,
} from './domain/pilotage.js';
import {
  accountPositions, createInstrument, deleteInstrument, deletePosition, listInstruments, placementsOverview, PlacementError, priceHistory, setCash, setPosition, stopTracking,
  setPrice, updateInstrument,
} from './domain/placements.js';
import { dashboard } from './domain/dashboard.js';
import { acces, VISIBILITES, voitOperation, type Visibilite } from './acces.js';
import { categorisationOverview } from './domain/categorisation.js';
import { CategoryError, categoryUsage, deleteCategory, mergeCategory } from './domain/categories.js';
import { CorrespondanceError, definirCorrespondance, listerCorrespondances, retablirCorrespondance, type Choix } from './domain/correspondances.js';
import {
  createPersonne, deletePersonne, findPersonne, listPersonnes, personneExists, personneRefs, renamePersonne, setTitulaires, titulairesByAccount,
} from './domain/personnes.js';

const ACCOUNT_FIELDS = ['nature', 'type', 'nom', 'institution', 'numero', 'libelle_compte', 'iban', 'motif_libelle', 'groupe_360', 'actif', 'icone', 'passage', 'categorie_id', 'visibilite'] as const;
const CARD_FIELDS = ['account_id', 'nom', 'motif_reglement', 'date_fin', 'porteur_id'] as const;
const CATEGORY_FIELDS = ['parent_id', 'nom', 'couleur', 'icone'] as const;

/** Nom d'icône : identifiant court en minuscules, ou null pour l'icône proposée automatiquement. */
function invalidIcone(v: Record<string, unknown>) {
  return 'icone' in v && v.icone !== null && !(typeof v.icone === 'string' && /^[a-z0-9-]{1,40}$/.test(v.icone));
}
const ICONE_ERROR = { error: 'Icône invalide.' };

function pick<T extends readonly string[]>(body: Record<string, unknown>, fields: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of fields) if (f in body) out[f] = body[f] === '' ? null : body[f];
  return out;
}

function update(db: DB, table: string, id: number, values: Record<string, unknown>) {
  const keys = Object.keys(values);
  if (!keys.length) return;
  db.prepare(`UPDATE main."${table}" SET ${keys.map((k) => `${k} = @${k}`).join(', ')} WHERE id = @id`).run({ ...values, id });
}

function insert(db: DB, table: string, values: Record<string, unknown>): number {
  const keys = Object.keys(values);
  return Number(db.prepare(`INSERT INTO main."${table}" (${keys.join(', ')}) VALUES (${keys.map((k) => '@' + k).join(', ')})`).run(values).lastInsertRowid);
}

const list = (v: unknown) =>
  v == null || v === ''
    ? undefined
    : String(v)
        .split(',')
        .filter(Boolean);
const nums = (v: unknown) => list(v)?.map(Number).filter((n) => Number.isFinite(n));
const cents = (v: unknown) => {
  if (v == null || v === '') return undefined;
  try {
    return Math.abs(parseAmountFr(String(v).replace('.', ',').replace('−', '-')));
  } catch {
    return undefined;
  }
};

/** Personnes d'un filtre : identifiants, « aucune » = opérations partagées (sans personne). */
const personnesParam = (v: unknown) => list(v)?.map((x) => (x === 'aucune' ? null : Number(x))).filter((x) => x === null || Number.isFinite(x));

function filtersFromQuery(q: Record<string, unknown>): TxFilters {
  return {
    accounts: nums(q.accounts),
    cards: nums(q.cards),
    from: (q.from as string) || undefined,
    to: (q.to as string) || undefined,
    min: cents(q.min),
    max: cents(q.max),
    sens: q.sens === 'debit' || q.sens === 'credit' || q.sens === 'depenses' || q.sens === 'revenus' ? q.sens : undefined,
    categories: nums(q.categories),
    exact: q.exact === '1',
    types: list(q.types),
    personnes: personnesParam(q.personnes),
    recurring: nums(q.recurring),
    contreparties: q.contreparties == null || q.contreparties === '' ? undefined : String(q.contreparties).split(',').map((x) => (x === 'aucun' ? null : Number(x))).filter((x) => x === null || Number.isInteger(x)),
    sources: list(q.sources),
    sansCategorie: q.sansCategorie === '1',
    q: (q.q as string) || undefined,
    libelle: typeof q.libelle === 'string' && q.libelle ? q.libelle : undefined,
    sort: TX_SORTS.includes(q.sort as TxSort) ? (q.sort as TxSort) : 'date',
    dir: q.dir === 'asc' ? 'asc' : 'desc',
    page: q.page ? Number(q.page) : 1,
    pageSize: q.pageSize ? Number(q.pageSize) : 50,
    aVerifier: q.verifier === '1',
  };
}

export function registerApiRoutes(app: FastifyInstance, db: DB) {
  /** Porteur de carte inconnu (absent ou null : accepté). */
  const badPorteur = (v: Record<string, unknown>) => 'porteur_id' in v && v.porteur_id != null && !personneExists(db, Number(v.porteur_id));
  /** Comptes visibles (au moins en totaux), avec leurs titulaires et le niveau d'accès de l'utilisateur (2 = tout, 1 = totaux). */
  const withTitulaires = <T extends { id: number }>(rows: T[]) => {
    const t = titulairesByAccount(db);
    return rows.filter((a) => acces(a.id) >= 1).map((a) => ({ ...a, titulaires: t.get(a.id) ?? [], acces: acces(a.id) }));
  };
  /** 404 pour un compte invisible, 403 pour un compte vu seulement en totaux quand il faut le détail. */
  const refuseCompte = (reply: any, accountId: number, niveau: 1 | 2) => {
    const n = acces(accountId);
    if (n >= niveau) return null;
    return n === 0 ? reply.code(404).send({ error: 'Compte introuvable.' }) : reply.code(403).send({ error: 'Ce compte ne partage que ses totaux.' });
  };
  /** Vue Moi de l'utilisateur connecté : sa personne, sinon 0 (vue Foyer). */
  const moiDe = (req: any): number => (req.utilisateur?.vue === 'moi' && req.utilisateur.personne_id != null ? req.utilisateur.personne_id : 0);
  const refuseOperation = (reply: any, txId: number) => (voitOperation(db, txId) ? null : reply.code(404).send({ error: 'Opération introuvable.' }));
  const estGestion = (req: any) => !!req.utilisateur?.gestion;
  const titulairesDe = (accountId: number) => titulairesByAccount(db).get(accountId) ?? [];
  const estTitulaire = (req: any, accountId: number) => req.utilisateur?.personne_id != null && titulairesDe(accountId).includes(req.utilisateur.personne_id);
  /**
   * Titulaires et visibilité d'un compte : réglés par ses titulaires actuels, ou par un membre qui gère le foyer
   * (qui doit, comme pour toute écriture, voir le compte en détail).
   */
  const peutRegler = (req: any, accountId: number) => estTitulaire(req, accountId) || estGestion(req);
  /** Réglages du foyer (personnes, seuil d'achat ponctuel, connexion Qonto) : réservés aux membres qui gèrent le foyer. */
  const refuseHorsGestion = (req: any, reply: any) => (estGestion(req) ? null : reply.code(403).send({ error: 'Réservé aux membres qui gèrent le foyer.' }));
  /** Anomalies des seuls comptes vus en détail. */
  const anomaliesVisibles = () => {
    const cardAccount = new Map((db.prepare('SELECT id, account_id FROM card').all() as { id: number; account_id: number }[]).map((c) => [c.id, c.account_id]));
    const chargeAccount = new Map((db.prepare('SELECT id, account_id FROM recurring').all() as { id: number; account_id: number | null }[]).map((c) => [c.id, c.account_id]));
    const ok = (a: number | null | undefined) => acces(a) === 2;
    return anomalies(db).filter((x) => {
      const d = x.data as Record<string, any>;
      if (d.accountId != null && !ok(d.accountId)) return false;
      if (d.cardId != null && !ok(cardAccount.get(d.cardId))) return false;
      if (d.recurringId != null && !ok(chargeAccount.get(d.recurringId))) return false;
      if (d.sortie && (!voitOperation(db, d.sortie.id) || d.candidats.some((c: { id: number }) => !voitOperation(db, c.id)))) return false;
      return true;
    });
  };
  interface ImportVu {
    id: number;
    statut: string;
    importe_le: string;
    utilisateur_id: number | null;
    comptes: number[];
  }
  /**
   * Imports que l'utilisateur voit dans l'historique : ceux dont il voit tous les comptes (au moins en totaux).
   * Un import sans compte connu (aucune opération ni solde) n'est montré qu'à qui l'a fait et aux membres qui gèrent le foyer.
   */
  const importsVisibles = (req: any): ImportVu[] => {
    const comptes = new Map<number, number[]>();
    for (const r of db.prepare('SELECT batch_id, account_id FROM import_batch_compte').all() as { batch_id: number; account_id: number }[])
      comptes.set(r.batch_id, [...(comptes.get(r.batch_id) ?? []), r.account_id]);
    const rows = db
      .prepare(
        `SELECT b.*, p.nom AS importe_par FROM import_batch b LEFT JOIN membre u ON u.utilisateur_id = b.utilisateur_id AND u.espace_id = espace() LEFT JOIN personne p ON p.id = u.personne_id
         ORDER BY b.importe_le DESC, b.id DESC`,
      )
      .all() as (Omit<ImportVu, 'comptes'> & Record<string, unknown>)[];
    return rows
      .map((b) => ({ ...b, comptes: comptes.get(b.id) ?? [] }))
      .filter((b) =>
        b.comptes.length ? b.comptes.every((a) => acces(a) >= 1) : b.utilisateur_id == null || b.utilisateur_id === req.utilisateur?.id || estGestion(req),
      );
  };
  /** Annuler un import efface ses opérations : il faut les voir toutes, et l'avoir fait, en être titulaire ou gérer le foyer. */
  const peutAnnuler = (req: any, b: Omit<ImportVu, 'comptes'>, comptes: number[]) =>
    b.statut === 'imported' &&
    comptes.every((a) => acces(a) === 2) &&
    ((b.utilisateur_id != null && b.utilisateur_id === req.utilisateur?.id) || estGestion(req) || (comptes.length > 0 && comptes.every((a) => estTitulaire(req, a))));
  // Routes qui visent un compte, une carte ou une position : refusées si le compte n'est pas visible (lecture : totaux suffisent).
  app.addHook('preHandler', async (req, reply) => {
    const url = req.routeOptions.url ?? '';
    const p = req.params as Record<string, string>;
    const b = (req.body ?? {}) as Record<string, unknown>;
    const niveau = req.method === 'GET' ? 1 : 2;
    let compte: number | null | undefined;
    if (url.startsWith('/api/placements/:id')) compte = Number(p.id);
    else if (url.startsWith('/api/cards/:id')) compte = db.prepare('SELECT account_id FROM card WHERE id = ?').pluck().get(Number(p.id)) as number | undefined;
    else if (url === '/api/positions/:id') compte = db.prepare('SELECT account_id FROM position WHERE id = ?').pluck().get(Number(p.id)) as number | undefined;
    else if ((url === '/api/positions' || url === '/api/cards') && req.method !== 'GET' && b.account_id != null) compte = Number(b.account_id);
    else if (url.startsWith('/api/recurring') && req.method !== 'GET') {
      // Charge ou revenu fixe : son compte actuel, et le compte vers lequel on le déplace, doivent être vus en détail.
      if (url === '/api/recurring/:id') {
        const cur = db.prepare('SELECT account_id FROM recurring WHERE id = ?').get(Number(p.id)) as { account_id: number | null } | undefined;
        if (cur?.account_id != null && acces(cur.account_id) < 2) return reply.code(404).send({ error: 'Charge ou revenu fixe inconnu.' });
      }
      if (b.account_id == null || b.account_id === '') return;
      compte = Number(b.account_id);
    } else return;
    if (compte != null && refuseCompte(reply, compte, niveau as 1 | 2)) return reply;
  });

  // ---------------------------------------------------------------- Référentiels
  app.get('/api/meta', async (req) => ({
    accounts: withTitulaires(db.prepare('SELECT id, nom, nature, type, groupe_360, actif, icone, passage, visibilite FROM account ORDER BY nature, nom').all() as { id: number }[]),
    cards: db.prepare('SELECT id, nom, last4, account_id, date_fin, porteur_id FROM card WHERE acces(account_id) >= 1 ORDER BY date_fin IS NOT NULL, nom').all(),
    categories: db.prepare('SELECT id, parent_id, nom, couleur, icone FROM category ORDER BY nom').all(),
    /** Personnes du foyer, dans l'ordre de la configuration. */
    personnes: personneRefs(db),
    anomalies: anomaliesVisibles().filter((a) => a.tone !== 'success').length,
    // Opérations dont la catégorie attend un regard (proposée ou absente) : compteur du menu.
    aValider: aValider(db).operations,
    /** Opérations marquées « à vérifier » à la main. */
    marquees: db.prepare('SELECT COUNT(*) FROM "transaction" WHERE a_verifier = 1 AND acces(account_id) = 2').pluck().get(),
    charges: db.prepare('SELECT id, nom, actif, sens FROM recurring WHERE account_id IS NULL OR acces(account_id) = 2 ORDER BY nom COLLATE NOCASE').all(),
    /** Organisation du foyer : « commun » (tout en commun) ou « separe » (chacun ses comptes). */
    organisation: (db.prepare("SELECT value FROM setting WHERE key = 'organisation_foyer'").pluck().get() as string | undefined) ?? 'commun',
    /** Date et heure (UTC) du dernier import non annulé, pour le rappel dans la navigation. */
    dernierImport: importsVisibles(req).filter((b) => b.statut === 'imported').reduce<string | null>((m, b) => (m == null || b.importe_le > m ? b.importe_le : m), null),
  }));

  // ---------------------------------------------------------------- Accueil
  app.get<{ Querystring: { mois?: string } }>('/api/dashboard', async (req, reply) => {
    const mois = req.query.mois || undefined;
    if (mois && !/^\d{4}-\d{2}$/.test(mois)) return reply.code(400).send({ error: 'Mois invalide (AAAA-MM).' });
    return dashboard(db, mois, undefined, moiDe(req) || undefined);
  });

  // ---------------------------------------------------------------- Comptes
  app.get('/api/accounts', async () => withTitulaires(db.prepare('SELECT * FROM account ORDER BY nature, nom').all() as { id: number }[]));
  // Titulaires : liste d'identifiants de personnes (plusieurs = compte joint, aucun = non renseigné).
  // Compte de passage : compte externe sans solde ni patrimoine, reconnu dans les libellés de virement ;
  // ce qu'on y verse est une dépense (catégorie par défaut `categorie_id`).
  const accountValues = (body: Record<string, unknown>) => {
    const v = pick(body, ACCOUNT_FIELDS);
    if ('passage' in v) v.passage = v.passage ? 1 : 0;
    if ('categorie_id' in v && v.categorie_id != null) {
      const c = Number(v.categorie_id);
      v.categorie_id = Number.isInteger(c) && db.prepare('SELECT 1 FROM category WHERE id = ?').get(c) ? c : null;
    }
    return v;
  };
  app.post<{ Body: Record<string, unknown> }>('/api/accounts', async (req, reply) => {
    const v = accountValues(req.body);
    if (!v.nom || !v.nature) return reply.code(400).send({ error: 'Nom et nature obligatoires.' });
    if (v.passage && v.nature !== 'external') return reply.code(400).send({ error: 'Seul un compte externe peut être un compte de passage.' });
    if (invalidIcone(v)) return reply.code(400).send(ICONE_ERROR);
    if ('visibilite' in v && !VISIBILITES.includes(v.visibilite as Visibilite)) return reply.code(400).send({ error: 'Visibilité inconnue.' });
    // Foyer « chacun ses comptes » : un nouveau compte ne partage que ses totaux, sauf choix contraire.
    if (!('visibilite' in v) && db.prepare("SELECT 1 FROM setting WHERE key = 'organisation_foyer' AND value = 'separe'").get()) v.visibilite = 'totaux';
    try {
      const id = db.transaction(() => {
        const id = insert(db, 'account', v);
        if ('titulaires' in req.body) {
          const r = setTitulaires(db, id, req.body.titulaires);
          if ('error' in r) throw new Error(r.error);
        }
        return id;
      })();
      reconcile(db);
      categorize(db);
      return { id };
    } catch (e) {
      return reply.code(400).send({ error: (e as Error).message });
    }
  });
  /**
   * Changement de titulaires : un membre qui gère le foyer les règle librement ; un titulaire peut en ajouter
   * ou se retirer, pas retirer un autre titulaire ; les autres membres n'y touchent pas (sinon il suffirait de se
   * déclarer titulaire pour rendre privé ou supprimer le compte d'un autre).
   */
  const refuseTitulaires = (req: any, id: number, demandes: unknown): string | null => {
    if (estGestion(req)) return null;
    const avant = titulairesDe(id);
    const apres = new Set(Array.isArray(demandes) ? demandes.map(Number) : []);
    if (avant.length === apres.size && avant.every((p) => apres.has(p))) return null;
    if (!estTitulaire(req, id)) return 'Seuls les titulaires du compte, ou un membre qui gère le foyer, changent ses titulaires.';
    const moi = req.utilisateur.personne_id as number;
    if (avant.some((p) => p !== moi && !apres.has(p))) return 'Seul un membre qui gère le foyer retire un autre titulaire du compte.';
    return null;
  };
  app.patch<{ Params: { id: string }; Body: Record<string, unknown> }>('/api/accounts/:id', async (req, reply) => {
    const id = Number(req.params.id);
    if (refuseCompte(reply, id, 2)) return;
    const v = accountValues(req.body);
    if (invalidIcone(v)) return reply.code(400).send(ICONE_ERROR);
    if ('visibilite' in v) {
      if (!VISIBILITES.includes(v.visibilite as Visibilite)) return reply.code(400).send({ error: 'Visibilité inconnue.' });
      if (!peutRegler(req, id)) return reply.code(403).send({ error: 'Seuls les titulaires du compte, ou un membre qui gère le foyer, règlent sa visibilité.' });
    }
    if ('titulaires' in req.body) {
      const err = refuseTitulaires(req, id, req.body.titulaires);
      if (err) return reply.code(403).send({ error: err });
    }
    try {
      db.transaction(() => {
        update(db, 'account', id, v);
        if ('titulaires' in req.body) {
          const r = setTitulaires(db, id, req.body.titulaires);
          if ('error' in r) throw new Error(r.error);
          // Titulaires choisis à la main : plus rien à confirmer dans « Pour bien démarrer ».
          db.prepare('UPDATE main.account SET titulaires_a_confirmer = 0 WHERE id = ?').run(id);
        }
      })();
    } catch (e) {
      return reply.code(400).send({ error: (e as Error).message });
    }
    reconcile(db);
    categorize(db);
    return { ok: true };
  });
  // Suppression : réservée à qui voit tout le compte et gère le foyer, ou en est titulaire.
  const refuseSuppression = (req: any, reply: any, id: number) => {
    if (refuseCompte(reply, id, 2)) return reply;
    if (!estGestion(req) && !estTitulaire(req, id)) return reply.code(403).send({ error: 'Seuls les membres qui gèrent le foyer, ou les titulaires du compte, peuvent le supprimer.' });
    return null;
  };
  app.get<{ Params: { id: string } }>('/api/accounts/:id/suppression', async (req, reply) => {
    const id = Number(req.params.id);
    if (refuseCompte(reply, id, 2)) return;
    const impact = impactSuppression(db, id);
    if (!impact) return reply.code(404).send({ error: 'Compte introuvable.' });
    return { ...impact, autorise: estGestion(req) || estTitulaire(req, id) };
  });
  app.delete<{ Params: { id: string }; Querystring: { ignorer_qonto?: string } }>('/api/accounts/:id', async (req, reply) => {
    const id = Number(req.params.id);
    if (refuseSuppression(req, reply, id)) return;
    const r = supprimerCompte(db, id, { ignorerQonto: req.query.ignorer_qonto === '1' || req.query.ignorer_qonto === 'true' });
    if (!r) return reply.code(404).send({ error: 'Compte introuvable.' });
    return { ok: true, ...r };
  });
  app.get<{ Params: { id: string } }>('/api/accounts/:id/balances', async (req, reply) =>
    refuseCompte(reply, Number(req.params.id), 1) ??
    db.prepare("SELECT id, date, montant, source FROM balance_snapshot WHERE account_id = ? AND source = 'manual' ORDER BY date DESC").all(Number(req.params.id)),
  );
  app.post<{ Params: { id: string }; Body: { date: string; montant: string | number } }>('/api/accounts/:id/balances', async (req, reply) => {
    if (refuseCompte(reply, Number(req.params.id), 2)) return;
    const montant = typeof req.body.montant === 'number' ? req.body.montant : parseAmountFr(String(req.body.montant));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(req.body.date ?? '')) return reply.code(400).send({ error: 'Date invalide.' });
    db.prepare(`INSERT INTO main.balance_snapshot (account_id, date, montant, source) VALUES (?, ?, ?, 'manual')
      ON CONFLICT (account_id, date, source) DO UPDATE SET montant = excluded.montant`).run(Number(req.params.id), req.body.date, montant);
    return { ok: true };
  });
  app.delete<{ Params: { id: string; sid: string } }>('/api/accounts/:id/balances/:sid', async (req, reply) => {
    if (refuseCompte(reply, Number(req.params.id), 2)) return;
    db.prepare("DELETE FROM main.balance_snapshot WHERE id = ? AND account_id = ? AND source = 'manual'").run(Number(req.params.sid), Number(req.params.id));
    return { ok: true };
  });
  app.get('/api/overview', async () => accounts360(db));

  // ---------------------------------------------------------------- Placements
  // Erreurs de saisie (vente supérieure à la quantité détenue, cours illisible...) → 400.
  const placement = async <T>(reply: any, fn: () => T) => {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof PlacementError) return reply.code(400).send({ error: e.message });
      throw e;
    }
  };
  app.get('/api/placements', async () => placementsOverview(db));
  app.get<{ Params: { id: string } }>('/api/placements/:id', async (req, reply) => accountPositions(db, Number(req.params.id)) ?? reply.code(404).send({ error: 'Compte introuvable.' }));
  app.put<{ Params: { id: string }; Body: { montant: number; date: string } }>('/api/placements/:id/liquidites', async (req, reply) =>
    placement(reply, () => (setCash(db, Number(req.params.id), req.body.montant, req.body.date), { ok: true })),
  );
  app.delete<{ Params: { id: string } }>('/api/placements/:id/positions', async (req, reply) =>
    placement(reply, () => ({ retirees: stopTracking(db, Number(req.params.id)) })),
  );
  app.get('/api/instruments', async () => listInstruments(db));
  app.post<{ Body: Record<string, unknown> }>('/api/instruments', async (req, reply) => placement(reply, () => ({ id: createInstrument(db, req.body) })));
  app.patch<{ Params: { id: string }; Body: Record<string, unknown> }>('/api/instruments/:id', async (req, reply) =>
    placement(reply, () => (updateInstrument(db, Number(req.params.id), req.body), { ok: true })),
  );
  app.delete<{ Params: { id: string } }>('/api/instruments/:id', async (req, reply) => placement(reply, () => (deleteInstrument(db, Number(req.params.id)), { ok: true })));
  app.get<{ Params: { id: string } }>('/api/instruments/:id/cours', async (req) => priceHistory(db, Number(req.params.id)));
  /** Saisie groupée : [{ instrument_id, cours }] à une même date. */
  app.post<{ Body: { date: string; cours: { instrument_id: number; cours: string | number }[] } }>('/api/cours', async (req, reply) =>
    placement(reply, () => {
      const items = (req.body.cours ?? []).filter((c) => c.cours !== '' && c.cours != null);
      db.transaction(() => items.forEach((c) => setPrice(db, Number(c.instrument_id), req.body.date, c.cours)))();
      return { ok: true, nb: items.length };
    }),
  );
  app.delete<{ Params: { id: string } }>('/api/cours/:id', async (req) => (db.prepare('DELETE FROM main.price_quote WHERE id = ?').run(Number(req.params.id)), { ok: true }));
  /** Quantité détenue d'un actif sur un compte ; un cours peut l'accompagner (même date). */
  app.put<{ Body: Record<string, unknown> }>('/api/positions', async (req, reply) =>
    placement(reply, () =>
      db.transaction(() => {
        const id = setPosition(db, req.body);
        if (req.body.cours != null && req.body.cours !== '') setPrice(db, Number(req.body.instrument_id), req.body.date, req.body.cours);
        return { id };
      })(),
    ),
  );
  app.delete<{ Params: { id: string } }>('/api/positions/:id', async (req) => (deletePosition(db, Number(req.params.id)), { ok: true }));

  // ---------------------------------------------------------------- Cartes
  app.get('/api/cards', async () => {
    const cards = db
      .prepare(`SELECT c.*, a.nom AS compte_nom, (SELECT MAX(date_op) FROM "transaction" t WHERE t.card_id = c.id) AS derniere_operation
        FROM card c JOIN account a ON a.id = c.account_id WHERE acces(c.account_id) >= 1 ORDER BY c.date_fin IS NOT NULL, c.nom`)
      .all() as any[];
    const modes = db.prepare('SELECT id, card_id, mode, date_effet FROM card_mode ORDER BY date_effet').all() as any[];
    return cards.map((c) => ({ ...c, modes: modes.filter((m) => m.card_id === c.id) }));
  });
  app.post<{ Body: Record<string, any> }>('/api/cards', async (req, reply) => {
    const b = req.body;
    if (badPorteur(b)) return reply.code(400).send({ error: 'Porteur inconnu : ajoutez cette personne dans la configuration.' });
    const numero = String(b.numero_masque ?? '').replace(/\s/g, '');
    if (!/^\d{4}\*{4,}\d{4}$/.test(numero) || !b.account_id) return reply.code(400).send({ error: 'Numéro de carte masqué et compte obligatoires.' });
    const id = db.transaction(() => {
      const cardId = insert(db, 'card', { ...pick(b, CARD_FIELDS), numero_masque: numero, last4: numero.slice(-4), nom: b.nom || `Carte … ${numero.slice(-4)}`, libelle_compte: b.libelle_compte ?? null });
      db.prepare('INSERT INTO main.card_mode (card_id, mode, date_effet) VALUES (?, ?, ?)').run(cardId, b.mode === 'immediate' ? 'immediate' : 'deferred', b.date_effet || '1900-01-01');
      return cardId;
    })();
    reconcile(db);
    return { id };
  });
  app.patch<{ Params: { id: string }; Body: Record<string, unknown> }>('/api/cards/:id', async (req, reply) => {
    if (badPorteur(req.body)) return reply.code(400).send({ error: 'Porteur inconnu : ajoutez cette personne dans la configuration.' });
    update(db, 'card', Number(req.params.id), pick(req.body, CARD_FIELDS));
    reconcile(db);
    return { ok: true };
  });
  app.post<{ Params: { id: string }; Body: { mode: string; date_effet: string } }>('/api/cards/:id/modes', async (req, reply) => {
    if (!['deferred', 'immediate'].includes(req.body.mode) || !/^\d{4}-\d{2}-\d{2}$/.test(req.body.date_effet ?? ''))
      return reply.code(400).send({ error: 'Mode et date d’effet obligatoires.' });
    db.prepare('INSERT INTO main.card_mode (card_id, mode, date_effet) VALUES (?, ?, ?) ON CONFLICT (card_id, date_effet) DO UPDATE SET mode = excluded.mode').run(
      Number(req.params.id), req.body.mode, req.body.date_effet,
    );
    reconcile(db);
    return { ok: true };
  });
  app.delete<{ Params: { id: string; mid: string } }>('/api/cards/:id/modes/:mid', async (req, reply) => {
    const n = db.prepare('SELECT COUNT(*) FROM card_mode WHERE card_id = ?').pluck().get(Number(req.params.id)) as number;
    if (n <= 1) return reply.code(400).send({ error: 'Une carte garde au moins un mode.' });
    db.prepare('DELETE FROM main.card_mode WHERE id = ? AND card_id = ?').run(Number(req.params.mid), Number(req.params.id));
    reconcile(db);
    return { ok: true };
  });

  // ---------------------------------------------------------------- Catégories et règles
  app.get('/api/categories', async () => db.prepare('SELECT * FROM category ORDER BY nom').all());
  app.post<{ Body: Record<string, unknown> }>('/api/categories', async (req, reply) => {
    const v = pick(req.body, CATEGORY_FIELDS);
    if (!v.nom) return reply.code(400).send({ error: 'Nom obligatoire.' });
    if (invalidIcone(v)) return reply.code(400).send(ICONE_ERROR);
    return { id: insert(db, 'category', v) };
  });
  app.patch<{ Params: { id: string }; Body: Record<string, unknown> }>('/api/categories/:id', async (req, reply) => {
    const v = pick(req.body, CATEGORY_FIELDS);
    if (invalidIcone(v)) return reply.code(400).send(ICONE_ERROR);
    update(db, 'category', Number(req.params.id), v);
    return { ok: true };
  });
  // Suppression et fusion : touchent les opérations de tout le foyer, réservées aux membres qui le gèrent.
  const REFUS_CATEGORIE = { error: 'Seuls les membres qui gèrent le foyer peuvent supprimer ou fusionner une catégorie.' };
  app.get<{ Params: { id: string } }>('/api/categories/:id/usage', async (req, reply) =>
    estGestion(req) ? categoryUsage(db, Number(req.params.id)) : reply.code(403).send(REFUS_CATEGORIE));
  app.delete<{ Params: { id: string }; Querystring: { vers?: string } }>('/api/categories/:id', async (req, reply) => {
    if (!estGestion(req)) return reply.code(403).send(REFUS_CATEGORIE);
    try {
      const vers = Number(req.query.vers);
      if (req.query.vers) mergeCategory(db, Number(req.params.id), vers);
      else deleteCategory(db, Number(req.params.id));
    } catch (e) {
      if (e instanceof CategoryError) return reply.code(400).send({ error: e.message });
      throw e;
    }
    return { ok: true, ...categorize(db) };
  });

  // ---------------------------------------------------------------- Personnes du foyer
  app.get('/api/personnes', async () => listPersonnes(db, { visibles: true }));
  app.post<{ Body: { nom?: string } }>('/api/personnes', async (req, reply) => {
    if (refuseHorsGestion(req, reply)) return;
    const r = createPersonne(db, req.body?.nom);
    return typeof r === 'number' ? { id: r } : reply.code(400).send(r);
  });
  app.patch<{ Params: { id: string }; Body: { nom?: string } }>('/api/personnes/:id', async (req, reply) => {
    if (refuseHorsGestion(req, reply)) return;
    const r = renamePersonne(db, Number(req.params.id), req.body?.nom);
    return 'error' in r ? reply.code(400).send(r) : r;
  });
  app.delete<{ Params: { id: string } }>('/api/personnes/:id', async (req, reply) => {
    if (refuseHorsGestion(req, reply)) return;
    const r = deletePersonne(db, Number(req.params.id));
    return 'error' in r ? reply.code(400).send(r) : r;
  });

  // ---------------------------------------------------------------- Import
  /** Qui a importé : affiché dans l'historique des imports. */
  const importePar = (batches: number[], utilisateurId: number | undefined) => {
    const set = db.prepare('UPDATE main.import_batch SET utilisateur_id = ? WHERE id = ?');
    for (const id of batches) set.run(utilisateurId ?? null, id);
  };
  app.post<{ Body: { files: UploadedFile[] } }>('/api/import/preview', async (req) => previewImport(db, req.body.files ?? []));
  app.post<{ Body: { files: UploadedFile[] } }>('/api/import', async (req, reply) => {
    try {
      const r = commitImport(db, req.body.files ?? []);
      importePar(r.batches, req.utilisateur?.id);
      return r;
    } catch (e) {
      if (e instanceof ImportError) return reply.code(409).send({ error: e.message });
      throw e;
    }
  });
  // ---------------------------------------------------------------- Qonto (API)
  const qontoFail = (reply: { code: (n: number) => { send: (b: unknown) => unknown } }, e: unknown) => {
    if (e instanceof QontoError) return reply.code(e.status === 409 ? 409 : 502).send({ error: e.message });
    if (e instanceof ImportError) return reply.code(409).send({ error: e.message });
    throw e;
  };
  app.get('/api/qonto', async (req) => {
    const c = qontoCredentials(db);
    const derniere = db.prepare("SELECT MAX(importe_le) FROM import_batch WHERE format = 'qonto-api' AND statut = 'imported'").pluck().get() as string | null;
    return { connecte: !!c, source: c?.source ?? null, login: estGestion(req) ? (c?.login ?? null) : null, derniereSynchro: derniere ?? null, ignores: qontoIgnores(db) };
  });
  // Comptes Qonto laissés de côté par la synchronisation (compte supprimé de Budgeto, compte sans intérêt).
  app.post<{ Body: { iban?: string } }>('/api/qonto/ignores', async (req, reply) => {
    if (refuseHorsGestion(req, reply)) return;
    const iban = String(req.body?.iban ?? '').trim();
    if (!iban) return reply.code(400).send({ error: 'IBAN obligatoire.' });
    setQontoIgnore(db, iban, true);
    return { ok: true, ignores: qontoIgnores(db) };
  });
  app.delete<{ Params: { iban: string } }>('/api/qonto/ignores/:iban', async (req, reply) => {
    if (refuseHorsGestion(req, reply)) return;
    setQontoIgnore(db, req.params.iban, false);
    return { ok: true, ignores: qontoIgnores(db) };
  });
  app.put<{ Body: { login?: string; secret?: string } }>('/api/qonto', async (req, reply) => {
    if (refuseHorsGestion(req, reply)) return;
    const login = String(req.body?.login ?? '').trim();
    const secret = String(req.body?.secret ?? '').trim();
    if (!login || !secret) return reply.code(400).send({ error: 'Identifiant et clé secrète obligatoires.' });
    try {
      // On vérifie la clé avant de l'enregistrer.
      const comptes = await fetchBankAccounts(fetch as unknown as Fetcher, { login, secret });
      saveQontoCredentials(db, { login, secret });
      return { ok: true, comptes: comptes.map((c) => ({ nom: c.name, iban: c.iban })) };
    } catch (e) {
      return qontoFail(reply, e);
    }
  });
  app.delete('/api/qonto', async (req, reply) => {
    if (refuseHorsGestion(req, reply)) return;
    saveQontoCredentials(db, null);
    return { ok: true };
  });
  app.post('/api/qonto/preview', async (_req, reply) => {
    try {
      return await previewQonto(db);
    } catch (e) {
      return qontoFail(reply, e);
    }
  });
  app.post('/api/qonto/sync', async (req, reply) => {
    try {
      const r = await syncQonto(db);
      importePar(r.batches, req.utilisateur?.id);
      return { nouvelles: r.nouvelles, batches: r.batches, categorisation: r.categorisation };
    } catch (e) {
      return qontoFail(reply, e);
    }
  });
  app.get('/api/imports', async (req) => importsVisibles(req).map(({ comptes, ...b }) => ({ ...b, annulable: peutAnnuler(req, b, comptes) })));
  app.post<{ Params: { id: string } }>('/api/imports/:id/cancel', async (req, reply) => {
    const b = importsVisibles(req).find((x) => x.id === Number(req.params.id));
    if (!b) return reply.code(404).send({ error: 'Import introuvable.' });
    if (!peutAnnuler(req, b, b.comptes))
      return reply.code(403).send({ error: 'Seuls la personne qui a importé, les titulaires des comptes concernés ou un membre qui gère le foyer annulent cet import.' });
    if (b.statut === 'imported') cancelImport(db, b.id);
    return { ok: true };
  });

  // ---------------------------------------------------------------- Transactions
  app.get<{ Querystring: Record<string, unknown> }>('/api/transactions', async (req) => listTransactions(db, filtersFromQuery(req.query)));
  app.get<{ Querystring: Record<string, unknown> }>('/api/transactions/groupes', async (req) => groupTransactions(db, filtersFromQuery(req.query)));
  app.get<{ Querystring: Record<string, unknown> }>('/api/transactions/export', async (req, reply) => {
    reply.header('content-type', 'text/csv; charset=utf-8');
    reply.header('content-disposition', `attachment; filename="budgeto-transactions-${new Date().toISOString().slice(0, 10)}.csv"`);
    return exportTransactionsCsv(db, filtersFromQuery(req.query));
  });
  // Catégorie de plusieurs opérations à la fois (choisie à la main, ou « auto » : retour au calcul).
  app.post<{ Body: { ids?: number[]; category_id?: number | 'auto' | null } }>('/api/transactions/categorie', async (req, reply) => {
    const ids = [...new Set((req.body?.ids ?? []).map(Number).filter((x) => Number.isInteger(x) && x > 0))];
    if (!ids.length) return reply.code(400).send({ error: 'Aucune opération choisie.' });
    if (ids.some((id) => !voitOperation(db, id))) return reply.code(404).send({ error: 'Opération introuvable.' });
    const c = req.body?.category_id;
    if (c !== 'auto' && c != null && !db.prepare('SELECT 1 FROM category WHERE id = ?').get(Number(c))) return reply.code(400).send({ error: 'Catégorie introuvable.' });
    const set =
      c === 'auto'
        ? db.prepare("UPDATE main.\"transaction\" SET category_source = NULL WHERE id = ?")
        : db.prepare("UPDATE main.\"transaction\" SET category_id = ?, category_source = 'manual' WHERE id = ?");
    db.transaction(() => {
      for (const id of ids) c === 'auto' ? set.run(id) : set.run(c == null ? null : Number(c), id);
    })();
    return { modifiees: ids.length, ...categorize(db) };
  });
  app.patch<{ Params: { id: string }; Body: Record<string, any> }>('/api/transactions/:id', async (req, reply) => {
    const id = Number(req.params.id);
    if (refuseOperation(reply, id)) return;
    const b = req.body;
    const v: Record<string, unknown> = pick(b, ['libelle_perso', 'note'] as const);
    if ('a_verifier' in b) v.a_verifier = b.a_verifier ? 1 : 0;
    let needsReconcile = false;
    let needsCategorize = false;
    if ('category_id' in b) {
      if (b.category_id === 'auto') {
        // Retour à la catégorie automatique (tiers du carnet, compte, ou proposition).
        v.category_source = null;
        needsCategorize = true;
      } else {
        v.category_id = b.category_id || null;
        v.category_source = 'manual';
      }
    }
    // « Oui, toujours » : le tiers de l'opération retient la catégorie, pour ses autres opérations et les suivantes.
    if (b.apprendre && b.category_id && b.category_id !== 'auto') {
      const t = db.prepare('SELECT libelle_brut FROM "transaction" WHERE id = ?').get(id) as { libelle_brut: string };
      try {
        apprendre(db, t.libelle_brut, Number(b.category_id));
      } catch (e) {
        if (e instanceof MarchandError) return reply.code(400).send({ error: e.message });
        throw e;
      }
      // C'est le tiers qui porte désormais la catégorie de cette opération.
      v.category_source = null;
      needsCategorize = true;
    }
    if ('type' in b) {
      if (b.type === 'auto' || b.type == null) {
        v.type_manuel = 0;
        needsReconcile = true;
      } else {
        if (!['normal', 'transfert_interne', 'reglement_carte'].includes(b.type)) return reply.code(400).send({ error: 'Type inconnu.' });
        v.type = b.type;
        v.type_manuel = 1;
      }
    }
    // Personne : un identifiant ou null (partagée) fixé à la main ; « auto » revient au calcul (carte, titulaire…).
    if ('personne_id' in b) {
      if (b.personne_id === 'auto') {
        v.personne_manuelle = 0;
        needsReconcile = true;
      } else {
        if (b.personne_id != null && !personneExists(db, Number(b.personne_id))) return reply.code(400).send({ error: 'Personne inconnue : ajoutez-la dans la configuration.' });
        v.personne_id = b.personne_id == null ? null : Number(b.personne_id);
        v.personne_manuelle = 1;
      }
    }
    // Charge fixe : un rattachement à la main n'est plus recalculé ; « auto » revient au motif.
    let needsMatch = false;
    if ('recurring_id' in b) {
      if (b.recurring_id === 'auto') {
        v.recurring_manuel = 0;
        needsMatch = true;
      } else {
        if (b.recurring_id != null && !getRecurring(db, Number(b.recurring_id))) return reply.code(400).send({ error: 'Charge fixe inconnue.' });
        v.recurring_id = b.recurring_id == null || b.recurring_id === '' ? null : Number(b.recurring_id);
        v.recurring_manuel = 1;
      }
    }
    // Autre compte (contrepartie) : un compte visible, « aucun » (null : opération avec l'extérieur) ou « auto ».
    // Le choix remplace la paire confirmée à la main où figurait l'opération. Vers un compte externe, `motif` le
    // fait reconnaître aussi dans les autres libellés (motif du compte) : c'est alors lui qui porte l'opération.
    if ('contrepartie_id' in b) {
      const t = db.prepare('SELECT account_id, card_id, libelle_brut FROM "transaction" WHERE id = ?').get(id) as { account_id: number; card_id: number | null; libelle_brut: string };
      if (b.contrepartie_id === 'auto') v.contrepartie_manuelle = null;
      else if (b.contrepartie_id == null || b.contrepartie_id === 0) v.contrepartie_manuelle = 0;
      else {
        const autre = Number(b.contrepartie_id);
        const a = db.prepare('SELECT id, nature FROM account WHERE id = ?').get(autre) as { id: number; nature: string } | undefined;
        if (!a || acces(a.id) < 1) return reply.code(400).send({ error: 'Compte inconnu.' });
        if (a.id === t.account_id) return reply.code(400).send({ error: 'L’autre compte doit être différent du compte de l’opération.' });
        if (t.card_id) return reply.code(400).send({ error: 'Une opération carte n’a pas d’autre compte.' });
        v.contrepartie_manuelle = a.id;
        const motif = typeof b.motif === 'string' ? b.motif.trim() : '';
        if (motif && a.nature === 'external') {
          if (refuseCompte(reply, a.id, 2)) return;
          db.prepare('UPDATE main.account SET motif_libelle = ? WHERE id = ?').run(motif, a.id);
          const norm = (x: string) => x.toUpperCase().replace(/\s/g, '');
          if (norm(t.libelle_brut).includes(norm(motif))) v.contrepartie_manuelle = null;
        }
      }
      db.prepare('DELETE FROM main.transfer_link WHERE confirme = 1 AND (tx_out_id = ? OR tx_in_id = ?)').run(id, id);
      needsReconcile = true;
      needsCategorize = true;
    }
    update(db, 'transaction', id, v);
    if (needsReconcile) reconcile(db);
    else if (needsMatch) matchRecurring(db);
    if (needsCategorize) categorize(db);
    return db
      .prepare(`SELECT t.*, ${CONTREPARTIE_COLONNES} FROM "transaction" t LEFT JOIN account ca ON ca.id = t.contrepartie_id WHERE t.id = ?`)
      .get(id);
  });

  // ---------------------------------------------------------------- Découpage d'une transaction
  app.get<{ Params: { id: string } }>('/api/transactions/:id/splits', async (req, reply) => refuseOperation(reply, Number(req.params.id)) ?? getSplits(db, Number(req.params.id)));
  app.put<{ Params: { id: string }; Body: { parts: SplitPart[] } }>('/api/transactions/:id/splits', async (req, reply) => {
    if (refuseOperation(reply, Number(req.params.id))) return;
    try {
      setSplits(db, Number(req.params.id), req.body.parts ?? []);
      return getSplits(db, Number(req.params.id));
    } catch (e) {
      if (e instanceof SplitError) return reply.code(400).send({ error: e.message });
      throw e;
    }
  });

  // ---------------------------------------------------------------- Carnet des tiers
  const marchandFail = (reply: any, e: unknown) => {
    if (e instanceof MarchandError) return reply.code(400).send({ error: e.message });
    throw e;
  };
  app.get('/api/marchands', async () => listMarchands(db));
  // Motif proposé pour reconnaître un compte ou une charge dans un libellé (libellé sans date ni référence).
  app.get<{ Querystring: { libelle?: string } }>('/api/rules/pattern', async (req) => ({ valeur: suggestPattern(req.query.libelle ?? '') }));
  app.post<{ Body: MarchandInput }>('/api/marchands', async (req, reply) => {
    try {
      const id = createMarchand(db, { ...req.body, enseigne: null, origine: 'manuel' });
      return { id, ...categorize(db) };
    } catch (e) {
      return marchandFail(reply, e);
    }
  });
  // Ce que des règles de libellé rattacheraient au tiers, avant de les enregistrer.
  app.post<{ Body: { id?: number | null; conditions?: unknown } }>('/api/marchands/apercu', async (req, reply) => {
    const id = req.body?.id != null ? Number(req.body.id) : null;
    if (id != null && !marchandVisible(db, id)) return reply.code(404).send({ error: 'Tiers inconnu.' });
    try {
      return apercuConditions(db, id, req.body?.conditions ?? []);
    } catch (e) {
      return marchandFail(reply, e);
    }
  });
  app.patch<{ Params: { id: string }; Body: MarchandInput }>('/api/marchands/:id', async (req, reply) => {
    if (!marchandVisible(db, Number(req.params.id))) return reply.code(404).send({ error: 'Tiers inconnu.' });
    try {
      updateMarchand(db, Number(req.params.id), req.body ?? {});
      return categorize(db);
    } catch (e) {
      return marchandFail(reply, e);
    }
  });
  app.post<{ Params: { id: string }; Body: { vers?: number } }>('/api/marchands/:id/fusion', async (req, reply) => {
    if (!marchandVisible(db, Number(req.params.id)) || !marchandVisible(db, Number(req.body?.vers))) return reply.code(404).send({ error: 'Tiers inconnu.' });
    try {
      fusionnerMarchands(db, Number(req.params.id), Number(req.body?.vers));
      return categorize(db);
    } catch (e) {
      return marchandFail(reply, e);
    }
  });
  app.delete<{ Params: { id: string } }>('/api/marchands/:id', async (req, reply) => {
    if (!marchandVisible(db, Number(req.params.id))) return reply.code(404).send({ error: 'Tiers inconnu.' });
    deleteMarchand(db, Number(req.params.id));
    return categorize(db);
  });
  // L'annuaire livré avec l'application : il ne fait que proposer, on peut le consulter.
  app.get('/api/annuaire', async () => {
    const cat = categoriesParCle(db);
    return ANNUAIRE.map((e) => ({ nom: e.nom, enseigne: e.enseigne, variantes: e.variantes.split('|').map((v) => v.trim()), category_id: cat(e.cle) }));
  });

  // ---------------------------------------------------------------- Catégorisation : vue d'ensemble
  app.get('/api/categorisation', async () => categorisationOverview(db));

  // ---------------------------------------------------------------- Revue des catégories, par tiers
  const filtresRevue = (q: Record<string, string | undefined>): FiltresRevue => ({
    q: q.q || undefined,
    from: /^\d{4}-\d{2}-\d{2}$/.test(q.from ?? '') ? q.from : undefined,
    to: /^\d{4}-\d{2}-\d{2}$/.test(q.to ?? '') ? q.to : undefined,
    account: Number(q.account) > 0 ? Number(q.account) : undefined,
    card: Number(q.card) > 0 ? Number(q.card) : undefined,
  });
  app.get<{ Querystring: Record<string, string | undefined> }>('/api/revue', async (req) => groupesARevoir(db, filtresRevue(req.query)));
  app.post<{ Body: { decisions?: DecisionRevue[] } }>('/api/revue', async (req, reply) => {
    try {
      const annulation = validerRevue(db, req.body?.decisions ?? []);
      return { annulation, ...categorize(db) };
    } catch (e) {
      return marchandFail(reply, e);
    }
  });
  app.post<{ Body: { marchands?: number[]; operations?: number[] } }>('/api/revue/annuler', async (req) => {
    annulerRevue(db, req.body ?? {});
    return categorize(db);
  });
  // Tout le reste sans catégorie (selon les filtres, passés en paramètres de requête) dans une catégorie, sans tiers.
  app.post<{ Querystring: Record<string, string | undefined>; Body: { categoryId?: number } }>('/api/revue/reste', async (req, reply) => {
    try {
      const n = classerReste(db, filtresRevue(req.query), Number(req.body?.categoryId));
      return { classees: n, ...categorize(db) };
    } catch (e) {
      return marchandFail(reply, e);
    }
  });

  // ---------------------------------------------------------------- Correspondances des catégories d'import
  // Elles touchent les opérations de tout le foyer : réservées aux membres qui le gèrent pour les modifications.
  const REFUS_CORRESPONDANCE = { error: 'Seuls les membres qui gèrent le foyer peuvent modifier les correspondances d’import.' };
  app.get('/api/correspondances', async () => listerCorrespondances(db));
  app.put<{ Body: { source?: string; code?: string; category_id?: number | null; ignoree?: boolean; creer?: boolean } }>('/api/correspondances', async (req, reply) => {
    if (!estGestion(req)) return reply.code(403).send(REFUS_CORRESPONDANCE);
    const b = req.body ?? {};
    const choix: Choix | null = b.ignoree ? { ignoree: true } : b.creer ? { creer: true } : b.category_id ? { categoryId: Number(b.category_id) } : null;
    if (!choix) return reply.code(400).send({ error: 'Choisissez une catégorie, ou ignorez ce code.' });
    try {
      const r = definirCorrespondance(db, String(b.source ?? ''), String(b.code ?? ''), choix);
      return { ...r, ...categorize(db) };
    } catch (e) {
      if (e instanceof CorrespondanceError) return reply.code(400).send({ error: e.message });
      throw e;
    }
  });
  app.delete<{ Querystring: { source?: string; code?: string } }>('/api/correspondances', async (req, reply) => {
    if (!estGestion(req)) return reply.code(403).send(REFUS_CORRESPONDANCE);
    if (!req.query.source) return reply.code(400).send({ error: 'Source obligatoire.' });
    retablirCorrespondance(db, req.query.source, req.query.code || undefined);
    return categorize(db);
  });

  // ---------------------------------------------------------------- Statistiques
  app.get<{ Querystring: Record<string, string> }>('/api/stats', async (req, reply) => {
    const ok = /^\d{4}-\d{2}(-\d{2})?$/;
    const { from, to } = req.query;
    if (!ok.test(from ?? '') || !ok.test(to ?? '') || from > to) return reply.code(400).send({ error: 'Période invalide (AAAA-MM ou AAAA-MM-JJ).' });
    return stats(db, {
      from,
      to,
      accounts: nums(req.query.accounts),
      categories: nums(req.query.categories),
      parent: req.query.parent ? Number(req.query.parent) : undefined,
      q: req.query.q || undefined,
      personnes: personnesParam(req.query.personnes),
    });
  });
  // Qui alimente les comptes partagés (plusieurs titulaires) : entrées d'argent par personne.
  app.get<{ Querystring: Record<string, string> }>('/api/alimentation', async (req, reply) => {
    const ok = /^\d{4}-\d{2}(-\d{2})?$/;
    const { from, to } = req.query;
    if (!ok.test(from ?? '') || !ok.test(to ?? '') || from > to) return reply.code(400).send({ error: 'Période invalide (AAAA-MM ou AAAA-MM-JJ).' });
    return alimentation(db, from, to, nums(req.query.accounts));
  });

  // ---------------------------------------------------------------- Budgets
  app.get<{ Querystring: { mois?: string } }>('/api/budgets', async (req, reply) => {
    const mois = req.query.mois ?? new Date().toISOString().slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(mois)) return reply.code(400).send({ error: 'Mois invalide (AAAA-MM).' });
    return budgetsForMonth(db, mois, moiDe(req));
  });
  app.put<{ Body: { category_id: number; mois_debut: string; montant: number | string } }>('/api/budgets', async (req, reply) => {
    const { category_id, mois_debut } = req.body;
    if (!category_id || !/^\d{4}-\d{2}$/.test(mois_debut ?? '')) return reply.code(400).send({ error: 'Catégorie et mois de début obligatoires.' });
    let montant: number;
    try {
      montant = typeof req.body.montant === 'number' ? req.body.montant : Math.abs(parseAmountFr(String(req.body.montant)));
    } catch (e) {
      return reply.code(400).send({ error: (e as Error).message.startsWith('Personne') ? (e as Error).message : 'Montant illisible.' });
    }
    // Un budget de niveau 1 couvre ses sous-catégories : on évite de compter deux fois la même dépense.
    if (montant > 0) {
      const cat = db.prepare('SELECT id, parent_id FROM category WHERE id = ?').get(category_id) as { id: number; parent_id: number | null } | undefined;
      if (!cat) return reply.code(400).send({ error: 'Catégorie inconnue.' });
      const active = new Set(activeBudgets(db, mois_debut, moiDe(req)).map((b) => b.category_id));
      if (cat.parent_id && active.has(cat.parent_id)) return reply.code(400).send({ error: 'Sa catégorie parente a déjà un budget, qui la couvre.' });
      const children = db.prepare('SELECT id FROM category WHERE parent_id = ?').pluck().all(cat.id) as number[];
      if (children.some((c) => active.has(c))) return reply.code(400).send({ error: 'Une de ses sous-catégories a déjà un budget : arrêtez-le d’abord.' });
    }
    setBudget(db, Number(category_id), mois_debut, montant, moiDe(req));
    return { ok: true };
  });
  app.get<{ Params: { id: string } }>('/api/budgets/:id/history', async (req) => budgetHistory(db, Number(req.params.id), moiDe(req)));

  // ---------------------------------------------------------------- Charges fixes (V3)
  const recurringBody = (b: Record<string, any>): RecurringInput => {
    const v: RecurringInput = {};
    for (const k of ['nom', 'libelle_op', 'libelle_valeur', 'periodicite', 'mois_debut', 'mois_fin', 'note', 'sens'] as const) if (k in b) (v as any)[k] = b[k] === '' ? null : b[k];
    for (const k of ['account_id', 'category_id', 'jour'] as const) if (k in b) (v as any)[k] = b[k] === '' || b[k] == null ? null : Number(b[k]);
    for (const k of ['montant_attendu', 'tolerance'] as const)
      if (k in b) {
        const x = b[k];
        (v as any)[k] = x === '' || x == null ? null : typeof x === 'number' ? x : Math.abs(parseAmountFr(String(x)));
      }
    if ('actif' in b) v.actif = !!b.actif;
    if ('repartition' in b) {
      const r = b.repartition && typeof b.repartition === 'object' ? (b.repartition as Record<string, number>) : null;
      if (r) {
        const inconnues = Object.keys(r).filter((k) => !findPersonne(db, k));
        if (inconnues.length) throw new Error(`Personne inconnue : ${inconnues.join(', ')}. Ajoutez-la dans la configuration.`);
        v.repartition = Object.fromEntries(Object.entries(r).map(([k, x]) => [findPersonne(db, k)!, x]));
      } else v.repartition = null;
    }
    return v;
  };
  const sensOf = (v: unknown): Sens => (v === 'credit' ? 'credit' : 'debit');
  // `sens=credit` : revenus fixes ; par défaut, charges fixes.
  app.get<{ Querystring: { mois?: string; sens?: string } }>('/api/recurring', async (req, reply) => {
    const mois = req.query.mois ?? new Date().toISOString().slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(mois)) return reply.code(400).send({ error: 'Mois invalide (AAAA-MM).' });
    return recurringOverview(db, mois, undefined, sensOf(req.query.sens));
  });
  app.get<{ Querystring: { mois?: string } }>('/api/budget/balance', async (req, reply) => {
    const mois = req.query.mois ?? new Date().toISOString().slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(mois)) return reply.code(400).send({ error: 'Mois invalide (AAAA-MM).' });
    return monthBalance(db, mois, undefined, moiDe(req) || undefined);
  });
  // ---------------------------------------------------------------- Pilotage (pots, projets, année)
  const moisOk = (m: unknown): m is string => typeof m === 'string' && /^\d{4}-\d{2}$/.test(m);
  app.get<{ Querystring: { mois?: string } }>('/api/budget/pilotage', async (req, reply) => {
    const mois = req.query.mois ?? new Date().toISOString().slice(0, 7);
    if (!moisOk(mois)) return reply.code(400).send({ error: 'Mois invalide (AAAA-MM).' });
    return pilotageMois(db, mois, undefined, moiDe(req) || undefined);
  });
  app.get<{ Querystring: { annee?: string } }>('/api/budget/annee', async (req, reply) => {
    const annee = Number(req.query.annee ?? new Date().getFullYear());
    if (!Number.isInteger(annee) || annee < 2000 || annee > 2100) return reply.code(400).send({ error: 'Année invalide.' });
    return pilotageAnnee(db, annee, undefined, moiDe(req) || undefined);
  });
  app.put<{ Body: { mois_debut?: string; montant?: number | string } }>('/api/budget/epargne', async (req, reply) => {
    const montant = typeof req.body?.montant === 'number' ? req.body.montant : cents(req.body?.montant);
    if (!moisOk(req.body?.mois_debut) || montant == null || montant < 0) return reply.code(400).send({ error: 'Mois de début et montant obligatoires.' });
    setObjectifEpargne(db, req.body.mois_debut, montant, moiDe(req));
    return { ok: true };
  });
  app.get('/api/budget/reglages', async () => ({ seuil: seuilAchatPonctuel(db) }));
  app.put<{ Body: { seuil?: number | string } }>('/api/budget/reglages', async (req, reply) => {
    if (refuseHorsGestion(req, reply)) return;
    const seuil = typeof req.body?.seuil === 'number' ? req.body.seuil : cents(req.body?.seuil);
    if (seuil == null || seuil < 100) return reply.code(400).send({ error: 'Seuil d’achat ponctuel : 1 € au moins.' });
    setSeuilAchatPonctuel(db, seuil);
    return { ok: true };
  });
  const projetBody = (b: Record<string, any>): ProjetInput => {
    const v: ProjetInput = {};
    if ('nom' in b) v.nom = String(b.nom ?? '');
    if ('icone' in b) v.icone = b.icone ? String(b.icone) : null;
    for (const k of ['montant', 'part'] as const) if (k in b) v[k] = typeof b[k] === 'number' ? Math.round(b[k]) : cents(b[k]);
    if ('mois_debut' in b) v.mois_debut = b.mois_debut ? String(b.mois_debut) : undefined;
    for (const k of ['mois_cible', 'cloture'] as const) if (k in b) v[k] = b[k] ? String(b[k]) : null;
    return v;
  };
  const projetDeLaVue = (req: any, reply: any) => {
    const p = getProjet(db, Number(req.params.id));
    if (!p || p.personne_id !== moiDe(req)) {
      reply.code(404).send({ error: 'Projet introuvable.' });
      return null;
    }
    return p;
  };
  app.get<{ Querystring: { mois?: string } }>('/api/projets', async (req, reply) => {
    const mois = req.query.mois ?? new Date().toISOString().slice(0, 7);
    if (!moisOk(mois)) return reply.code(400).send({ error: 'Mois invalide (AAAA-MM).' });
    return listProjets(db, moiDe(req)).map((p) => etatProjet(db, p, mois));
  });
  app.post<{ Body: Record<string, any> }>('/api/projets', async (req, reply) => {
    const v = projetBody(req.body ?? {});
    const err = validateProjet(v);
    if (err) return reply.code(400).send({ error: err });
    return { id: createProjet(db, v, moiDe(req)) };
  });
  app.patch<{ Params: { id: string }; Body: Record<string, any> }>('/api/projets/:id', async (req, reply) => {
    const p = projetDeLaVue(req, reply);
    if (!p) return;
    const v = projetBody(req.body ?? {});
    const err = validateProjet({ ...p, ...v }, true);
    if (err) return reply.code(400).send({ error: err });
    updateProjet(db, p.id, v);
    return { ok: true };
  });
  app.delete<{ Params: { id: string } }>('/api/projets/:id', async (req, reply) => {
    const p = projetDeLaVue(req, reply);
    if (!p) return;
    deleteProjet(db, p.id);
    return { ok: true };
  });
  app.post<{ Params: { id: string }; Body: { choix?: Financement | null; projet_id?: number; mois?: number } }>('/api/transactions/:id/financement', async (req, reply) => {
    const id = Number(req.params.id);
    if (refuseOperation(reply, id)) return;
    const choix = req.body?.choix ?? null;
    if (choix != null && !['projet', 'etale', 'epargne', 'mois'].includes(choix)) return reply.code(400).send({ error: 'Choix inconnu.' });
    const err = financer(db, id, choix, { projetId: req.body?.projet_id, mois: req.body?.mois, personne: moiDe(req) });
    if (err) return reply.code(400).send({ error: err });
    return { ok: true };
  });
  app.post<{ Body: Record<string, any> }>('/api/recurring', async (req, reply) => {
    let v: RecurringInput;
    try {
      v = recurringBody(req.body ?? {});
    } catch (e) {
      return reply.code(400).send({ error: (e as Error).message.startsWith('Personne') ? (e as Error).message : 'Montant illisible.' });
    }
    const err = validateRecurring(v);
    if (err) return reply.code(400).send({ error: err });
    const id = createRecurring(db, v);
    if (req.body?.ignorer) ignoreDetected(db, String(req.body.ignorer));
    return { id };
  });
  app.patch<{ Params: { id: string }; Body: Record<string, any> }>('/api/recurring/:id', async (req, reply) => {
    const cur = getRecurring(db, Number(req.params.id));
    if (!cur) return reply.code(404).send({ error: 'Charge ou revenu fixe inconnu.' });
    let v: RecurringInput;
    try {
      v = recurringBody(req.body ?? {});
    } catch (e) {
      return reply.code(400).send({ error: (e as Error).message.startsWith('Personne') ? (e as Error).message : 'Montant illisible.' });
    }
    const err = validateRecurring({ ...cur, ...v });
    if (err) return reply.code(400).send({ error: err });
    updateRecurring(db, cur.id, v);
    return { ok: true };
  });
  app.delete<{ Params: { id: string } }>('/api/recurring/:id', async (req) => {
    deleteRecurring(db, Number(req.params.id));
    return { ok: true };
  });
  app.post<{ Body: { libelle_op?: 'contient' | 'commence' | 'egal'; libelle_valeur?: string; account_id?: number | null; id?: number; sens?: string } }>('/api/recurring/preview', async (req) =>
    previewRecurring(
      db,
      { libelle_op: req.body.libelle_op ?? 'contient', libelle_valeur: req.body.libelle_valeur ?? '', account_id: req.body.account_id ?? null, sens: sensOf(req.body.sens) },
      req.body.id,
    ),
  );
  app.get<{ Querystring: { sens?: string } }>('/api/recurring/detect', async (req) => detectRecurring(db, sensOf(req.query.sens)));
  app.post<{ Body: { cle: string } }>('/api/recurring/ignore', async (req, reply) => {
    if (!req.body?.cle) return reply.code(400).send({ error: 'Clé manquante.' });
    ignoreDetected(db, req.body.cle);
    return { ok: true };
  });

  // ---------------------------------------------------------------- Anomalies et transferts
  app.get('/api/anomalies', async () => anomaliesVisibles());
  app.get<{ Querystring: { masquer?: string } }>('/api/anomalies/diagnostic', async (req, reply) => {
    // Le diagnostic décrit toute la base : réservé à qui voit tous les comptes en détail.
    const ids = db.prepare('SELECT id FROM account').pluck().all() as number[];
    if (ids.some((id) => acces(id) < 2)) return reply.code(403).send({ error: 'Le diagnostic demande de voir tous les comptes du foyer.' });
    const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
    reply.header('content-type', 'application/json; charset=utf-8');
    reply.header('content-disposition', `attachment; filename="budgeto-diagnostic-${stamp}.json"`);
    return JSON.stringify(buildDiagnostic(db, { masquerLibelles: req.query.masquer === '1' }), null, 2);
  });
  app.post<{ Body: { outId: number; inId: number } }>('/api/transfers', async (req, reply) => {
    const { outId, inId } = req.body;
    if (!voitOperation(db, outId) || !voitOperation(db, inId)) return reply.code(400).send({ error: 'Paire invalide.' });
    const o = db.prepare('SELECT montant, account_id FROM "transaction" WHERE id = ?').get(outId) as any;
    const i = db.prepare('SELECT montant, account_id FROM "transaction" WHERE id = ?').get(inId) as any;
    if (!o || !i || o.montant !== -i.montant || o.account_id === i.account_id) return reply.code(400).send({ error: 'Paire invalide.' });
    db.prepare('INSERT INTO main.transfer_link (tx_out_id, tx_in_id, confirme) VALUES (?, ?, 1)').run(outId, inId);
    reconcile(db);
    return { ok: true };
  });
}
