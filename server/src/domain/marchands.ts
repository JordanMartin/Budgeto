import type { DB } from '../db.js';
import { categoriesParCle, entreeAnnuaire } from './annuaire.js';
import { normalizeLabel, ruleMatches, type RuleConditions } from './rules.js';

/**
 * Carnet de marchands et catégorisation automatique.
 *
 * Chaque opération est rattachée à un marchand par la clé tirée de son libellé (cleMarchand). L'ordre de
 * décision pour une opération dont la catégorie n'a pas été choisie à la main :
 *   1. le marchand du carnet : l'une de ses exceptions, sinon sa catégorie (validée, source « marchand ») ;
 *   2. la catégorie du compte de passage en contrepartie (validée, source « compte ») ;
 *   3. la catégorie envoyée par la banque, traduite par les correspondances (proposée, source « import ») ;
 *   4. l'annuaire d'enseignes (proposée, source « annuaire ») ou un mot du libellé (proposée, source « mot ») ;
 *   5. sans catégorie.
 * Les propositions comptent dans le budget et l'analyse, mais restent marquées jusqu'à validation dans la revue.
 */

export const SOURCES_VALIDEES = ['manual', 'marchand', 'compte'] as const;
export const SOURCES_PROPOSEES = ['import', 'annuaire', 'mot'] as const;

/** Intermédiaires de paiement placés devant le nom du commerçant (« SUMUP *BOULANGERIE »). */
const INTERMEDIAIRES = /^(?:PAYPAL|SUMUP|SUM UP|SP|ZETTLE|IZ|LYDIA|MGP|PAYPLUG|STRIPE|ALMA|SQ|LS|PP|HPY|PAYLINE|LYF|PAYGREEN|MOLLIE|ADYEN)\s*\*\s*/;
/** Moyen de paiement en tête de libellé, quelle que soit la banque. */
const MOYENS = /^(?:PAIEMENT PAR CARTE|PAIEMENT CB|PAIEMENT CARTE|ACHAT CB|FACTURE CARTE|AVOIR CARTE|CARTE|CB|AVOIR|PRELEVEMENT SEPA|PRLV SEPA|PRELEVEMENT|PRLV|VIREMENT SEPA|VIR SEPA|VIREMENT INSTANTANE|VIR INST|VIR)\s+/;

const cles = new Map<string, string>();
/**
 * Clé du marchand : le libellé sans ce qui change d'une opération à l'autre ni ce qui tient au moyen de
 * paiement (préfixe carte ou prélèvement, dates, numéros de magasin, références, intermédiaire).
 *   « CARTE 30/11/26 MGP*VINTED 0402593 » → « VINTED »
 *   « PRLV SEPA EDF CLIENTS PARTICULIERS 004512 » → « EDF CLIENTS PARTICULIERS »
 */
export function cleMarchand(libelleBrut: string): string {
  let cle = cles.get(libelleBrut);
  if (cle !== undefined) return cle;
  const brut = normalizeLabel(libelleBrut);
  let s = brut.replace(/\s+CB\*\d{4}\b.*$/, '');
  for (let i = 0; i < 2; i++) s = s.replace(MOYENS, '').replace(/^\d{2}\/\d{2}(\/\d{2,4})?\s+/, '');
  s = s
    .replace(INTERMEDIAIRES, '')
    .replace(/\b\d{2}\/\d{2}(\/\d{2,4})?\b/g, ' ')
    .replace(/\b[A-Z]*\d[A-Z0-9]*\b/g, ' ')
    .replace(/[*#:\/\\,;()_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  // Au-delà de 5 mots, la fin du libellé est presque toujours une référence propre à l'opération.
  const mots = s.split(' ');
  if (mots.length > 5) s = mots.slice(0, 5).join(' ');
  cle = s || brut;
  if (cles.size > 50000) cles.clear();
  cles.set(libelleBrut, cle);
  return cle;
}

/** « GRAND FRAIS LOZANNE » → « Grand Frais Lozanne » : nom proposé pour un marchand inconnu de l'annuaire. */
export function nomDepuisCle(cle: string): string {
  return cle.toLowerCase().replace(/(^|[\s.'-])([a-zà-ÿ])/g, (_m, a: string, b: string) => a + b.toUpperCase());
}

export interface ExceptionMarchand {
  id?: number;
  sens?: 'debit' | 'credit' | null;
  montant_min?: number | null;
  montant_max?: number | null;
  account_id?: number | null;
  categorie_id: number;
}

export interface Marchand {
  id: number;
  nom: string;
  enseigne: string | null;
  categorie_id: number | null;
  a_chaque_fois: boolean;
  origine: string;
  created_at: string;
  alias: string[];
  exceptions: ExceptionMarchand[];
}

export class MarchandError extends Error {}

interface MarchandRow extends Omit<Marchand, 'a_chaque_fois' | 'alias' | 'exceptions'> {
  a_chaque_fois: number;
}

/** Le carnet en mémoire, pour résoudre un libellé sans requête par opération. */
function charger(db: DB) {
  const marchands = new Map<number, Marchand>();
  for (const m of db.prepare('SELECT * FROM marchand').all() as MarchandRow[]) marchands.set(m.id, { ...m, a_chaque_fois: !!m.a_chaque_fois, alias: [], exceptions: [] });
  const parCle = new Map<string, Marchand>();
  for (const a of db.prepare('SELECT cle, marchand_id FROM marchand_alias ORDER BY cle').all() as { cle: string; marchand_id: number }[]) {
    const m = marchands.get(a.marchand_id);
    if (m) (m.alias.push(a.cle), parCle.set(a.cle, m));
  }
  for (const e of db.prepare('SELECT * FROM marchand_exception ORDER BY id').all() as (ExceptionMarchand & { marchand_id: number })[]) marchands.get(e.marchand_id)?.exceptions.push(e);
  const parEnseigne = new Map<string, Marchand>();
  for (const m of marchands.values()) if (m.enseigne) parEnseigne.set(m.enseigne, m);
  return {
    marchands,
    /** Marchand d'un libellé : par sa clé, sinon par l'enseigne que l'annuaire y reconnaît. */
    resoudre(libelleBrut: string): { marchand: Marchand | null; parEnseigne: boolean } {
      const m = parCle.get(cleMarchand(libelleBrut));
      if (m) return { marchand: m, parEnseigne: false };
      const e = entreeAnnuaire(libelleBrut);
      const viaEnseigne = e?.enseigne ? parEnseigne.get(e.nom) : undefined;
      return { marchand: viaEnseigne ?? null, parEnseigne: !!viaEnseigne };
    },
  };
}

const exceptionVaut = (e: ExceptionMarchand, t: { montant: number; account_id: number }) => {
  const abs = Math.abs(t.montant);
  if (e.sens === 'debit' && t.montant >= 0) return false;
  if (e.sens === 'credit' && t.montant <= 0) return false;
  if (e.montant_min != null && abs < e.montant_min) return false;
  if (e.montant_max != null && abs > e.montant_max) return false;
  if (e.account_id != null && e.account_id !== t.account_id) return false;
  return true;
};

export type Compteurs = { marchand: number; compte: number; import: number; annuaire: number; mot: number; aucune: number };

/**
 * Recalcule le marchand de chaque opération et la catégorie de celles qui n'ont pas été classées à la
 * main (idempotent). Les opérations découpées gardent leurs parts ; leur catégorie propre est recalculée
 * mais ne sert plus aux statistiques.
 */
export function categorize(db: DB): Compteurs {
  const counts: Compteurs = { marchand: 0, compte: 0, import: 0, annuaire: 0, mot: 0, aucune: 0 };
  db.transaction(() => {
    const carnet = charger(db);
    const catDeCle = categoriesParCle(db);
    const txs = db
      .prepare(
        `SELECT id, libelle_brut, montant, account_id, categorie_import_id, category_id, category_source, marchand_id,
           (SELECT a.categorie_id FROM account a WHERE a.id = contrepartie_id AND a.passage = 1) AS categorie_compte
         FROM "transaction"`,
      )
      .all() as {
      id: number; libelle_brut: string; montant: number; account_id: number; categorie_import_id: number | null;
      categorie_compte: number | null; category_id: number | null; category_source: string | null; marchand_id: number | null;
    }[];
    const set = db.prepare('UPDATE main."transaction" SET category_id = ?, category_source = ?, marchand_id = ?, rule_id = NULL WHERE id = ?');
    const setMarchand = db.prepare('UPDATE main."transaction" SET marchand_id = ? WHERE id = ?');
    const alias = db.prepare('INSERT OR IGNORE INTO main.marchand_alias (cle, marchand_id) VALUES (?, ?)');
    for (const t of txs) {
      const { marchand: m, parEnseigne } = carnet.resoudre(t.libelle_brut);
      // Une variante du libellé reconnue par l'enseigne rejoint les libellés du marchand.
      if (m && parEnseigne) alias.run(cleMarchand(t.libelle_brut), m.id);
      const mid = m?.id ?? null;
      if (t.category_source === 'manual') {
        if (mid !== t.marchand_id) setMarchand.run(mid, t.id);
        continue;
      }
      let next: [number | null, keyof Compteurs | null] = [null, null];
      const exception = m?.exceptions.find((e) => exceptionVaut(e, t));
      if (exception) next = [exception.categorie_id, 'marchand'];
      else if (m && !m.a_chaque_fois && m.categorie_id != null) next = [m.categorie_id, 'marchand'];
      else if (t.categorie_compte != null) next = [t.categorie_compte, 'compte'];
      else if (t.categorie_import_id != null) next = [t.categorie_import_id, 'import'];
      else if (!m?.a_chaque_fois) {
        const e = entreeAnnuaire(t.libelle_brut);
        const c = e ? catDeCle(e.cle) : null;
        if (e && c != null) next = [c, e.enseigne ? 'annuaire' : 'mot'];
      }
      counts[next[1] ?? 'aucune']++;
      if (next[0] !== t.category_id || next[1] !== t.category_source || mid !== t.marchand_id) set.run(next[0], next[1], mid, t.id);
    }
  })();
  return counts;
}

// ---------------------------------------------------------------------------
// Carnet
// ---------------------------------------------------------------------------

export interface MarchandListe extends Marchand {
  operations: number;
  total: number;
  derniere: string | null;
}

/**
 * Le carnet vu par le membre connecté : les marchands dont il voit au moins une opération en détail, et
 * ceux qui n'en ont encore aucune. Un marchand qui n'existe que sur le compte privé d'un autre membre
 * ne lui est pas montré (son nom viendrait d'un libellé qu'il ne doit pas lire).
 */
export function listMarchands(db: DB): MarchandListe[] {
  const { marchands } = charger(db);
  const stats = new Map(
    (db
      .prepare(`SELECT marchand_id AS id, COUNT(*) AS toutes, COALESCE(SUM(acces(account_id) = 2), 0) AS n,
          COALESCE(SUM(CASE WHEN acces(account_id) = 2 THEN montant END), 0) AS total, MAX(CASE WHEN acces(account_id) = 2 THEN date_budget END) AS derniere
        FROM "transaction" WHERE marchand_id IS NOT NULL GROUP BY marchand_id`)
      .all() as { id: number; toutes: number; n: number; total: number; derniere: string | null }[]).map((r) => [r.id, r]),
  );
  return [...marchands.values()]
    .filter((m) => !stats.get(m.id)?.toutes || stats.get(m.id)!.n > 0)
    .map((m) => ({ ...m, operations: stats.get(m.id)?.n ?? 0, total: stats.get(m.id)?.total ?? 0, derniere: stats.get(m.id)?.derniere ?? null }))
    .sort((a, b) => a.nom.localeCompare(b.nom, 'fr'));
}

/** Le membre connecté voit-il ce marchand dans son carnet ? */
export function marchandVisible(db: DB, id: number): boolean {
  const r = db.prepare('SELECT COUNT(*) AS toutes, COALESCE(SUM(acces(account_id) = 2), 0) AS n FROM "transaction" WHERE marchand_id = ?').get(id) as { toutes: number; n: number };
  return !!db.prepare('SELECT 1 FROM marchand WHERE id = ?').get(id) && (!r.toutes || r.n > 0);
}

export function getMarchand(db: DB, id: number): Marchand | null {
  return charger(db).marchands.get(id) ?? null;
}

const categorieExiste = (db: DB, id: unknown) => !!id && !!db.prepare('SELECT 1 FROM category WHERE id = ?').get(Number(id));

function ecrireExceptions(db: DB, marchandId: number, exceptions: ExceptionMarchand[]): void {
  db.prepare('DELETE FROM main.marchand_exception WHERE marchand_id = ?').run(marchandId);
  const ins = db.prepare('INSERT INTO main.marchand_exception (marchand_id, sens, montant_min, montant_max, account_id, categorie_id) VALUES (?, ?, ?, ?, ?, ?)');
  const cents = (v: unknown) => (v == null || v === '' ? null : Math.abs(Math.round(Number(v))));
  for (const e of exceptions) {
    if (!categorieExiste(db, e.categorie_id)) throw new MarchandError('Catégorie de l’exception introuvable.');
    const sens = e.sens === 'debit' || e.sens === 'credit' ? e.sens : null;
    const min = cents(e.montant_min);
    const max = cents(e.montant_max);
    const compte = e.account_id == null ? null : Number(e.account_id);
    if (sens == null && min == null && max == null && compte == null) throw new MarchandError('Une exception porte sur un sens, un compte ou un montant.');
    if (min != null && max != null && min > max) throw new MarchandError('Montant minimum supérieur au maximum.');
    ins.run(marchandId, sens, min, max, compte, Number(e.categorie_id));
  }
}

export interface MarchandInput {
  nom?: string;
  enseigne?: string | null;
  categorie_id?: number | null;
  a_chaque_fois?: boolean;
  origine?: string;
  alias?: string[];
  exceptions?: ExceptionMarchand[];
}

/**
 * Crée un marchand. Ses libellés (alias) sont des clés ou des libellés bruts ; une clé déjà rattachée à
 * un autre marchand est refusée.
 */
export function createMarchand(db: DB, input: MarchandInput): number {
  const alias = [...new Set((input.alias ?? []).map((a) => cleMarchand(String(a))).filter(Boolean))];
  const nom = input.nom?.trim() || (alias[0] ? nomDepuisCle(alias[0]) : '');
  if (!nom) throw new MarchandError('Nom du marchand obligatoire.');
  if (!alias.length && !input.enseigne) throw new MarchandError('Un marchand se reconnaît à au moins un libellé.');
  if (input.categorie_id != null && !categorieExiste(db, input.categorie_id)) throw new MarchandError('Catégorie introuvable.');
  if (input.categorie_id == null && !input.a_chaque_fois && !input.exceptions?.length) throw new MarchandError('Choisissez une catégorie, ou « demander à chaque fois ».');
  return db.transaction(() => {
    const pris = alias.find((a) => db.prepare('SELECT 1 FROM marchand_alias WHERE cle = ?').get(a));
    if (pris) throw new MarchandError(`Le libellé « ${pris} » appartient déjà à un marchand du carnet.`);
    if (input.enseigne && db.prepare('SELECT 1 FROM marchand WHERE enseigne = ?').get(input.enseigne)) throw new MarchandError(`L’enseigne « ${input.enseigne} » est déjà dans le carnet.`);
    const id = Number(
      db
        .prepare('INSERT INTO main.marchand (nom, enseigne, categorie_id, a_chaque_fois, origine) VALUES (?, ?, ?, ?, ?)')
        .run(nom, input.enseigne || null, input.categorie_id ?? null, input.a_chaque_fois ? 1 : 0, input.origine ?? 'manuel').lastInsertRowid,
    );
    const ins = db.prepare('INSERT INTO main.marchand_alias (cle, marchand_id) VALUES (?, ?)');
    for (const a of alias) ins.run(a, id);
    if (input.exceptions?.length) ecrireExceptions(db, id, input.exceptions);
    return id;
  })();
}

/** Modifie un marchand ; `alias` et `exceptions`, s'ils sont donnés, remplacent les listes existantes. */
export function updateMarchand(db: DB, id: number, input: MarchandInput): void {
  const cur = getMarchand(db, id);
  if (!cur) throw new MarchandError('Marchand inconnu.');
  if (input.categorie_id != null && !categorieExiste(db, input.categorie_id)) throw new MarchandError('Catégorie introuvable.');
  db.transaction(() => {
    db.prepare('UPDATE main.marchand SET nom = ?, categorie_id = ?, a_chaque_fois = ? WHERE id = ?').run(
      input.nom?.trim() || cur.nom,
      input.categorie_id !== undefined ? input.categorie_id : cur.categorie_id,
      (input.a_chaque_fois ?? cur.a_chaque_fois) ? 1 : 0,
      id,
    );
    if (input.alias) {
      const alias = [...new Set(input.alias.map((a) => cleMarchand(String(a))).filter(Boolean))];
      if (!alias.length && !cur.enseigne) throw new MarchandError('Un marchand se reconnaît à au moins un libellé.');
      const pris = alias.find((a) => db.prepare('SELECT 1 FROM marchand_alias WHERE cle = ? AND marchand_id <> ?').get(a, id));
      if (pris) throw new MarchandError(`Le libellé « ${pris} » appartient déjà à un autre marchand.`);
      db.prepare('DELETE FROM main.marchand_alias WHERE marchand_id = ?').run(id);
      const ins = db.prepare('INSERT INTO main.marchand_alias (cle, marchand_id) VALUES (?, ?)');
      for (const a of alias) ins.run(a, id);
    }
    if (input.exceptions) ecrireExceptions(db, id, input.exceptions);
  })();
}

/** Retire un marchand du carnet : ses opérations reviennent aux propositions (ou restent classées à la main). */
export function deleteMarchand(db: DB, id: number): void {
  db.prepare('DELETE FROM main.marchand WHERE id = ?').run(id);
}

/** Fusionne un marchand dans un autre : ses libellés rejoignent la cible, qui garde sa catégorie. */
export function fusionnerMarchands(db: DB, id: number, versId: number): void {
  const a = getMarchand(db, id);
  const b = getMarchand(db, versId);
  if (!a || !b || id === versId) throw new MarchandError('Choisissez un autre marchand du carnet.');
  db.transaction(() => {
    db.prepare('UPDATE main.marchand_alias SET marchand_id = ? WHERE marchand_id = ?').run(versId, id);
    db.prepare('DELETE FROM main.marchand WHERE id = ?').run(id);
    if (a.enseigne && !b.enseigne) db.prepare('UPDATE main.marchand SET enseigne = ? WHERE id = ?').run(a.enseigne, versId);
  })();
}

/**
 * Marchand d'un libellé, créé s'il n'est pas encore au carnet (sous le nom de l'enseigne quand l'annuaire
 * la reconnaît). `creation` donne la catégorie ou le mode d'un nouveau marchand.
 */
export function marchandDuLibelle(db: DB, libelleBrut: string, creation: MarchandInput): { id: number; cree: boolean } {
  const { marchand } = charger(db).resoudre(libelleBrut);
  if (marchand) return { id: marchand.id, cree: false };
  const e = entreeAnnuaire(libelleBrut);
  const enseigne = e?.enseigne ? e.nom : null;
  return { id: createMarchand(db, { ...creation, nom: creation.nom ?? enseigne ?? undefined, enseigne, alias: [libelleBrut] }), cree: true };
}

/**
 * « Oui, toujours » depuis une opération : son marchand prend la catégorie choisie (il est créé au besoin).
 * categorize() est à appeler ensuite.
 */
export function apprendre(db: DB, libelleBrut: string, categoryId: number): number {
  if (!categorieExiste(db, categoryId)) throw new MarchandError('Catégorie introuvable.');
  const { id, cree } = marchandDuLibelle(db, libelleBrut, { categorie_id: categoryId, origine: 'correction' });
  if (!cree) db.prepare('UPDATE main.marchand SET categorie_id = ?, a_chaque_fois = 0 WHERE id = ?').run(categoryId, id);
  return id;
}

// ---------------------------------------------------------------------------
// Reprise des anciennes règles
// ---------------------------------------------------------------------------

/**
 * Convertit les anciennes règles de catégorisation en marchands du carnet, une fois : chaque libellé que
 * la règle classait devient un marchand avec sa catégorie ; les conditions particulières (sens, montant,
 * compte) deviennent une exception sur sa fiche. Les règles de base livrées avec l'application ne sont
 * pas reprises : l'annuaire les remplace et ne fait que proposer. Une règle sans libellé (compte seul)
 * laisse ses opérations classées à la main. Renvoie le nombre de marchands créés ; categorize() ensuite.
 */
export function convertirRegles(db: DB): number {
  const regles = db.prepare("SELECT id, nom, origine, conditions, actions FROM rule WHERE actif = 1 ORDER BY priorite DESC, id").all() as {
    id: number; nom: string | null; origine: string; conditions: string; actions: string;
  }[];
  if (!db.prepare('SELECT 1 FROM rule').get()) return 0;
  let crees = 0;
  db.transaction(() => {
    const txs = db.prepare('SELECT id, libelle_brut, montant, account_id, rule_id, category_source FROM "transaction"').all() as {
      id: number; libelle_brut: string; montant: number; account_id: number; rule_id: number | null; category_source: string | null;
    }[];
    for (const r of regles) {
      if (r.origine === 'base') continue;
      const c = JSON.parse(r.conditions) as RuleConditions;
      const categoryId = Number(JSON.parse(r.actions)?.categoryId);
      if (!categorieExiste(db, categoryId)) continue;
      if (!c.libelle?.valeur?.trim()) {
        db.prepare("UPDATE main.\"transaction\" SET category_source = 'manual' WHERE rule_id = ? AND category_source = 'rule'").run(r.id);
        continue;
      }
      const particuliere = c.sens != null || c.montantMin != null || c.montantMax != null || c.accountId != null;
      // Les libellés que la règle reconnaît dans l'historique ; à défaut, son motif lui-même.
      const libelles = new Map<string, string>();
      for (const t of txs) if (ruleMatches({ libelle: c.libelle }, t)) libelles.set(cleMarchand(t.libelle_brut), t.libelle_brut);
      if (!libelles.size) for (const v of c.libelle.valeur.split('|')) if (v.trim()) libelles.set(cleMarchand(v), v.trim());
      for (const libelle of libelles.values()) {
        const exception: ExceptionMarchand = { sens: c.sens ?? null, montant_min: c.montantMin ?? null, montant_max: c.montantMax ?? null, account_id: c.accountId ?? null, categorie_id: categoryId };
        const { id, cree } = marchandDuLibelle(db, libelle, particuliere ? { origine: 'regle', exceptions: [exception] } : { origine: 'regle', categorie_id: categoryId });
        if (cree) {
          crees++;
          continue;
        }
        // Marchand déjà créé par une règle plus prioritaire : celle-ci complète sa fiche sans la contredire.
        const m = getMarchand(db, id)!;
        if (particuliere) ecrireExceptions(db, id, [...m.exceptions, exception]);
        else if (m.categorie_id == null && !m.a_chaque_fois) db.prepare('UPDATE main.marchand SET categorie_id = ? WHERE id = ?').run(categoryId, id);
      }
    }
    db.prepare("UPDATE main.\"transaction\" SET category_source = NULL WHERE category_source = 'rule'").run();
    db.prepare('UPDATE main."transaction" SET rule_id = NULL WHERE rule_id IS NOT NULL').run();
    db.prepare('DELETE FROM main.rule').run();
    db.prepare("DELETE FROM main.setting WHERE key IN ('regles_base_installees', 'regles_base_proposees', 'tri_motifs_ignores')").run();
  })();
  return crees;
}
