/** Briques communes aux écrans : en-tête de page, filtre de comptes, barre d'actions sur une sélection. */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, X } from 'lucide-react';
import type { Meta } from './api';
import { CategoryPicker } from './CategoryPicker';
import { Button, Floating } from './ds';

export function PageHead({ title, sub, actions }: { title: string; sub?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="page-head">
      <div className="page-head-text">
        <h1 className="page-title">{title}</h1>
        {sub ? <p className="page-sub">{sub}</p> : null}
      </div>
      {actions ? <div className="page-actions">{actions}</div> : null}
    </header>
  );
}

/** Valeur recopiée après une pause dans la frappe (recherche). */
export function useDebounced<T>(value: T, ms = 300): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** Comptes retenus : aucun coché = tous les comptes suivis. Masqué tant qu'il n'y a qu'un compte. */
export function ComptesFilter({ meta, value, onChange }: { meta: Meta | null; value: number[]; onChange: (v: number[]) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const comptes = meta?.comptes ?? [];
  const chosen = comptes.filter((a) => value.includes(a.id));
  if (comptes.length < 2 && !chosen.length) return null;
  const toggle = (id: number) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
  const label = chosen.length === 0 ? null : chosen.length === 1 ? chosen[0].nom : `${chosen.length} comptes`;
  return (
    <div className="pop-anchor" ref={ref}>
      <button type="button" className={label ? 'bd-chip bd-chip-active' : 'bd-chip'} aria-expanded={open} onClick={() => setOpen(!open)}>
        {label ? (
          <>
            {chosen.length === 1 ? 'Compte' : 'Comptes'} : <b>{label}</b>
          </>
        ) : (
          'Tous les comptes'
        )}
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      {label ? (
        <button type="button" className="an-chip-x" aria-label="Retirer le filtre de comptes" onClick={() => onChange([])}>
          <X size={12} />
        </button>
      ) : null}
      <Floating anchor={ref} open={open} onClose={() => setOpen(false)} align="end" className="popover" role="dialog" aria-label="Comptes">
        <div className="check-list">
          <label>
            <input type="checkbox" checked={value.length === 0} onChange={() => onChange([])} />
            Tous les comptes
          </label>
          {comptes.map((a) => (
            <label key={a.id}>
              <input type="checkbox" checked={value.includes(a.id)} onChange={() => toggle(a.id)} />
              {a.nom}
            </label>
          ))}
        </div>
      </Floating>
    </div>
  );
}

/**
 * Barre d'actions sur une sélection d'opérations : une catégorie pour toutes, ou « Ignorer ».
 * Elle reste collée en haut de la liste pendant le défilement.
 */
export function SelectionBar({ meta, resume, busy, onCategorie, onIgnorer, onClear, children }: {
  meta: Meta | null;
  resume: ReactNode;
  busy?: boolean;
  onCategorie: (id: number) => void;
  onIgnorer: () => void;
  onClear: () => void;
  /** Options ou actions propres à l'écran. */
  children?: ReactNode;
}) {
  return (
    <div className="sel-bar" role="region" aria-label="Opérations sélectionnées" data-ecriture="">
      <span className="sel-bar-resume">{resume}</span>
      <span className="sel-bar-actions">
        <CategoryPicker meta={meta} value="" onChange={(v) => v && onCategorie(Number(v))} emptyLabel={null} placeholder="Affecter une catégorie…" aria-label="Affecter une catégorie à la sélection" className="sel-bar-picker" />
        <Button size="sm" icon="eyeOff" disabled={busy} onClick={onIgnorer} title="Ne compte ni en revenu ni en dépense (virement entre vos comptes, relevé de carte…)">
          Ignorer
        </Button>
        {children}
        <Button size="sm" variant="quiet" onClick={onClear}>
          Désélectionner
        </Button>
      </span>
    </div>
  );
}

/** Texte « 1 opération » / « 12 opérations ». */
export const nOps = (n: number) => `${n.toLocaleString('fr-FR')} opération${n > 1 ? 's' : ''}`;
