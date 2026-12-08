import type { DB } from '../db.js';
import { acces } from '../acces.js';
import type { ImportPreview } from './importer.js';
import { comptesConnexion, getConnexion, listConnexions, setCarteLiee, setCompteIgnore } from './enablebanking.js';
import { ajouterExclus, normNumero, type CompteExclu } from './exclus.js';
import { supprimerCompte } from './suppression.js';
import { createPersonne, setTitulaires, titulairesByAccount } from './personnes.js';
import { reconcile } from './reconcile.js';
import { categorize } from './marchands.js';
import { aValider, groupesARevoir } from './revue.js';
import { createRecurring, detectRecurring, ignoreDetected } from './recurring.js';
import { qontoCredentials } from './qonto.js';

/**
 * Premier lancement guidé.
 *
 *  1. Le parcours : qui utilise Budgeto (seul ou en foyer, et comment l'argent est partagé), puis une première
 *     source. Une personne invitée ne voit que la seconde étape.
 *  2. Aucune fenêtre de configuration à l'import : les comptes et cartes inconnus sont créés avec des valeurs par
 *     défaut (titulaire = la personne qui importe, visibilité selon l'organisation du foyer, type déduit du libellé,
 *     carte rattachée à son compte quand il n'y a pas d'ambiguïté). Tout reste modifiable.
 *  3. La liste « Pour bien démarrer » de l'accueil, calculée sur l'état réel : chaque ligne disparaît (ou se coche)
 *     quand il n'y a plus rien à demander.
 */

export class DemarrageError extends Error {}

// ---------------------------------------------------------------------------
// Parcours

export type Etape = 'foyer' | 'source';

/** Membre de l'espace ouvert : ce qu'il faut pour le démarrage. */
export interface MembreDemarrage {
  id: number;
  personne_id: number | null;
  gestion: number;
  consultation?: number;
  espace_id?: number | null;
}

const MEMBRE = 'FROM membre WHERE espace_id = espace() AND utilisateur_id = ?';

/**
 * Étape du parcours à montrer au membre, ou null s'il l'a fini (ou passé). Le foyer se décrit une fois, par un
 * membre qui gère l'espace, tant que l'espace est neuf (aucun compte, au plus sa propre personne). Un membre en
 * consultation ne modifie rien : pas de parcours.
 */
export function etapeDemarrage(db: DB, u: MembreDemarrage): Etape | null {
  if (u.espace_id === null || u.consultation) return null;
  const fait = db.prepare(`SELECT demarrage_fait ${MEMBRE}`).pluck().get(u.id) as number | undefined;
  if (fait !== 0) return null;
  if (!u.gestion) return 'source';
  const comptes = db.prepare('SELECT COUNT(*) FROM main.account WHERE espace_id = espace()').pluck().get() as number;
  const autres = db.prepare('SELECT COUNT(*) FROM main.personne WHERE espace_id = espace() AND id IS NOT ?').pluck().get(u.personne_id) as number;
  // Une fois l'étape « foyer » faite, on passe à la source.
  const decrit = !!db.prepare("SELECT 1 FROM main.setting WHERE espace_id = espace() AND key = 'foyer_decrit'").get();
  return comptes === 0 && autres === 0 && !decrit ? 'foyer' : 'source';
}

export interface FoyerInput {
  prenom?: unknown;
  /** Autres personnes du foyer (vide : Budgeto pour soi seul). */
  autres?: unknown;
  organisation?: unknown;
}

/**
 * Étape « qui utilise Budgeto » : la personne du membre (créée, ou renommée si l'inscription l'a déjà créée), les
 * autres personnes du foyer et l'organisation.
 */
export function decrireFoyer(db: DB, u: MembreDemarrage, input: FoyerInput): { personneId: number } {
  const prenom = typeof input.prenom === 'string' ? input.prenom.trim() : '';
  if (!prenom) throw new DemarrageError('Indiquez votre prénom.');
  const autres = (Array.isArray(input.autres) ? input.autres : []).map((x) => (typeof x === 'string' ? x.trim() : '')).filter(Boolean);
  const noms = [prenom, ...autres];
  const doublon = noms.find((n, i) => noms.findIndex((m) => m.toLowerCase() === n.toLowerCase()) !== i);
  if (doublon) throw new DemarrageError(`« ${doublon} » est indiqué deux fois.`);
  const organisation = input.organisation === 'separe' ? 'separe' : 'commun';
  return db.transaction(() => {
    let moi: number;
    if (u.personne_id != null) {
      db.prepare('UPDATE main.personne SET nom = ? WHERE id = ? AND espace_id = espace()').run(prenom, u.personne_id);
      moi = u.personne_id;
    } else {
      const r = createPersonne(db, prenom);
      if (typeof r !== 'number') throw new DemarrageError(r.error);
      moi = r;
    }
    for (const n of autres) {
      const r = createPersonne(db, n);
      if (typeof r !== 'number') throw new DemarrageError(r.error);
    }
    db.prepare(`UPDATE membre SET personne_id = ?, vue = ? WHERE espace_id = espace() AND utilisateur_id = ?`).run(moi, autres.length ? 'moi' : 'foyer', u.id);
    db.prepare('UPDATE utilisateur SET nom = COALESCE(nom, ?) WHERE id = ?').run(prenom, u.id);
    const set = db.prepare('INSERT INTO main.setting (key, value) VALUES (?, ?) ON CONFLICT (espace_id, key) DO UPDATE SET value = excluded.value');
    set.run('organisation_foyer', organisation);
    set.run('foyer_decrit', '1');
    return { personneId: moi };
  })();
}

export function finirDemarrage(db: DB, utilisateurId: number): void {
  db.prepare('UPDATE membre SET demarrage_fait = 1 WHERE espace_id = espace() AND utilisateur_id = ?').run(utilisateurId);
}

export function masquerListe(db: DB, utilisateurId: number, masquee: boolean): void {
  db.prepare('UPDATE membre SET liste_masquee = ? WHERE espace_id = espace() AND utilisateur_id = ?').run(masquee ? 1 : 0, utilisateurId);
}

// ---------------------------------------------------------------------------
// Configuration automatique des comptes et cartes

const IBAN = /^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/;

/** Nom et type proposés pour un compte d'après son libellé à la banque. */
export function nomPropose(libelle: string): { nom: string; type: 'courant' | 'livret' } {
  const l = libelle.trim() || 'Compte';
  const livret = /livret|\bldds?\b|\blep\b|\bcel\b|\bpel\b|[ée]pargne/i.test(l);
  const court = l.length > 40 ? l.slice(0, 40).trim() : l;
  // Libellé tout en capitales (souvent le cas à la banque) : passé en casse de phrase.
  const nom = court === court.toUpperCase() ? court.charAt(0) + court.slice(1).toLowerCase() : court;
  return { nom, type: livret ? 'livret' : 'courant' };
}

/** Valeurs par défaut d'un compte créé à l'import par `personneId`. */
function defauts(db: DB, personneId: number | null) {
  const personnes = db.prepare('SELECT id FROM personne ORDER BY ordre, id').pluck().all() as number[];
  const titulaires = personneId != null ? [personneId] : personnes.length === 1 ? personnes : [];
  const separe = !!db.prepare("SELECT 1 FROM setting WHERE key = 'organisation_foyer' AND value = 'separe'").get();
  return {
    titulaires,
    // « Chacun ses comptes » : un compte personnel ne partage que ses totaux.
    visibilite: separe && personnes.length > 1 ? 'totaux' : 'tout',
    // À vérifier depuis l'accueil : à qui il est (foyer de plusieurs personnes), ou s'il faut le suivre.
    aConfirmer: 1,
  };
}

export interface CompteCree {
  id: number;
  nom: string;
  type: string;
  numero: string;
}
export interface CarteCreee {
  id: number;
  nom: string;
  last4: string;
  compte: string;
  /** Rattachée à une carte qui existait déjà (même numéro). */
  existante: boolean;
}
export interface Configuration {
  comptes: CompteCree[];
  cartes: CarteCreee[];
  /** Comptes ou cartes laissés à régler à la main (carte dont le compte débité est ambigu). */
  restants: number;
}

function creerCompte(db: DB, a: { numero: string; libelle: string; institution: string }, personneId: number | null): CompteCree {
  const d = defauts(db, personneId);
  const p = nomPropose(a.libelle);
  const numero = a.numero.replace(/\s/g, '');
  const id = Number(
    db
      .prepare(
        `INSERT INTO main.account (nature, type, nom, institution, numero, iban, libelle_compte, groupe_360, visibilite, titulaires_a_confirmer)
         VALUES ('imported', @type, @nom, @institution, @numero, @iban, @libelle, @groupe, @visibilite, @aConfirmer)`,
      )
      .run({
        type: p.type, nom: p.nom, institution: a.institution || null, numero, iban: IBAN.test(numero) ? numero : null, libelle: a.libelle || null,
        groupe: p.type === 'livret' ? 'epargne' : 'courant', visibilite: d.visibilite, aConfirmer: d.aConfirmer,
      }).lastInsertRowid,
  );
  const r = setTitulaires(db, id, d.titulaires);
  if ('error' in r) throw new DemarrageError(r.error);
  return { id, nom: p.nom, type: p.type, numero };
}

/** Porteur d'une nouvelle carte : le titulaire du compte débité s'il est seul. */
function porteurDe(db: DB, accountId: number): number | null {
  const t = titulairesByAccount(db).get(accountId) ?? [];
  return t.length === 1 ? t[0] : null;
}

function creerCarte(db: DB, accountId: number, c: { numero: string; last4: string; libelle: string }): number {
  const id = Number(
    db
      .prepare('INSERT INTO main.card (account_id, last4, numero_masque, nom, libelle_compte, porteur_id) VALUES (?, ?, ?, ?, ?, ?)')
      .run(accountId, c.last4, c.numero, `Carte … ${c.last4}`, c.libelle || null, porteurDe(db, accountId)).lastInsertRowid,
  );
  // Débit différé par défaut, comme le propose la configuration manuelle ; modifiable dans Comptes.
  db.prepare("INSERT INTO main.card_mode (card_id, mode, date_effet) VALUES (?, 'deferred', '1900-01-01')").run(id);
  return id;
}

const nomCompte = (db: DB, id: number) => db.prepare('SELECT nom FROM account WHERE id = ?').pluck().get(id) as string;

/**
 * Comptes et cartes inconnus d'un aperçu d'import (fichiers, Qonto) : créés avec les valeurs par défaut. Une carte
 * va sur le compte du même fichier ; sans compte déductible, elle reste à régler à la main.
 */
export function configurerInconnus(db: DB, preview: ImportPreview, personneId: number | null): Configuration {
  const out: Configuration = { comptes: [], cartes: [], restants: 0 };
  db.transaction(() => {
    const crees = new Map<string, number>();
    for (const c of preview.comptesInconnus) {
      const a = creerCompte(db, { numero: c.numero, libelle: c.libelleCompte, institution: c.institution }, personneId);
      crees.set(c.numero, a.id);
      out.comptes.push(a);
    }
    for (const c of preview.cartesInconnues) {
      const parent = c.parentAccountId ?? (c.parentNumero ? crees.get(c.parentNumero) : undefined);
      if (parent == null) {
        out.restants++;
        continue;
      }
      const id = creerCarte(db, parent, { numero: c.numero, last4: c.last4, libelle: c.libelleCompte });
      out.cartes.push({ id, nom: `Carte … ${c.last4}`, last4: c.last4, compte: nomCompte(db, parent), existante: false });
    }
  })();
  if (out.comptes.length || out.cartes.length) {
    reconcile(db);
    categorize(db);
  }
  return out;
}

/**
 * Comptes autorisés d'une connexion bancaire, pas encore suivis : chaque compte devient un compte de Budgeto (ou
 * retrouve celui qui a le même IBAN), chaque carte retrouve la carte de Budgeto de mêmes 4 derniers chiffres, sinon
 * devient une carte du seul compte courant de la connexion. Une carte au compte ambigu reste à régler.
 */
export function configurerConnexion(db: DB, connexionId: number, personneId: number | null): Configuration {
  const c = getConnexion(db, connexionId);
  if (!c) throw new DemarrageError('Connexion introuvable.');
  const out: Configuration = { comptes: [], cartes: [], restants: 0 };
  db.transaction(() => {
    for (const a of comptesConnexion(db, c).filter((x) => !x.carte && !x.accountId && !x.ignore))
      out.comptes.push(creerCompte(db, { numero: a.numero, libelle: a.nom, institution: c.banque }, personneId));

    const comptes = comptesConnexion(db, c);
    const courants = comptes
      .filter((x) => !x.carte && !x.ignore && x.accountId != null)
      .map((x) => x.accountId!)
      .filter((id) => db.prepare("SELECT 1 FROM account WHERE id = ? AND type = 'courant'").get(id));
    const dejaLiees = new Set(Object.values(c.cartes));
    for (const a of comptes.filter((x) => x.carte && !x.cardId && !x.ignore)) {
      const memes = a.last4
        ? (db.prepare('SELECT id, account_id, nom FROM card WHERE last4 = ? AND date_fin IS NULL').all(a.last4) as { id: number; account_id: number; nom: string }[]).filter(
            (x) => !dejaLiees.has(x.id),
          )
        : [];
      if (memes.length === 1) {
        setCarteLiee(db, c.id, a.numero, memes[0].id);
        dejaLiees.add(memes[0].id);
        out.cartes.push({ id: memes[0].id, nom: memes[0].nom, last4: a.last4 ?? '', compte: nomCompte(db, memes[0].account_id), existante: true });
      } else if (memes.length === 0 && courants.length === 1) {
        const existe = db.prepare('SELECT id FROM card WHERE numero_masque = ?').pluck().get(a.numero) as number | undefined;
        const id = existe ?? creerCarte(db, courants[0], { numero: a.numero, last4: a.last4 ?? '', libelle: a.nom });
        setCarteLiee(db, c.id, a.numero, id);
        out.cartes.push({ id, nom: `Carte … ${a.last4 ?? ''}`.trim(), last4: a.last4 ?? '', compte: nomCompte(db, courants[0]), existante: !!existe });
      } else out.restants++;
    }
  })();
  if (out.comptes.length || out.cartes.length) {
    reconcile(db);
    categorize(db);
  }
  return out;
}

// ---------------------------------------------------------------------------
// « À qui sont ces comptes ? »

export interface CompteAConfirmer {
  id: number;
  nom: string;
  institution: string | null;
  numero: string | null;
  titulaires: number[];
  /** Ce que l'on voit du compte, pour aider à le reconnaître. */
  solde: number | null;
  operations: number;
}

/** Comptes dont les titulaires restent à confirmer, parmi ceux que l'utilisateur peut régler. */
export function comptesAConfirmer(db: DB, peutRegler: (accountId: number) => boolean): CompteAConfirmer[] {
  const t = titulairesByAccount(db);
  const rows = db
    .prepare(
      `SELECT a.id, a.nom, a.institution, COALESCE(a.iban, a.numero) AS numero,
        (SELECT montant FROM balance_snapshot b WHERE b.account_id = a.id ORDER BY date DESC LIMIT 1) AS solde,
        (SELECT COUNT(*) FROM "transaction" x WHERE x.account_id = a.id) AS operations
       FROM account a WHERE a.titulaires_a_confirmer = 1 ORDER BY a.nom`,
    )
    .all() as Omit<CompteAConfirmer, 'titulaires'>[];
  return rows.filter((r) => acces(r.id) === 2 && peutRegler(r.id)).map((r) => ({ ...r, titulaires: t.get(r.id) ?? [] }));
}

/**
 * Titulaires confirmés : un compte à plusieurs titulaires (commun) est visible en entier par le foyer ; un compte
 * personnel garde la visibilité de l'organisation du foyer. Le porteur d'une carte suit un titulaire unique.
 */
export function confirmerTitulaires(db: DB, accountId: number, titulaires: number[]): void {
  db.transaction(() => {
    const r = setTitulaires(db, accountId, titulaires);
    if ('error' in r) throw new DemarrageError(r.error);
    const commun = new Set(titulaires).size > 1;
    const separe = !!db.prepare("SELECT 1 FROM setting WHERE key = 'organisation_foyer' AND value = 'separe'").get();
    db.prepare('UPDATE main.account SET titulaires_a_confirmer = 0, visibilite = ? WHERE id = ?').run(commun || !separe ? 'tout' : 'totaux', accountId);
    if (!commun && titulaires.length === 1) db.prepare('UPDATE main.card SET porteur_id = ? WHERE account_id = ?').run(titulaires[0], accountId);
  })();
  reconcile(db);
  categorize(db);
}

// ---------------------------------------------------------------------------
// Charges fixes repérées

/** Parts égales entre les titulaires du compte (le reste de l'arrondi sur la première), comme la saisie manuelle. */
function partsEgales(noms: string[]): Record<string, number> | null {
  if (!noms.length) return null;
  const part = Math.floor(10000 / noms.length) / 100;
  return Object.fromEntries(noms.map((p, i) => [p, i === 0 ? Math.round((100 - part * (noms.length - 1)) * 100) / 100 : part]));
}

/**
 * Suit d'un coup les charges fixes détectées choisies, avec les valeurs proposées par la détection.
 * Les détections décochées (`ignorer`) ne sont plus proposées.
 */
export function adopterCharges(db: DB, cles: string[], ignorer: string[] = []): number {
  const voulues = new Set(cles);
  for (const cle of ignorer) if (!voulues.has(cle)) ignoreDetected(db, cle);
  const noms = new Map((db.prepare('SELECT id, nom FROM personne').all() as { id: number; nom: string }[]).map((p) => [p.id, p.nom]));
  const titulaires = titulairesByAccount(db);
  let n = 0;
  for (const d of detectRecurring(db, 'debit')) {
    if (!voulues.has(d.cle)) continue;
    const parts = (titulaires.get(d.accountId) ?? []).map((id) => noms.get(id)).filter((x): x is string => !!x);
    createRecurring(db, {
      nom: d.nom, libelle_op: 'contient', libelle_valeur: d.motif, account_id: d.accountId, category_id: d.categoryId,
      montant_attendu: d.montant, tolerance: d.tolerance, jour: d.jour, periodicite: d.periodicite, mois_debut: d.moisDebut, sens: 'debit',
      repartition: partsEgales(parts),
    });
    n++;
  }
  return n;
}

/**
 * « Ne pas suivre » : le compte, ses cartes et leurs opérations sont retirés, et aucune source ne les reprend
 * (liste des comptes exclus ; comptes ignorés de la connexion bancaire ou de Qonto).
 */
export function exclureCompte(db: DB, accountId: number): boolean {
  const a = db.prepare('SELECT nom, numero, iban FROM account WHERE id = ?').get(accountId) as { nom: string; numero: string | null; iban: string | null } | undefined;
  if (!a) return false;
  const cartes = db.prepare('SELECT id, numero_masque, nom FROM card WHERE account_id = ?').all(accountId) as { id: number; numero_masque: string; nom: string | null }[];
  const numeros = new Set([a.numero, a.iban].map(normNumero).filter(Boolean));
  const idsCartes = new Set(cartes.map((c) => c.id));
  const exclus: CompteExclu[] = [
    ...[...new Set([a.numero, a.iban].filter((x): x is string => !!x))].map((numero) => ({ numero, nom: a.nom })),
    ...cartes.map((c) => ({ numero: c.numero_masque, nom: c.nom ?? `Carte ${c.numero_masque.slice(-4)}`, carte: true })),
  ];
  db.transaction(() => {
    // Banques : le compte et ses cartes deviennent des comptes ignorés de la connexion.
    for (const c of listConnexions(db))
      for (const x of comptesConnexion(db, c))
        if (x.carte ? x.cardId != null && idsCartes.has(x.cardId) : numeros.has(normNumero(x.numero))) {
          setCompteIgnore(db, c.id, x.numero, true);
          if (x.carte) exclus.push({ numero: x.numero, nom: x.nom ?? 'Carte', carte: true });
        }
    ajouterExclus(db, exclus);
  })();
  supprimerCompte(db, accountId, { ignorerQonto: true });
  return true;
}

// ---------------------------------------------------------------------------
// Liste « Pour bien démarrer »

export interface LigneDemarrage {
  id: 'foyer' | 'source' | 'a-qui' | 'a-regler' | 'categories' | 'charges' | 'budget' | 'epargne' | 'inviter';
  groupe: 'justes' | 'loin';
  titre: string;
  detail: string;
  fait: boolean;
  /** Lien vers l'écran qui règle la ligne, ou fenêtre ouverte sur l'accueil. */
  action?: { label: string; href?: string; ouvrir?: 'a-qui' | 'charges' };
}

export interface ListeDemarrage {
  masquee: boolean;
  lignes: LigneDemarrage[];
  faites: number;
}

const n = (x: number) => x.toLocaleString('fr-FR');
const s = (x: number, mot: string, pluriel = mot + 's') => `${n(x)} ${x > 1 ? pluriel : mot}`;
const liste = (noms: string[]) => (noms.length <= 1 ? noms.join('') : `${noms.slice(0, -1).join(', ')} et ${noms[noms.length - 1]}`);

export function listeDemarrage(
  db: DB,
  u: { id: number; personne_id: number | null; gestion: number },
  peutRegler: (accountId: number) => boolean,
): ListeDemarrage {
  const lignes: LigneDemarrage[] = [];
  const personnes = db.prepare('SELECT id, nom FROM personne ORDER BY ordre, id').all() as { id: number; nom: string }[];
  const foyer = personnes.length > 1;
  const separe = !!db.prepare("SELECT 1 FROM setting WHERE key = 'organisation_foyer' AND value = 'separe'").get();
  const gestion = !!u.gestion;

  // 1. Le foyer
  lignes.push({
    id: 'foyer', groupe: 'justes', fait: personnes.length > 0,
    titre: foyer ? 'Décrire votre foyer' : 'Vous présenter',
    detail: !personnes.length
      ? 'Indiquez votre prénom, et les personnes du foyer s’il y en a.'
      : foyer
        ? `${liste(personnes.map((p) => p.nom))}, ${separe ? 'chacun ses comptes' : 'tout en commun'}`
        : `${personnes[0].nom} uniquement, sans foyer`,
    action: personnes.length ? undefined : { label: 'Compléter', href: '#/configuration?voir=foyer' },
  });

  // 2. Une source
  const comptes = (db.prepare("SELECT id FROM account WHERE nature = 'imported'").pluck().all() as number[]).filter((id) => acces(id) >= 1);
  const banques = listConnexions(db).map((c) => c.banque);
  const sources = [...banques, ...(qontoCredentials(db) ? ['Qonto'] : [])];
  const fichiers = db.prepare("SELECT COUNT(*) FROM import_batch WHERE statut = 'imported' AND format NOT IN ('qonto-api', 'enablebanking-api')").pluck().get() as number;
  if (fichiers) sources.push('fichiers');
  lignes.push({
    id: 'source', groupe: 'justes', fait: comptes.length > 0,
    titre: 'Connecter une source',
    detail: comptes.length ? `${liste(sources) || 'Import'} · ${s(comptes.length, 'compte')}` : 'Votre banque, Qonto ou un fichier : vos opérations arrivent, déjà rangées.',
    action: comptes.length ? undefined : { label: 'Connecter', href: '#/import' },
  });

  // 3. À qui sont les comptes (foyer), ou lesquels suivre (seul) : les comptes créés à l'import sont à vérifier.
  {
    const aConfirmer = comptesAConfirmer(db, peutRegler);
    const k = aConfirmer.length;
    if (k || (foyer && comptes.length))
      lignes.push({
        id: 'a-qui', groupe: 'justes', fait: k === 0,
        titre: foyer ? 'Dire à qui sont vos comptes' : 'Vérifier vos comptes',
        detail: !k
          ? foyer ? 'Chaque compte a ses titulaires.' : 'Vos comptes sont vérifiés.'
          : foyer
            ? `${k > 1 ? `Vos ${n(k)} comptes sont comptés` : 'Ce compte est compté'} comme les vôtres. Indiquez ${k > 1 ? 'ceux que vous partagez' : 's’il est partagé'}, ou ceux à ne pas suivre.`
            : `${k > 1 ? `${n(k)} comptes sont arrivés` : 'Un compte est arrivé'}. Écartez ceux que vous ne voulez pas suivre.`,
        action: k ? { label: foyer ? 'Préciser' : 'Vérifier', ouvrir: 'a-qui' } : undefined,
      });
  }

  // 4. Comptes ou cartes d'une banque laissés à régler (carte au compte débité ambigu)
  if (gestion)
    for (const c of listConnexions(db)) {
      const reste = comptesConnexion(db, c).filter((a) => !a.accountId && !a.cardId && !a.ignore);
      if (!reste.length) continue;
      const cartes = reste.filter((a) => a.carte).length;
      lignes.push({
        id: 'a-regler', groupe: 'justes', fait: false,
        titre: cartes === reste.length ? `Rattacher ${cartes > 1 ? `${n(cartes)} cartes` : 'une carte'} de ${c.banque}` : `Régler ${s(reste.length, 'compte')} de ${c.banque}`,
        detail: cartes ? 'Budgeto ne sait pas sur quel compte la carte est débitée.' : 'Ces comptes ne sont pas encore suivis.',
        action: { label: 'Régler', href: `#/import?source=eb-${c.id}` },
      });
    }

  // 5. Catégories proposées
  const ops = db.prepare('SELECT COUNT(*) FROM "transaction" WHERE acces(account_id) = 2').pluck().get() as number;
  if (ops) {
    const reste = aValider(db).operations;
    const revue = reste ? groupesARevoir(db) : null;
    const marchands = revue ? revue.groupes.filter((g) => g.type === 'marchand').length : 0;
    const pct = revue && revue.progression.montantTotal ? Math.round((revue.progression.montantRestant / revue.progression.montantTotal) * 100) : 0;
    lignes.push({
      id: 'categories', groupe: 'justes', fait: reste === 0,
      titre: reste ? 'Valider les catégories proposées' : 'Catégories validées',
      detail: reste
        ? `${marchands ? `${s(marchands, 'marchand')} à revoir` : `${s(reste, 'opération')} à revoir`}${pct ? `, ${pct} % des montants` : ''}. Une touche par marchand.`
        : 'Les prochaines opérations des mêmes marchands seront rangées toutes seules.',
      action: reste ? { label: 'Commencer la revue', href: '#/categories?voir=revue' } : undefined,
    });
  }

  // 6. Charges fixes repérées
  if (ops) {
    const detectees = detectRecurring(db, 'debit');
    const suivies = db.prepare("SELECT COUNT(*) FROM recurring WHERE sens = 'debit' AND (account_id IS NULL OR acces(account_id) = 2)").pluck().get() as number;
    if (detectees.length || suivies)
      lignes.push({
        id: 'charges', groupe: 'justes', fait: detectees.length === 0,
        titre: detectees.length ? 'Confirmer les charges fixes repérées' : 'Charges fixes suivies',
        detail: detectees.length
          ? `${s(detectees.length, 'prélèvement revient', 'prélèvements reviennent')} chaque mois : ${detectees.slice(0, 3).map((d) => d.nom).join(', ')}${detectees.length > 3 ? '…' : '.'}`
          : `${s(suivies, 'charge fixe suivie', 'charges fixes suivies')} : le budget sait ce qui doit tomber.`,
        action: detectees.length ? { label: 'Confirmer', ouvrir: 'charges' } : undefined,
      });
  }

  // 7. Budget du mois
  const budget =
    (db.prepare('SELECT COUNT(*) FROM budget').pluck().get() as number) +
    (db.prepare("SELECT COUNT(*) FROM recurring WHERE sens = 'credit'").pluck().get() as number) +
    (db.prepare('SELECT COUNT(*) FROM objectif_epargne').pluck().get() as number);
  lignes.push({
    id: 'budget', groupe: 'loin', fait: budget > 0,
    titre: 'Préparer le budget du mois',
    detail: budget ? 'Revenus attendus, enveloppes ou épargne visée : en place.' : 'Revenus attendus, enveloppes et épargne visée.',
    action: budget ? undefined : { label: 'Préparer', href: '#/budget' },
  });

  // 8. Épargne
  const epargne = (db.prepare("SELECT id FROM account WHERE groupe_360 IN ('epargne', 'placement') AND actif = 1").pluck().all() as number[]).filter((id) => acces(id) >= 1).length;
  lignes.push({
    id: 'epargne', groupe: 'loin', fait: epargne > 0,
    titre: 'Ajouter votre épargne',
    detail: epargne ? `${s(epargne, 'compte d’épargne ou de placement', 'comptes d’épargne ou de placement')}.` : 'Livrets et placements n’arrivent pas par la banque : un fichier, ou simplement leur solde.',
    action: epargne ? undefined : { label: 'Ajouter', href: '#/comptes' },
  });

  // 9. Inviter les autres personnes du foyer
  if (foyer && gestion) {
    const sans = db.prepare('SELECT nom FROM personne WHERE id NOT IN (SELECT personne_id FROM membre WHERE espace_id = espace() AND personne_id IS NOT NULL) ORDER BY ordre, id').pluck().all() as string[];
    lignes.push({
      id: 'inviter', groupe: 'loin', fait: sans.length === 0,
      titre: sans.length ? `Inviter ${liste(sans)}` : 'Tout le foyer a son accès',
      detail: sans.length ? `${sans.length > 1 ? 'Chacun aura' : `${sans[0]} aura`} son propre accès, connectera ses comptes et verra le budget commun.` : 'Chaque personne se connecte avec sa passkey.',
      action: sans.length ? { label: 'Créer un lien', href: '#/configuration?voir=membres' } : undefined,
    });
  }

  const masquee = !!db.prepare('SELECT liste_masquee FROM membre WHERE espace_id = espace() AND utilisateur_id = ?').pluck().get(u.id);
  return { masquee, lignes, faites: lignes.filter((l) => l.fait).length };
}
