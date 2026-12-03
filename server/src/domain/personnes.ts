import type { DB } from '../db.js';

/**
 * Personnes du foyer, définies dans la configuration. Leur nom sert de référence dans
 * account.proprietaire, transaction.contributeur, contribution_rule.contributeur et les clés de
 * recurring.repartition : un renommage met tout à jour d'un coup.
 */

/** Propriétaire réservé d'un compte partagé : ce n'est pas une personne. */
export const COMMUN = 'Commun';

export interface Personne {
  id: number;
  nom: string;
  ordre: number;
  usage: { comptes: number; regles: number; charges: number; transactions: number };
}

export function personneNames(db: DB): string[] {
  return db.prepare('SELECT nom FROM personne ORDER BY ordre, id').pluck().all() as string[];
}

/** Nom configuré correspondant (casse d'origine), ou null. */
export function findPersonne(db: DB, nom: unknown): string | null {
  if (typeof nom !== 'string' || !nom.trim()) return null;
  return (db.prepare('SELECT nom FROM personne WHERE nom = ? COLLATE NOCASE').pluck().get(nom.trim()) as string | undefined) ?? null;
}

const chargesOf = (db: DB) =>
  (db.prepare('SELECT id, repartition FROM recurring WHERE repartition IS NOT NULL').all() as { id: number; repartition: string }[]).map((r) => {
    let parts: Record<string, number> = {};
    try {
      parts = JSON.parse(r.repartition) ?? {};
    } catch {
      /* répartition illisible : ignorée */
    }
    return { id: r.id, parts };
  });

export function listPersonnes(db: DB): Personne[] {
  const rows = db.prepare('SELECT id, nom, ordre FROM personne ORDER BY ordre, id').all() as Omit<Personne, 'usage'>[];
  const charges = chargesOf(db);
  const count = (sql: string, nom: string) => Number(db.prepare(sql).pluck().get(nom));
  return rows.map((p) => ({
    ...p,
    usage: {
      comptes: count('SELECT COUNT(*) FROM account WHERE proprietaire = ? COLLATE NOCASE', p.nom),
      regles: count('SELECT COUNT(*) FROM contribution_rule WHERE contributeur = ? COLLATE NOCASE', p.nom),
      charges: charges.filter((c) => Object.keys(c.parts).some((k) => k.toLowerCase() === p.nom.toLowerCase())).length,
      transactions: count('SELECT COUNT(*) FROM "transaction" WHERE contributeur = ? COLLATE NOCASE', p.nom),
    },
  }));
}

function validateNom(db: DB, nom: unknown, exceptId?: number): string | { error: string } {
  const n = typeof nom === 'string' ? nom.trim().replace(/\s+/g, ' ') : '';
  if (!n) return { error: 'Prénom ou libellé obligatoire.' };
  if (n.length > 40) return { error: '40 caractères au plus.' };
  if (n.toLowerCase() === COMMUN.toLowerCase()) return { error: '« Commun » est réservé aux comptes partagés.' };
  const other = db.prepare('SELECT id FROM personne WHERE nom = ? COLLATE NOCASE').pluck().get(n) as number | undefined;
  if (other != null && other !== exceptId) return { error: `« ${n} » existe déjà.` };
  return n;
}

export function createPersonne(db: DB, nom: unknown): number | { error: string } {
  const n = validateNom(db, nom);
  if (typeof n !== 'string') return n;
  const ordre = Number(db.prepare('SELECT COALESCE(MAX(ordre), 0) + 1 FROM personne').pluck().get());
  return Number(db.prepare('INSERT INTO personne (nom, ordre) VALUES (?, ?)').run(n, ordre).lastInsertRowid);
}

/** Renomme une personne et toutes ses références. */
export function renamePersonne(db: DB, id: number, nom: unknown): { ok: true } | { error: string } {
  const cur = db.prepare('SELECT nom FROM personne WHERE id = ?').pluck().get(id) as string | undefined;
  if (cur == null) return { error: 'Personne inconnue.' };
  const n = validateNom(db, nom, id);
  if (typeof n !== 'string') return n;
  db.transaction(() => {
    db.prepare('UPDATE personne SET nom = ? WHERE id = ?').run(n, id);
    db.prepare('UPDATE account SET proprietaire = ? WHERE proprietaire = ? COLLATE NOCASE').run(n, cur);
    db.prepare('UPDATE contribution_rule SET contributeur = ? WHERE contributeur = ? COLLATE NOCASE').run(n, cur);
    db.prepare('UPDATE "transaction" SET contributeur = ? WHERE contributeur = ? COLLATE NOCASE').run(n, cur);
    const upd = db.prepare('UPDATE recurring SET repartition = ? WHERE id = ?');
    for (const c of chargesOf(db)) {
      const keys = Object.keys(c.parts);
      if (!keys.some((k) => k.toLowerCase() === cur.toLowerCase())) continue;
      const next = Object.fromEntries(keys.map((k) => [k.toLowerCase() === cur.toLowerCase() ? n : k, c.parts[k]]));
      upd.run(JSON.stringify(next), c.id);
    }
  })();
  return { ok: true };
}

/** Supprime une personne qui n'est plus référencée nulle part. */
export function deletePersonne(db: DB, id: number): { ok: true } | { error: string } {
  const p = listPersonnes(db).find((x) => x.id === id);
  if (!p) return { error: 'Personne inconnue.' };
  const u = p.usage;
  const uses = [
    u.comptes ? `${u.comptes} compte${u.comptes > 1 ? 's' : ''}` : null,
    u.regles ? `${u.regles} règle${u.regles > 1 ? 's' : ''} de contribution` : null,
    u.charges ? `${u.charges} charge${u.charges > 1 ? 's' : ''} ou revenu${u.charges > 1 ? 's' : ''} fixe${u.charges > 1 ? 's' : ''}` : null,
    u.transactions ? `${u.transactions} contribution${u.transactions > 1 ? 's' : ''}` : null,
  ].filter(Boolean);
  if (uses.length) return { error: `${p.nom} est encore utilisé par ${uses.join(', ')}. Réattribuez-les d'abord.` };
  db.prepare('DELETE FROM personne WHERE id = ?').run(id);
  return { ok: true };
}

/** Propriétaire d'un compte : une personne, « Commun » ou rien. Renvoie la valeur normalisée ou une erreur. */
export function normalizeProprietaire(db: DB, v: unknown): string | null | { error: string } {
  if (v == null || v === '') return null;
  if (typeof v === 'string' && v.trim().toLowerCase() === COMMUN.toLowerCase()) return COMMUN;
  return findPersonne(db, v) ?? { error: 'Propriétaire inconnu : ajoutez cette personne dans la configuration.' };
}

/** Règle automatique perso → commun = contribution (réglage `contribution_auto`, activée par défaut). */
export function contributionAuto(db: DB): boolean {
  return (db.prepare("SELECT value FROM setting WHERE key = 'contribution_auto'").pluck().get() ?? '1') !== '0';
}

export function setContributionAuto(db: DB, on: boolean): void {
  db.prepare("INSERT INTO setting (key, value) VALUES ('contribution_auto', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(on ? '1' : '0');
}

/** Liens que la règle automatique reconnaît : compte d'une personne → compte commun (comptes importés). */
export function contributionLinks(db: DB): { depuis: { id: number; nom: string }; vers: { id: number; nom: string }; personne: string }[] {
  const accs = db.prepare("SELECT id, nom, proprietaire FROM account WHERE nature = 'imported' AND proprietaire IS NOT NULL ORDER BY nom").all() as {
    id: number; nom: string; proprietaire: string;
  }[];
  const communs = accs.filter((a) => a.proprietaire === COMMUN);
  const perso = accs.filter((a) => a.proprietaire !== COMMUN);
  return perso.flatMap((p) => communs.map((c) => ({ depuis: { id: p.id, nom: p.nom }, vers: { id: c.id, nom: c.nom }, personne: p.proprietaire })));
}
