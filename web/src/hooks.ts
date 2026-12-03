import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api } from './api';

/** Charge une ressource de l'API et la recharge quand `path` change. */
export function useApi<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const seq = useRef(0);
  const reload = useCallback(async () => {
    if (!path) return;
    const n = ++seq.current;
    setLoading(true);
    try {
      const d = await api<T>(path);
      if (n === seq.current) {
        setData(d);
        setError(null);
      }
    } catch (e) {
      if (n === seq.current) setError((e as Error).message);
    } finally {
      if (n === seq.current) setLoading(false);
    }
  }, [path]);
  useEffect(() => {
    reload();
  }, [reload]);
  return { data, error, loading, reload, setData };
}

/** Ferme un popover au clic extérieur ou sur Échap, et le décale pour qu'il ne déborde pas sur le côté de l'écran. */
export function useDismiss(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  // Placé avant l'affichage : le popover apparaît directement au bon endroit, sans saut.
  useLayoutEffect(() => {
    if (!open) return;
    const pop = ref.current?.querySelector<HTMLElement>('.popover');
    if (!pop) return;
    const place = () => {
      pop.style.translate = '';
      const r = pop.getBoundingClientRect();
      const vw = document.documentElement.clientWidth;
      const margin = 16;
      let dx = 0;
      if (r.right > vw - margin) dx = vw - margin - r.right;
      if (r.left + dx < margin) dx = margin - r.left;
      if (dx) pop.style.translate = `${Math.round(dx)}px 0`;
    };
    place();
    // Le contenu peut encore changer de largeur après l'ouverture : on recale alors.
    const ro = new ResizeObserver(place);
    ro.observe(pop);
    window.addEventListener('resize', place);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', place);
    };
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, close]);
  return ref;
}
