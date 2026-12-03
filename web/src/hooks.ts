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
  useLayoutEffect(() => {
    if (!open) return;
    const pop = ref.current?.querySelector<HTMLElement>('.popover');
    if (!pop) return;
    // Le popover suit son badge, qui peut encore bouger après l'ouverture (barre qui se réorganise, liste
    // qui se charge) : on vérifie à chaque image et on ne touche au style que si le décalage change.
    let shift = 0;
    let frame = 0;
    const place = () => {
      const r = pop.getBoundingClientRect();
      const left = r.left - shift;
      const right = r.right - shift;
      const vw = document.documentElement.clientWidth;
      const margin = 16;
      let dx = 0;
      if (right > vw - margin) dx = vw - margin - right;
      if (left + dx < margin) dx = margin - left;
      dx = Math.round(dx);
      if (dx !== shift) {
        shift = dx;
        pop.style.translate = dx ? `${dx}px 0` : '';
      }
      frame = requestAnimationFrame(place);
    };
    place();
    return () => cancelAnimationFrame(frame);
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
