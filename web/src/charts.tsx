/**
 * Graphiques de la V2, en SVG sans dépendance : colonnes groupées ou empilées, barres classées.
 * Règles du design system et de la méthode dataviz : couleurs chart-1 à chart-8 (chart-8 pour
 * « Autres »), marques fines à bout arrondi de 4px, écart de 2px entre marques, grille en filet
 * plein, légende dès deux séries, texte toujours en encre (jamais dans la couleur de la série),
 * info-bulle au survol et au focus, et un tableau pour lire toutes les valeurs.
 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { formatCents } from './format';

export interface Serie {
  key: string;
  label: string;
  color: string;
  values: number[]; // centimes, un par catégorie de l'axe X
}

const MONTHS_SHORT = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
/** « 2026-11 » → « nov. » ; l'année s'ajoute en janvier ou au premier mois affiché. */
export function monthTick(ym: string, first: boolean): string {
  // Jour (AAAA-MM-JJ) : son numéro, avec le mois le 1er et au premier jour affiché.
  if (ym.length === 10) {
    const [, m, d] = ym.split('-');
    return first || d === '01' ? `${Number(d)} ${MONTHS_SHORT[Number(m) - 1]}` : String(Number(d));
  }
  const [y, m] = ym.split('-');
  const s = MONTHS_SHORT[Number(m) - 1];
  return first || m === '01' ? `${s} ${y.slice(2)}` : s;
}

/** Montant compact pour les axes : 1 200 € → « 1,2 k€ ». */
export function compactEuro(cents: number): string {
  const e = cents / 100;
  const abs = Math.abs(e);
  if (abs >= 1_000_000) return `${(e / 1_000_000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} M€`;
  if (abs >= 10_000) return `${Math.round(e / 1000).toLocaleString('fr-FR')} k€`;
  if (abs >= 1000) return `${(e / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} k€`;
  return `${Math.round(e).toLocaleString('fr-FR')} €`;
}

/** Graduations « rondes » de 0 à max (4 à 5 intervalles). */
function niceTicks(max: number): number[] {
  if (max <= 0) return [0];
  const raw = max / 4;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= raw)!;
  const ticks: number[] = [];
  for (let v = 0; v <= max + step * 0.001; v += step) ticks.push(v);
  if (ticks[ticks.length - 1] < max) ticks.push(ticks[ticks.length - 1] + step);
  return ticks;
}

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    if (!ref.current) return;
    setWidth(ref.current.clientWidth);
    const ro = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

/** Barre verticale à bout arrondi (4px) côté donnée, carrée côté ligne de base. */
function barPath(x: number, y: number, w: number, h: number, roundTop: boolean): string {
  const r = Math.min(4, w / 2, h);
  if (!roundTop || r <= 0) return `M${x},${y}h${w}v${h}h${-w}z`;
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}z`;
}

export function Legend({ series, kind = 'rect' }: { series: { key: string; label: string; color: string }[]; kind?: 'rect' | 'line' }) {
  if (series.length < 2) return null;
  return (
    <div className="legend chart-legend">
      {series.map((s) => (
        <span key={s.key}>
          <i className={kind === 'line' ? 'swatch-line' : 'swatch'} style={{ background: s.color }} />
          {s.label}
        </span>
      ))}
    </div>
  );
}

export interface ColumnChartProps {
  categories: string[]; // AAAA-MM
  series: Serie[];
  stacked?: boolean;
  height?: number;
  /** Lignes supplémentaires de l'info-bulle (ex. solde du mois). */
  extra?: (index: number) => ReactNode;
  onSelect?: (index: number) => void;
  ariaLabel: string;
}

/** Colonnes par mois, groupées (comparaison) ou empilées (composition). Valeurs ≥ 0. */
export function ColumnChart({ categories, series, stacked, height = 240, extra, onSelect, ariaLabel }: ColumnChartProps) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const padL = 56;
  const padR = 8;
  const padT = 8;
  const padB = 24;
  const plotW = Math.max(width - padL - padR, 10);
  const plotH = height - padT - padB;
  const n = categories.length;
  const totals = categories.map((_, i) => series.reduce((s, x) => s + Math.max(0, x.values[i]), 0));
  const max = stacked ? Math.max(0, ...totals) : Math.max(0, ...series.flatMap((s) => s.values));
  const ticks = niceTicks(max);
  const top = ticks[ticks.length - 1] || 1;
  const y = (v: number) => padT + plotH - (v / top) * plotH;
  const band = plotW / Math.max(n, 1);
  const groups = stacked ? 1 : series.length;
  const barW = Math.max(2, Math.min(24, (band * 0.7 - (groups - 1) * 2) / groups));
  const groupW = barW * groups + (groups - 1) * 2;
  const every = Math.max(1, Math.ceil(n / Math.max(1, Math.floor(plotW / 48))));

  return (
    <div className="chart" ref={ref}>
      {width > 0 ? (
        <svg width={width} height={height} role="img" aria-label={ariaLabel} onMouseLeave={() => setHover(null)}>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={padL} x2={width - padR} y1={y(t)} y2={y(t)} className="chart-grid" />
              <text x={padL - 8} y={y(t)} className="chart-tick" textAnchor="end" dominantBaseline="middle">
                {compactEuro(t)}
              </text>
            </g>
          ))}
          {categories.map((c, i) => {
            const x0 = padL + band * i + (band - groupW) / 2;
            let acc = 0;
            return (
              <g key={c}>
                {hover === i ? <rect x={padL + band * i} y={padT} width={band} height={plotH} className="chart-hover" /> : null}
                {series.map((s, k) => {
                  const v = Math.max(0, s.values[i]);
                  if (v <= 0) return null;
                  const h = Math.max(1, (v / top) * plotH);
                  let yy: number;
                  let x: number;
                  if (stacked) {
                    yy = y(acc + v);
                    x = x0;
                    acc += v;
                  } else {
                    yy = y(v);
                    x = x0 + k * (barW + 2);
                  }
                  const isTop = !stacked || series.slice(k + 1).every((o) => Math.max(0, o.values[i]) <= 0);
                  // Écart de 2px en couleur de surface entre segments empilés.
                  const gap = stacked && acc - v > 0 ? 2 : 0;
                  return <path key={s.key} d={barPath(x, yy, barW, Math.max(0.5, h - gap), isTop)} fill={s.color} />;
                })}
                <text x={padL + band * i + band / 2} y={height - 6} className="chart-tick" textAnchor="middle">
                  {i % every === 0 ? monthTick(c, i === 0) : ''}
                </text>
                {/* Zone de survol : toute la colonne du mois, plus large que les marques. */}
                <rect
                  x={padL + band * i}
                  y={padT}
                  width={band}
                  height={plotH}
                  fill="transparent"
                  tabIndex={0}
                  role="button"
                  aria-label={`${c} : ${series.map((s) => `${s.label} ${formatCents(s.values[i])}`).join(', ')}`}
                  onMouseEnter={() => setHover(i)}
                  onFocus={() => setHover(i)}
                  onBlur={() => setHover(null)}
                  onClick={() => onSelect?.(i)}
                  style={{ cursor: onSelect ? 'pointer' : 'default', outline: 'none' }}
                />
              </g>
            );
          })}
          <line x1={padL} x2={width - padR} y1={y(0)} y2={y(0)} className="chart-axis" />
        </svg>
      ) : (
        <div style={{ height }} />
      )}
      {hover !== null && width > 0 ? (
        <ChartTooltip x={padL + band * hover + band / 2} width={width}>
          <p className="chart-tip-title">{formatMonthLong(categories[hover])}</p>
          {series
            .filter((s) => !stacked || s.values[hover] > 0)
            .map((s) => (
              <p key={s.key} className="chart-tip-row">
                <i className="swatch-line" style={{ background: s.color }} />
                <span className="chart-tip-label">{s.label}</span>
                <strong>{formatCents(s.values[hover])}</strong>
              </p>
            ))}
          {stacked ? (
            <p className="chart-tip-row chart-tip-total">
              <span className="chart-tip-label">Total</span>
              <strong>{formatCents(totals[hover])}</strong>
            </p>
          ) : null}
          {extra?.(hover)}
        </ChartTooltip>
      ) : null}
    </div>
  );
}

const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const WEEKDAYS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
export function formatMonthLong(ym: string) {
  const [y, m, d] = ym.split('-');
  if (d) return `${WEEKDAYS[new Date(Number(y), Number(m) - 1, Number(d)).getDay()]} ${Number(d)} ${MONTHS[Number(m) - 1]} ${y}`;
  return `${MONTHS[Number(m) - 1]} ${y}`;
}

function ChartTooltip({ x, width, children }: { x: number; width: number; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [left, setLeft] = useState(x);
  useEffect(() => {
    const w = ref.current?.offsetWidth ?? 0;
    setLeft(Math.min(Math.max(x - w / 2, 0), Math.max(width - w, 0)));
  }, [x, width]);
  return (
    <div className="chart-tip" ref={ref} style={{ left }} role="status">
      {children}
    </div>
  );
}

export interface RankItem {
  key: string;
  label: string;
  dot?: string | null;
  value: number;
  hint?: string;
  onClick?: () => void;
  /** Bouton secondaire à droite de la ligne (ex. voir les transactions). */
  action?: ReactNode;
}

/** Barres horizontales classées : une seule série, donc une seule couleur (chart-1). */
export function RankBars({ items, total }: { items: RankItem[]; total: number }) {
  const max = Math.max(1, ...items.map((i) => i.value));
  return (
    <ul className="rank">
      {items.map((it) => {
        const share = total > 0 ? Math.round((it.value / total) * 100) : 0;
        const body = (
          <>
            <span className="rank-label">
              {it.dot !== undefined ? <span className="bd-cat-dot" style={{ background: it.dot || 'var(--chart-8)' }} /> : null}
              <span className="rank-name">{it.label}</span>
              {it.hint ? <span className="caption">{it.hint}</span> : null}
            </span>
            <span className="rank-track" aria-hidden="true">
              <span className="rank-bar" style={{ width: `${Math.max(0.5, (it.value / max) * 100)}%` }} />
            </span>
            <span className="rank-value">
              <strong>{formatCents(it.value)}</strong>
              <span className="caption">{share} %</span>
            </span>
          </>
        );
        return (
          <li key={it.key} className={it.action ? 'rank-item has-action' : 'rank-item'}>
            {it.onClick ? (
              <button type="button" className="rank-row rank-row-btn" onClick={it.onClick}>
                {body}
              </button>
            ) : (
              <div className="rank-row">{body}</div>
            )}
            {it.action}
          </li>
        );
      })}
    </ul>
  );
}

/** Jauge de budget : la piste est un ton plus clair de la même rampe, l'état se lit aussi en mots. */
export function Meter({ value, max, tone }: { value: number; max: number; tone: 'brand' | 'warning' | 'danger' }) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 100;
  return (
    <span className={`meter meter-${tone}`} role="meter" aria-valuemin={0} aria-valuemax={max} aria-valuenow={value}>
      <span className="meter-fill" style={{ width: `${Math.max(value > 0 ? 1 : 0, pct)}%` }} />
    </span>
  );
}
