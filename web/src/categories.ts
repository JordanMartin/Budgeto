import type { Meta } from './api';

/** Options d'un sélecteur de catégorie : chaque niveau 1 suivi de ses sous-catégories. */
export function categoryOptions(meta: Meta | null, empty = 'Sans catégorie') {
  const cats = meta?.categories ?? [];
  return [
    { value: '', label: empty },
    ...cats
      .filter((c) => c.parent_id === null)
      .flatMap((p) => [{ value: String(p.id), label: p.nom }, ...cats.filter((c) => c.parent_id === p.id).map((c) => ({ value: String(c.id), label: `${p.nom} › ${c.nom}` }))]),
  ];
}

export function categoryLabel(meta: Meta | null, id: number | null | undefined) {
  const c = meta?.categories.find((x) => x.id === id);
  if (!c) return { name: null, parent: null, color: null };
  const p = c.parent_id ? meta!.categories.find((x) => x.id === c.parent_id) : undefined;
  return { name: c.nom, parent: p?.nom ?? null, color: c.couleur ?? p?.couleur ?? null };
}

export const LABEL_OPS = [
  { value: 'contient', label: 'contient' },
  { value: 'commence', label: 'commence par' },
  { value: 'egal', label: 'est exactement' },
];
