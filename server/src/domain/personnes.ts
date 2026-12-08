import type { DB } from '../db.js';
import { acces } from '../acces.js';

/**
 * Personnes du foyer, définies dans la configuration (facultatif : une seule personne, ou aucune, suffit).
 *
 * Elles servent à des notions bancaires standard :
 *  - titulaires d'un compte (table account_titulaire ; plusieurs titulaires = compte joint) ;
 *  - porteur d'une carte (card.porteur_id) ;
 *  - personne de chaque opération (transaction.personne_id), calculée par le rapprochement (voir
 *    `personneOf`) sauf si elle a été choisie à la main ;
 *  - parts des charges fixes (clés de recurring.repartition, par nom : un renommage les met à jour).
 */

export interface Personne {
  id: number;
  nom: string;
  ordre: number;
  usage: { comptes: number; cartes: number; charges: number; transactions: number };
}

export function personneNames(db: DB): string[] {
  return db.prepare('SELECT nom FROM personne ORDER BY ordre, id').pluck().all() as string[];
}

export function personneRefs(db: DB): { id: number; nom: string }[] {
  return db.prepare('SELECT id, nom FROM personne ORDER BY ordre, id').all() as { id: number; nom: string }[];
}

/** Nom configuré correspondant (casse d'origine), ou null. */
export function findPersonne(db: DB, nom: unknown): string | null {
  if (typeof nom !== 'string' || !nom.trim()) return null;
  return (db.prepare('SELECT nom FROM personne WHERE nom = ? COLLATE NOCASE').pluck().get(nom.trim()) as string | undefined) ?? null;
}

export function personneExists(db: DB, id: unknown): boolean {
  return Number.isInteger(id) && !!db.prepare('SELECT 1 FROM personne WHERE id = ?').get(id);
}

const chargesOf = (db: DB) =>
  (db.prepare('SELECT id, account_id, repartition FROM recurring WHERE repartition IS NOT NULL').all() as { id: number; account_id: number | null; repartition: string }[]).map((r) => {
    let parts: Record<string, number> = {};
    try {
      parts = JSON.parse(r.repartition) ?? {};
    } catch {
      /* répartition illisible : ignorée */
    }
    return { id: r.id, account_id: r.account_id, parts };
  });

/**
 * Personnes et ce qui les désigne. Avec `visibles`, les compteurs ne comptent que ce que l'utilisateur de la requête
 * voit (comptes et cartes au moins en totaux, opérations en détail) : un compte privé ne se devine pas à un compteur.
 */
export function listPersonnes(db: DB, { visibles = false } = {}): Personne[] {
  const rows = db.prepare('SELECT id, nom, ordre FROM personne ORDER BY ordre, id').all() as Omit<Personne, 'usage'>[];
  const charges = chargesOf(db).filter((c) => !visibles || c.account_id == null || acces(c.account_id) >= 1);
  const count = (sql: string, id: number) => Number(db.prepare(sql).pluck().get(id));
  const f = (col: string, n: 1 | 2) => (visibles ? ` AND acces(${col}) >= ${n}` : '');
  return rows.map((p) => ({
    ...p,
    usage: {
      comptes: count('SELECT COUNT(*) FROM account_titulaire WHERE personne_id = ?' + f('account_id', 1), p.id),
      cartes: count('SELECT COUNT(*) FROM card WHERE porteur_id = ?' + f('account_id', 1), p.id),
      charges: charges.filter((c) => Object.keys(c.parts).some((k) => k.toLowerCase() === p.nom.toLowerCase())).length,
      transactions: count('SELECT COUNT(*) FROM "transaction" WHERE personne_id = ?' + f('account_id', 2), p.id),
    },
  }));
}

function validateNom(db: DB, nom: unknown, exceptId?: number): string | { error: string } {
  const n = typeof nom === 'string' ? nom.trim().replace(/\s+/g, ' ') : '';
  if (!n) return { error: 'Prénom ou libellé obligatoire.' };
  if (n.length > 40) return { error: '40 caractères au plus.' };
  const other = db.prepare('SELECT id FROM personne WHERE nom = ? COLLATE NOCASE').pluck().get(n) as number | undefined;
  if (other != null && other !== exceptId) return { error: `« ${n} » existe déjà.` };
  return n;
}

export function createPersonne(db: DB, nom: unknown): number | { error: string } {
  const n = validateNom(db, nom);
  if (typeof n !== 'string') return n;
  const ordre = Number(db.prepare('SELECT COALESCE(MAX(ordre), 0) + 1 FROM personne').pluck().get());
  return Number(db.prepare('INSERT INTO main.personne (nom, ordre) VALUES (?, ?)').run(n, ordre).lastInsertRowid);
}

/** Renomme une personne ; les titulaires, porteurs et opérations la désignent par son identifiant, seules les parts des charges suivent le nom. */
export function renamePersonne(db: DB, id: number, nom: unknown): { ok: true } | { error: string } {
  const cur = db.prepare('SELECT nom FROM personne WHERE id = ?').pluck().get(id) as string | undefined;
  if (cur == null) return { error: 'Personne inconnue.' };
  const n = validateNom(db, nom, id);
  if (typeof n !== 'string') return n;
  db.transaction(() => {
    db.prepare('UPDATE main.personne SET nom = ? WHERE id = ?').run(n, id);
    const upd = db.prepare('UPDATE main.recurring SET repartition = ? WHERE id = ?');
    for (const c of chargesOf(db)) {
      const keys = Object.keys(c.parts);
      if (!keys.some((k) => k.toLowerCase() === cur.toLowerCase())) continue;
      const next = Object.fromEntries(keys.map((k) => [k.toLowerCase() === cur.toLowerCase() ? n : k, c.parts[k]]));
      upd.run(JSON.stringify(next), c.id);
    }
  })();
  return { ok: true };
}

/**
 * Supprime une personne qui n'est plus titulaire d'un compte, porteur d'une carte ni partie d'une charge.
 * Ses opérations redeviennent sans personne (puis recalculées au prochain rapprochement).
 */
export function deletePersonne(db: DB, id: number): { ok: true } | { error: string } {
  const p = listPersonnes(db).find((x) => x.id === id);
  if (!p) return { error: 'Personne inconnue.' };
  const u = p.usage;
  const s = (n: number) => (n > 1 ? 's' : '');
  const uses = [
    u.comptes ? `titulaire de ${u.comptes} compte${s(u.comptes)}` : null,
    u.cartes ? `porteur de ${u.cartes} carte${s(u.cartes)}` : null,
    u.charges ? `partie de ${u.charges} charge${s(u.charges)} ou revenu${s(u.charges)} fixe${s(u.charges)}` : null,
  ].filter(Boolean);
  if (db.prepare('SELECT 1 FROM membre WHERE espace_id = espace() AND personne_id = ?').get(id)) uses.push('membre connecté (retirez sa connexion dans Membres)');
  if (uses.length) return { error: `${p.nom} est encore ${uses.join(', ')}. Modifiez-les d'abord.` };
  db.transaction(() => {
    db.prepare('UPDATE main."transaction" SET personne_id = NULL, personne_manuelle = 0 WHERE personne_id = ?').run(id);
    db.prepare('DELETE FROM main.budget WHERE personne_id = ?').run(id);
    db.prepare('DELETE FROM main.personne WHERE id = ?').run(id);
  })();
  return { ok: true };
}

/** Titulaires de chaque compte (identifiants de personnes, dans l'ordre du foyer). */
export function titulairesByAccount(db: DB): Map<number, number[]> {
  const rows = db
    .prepare('SELECT t.account_id, t.personne_id FROM account_titulaire t JOIN personne p ON p.id = t.personne_id ORDER BY p.ordre, p.id')
    .all() as { account_id: number; personne_id: number }[];
  const m = new Map<number, number[]>();
  for (const r of rows) m.set(r.account_id, [...(m.get(r.account_id) ?? []), r.personne_id]);
  return m;
}

/** Noms des titulaires de chaque compte. */
export function titulaireNames(db: DB): Map<number, string[]> {
  const rows = db
    .prepare('SELECT t.account_id, p.nom FROM account_titulaire t JOIN personne p ON p.id = t.personne_id ORDER BY p.ordre, p.id')
    .all() as { account_id: number; nom: string }[];
  const m = new Map<number, string[]>();
  for (const r of rows) m.set(r.account_id, [...(m.get(r.account_id) ?? []), r.nom]);
  return m;
}

/** Remplace les titulaires d'un compte. `ids` doit être une liste d'identifiants de personnes existantes. */
export function setTitulaires(db: DB, accountId: number, ids: unknown): { ok: true } | { error: string } {
  if (!Array.isArray(ids)) return { error: 'Titulaires : liste attendue.' };
  const uniq = [...new Set(ids.map(Number))];
  if (uniq.some((i) => !personneExists(db, i))) return { error: 'Titulaire inconnu : ajoutez cette personne dans la configuration.' };
  db.transaction(() => {
    db.prepare('DELETE FROM main.account_titulaire WHERE account_id = ?').run(accountId);
    const ins = db.prepare('INSERT INTO main.account_titulaire (account_id, personne_id) VALUES (?, ?)');
    for (const i of uniq) ins.run(accountId, i);
  })();
  return { ok: true };
}

/**
 * Personne d'une opération dont elle n'a pas été choisie à la main, dans cet ordre :
 *  1. opération carte : le porteur de la carte ;
 *  2. virement reçu d'un autre compte (importé ou de passage) : le titulaire du compte d'origine, s'il est seul ;
 *  3. sinon : le titulaire du compte, s'il est seul. Sans réponse, l'opération reste partagée (null).
 */
export function personneOf(
  t: { account_id: number; card_id: number | null; origine?: number | null },
  porteurs: Map<number, number | null>,
  titulaires: Map<number, number[]>,
): number | null {
  const seul = (accountId: number | null | undefined) => {
    const t = accountId != null ? titulaires.get(accountId) : undefined;
    return t && t.length === 1 ? t[0] : null;
  };
  if (t.card_id != null) return porteurs.get(t.card_id) ?? null;
  if (t.origine != null) {
    const p = seul(t.origine);
    if (p != null) return p;
  }
  return seul(t.account_id);
}
