import type { DB } from '../db.js';
import { monthBalance } from './balance.js';
import { activeBudgets, budgetsForMonth } from './budgets.js';
import { today } from './queries.js';
import { fixeDansPerimetre, partTheorique, perimetreMoi, perimetreSqlDe, statsPerimetre } from './perimetre.js';
import { detectRecurring, recurringOverview } from './recurring.js';
import { addMonths, DEPENSE_SQL, frontiereMoi, monthEnd, monthsBetween, stats } from './stats.js';

/**
 * Pilotage du mois (écran Budget) : les revenus se répartissent en cinq pots.
 *
 *   charges fixes · enveloppes · projets · épargne · libre
 *
 * - charges fixes : échéances attendues du mois ;
 * - enveloppes : budgets par catégorie ;
 * - projets : parts mises de côté ce mois-ci pour des achats ponctuels (Noël, vélo, vacances…) ;
 * - épargne : objectif d'épargne mensuel (facultatif) ;
 * - libre : ce qui reste des revenus du mois, pour les dépenses hors budget.
 *
 * Reste à vivre = revenus du mois − charges fixes − projets − épargne − dépenses courantes déjà faites
 *              = ce qui reste dans les enveloppes + ce qui reste de libre.
 *
 * Achat ponctuel : une dépense hors charge fixe et hors enveloppe au-delà d'un seuil (réglable). Elle est proposée
 * dans « À traiter » avec quatre choix : la payer avec un projet, l'étaler sur quelques mois (un projet
 * « etalement » se reconstitue ensuite), la prendre sur l'épargne, ou la garder dans le mois. Payée par un projet
 * ou par l'épargne, elle sort des dépenses courantes du mois.
 *
 * Épargne : les virements réels vers les livrets et placements du mois, face à l'objectif. Tant que le mois n'est
 * pas fini, le reste à vivre réserve le plus grand des deux ; une fois fini, le réel.
 *
 * Portée : comme les enveloppes, projets et objectif d'épargne sont ceux du foyer (personne 0) ou d'une personne.
 * Vue Moi : le périmètre de la personne (ses comptes, voir perimetre.ts) ; ce qu'elle verse aux comptes partagés
 * est un pot de plus, « versé au commun ».
 */

// ---------------------------------------------------------------------------
// Réglages
// ---------------------------------------------------------------------------

export const SEUIL_DEFAUT = 20000;

export function seuilAchatPonctuel(db: DB): number {
  const v = Number(db.prepare("SELECT value FROM setting WHERE key = 'achat_ponctuel_seuil'").pluck().get());
  return Number.isFinite(v) && v > 0 ? v : SEUIL_DEFAUT;
}

export function setSeuilAchatPonctuel(db: DB, cents: number): void {
  db.prepare("INSERT INTO main.setting (key, value) VALUES ('achat_ponctuel_seuil', ?) ON CONFLICT (espace_id, key) DO UPDATE SET value = excluded.value").run(String(Math.max(100, Math.round(cents))));
}

/** Objectif d'épargne d'un mois : la dernière ligne dont le début est ≤ ce mois. */
export function objectifEpargne(db: DB, mois: string, personne = 0): number {
  return (
    (db.prepare('SELECT montant FROM objectif_epargne WHERE personne_id = ? AND mois_debut <= ? ORDER BY mois_debut DESC LIMIT 1').pluck().get(personne, mois) as number | undefined) ?? 0
  );
}

/** Pose l'objectif d'épargne à partir d'un mois (remplace les lignes postérieures) ; 0 l'arrête. */
export function setObjectifEpargne(db: DB, moisDebut: string, montant: number, personne = 0): void {
  db.prepare(
    `INSERT INTO main.objectif_epargne (personne_id, mois_debut, montant) VALUES (?, ?, ?)
     ON CONFLICT (espace_id, personne_id, mois_debut) DO UPDATE SET montant = excluded.montant`,
  ).run(personne, moisDebut, Math.max(0, Math.round(montant)));
  db.prepare('DELETE FROM main.objectif_epargne WHERE personne_id = ? AND mois_debut > ?').run(personne, moisDebut);
}

// ---------------------------------------------------------------------------
// Projets
// ---------------------------------------------------------------------------

export interface Projet {
  id: number;
  nom: string;
  icone: string | null;
  type: 'projet' | 'etalement';
  montant: number;
  part: number;
  mois_debut: string;
  mois_cible: string | null;
  personne_id: number;
  cloture: string | null;
}

export type ProjetStatut = 'a_l_heure' | 'en_retard' | 'en_cours' | 'atteint' | 'utilise' | 'a_reconstituer' | 'reconstitue' | 'a_venir' | 'cloture';

export interface ProjetInput {
  nom?: string;
  icone?: string | null;
  montant?: number;
  part?: number;
  mois_debut?: string;
  mois_cible?: string | null;
  cloture?: string | null;
}

const MOIS_RE = /^\d{4}-\d{2}$/;

export function validateProjet(v: ProjetInput, partial = false): string | null {
  if (!partial || 'nom' in v) if (!v.nom?.trim()) return 'Donnez un nom au projet.';
  if (!partial || 'montant' in v) if (!Number.isInteger(v.montant) || (v.montant ?? 0) <= 0) return 'Le montant visé doit être positif.';
  if (!partial || 'part' in v) if (!Number.isInteger(v.part) || (v.part ?? 0) <= 0) return 'La part mensuelle doit être positive.';
  if (!partial || 'mois_debut' in v) if (!MOIS_RE.test(v.mois_debut ?? '')) return 'Mois de début invalide (AAAA-MM).';
  if (v.mois_cible != null && !MOIS_RE.test(v.mois_cible)) return 'Date visée invalide (AAAA-MM).';
  if (v.cloture != null && !MOIS_RE.test(v.cloture)) return 'Mois de clôture invalide (AAAA-MM).';
  if (v.mois_cible && v.mois_debut && v.mois_cible < v.mois_debut) return 'La date visée doit suivre le mois de début.';
  return null;
}

export function getProjet(db: DB, id: number): Projet | null {
  return (db.prepare('SELECT id, nom, icone, type, montant, part, mois_debut, mois_cible, personne_id, cloture FROM projet WHERE id = ?').get(id) as Projet | undefined) ?? null;
}

export function listProjets(db: DB, personne = 0): Projet[] {
  return db
    .prepare('SELECT id, nom, icone, type, montant, part, mois_debut, mois_cible, personne_id, cloture FROM projet WHERE personne_id = ? ORDER BY COALESCE(mois_cible, \'9999\'), id')
    .all(personne) as Projet[];
}

export function createProjet(db: DB, v: ProjetInput, personne = 0, type: Projet['type'] = 'projet'): number {
  return Number(
    db
      .prepare('INSERT INTO main.projet (nom, icone, type, montant, part, mois_debut, mois_cible, personne_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(v.nom!.trim(), v.icone ?? null, type, v.montant, v.part, v.mois_debut, v.mois_cible ?? null, personne).lastInsertRowid,
  );
}

export function updateProjet(db: DB, id: number, v: ProjetInput): void {
  const cols = (['nom', 'icone', 'montant', 'part', 'mois_debut', 'mois_cible', 'cloture'] as const).filter((k) => k in v);
  if (!cols.length) return;
  db.prepare(`UPDATE main.projet SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run(...cols.map((c) => (c === 'nom' ? v.nom!.trim() : v[c] ?? null)), id);
}

/** Supprime un projet : ses opérations redeviennent des achats ponctuels à traiter. */
export function deleteProjet(db: DB, id: number): void {
  db.transaction(() => {
    db.prepare('UPDATE main."transaction" SET projet_id = NULL, financement = NULL WHERE projet_id = ?').run(id);
    db.prepare('DELETE FROM main.projet WHERE id = ?').run(id);
  })();
}

/** Opérations payées par un projet (montants positifs), visibles au moins en totaux. */
function achatsDuProjet(db: DB, id: number) {
  return db
    .prepare(
      `SELECT t.id, t.date_budget AS date, -t.montant AS montant, COALESCE(t.libelle_perso, t.libelle_suggere, t.libelle_brut) AS libelle, acces(t.account_id) AS acces
       FROM "transaction" t WHERE t.projet_id = ? AND acces(t.account_id) >= 1 ORDER BY t.date_budget`,
    )
    .all(id) as { id: number; date: string; montant: number; libelle: string; acces: number }[];
}

/**
 * Parts mises de côté mois par mois : la part mensuelle, du mois de début jusqu'à la date visée (ou la clôture),
 * sans dépasser le montant visé au total.
 */
export function partsDuProjet(p: Projet, jusqua: string): Map<string, number> {
  const parts = new Map<string, number>();
  if (jusqua < p.mois_debut) return parts;
  let cumul = 0;
  for (const m of monthsBetween(p.mois_debut, jusqua)) {
    if (p.cloture && m > p.cloture) break;
    if (cumul >= p.montant) break;
    const part = Math.min(p.part, p.montant - cumul);
    parts.set(m, part);
    cumul += part;
  }
  return parts;
}

/** État d'un projet à la fin d'un mois. */
export function etatProjet(db: DB, p: Projet, mois: string) {
  const parts = partsDuProjet(p, mois);
  const achats = achatsDuProjet(db, p.id);
  const misDeCote = [...parts.values()].reduce((s, v) => s + v, 0);
  const fin = monthEnd(mois);
  const depense = achats.filter((a) => a.date <= fin).reduce((s, a) => s + a.montant, 0);
  const solde = misDeCote - depense;
  const partMois = parts.get(mois) ?? 0;
  // Projection à la date visée : parts restantes au rythme prévu.
  const cible = p.mois_cible ?? mois;
  const projete = cible > mois ? [...partsDuProjet(p, cible).values()].reduce((s, v) => s + v, 0) : misDeCote;
  let statut: ProjetStatut;
  if (p.type === 'etalement') statut = depense === 0 ? 'a_venir' : solde >= 0 ? 'reconstitue' : 'a_reconstituer';
  else if (p.cloture && p.cloture < mois) statut = 'cloture';
  else if (mois < p.mois_debut) statut = 'a_venir';
  else if (depense > 0) statut = 'utilise';
  else if (misDeCote >= p.montant) statut = 'atteint';
  // Sans date visée, pas de retard possible : le projet avance à son rythme (voir `pretDans`).
  else if (!p.mois_cible) statut = 'en_cours';
  else statut = projete >= p.montant ? 'a_l_heure' : 'en_retard';
  // Sans date visée : nombre de mois avant d'être prêt au rythme prévu (null : prêt, utilisé, ou aucune part prévue).
  const reste = p.montant - misDeCote;
  const pretDans = p.type === 'projet' && !p.mois_cible && depense === 0 && reste > 0 && p.part > 0 ? Math.ceil(reste / p.part) : null;
  return {
    ...p,
    partMois,
    misDeCote,
    depense,
    solde,
    /** Ce qui manquerait à la date visée au rythme prévu (0 si le projet sera prêt). */
    manque: p.type === 'projet' && p.mois_cible && depense === 0 ? Math.max(0, p.montant - projete) : 0,
    pretDans,
    statut,
    achats: achats.map((a) => ({ id: a.acces >= 2 ? a.id : null, date: a.date, montant: a.montant, libelle: a.acces >= 2 ? a.libelle : null })),
  };
}

export type EtatProjet = ReturnType<typeof etatProjet>;

/** Projets à afficher pour un mois : commencés, pas clôturés avant ce mois, et pas reconstitués depuis plus d'un mois. */
function projetsDuMois(db: DB, mois: string, personne: number) {
  return listProjets(db, personne)
    .map((p) => etatProjet(db, p, mois))
    .filter((e) => {
      if (e.statut === 'cloture') return false;
      if (e.type === 'etalement') return e.statut !== 'reconstitue' || e.partMois > 0;
      return true;
    });
}

// ---------------------------------------------------------------------------
// Achats ponctuels
// ---------------------------------------------------------------------------

export type Financement = 'projet' | 'etale' | 'epargne' | 'mois';

/**
 * Achats ponctuels d'un mois encore à traiter : dépense au-delà du seuil, hors charge fixe active, hors catégorie
 * couverte par une enveloppe, sans financement choisi. Seulement les opérations dont on voit le détail.
 */
export function achatsPonctuels(db: DB, mois: string, personne = 0) {
  const seuil = seuilAchatPonctuel(db);
  const couvertes = new Set<number>();
  const enfants = db.prepare('SELECT id FROM category WHERE parent_id = ?').pluck();
  for (const b of activeBudgets(db, mois, personne)) {
    couvertes.add(b.category_id);
    for (const c of enfants.all(b.category_id) as number[]) couvertes.add(c);
  }
  const rows = db
    .prepare(
      `SELECT t.id, t.date_budget AS date, -t.montant AS montant, t.category_id,
         COALESCE(t.libelle_perso, t.libelle_suggere, t.libelle_brut) AS libelle, c.nom AS categorie, a.nom AS compte
       FROM "transaction" t JOIN account a ON a.id = t.account_id LEFT JOIN category c ON c.id = t.category_id
       WHERE t.date_budget BETWEEN ? AND ? AND t.montant <= ? AND t.type = 'normal'
         AND t.financement IS NULL AND t.projet_id IS NULL
         AND NOT EXISTS (SELECT 1 FROM transaction_split s WHERE s.transaction_id = t.id)
         AND NOT EXISTS (SELECT 1 FROM recurring r WHERE r.id = t.recurring_id AND r.actif = 1)
         AND acces(t.account_id) = 2${perimetreSqlDe(db, personne, 't')}
       ORDER BY t.montant`,
    )
    .all(`${mois}-01`, monthEnd(mois), -seuil) as {
    id: number; date: string; montant: number; category_id: number | null; libelle: string; categorie: string | null; compte: string;
  }[];
  return rows.filter((r) => r.category_id == null || !couvertes.has(r.category_id));
}

/**
 * Choix de financement d'un achat ponctuel.
 * - projet : payé par le projet `projetId` ;
 * - etale : étalé sur `mois` mois à partir du mois suivant (crée un projet « etalement ») ;
 * - epargne : pris sur l'épargne du mois ;
 * - mois : gardé dans le mois ;
 * - null : annule le choix (et supprime le projet d'étalement créé pour lui).
 */
export function financer(db: DB, txId: number, choix: Financement | null, opts: { projetId?: number; mois?: number; personne?: number } = {}): string | null {
  const tx = db.prepare('SELECT id, montant, date_budget, projet_id, financement, COALESCE(libelle_perso, libelle_suggere, libelle_brut) AS libelle FROM "transaction" WHERE id = ?').get(txId) as
    | { id: number; montant: number; date_budget: string; projet_id: number | null; financement: string | null; libelle: string }
    | undefined;
  if (!tx) return 'Opération introuvable.';
  if (choix && tx.montant >= 0) return 'Seule une dépense peut être financée.';
  let erreur: string | null = null;
  db.transaction(() => {
    // Un étalement précédent est retiré : il n'existait que pour cette opération.
    if (tx.financement === 'etale' && tx.projet_id) {
      const autres = db.prepare('SELECT COUNT(*) FROM "transaction" WHERE projet_id = ? AND id <> ?').pluck().get(tx.projet_id, tx.id) as number;
      if (!autres) db.prepare("DELETE FROM main.projet WHERE id = ? AND type = 'etalement'").run(tx.projet_id);
    }
    let projet: number | null = null;
    if (choix === 'projet') {
      const p = opts.projetId != null ? getProjet(db, opts.projetId) : null;
      if (!p || p.type !== 'projet' || p.personne_id !== (opts.personne ?? 0)) {
        erreur = 'Projet introuvable.';
        return;
      }
      projet = p.id;
    } else if (choix === 'etale') {
      const n = Math.round(opts.mois ?? 0);
      if (!(n >= 1 && n <= 36)) {
        erreur = 'Étalement de 1 à 36 mois.';
        return;
      }
      const montant = -tx.montant;
      const debut = addMonths(tx.date_budget.slice(0, 7), 1);
      projet = createProjet(db, { nom: tx.libelle, montant, part: Math.ceil(montant / n), mois_debut: debut, mois_cible: addMonths(debut, n - 1) }, opts.personne ?? 0, 'etalement');
    }
    db.prepare('UPDATE main."transaction" SET financement = ?, projet_id = ? WHERE id = ?').run(choix, projet, tx.id);
  })();
  return erreur;
}

// ---------------------------------------------------------------------------
// Vue du mois
// ---------------------------------------------------------------------------

/** Dépenses du mois financées hors du mois : payées par un projet (ou étalées) ou prises sur l'épargne. */
function financesDuMois(db: DB, from: string, to: string, personne: number) {
  const rows = db
    .prepare(
      `SELECT t.financement AS f, COALESCE(-SUM(l.montant), 0) AS s FROM ligne_budget l JOIN "transaction" t ON t.id = l.transaction_id
       WHERE l.date_budget BETWEEN ? AND ? AND ${DEPENSE_SQL} AND (t.projet_id IS NOT NULL OR t.financement = 'epargne')${perimetreSqlDe(db, personne, 'l')}
       GROUP BY t.financement`,
    )
    .all(from, to) as { f: string; s: number }[];
  const epargne = rows.find((r) => r.f === 'epargne')?.s ?? 0;
  const total = rows.reduce((s, r) => s + r.s, 0);
  return { projets: total - epargne, epargne, total };
}

/**
 * Montant retenu pour un engagement du mois qui a une cible et un réel (épargne, versé au commun) : le réel une fois
 * le mois terminé ; avant, le plus grand des deux (ce qui est déjà parti, ou ce qui doit encore partir).
 */
const retenu = (cible: number, reel: number, termine: boolean) => (termine ? reel : Math.max(cible, reel));

export function pilotageMois(db: DB, mois: string, ref = today(), moi?: number) {
  const personne = moi ?? 0;
  const p = moi != null ? perimetreMoi(db, moi) : null;
  const balance = monthBalance(db, mois, ref, moi);
  const budgets = budgetsForMonth(db, mois, personne);
  const charges = recurringOverview(db, mois, ref, 'debit');
  const revenus = recurringOverview(db, mois, ref, 'credit');
  const finances = financesDuMois(db, `${mois}-01`, monthEnd(mois), personne);
  const reel = stats(db, { from: mois, to: mois, ...statsPerimetre(p) }).total;
  const refMois = ref.slice(0, 7);
  const termine = mois < refMois;

  // Revenus : les revenus fixes (reçus ou attendus) et les autres revenus déjà arrivés.
  const sources = revenus.charges
    .filter((r) => r.echeance)
    .map((r) => {
      const e = r.echeance!;
      const montant = fixeDansPerimetre(r, e.paye ?? r.montant_attendu ?? r.dernierMontant ?? 0, p);
      return { nom: r.nom, montant, recu: e.paye != null, date: e.prevue as string | null };
    })
    .filter((s) => s.montant > 0)
    .sort((a, b) => b.montant - a.montant);
  const autres = balance.reel.autresRevenus;
  if (autres > 0) sources.push({ nom: 'Autres revenus', montant: autres, recu: true, date: null });
  const revenusMois = sources.reduce((s, r) => s + r.montant, 0);

  // Charges fixes : attendu et déjà payé.
  const dues = charges.charges.filter((c) => c.enCours && c.echeance);
  const chargesPrevu = balance.depenses.charges;
  const chargesPayees = dues.reduce((s, c) => s + fixeDansPerimetre(c, c.echeance!.paye ?? 0, p), 0);

  // Vue Moi : ce qui part vers les comptes partagés. Le réel (virements faits) ; tant que le mois n'est pas fini,
  // au moins la part théorique des charges fixes payées par le commun (selon leur répartition), simple repère.
  let commun: { prevu: number; verse: number; recu: number; partTheorique: number } | null = null;
  if (p) {
    const f = frontiereMoi(db, p.personne, mois, mois);
    const partTh = dues.reduce((s, c) => s + partTheorique(c, c.echeance!.paye ?? c.montant_attendu ?? c.dernierMontant ?? 0, p), 0);
    const net = f.verse - f.recu;
    commun = { prevu: p.parComptes ? Math.max(0, retenu(partTh, net, termine)) : 0, verse: f.verse, recu: f.recu, partTheorique: partTh };
  }
  const communPrevu = commun?.prevu ?? 0;

  // Enveloppes.
  const enveloppes = {
    prevu: budgets.total.budget,
    depense: budgets.total.depense,
    reste: budgets.lignes.reduce((s, l) => s + Math.max(0, l.reste), 0),
    depassement: budgets.lignes.reduce((s, l) => s + Math.max(0, -l.reste), 0),
  };
  const horsBudget = budgets.horsBudget.reduce((s, h) => s + h.depense, 0);

  // Projets et épargne. L'épargne, ce sont les virements réels vers les livrets et placements, face à l'objectif.
  const projets = projetsDuMois(db, mois, personne);
  const projetsPart = projets.reduce((s, x) => s + x.partMois, 0);
  const projetsObjectifs = projets.filter((x) => x.type === 'projet');
  const epargneObjectif = objectifEpargne(db, mois, personne);
  const epargneRealisee = reel.epargne;
  const epargnePrevue = Math.max(0, retenu(epargneObjectif, epargneRealisee, termine));

  const reserve = chargesPrevu + communPrevu + projetsPart + epargnePrevue;
  const librePrevu = revenusMois - reserve - enveloppes.prevu;
  const libreReste = librePrevu - horsBudget - enveloppes.depassement;
  const courantes = enveloppes.depense + horsBudget;
  const resteAVivre = revenusMois - reserve - courantes;

  // Fin de mois estimée : au rythme des dépenses courantes pour le mois en cours, le reste à vivre sinon.
  const jours = Number(monthEnd(mois).slice(8, 10));
  const ecoules = mois === refMois ? Math.max(1, Number(ref.slice(8, 10))) : mois < refMois ? jours : 0;
  const courantesFin = mois === refMois ? Math.round((courantes * jours) / ecoules) : courantes;
  const resteFin = resteAVivre - (courantesFin - courantes);

  // À venir : échéances pas encore passées.
  const aVenir = [
    ...dues
      .filter((c) => c.echeance!.statut === 'a_venir' || c.echeance!.statut === 'non_importee')
      .map((c) => ({ date: c.echeance!.prevue, nom: c.nom, montant: -fixeDansPerimetre(c, c.montant_attendu ?? c.dernierMontant ?? 0, p), sens: 'debit' as const, categorie: c.categorie?.nom ?? null })),
    ...revenus.charges
      .filter((r) => r.echeance && (r.echeance.statut === 'a_venir' || r.echeance.statut === 'non_importee'))
      .map((r) => ({ date: r.echeance!.prevue, nom: r.nom, montant: fixeDansPerimetre(r, r.montant_attendu ?? r.dernierMontant ?? 0, p), sens: 'credit' as const, categorie: null })),
  ]
    .filter((e) => e.montant !== 0)
    .sort((a, b) => a.date.localeCompare(b.date));
  const projetsPrets = projetsObjectifs.filter((x) => x.mois_cible === addMonths(mois, 1) && x.depense === 0).map((x) => ({ id: x.id, nom: x.nom, solde: x.solde, montant: x.montant }));

  // À traiter.
  const depassees = budgets.lignes
    .filter((l) => l.reste < 0)
    .map((l) => {
      const donneur = budgets.lignes.filter((x) => x.reste >= -l.reste && x.categoryId !== l.categoryId).sort((a, b) => b.reste - a.reste)[0];
      return { categoryId: l.categoryId, nom: l.nom, depassement: -l.reste, couvrirAvec: donneur ? { categoryId: donneur.categoryId, nom: donneur.nom, reste: donneur.reste } : null };
    });
  const detections = moi != null ? { charges: 0, revenus: 0 } : { charges: detectRecurring(db, 'debit').length, revenus: detectRecurring(db, 'credit').length };

  return {
    mois,
    part: moi != null,
    /** Mois terminé : l'épargne et le versé au commun sont les montants réels. */
    termine,
    seuil: seuilAchatPonctuel(db),
    revenus: { total: revenusMois, recu: sources.filter((s) => s.recu).reduce((s, r) => s + r.montant, 0), sources },
    pots: {
      charges: { prevu: chargesPrevu, paye: Math.min(chargesPayees, chargesPrevu), reste: Math.max(0, chargesPrevu - chargesPayees), nombre: dues.filter((c) => fixeDansPerimetre(c, 1, p) > 0).length },
      /** Vue Moi : versé aux comptes partagés (net de ce qui en revient), face à la part théorique des charges communes. */
      commun,
      enveloppes,
      projets: {
        part: projetsPart,
        solde: projetsObjectifs.reduce((s, x) => s + Math.max(0, x.solde), 0),
        cible: projetsObjectifs.filter((x) => x.depense === 0).reduce((s, x) => s + x.montant, 0),
        achats: finances.projets,
      },
      /** objectif : visé ; realise : virements réels vers l'épargne ; prevu : retenu dans le reste à vivre ; prise : achats pris sur l'épargne. */
      epargne: { objectif: epargneObjectif, realise: epargneRealisee, prevu: epargnePrevue, prise: finances.epargne },
      libre: { prevu: librePrevu, reste: libreReste, horsBudget, depassements: enveloppes.depassement },
    },
    resteAVivre: { montant: resteAVivre, depense: courantes, enveloppes: enveloppes.reste, libre: resteAVivre - enveloppes.reste, fin: resteFin, avancement: ecoules / jours },
    /** Enveloppes du mois, les plus consommées d'abord. */
    enveloppes: [...budgets.lignes]
      .sort((x, y) => y.depense / (y.budget || 1) - x.depense / (x.budget || 1))
      .map((l) => ({ categoryId: l.categoryId, nom: l.nom, couleur: l.couleur, budget: l.budget, depense: l.depense, reste: l.reste })),
    projets,
    aVenir,
    projetsPrets,
    aTraiter: { achats: achatsPonctuels(db, mois, personne), depassees, detections },
  };
}

export type PilotageMois = ReturnType<typeof pilotageMois>;

// ---------------------------------------------------------------------------
// Vue de l'année
// ---------------------------------------------------------------------------

/**
 * L'année mois par mois, avec les mêmes pots : réel pour les mois passés (et le mois en cours), prévu ensuite.
 * - fixes : charges fixes payées (prévues pour les mois à venir) ;
 * - courant : les autres dépenses, hors achats ponctuels financés ;
 * - achats : achats ponctuels payés par un projet ou par l'épargne, ou encore à traiter (pour les mois à venir : projets dont c'est la date visée) ;
 * - commun (vue Moi) : versé aux comptes partagés, net ;
 * - epargne : virements réels vers les livrets et placements (objectif d'épargne pour les mois à venir) ;
 * - solde : revenus − dépenses (− versé au commun). L'épargne n'est pas une dépense : elle reste dans le solde.
 */
export function pilotageAnnee(db: DB, annee: number, ref = today(), moi?: number) {
  const personne = moi ?? 0;
  const p = moi != null ? perimetreMoi(db, moi) : null;
  const refMois = ref.slice(0, 7);
  const moisListe = monthsBetween(`${annee}-01`, `${annee}-12`);
  const projets = listProjets(db, personne);
  let nbEnAttente = 0;
  // Premier mois avec des opérations dans le périmètre : avant lui, l'année n'a pas de données (et rien n'est compté).
  const premier = (
    db.prepare(`SELECT MIN(t.date_budget) FROM "transaction" t WHERE acces(t.account_id) >= 1${perimetreSqlDe(db, personne, 't')}`).pluck().get() as string | null
  )?.slice(0, 7) ?? refMois;

  const mois = moisListe.map((m) => {
    const prevu = m > refMois;
    /** vide : avant les premières données ; en_cours : le mois de la date de référence, réel mais partiel. */
    const etat: 'vide' | 'reel' | 'en_cours' | 'prevu' = prevu ? 'prevu' : m < premier ? 'vide' : m === refMois ? 'en_cours' : 'reel';
    if (etat === 'vide') return { mois: m, prevu, etat, revenus: 0, fixes: 0, courant: 0, achats: 0, commun: 0, epargne: 0, solde: 0 };
    if (prevu) {
      const b = monthBalance(db, m, ref, moi);
      const achats = projets.filter((x) => x.type === 'projet' && x.mois_cible === m && !(x.cloture && x.cloture < m)).filter((x) => etatProjet(db, x, refMois).depense === 0);
      const achatsTotal = achats.reduce((s, x) => s + x.montant, 0);
      const revenus = b.revenus.attendu;
      // Versé au commun à venir : la part théorique des charges communes, comme dans le mois.
      const commun = p?.parComptes
        ? recurringOverview(db, m, ref, 'debit').charges.filter((c) => c.enCours && c.echeance).reduce((s, c) => s + partTheorique(c, c.montant_attendu ?? c.dernierMontant ?? 0, p), 0)
        : 0;
      const epargne = objectifEpargne(db, m, personne);
      return { mois: m, prevu, etat, revenus, fixes: b.depenses.charges, courant: b.depenses.enveloppes, achats: achatsTotal, commun, epargne, solde: revenus - b.depenses.total - achatsTotal - commun };
    }
    const s = stats(db, { from: m, to: m, ...statsPerimetre(p) }).total;
    const charges = recurringOverview(db, m, ref, 'debit');
    const fixes = charges.charges.filter((c) => c.enCours && c.echeance).reduce((t, c) => t + fixeDansPerimetre(c, c.echeance!.paye ?? 0, p), 0);
    // Achats ponctuels financés, et ceux qui attendent encore un choix (gardés dans le mois : courant).
    const enAttente = achatsPonctuels(db, m, personne);
    const achats = financesDuMois(db, `${m}-01`, monthEnd(m), personne).total + enAttente.reduce((t, a) => t + a.montant, 0);
    nbEnAttente += enAttente.length;
    const courant = Math.max(0, s.depenses - fixes - achats);
    let commun = 0;
    if (p?.parComptes) {
      const f = frontiereMoi(db, p.personne, m, m);
      commun = f.verse - f.recu;
    }
    return { mois: m, prevu, etat, revenus: s.revenus, fixes, courant, achats, commun, epargne: s.epargne, solde: s.revenus - s.depenses - commun };
  });

  // Projets dans le temps : ceux qui touchent l'année.
  const timeline = projets
    .filter((x) => x.mois_debut <= `${annee}-12` && (x.mois_cible ?? x.cloture ?? '9999') >= `${annee}-01`)
    .map((x) => {
      const e = etatProjet(db, x, refMois < `${annee}-12` ? refMois : `${annee}-12`);
      return { id: x.id, nom: x.nom, icone: x.icone, type: x.type, montant: x.montant, mois_debut: x.mois_debut, mois_cible: x.mois_cible, statut: e.statut, misDeCote: e.misDeCote, solde: e.solde, achats: e.achats.map((a) => ({ date: a.date, montant: a.montant })) };
    });

  // Enveloppes sur l'année : les enveloppes actives au dernier mois réel de l'année.
  const dernier = refMois < `${annee}-01` ? `${annee}-01` : refMois > `${annee}-12` ? `${annee}-12` : refMois;
  const parMois = moisListe.filter((m) => m <= dernier).map((m) => budgetsForMonth(db, m, personne));
  const actuelles = budgetsForMonth(db, dernier, personne).lignes;
  const enveloppes = actuelles.map((l) => ({
    categoryId: l.categoryId,
    nom: l.nom,
    parent: l.parent,
    couleur: l.couleur,
    budget: l.budget,
    mois: moisListe.map((m, i) => {
      const x = parMois[i]?.lignes.find((y) => y.categoryId === l.categoryId);
      // Mois réel : écoulé et après les premières données (avant, l'enveloppe n'a rien à montrer).
      return { mois: m, budget: x?.budget ?? 0, depense: x?.depense ?? 0, reel: !!parMois[i] && m >= premier };
    }),
  }));

  // Mois réels qui ont des données (le mois en cours, partiel, compris) et mois terminés.
  const reels = mois.filter((m) => m.etat === 'reel' || m.etat === 'en_cours');
  const termines = mois.filter((m) => m.etat === 'reel');
  const sum = (k: 'revenus' | 'fixes' | 'courant' | 'achats' | 'commun' | 'epargne' | 'solde', liste = mois) => liste.reduce((s, m) => s + m[k], 0);
  return {
    annee,
    part: moi != null,
    mois,
    total: {
      revenus: sum('revenus'),
      fixes: sum('fixes'),
      courant: sum('courant'),
      achats: sum('achats'),
      commun: sum('commun'),
      solde: sum('solde'),
      /** Épargne réelle des mois écoulés qui ont des données (mois en cours compris), face à l'objectif de ces mêmes mois. */
      epargne: sum('epargne', reels),
      objectifEpargne: reels.reduce((s, m) => s + objectifEpargne(db, m.mois, personne), 0),
      /** Objectif d'épargne sur les mois de l'année qui ont (ou auront) des données. */
      objectifEpargneAnnee: mois.filter((m) => m.etat !== 'vide').reduce((s, m) => s + objectifEpargne(db, m.mois, personne), 0),
      nbAchats: (
        db
          .prepare(
            `SELECT COUNT(*) FROM "transaction" t WHERE t.date_budget BETWEEN ? AND ? AND (t.projet_id IS NOT NULL OR t.financement = 'epargne') AND acces(t.account_id) >= 1${perimetreSqlDe(db, personne, 't')}`,
          )
          .pluck()
          .get(`${annee}-01-01`, `${annee}-12-31`) as number
      ) + nbEnAttente,
      /** Mois réels avec des données (mois en cours compris), mois terminés, et premier mois avec des données. */
      moisReels: reels.length,
      moisTermines: termines.length,
      premierMois: premier,
    },
    projets: timeline,
    enveloppes,
  };
}

export type PilotageAnnee = ReturnType<typeof pilotageAnnee>;
