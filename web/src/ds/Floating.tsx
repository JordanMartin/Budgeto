/**
 * Calque flottant (menu, popover de filtre) posé dans <body> et placé en position fixe par rapport à son ancre.
 *
 * Pourquoi : un menu en position absolue est rogné par toute carte ou tout panneau en `overflow: hidden/auto`
 * (cartes de comptes, tableaux qui défilent, panneaux latéraux), et déborde de l'écran près des bords.
 * Ici le calque échappe à ses parents, se retourne au-dessus de l'ancre quand la place manque en dessous,
 * se décale pour rester dans l'écran et limite sa hauteur à la place disponible (il défile alors).
 */
import { useEffect, useLayoutEffect, useRef, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';

export interface FloatingProps {
  /** Élément auquel le calque est accroché (le bouton, ou le groupe bouton + croix). */
  anchor: RefObject<HTMLElement | null>;
  open: boolean;
  /** Appelé au clic hors de l'ancre et du calque, et sur Échap. */
  onClose: () => void;
  /** Côté préféré ; le calque se retourne si la place manque. */
  placement?: 'bottom' | 'top';
  /** Bord de l'ancre sur lequel le calque s'aligne. */
  align?: 'start' | 'end';
  /** Le calque prend au moins la largeur de l'ancre. */
  matchWidth?: boolean;
  offset?: number;
  className?: string;
  role?: string;
  'aria-label'?: string;
  /** Donne le focus au premier élément actif à l'ouverture (menus). Sinon au calque lui-même, pour que Tab y entre. */
  focusFirst?: boolean;
  children: ReactNode;
}

const MARGIN = 8;

/** Bas utile de l'écran : au-dessus de la barre de navigation fixée en bas sur mobile. */
function viewportBottom() {
  const vh = window.innerHeight;
  const nav = document.querySelector<HTMLElement>('.app > .bd-nav');
  if (nav && getComputedStyle(nav).position === 'fixed') {
    const r = nav.getBoundingClientRect();
    if (r.top > vh / 2) return r.top;
  }
  return vh;
}

export function Floating({ anchor, open, onClose, placement = 'bottom', align = 'start', matchWidth, offset = 6, className, role, focusFirst, children, ...aria }: FloatingProps) {
  const pop = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  // Placé avant l'affichage : pas de saut visible à l'ouverture.
  useLayoutEffect(() => {
    if (!open) return;
    const el = pop.current;
    if (!el) return;
    const place = () => {
      const a = anchor.current;
      if (!a) return;
      const r = a.getBoundingClientRect();
      // L'ancre a quitté l'écran (défilement) : on ferme plutôt que de laisser flotter un menu orphelin.
      if (r.bottom < 0 || r.top > window.innerHeight) return closeRef.current();
      const vw = document.documentElement.clientWidth;
      const bottomLimit = viewportBottom() - MARGIN;
      el.style.maxHeight = '';
      el.style.minWidth = matchWidth ? `${Math.round(r.width)}px` : '';
      const w = el.offsetWidth;
      const h = el.scrollHeight;
      const below = bottomLimit - r.bottom - offset;
      const above = r.top - offset - MARGIN;
      const down = placement === 'bottom' ? below >= h || below >= above : !(above >= h || above >= below);
      const room = Math.max(120, down ? below : above);
      const height = Math.min(h, room);
      let left = align === 'end' ? r.right - w : r.left;
      left = Math.max(MARGIN, Math.min(left, vw - w - MARGIN));
      const top = down ? r.bottom + offset : r.top - offset - height;
      el.style.left = `${Math.round(left)}px`;
      el.style.top = `${Math.round(Math.max(MARGIN, top))}px`;
      el.style.maxHeight = `${Math.round(room)}px`;
      el.dataset.side = down ? 'bottom' : 'top';
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(el);
    if (anchor.current) ro.observe(anchor.current);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open, placement, align, matchWidth, offset, anchor]);

  // Focus : dans le calque à l'ouverture, rendu à l'ancre à la fermeture par Échap.
  useEffect(() => {
    if (!open) return;
    const el = pop.current;
    const first = focusFirst ? el?.querySelector<HTMLElement>('button:not([disabled]), [href], input, select, textarea, [tabindex]:not([tabindex="-1"])') : null;
    (first ?? el)?.focus({ preventScroll: true });
  }, [open, focusFirst]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (pop.current?.contains(t) || anchor.current?.contains(t)) return;
      closeRef.current();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // Échap ferme le calque seul, pas la fenêtre ou le panneau qui le contient.
      e.preventDefault();
      e.stopImmediatePropagation();
      closeRef.current();
      anchor.current?.querySelector<HTMLElement>('[aria-expanded]')?.focus();
      if (anchor.current?.matches('[aria-expanded]')) anchor.current.focus();
    };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open, anchor]);

  if (!open) return null;
  const style: CSSProperties = { position: 'fixed', top: 0, left: 0 };
  return createPortal(
    <div ref={pop} className={className ? `bd-floating ${className}` : 'bd-floating'} role={role} aria-label={aria['aria-label']} tabIndex={-1} style={style}>
      {children}
    </div>,
    document.body,
  );
}
