import type { Meta, Tx } from './api';
import type { CategoryTagProps, TransactionRow } from './ds';

/** Nom, parente et couleur d'une catégorie, d'après son identifiant. */
export function categoryLabel(meta: Meta | null, id: number | null | undefined) {
  const c = meta?.categories.find((x) => x.id === id);
  if (!c) return { name: null, parent: null, color: null };
  const p = c.parent_id ? meta!.categories.find((x) => x.id === c.parent_id) : undefined;
  return { name: c.nom, parent: p?.nom ?? null, color: c.couleur ?? p?.couleur ?? null };
}

/** Étiquette de la catégorie d'une opération, ou null sans catégorie. */
export const txCategory = (t: Tx): CategoryTagProps | null =>
  t.category_id ? { name: t.categorie_nom, parent: t.categorie_parent_nom, color: t.categorie_couleur } : null;

/** Étiquette de la catégorie proposée (banque, annuaire) d'une opération à classer. */
export function txProposal(meta: Meta | null, t: Tx): CategoryTagProps | null {
  if (t.category_id || t.ignoree || !t.proposition_id) return null;
  const l = categoryLabel(meta, t.proposition_id);
  return l.name ? { ...l, proposed: t.proposition_origine ?? 'banque' } : null;
}

/** Libellé montré pour une opération : celui choisi, sinon celui suggéré par la banque, sinon le brut. */
export const txLabel = (t: Pick<Tx, 'libelle_perso' | 'libelle_suggere' | 'libelle_brut'>) => t.libelle_perso || t.libelle_suggere || t.libelle_brut;

/** Ligne du tableau des opérations. */
export function txRow(meta: Meta | null, t: Tx): TransactionRow {
  const label = txLabel(t);
  return {
    id: t.id,
    date: t.date,
    bankDate: t.date_op,
    label,
    raw: t.libelle_brut !== label ? t.libelle_brut : undefined,
    category: txCategory(t),
    proposal: txProposal(meta, t),
    account: t.compte_nom,
    cents: t.montant,
    ignored: !!t.ignoree,
    note: t.note,
  };
}
