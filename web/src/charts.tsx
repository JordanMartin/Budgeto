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

/**
 * Mise en avant et sélection des séries d'un graphique, partagées entre la légende et les colonnes.
 * Survol d'une série : elle reste pleine et cernée d'un filet d'encre, les autres s'estompent (la palette
 * ne suffit pas à distinguer toutes les séries, l'opacité et le filet portent l'information).
 * Clic : n'afficher qu'elle ; Ctrl/Cmd/Maj+clic ou clic sur son carré de couleur : l'ajouter ou la retirer.
 * Une sélection vide affiche tout.
 */
export interface SeriesFocus {
  all: Serie[];
  visible: Serie[];
  selected: string[];
  highlight: string | null;
  setHighlight: (key: string | null) => void;
  pick: (key: string, multi: boolean) => void;
  reset: () => void;
}

export function useSeriesFocus(series: Serie[]): SeriesFocus {
  const [selection, setSelection] = useState<string[]>([]);
  const [highlight, setHighlight] = useState<string | null>(null);
  const present = (k: string) => series.some((s) => s.key === k);
  // Une série disparue (autre période, autre filtre) sort de la sélection ; si plus rien n'en reste, tout s'affiche.
  const selected = selection.filter(present);
  const visible = selected.length ? series.filter((s) => selected.includes(s.key)) : series;
  return {
    all: series,
    visible,
    selected,
    highlight: highlight && visible.some((s) => s.key === highlight) ? highlight : null,
    setHighlight,
    pick: (key, multi) =>
      setSelection((prev) => {
        const cur = prev.filter(present);
        if (multi) return cur.includes(key) ? cur.filter((k) => k !== key) : [...cur, key];
        return cur.length === 1 && cur[0] === key ? [] : [key];
      }),
    reset: () => {
      setSelection([]);
      setHighlight(null);
    },
  };
}

const isMulti = (e: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }) => e.ctrlKey || e.metaKey || e.shiftKey;

export function Legend({
  series,
  kind = 'rect',
  focus,
}: {
  series: { key: string; label: string; color: string }[];
  kind?: 'rect' | 'line';
  /** Rend la légende interactive : survol, clic pour isoler, carré pour ajouter ou retirer. */
  focus?: SeriesFocus;
}) {
  if (series.length < 2) return null;
  if (!focus) {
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
  const { selected, highlight, setHighlight, pick, reset } = focus;
  return (
    <div className="legend chart-legend legend-interactive" onMouseLeave={() => setHighlight(null)}>
      {series.map((s) => {
        const shown = !selected.length || selected.includes(s.key);
        const cls = ['legend-item', shown ? '' : 'is-off', highlight === s.key ? 'is-hl' : ''].filter(Boolean).join(' ');
        const hl = () => setHighlight(shown ? s.key : null);
        return (
          <span key={s.key} className={cls} onMouseEnter={hl}>
            <button
              type="button"
              className="legend-swatch-btn"
              aria-pressed={selected.includes(s.key)}
              aria-label={`${selected.includes(s.key) ? 'Retirer' : 'Ajouter'} ${s.label} ${selected.includes(s.key) ? 'de' : 'à'} l’affichage`}
              title={selected.includes(s.key) ? 'Retirer de l’affichage' : 'Ajouter à l’affichage'}
              onClick={() => pick(s.key, true)}
              onFocus={hl}
              onBlur={() => setHighlight(null)}
            >
              <i className="swatch" style={shown ? { background: s.color } : { boxShadow: `inset 0 0 0 1.5px ${s.color}` }} />
            </button>
            <button
              type="button"
              className="legend-label-btn"
              title={selected.length === 1 && selected[0] === s.key ? 'Tout afficher' : 'Afficher seulement cette série (Ctrl+clic pour l’ajouter)'}
              onClick={(e) => pick(s.key, isMulti(e))}
              onFocus={hl}
              onBlur={() => setHighlight(null)}
            >
              {s.label}
            </button>
          </span>
        );
      })}
      {selected.length ? (
        <button type="button" className="legend-reset" onClick={reset}>
          Tout afficher
        </button>
      ) : null}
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
  /** Mise en avant et sélection des séries (voir useSeriesFocus) ; seules les séries visibles sont tracées. */
  focus?: SeriesFocus;
  ariaLabel: string;
}

/**
 * Colonnes par mois, groupées (comparaison) ou empilées (composition). Valeurs ≥ 0.
 * Avec `focus`, chaque marque est une cible : survol = mise en avant de la série sur toutes les périodes,
 * clic = l'isoler (Ctrl/Cmd+clic : l'ajouter). Le reste de la colonne (au-dessus des barres, étiquette du
 * mois) garde le clic `onSelect` (zoom), signalé par le curseur loupe.
 */
export function ColumnChart({ categories, series: allSeries, stacked, height = 240, extra, onSelect, focus, ariaLabel }: ColumnChartProps) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const series = focus ? focus.visible : allSeries;
  const hl = focus?.highlight ?? null;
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
  const hlLabel = hl ? series.find((s) => s.key === hl)?.label : undefined;

  return (
    <div className="chart" ref={ref}>
      {width > 0 ? (
        <svg
          width={width}
          height={height}
          role="img"
          aria-label={ariaLabel}
          className={hl ? 'chart-has-hl' : undefined}
          onMouseLeave={() => {
            setHover(null);
            focus?.setHighlight(null);
          }}
        >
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
            const marks = series.map((s, k) => {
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
              return { s, x, yy, h, gap, isTop };
            });
            return (
              <g key={c} onMouseEnter={() => setHover(i)}>
                {hover === i ? <rect x={padL + band * i} y={padT} width={band} height={plotH} className="chart-hover" /> : null}
                {/* Zone de la colonne (sous les marques) : survol pour l'info-bulle, clic pour zoomer sur la période. */}
                <rect
                  x={padL + band * i}
                  y={padT}
                  width={band}
                  height={plotH + padB}
                  fill="transparent"
                  tabIndex={0}
                  role="button"
                  aria-label={`${c} : ${series.map((s) => `${s.label} ${formatCents(s.values[i])}`).join(', ')}`}
                  onMouseEnter={() => focus?.setHighlight(null)}
                  onFocus={() => setHover(i)}
                  onBlur={() => setHover(null)}
                  onClick={() => onSelect?.(i)}
                  onKeyDown={(e) => {
                    if (onSelect && (e.key === 'Enter' || e.key === ' ')) {
                      e.preventDefault();
                      onSelect(i);
                    }
                  }}
                  style={{ cursor: onSelect ? 'zoom-in' : 'default', outline: 'none' }}
                />
                {marks.map((m) =>
                  m ? (
                    <path
                      key={m.s.key}
                      d={barPath(m.x, m.yy, barW, Math.max(0.5, m.h - m.gap), m.isTop)}
                      fill={m.s.color}
                      className={hl === m.s.key ? 'chart-mark is-hl' : 'chart-mark'}
                      pointerEvents="none"
                    />
                  ) : null,
                )}
                {focus
                  ? marks.map((m) =>
                      m ? (
                        // Cible de la marque, sans l'écart de 2px pour que la mise en avant ne clignote pas d'un segment à l'autre.
                        <rect
                          key={`hit-${m.s.key}`}
                          x={m.x - 1}
                          y={m.yy}
                          width={barW + 2}
                          height={m.h}
                          fill="transparent"
                          style={{ cursor: 'pointer' }}
                          onMouseEnter={() => focus.setHighlight(m.s.key)}
                          onClick={(e) => focus.pick(m.s.key, isMulti(e))}
                        />
                      ) : null,
                    )
                  : null}
                <text x={padL + band * i + band / 2} y={height - 6} className="chart-tick" textAnchor="middle" pointerEvents="none">
                  {i % every === 0 ? monthTick(c, i === 0) : ''}
                </text>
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
              <p key={s.key} className={hl === s.key ? 'chart-tip-row is-hl' : hl ? 'chart-tip-row is-dim' : 'chart-tip-row'}>
                <i className="swatch-line" style={{ background: s.color }} />
                <span className="chart-tip-label">{s.label}</span>
                <strong>{formatCents(s.values[hover])}</strong>
              </p>
            ))}
          {stacked ? (
            <p className="chart-tip-row chart-tip-total">
              <span className="chart-tip-label">Total{focus && focus.visible.length < focus.all.length ? ' affiché' : ''}</span>
              <strong>{formatCents(totals[hover])}</strong>
            </p>
          ) : null}
          {extra?.(hover)}
          {focus && hlLabel ? (
            <p className="chart-tip-hint">
              Clic : {focus.selected.length === 1 && focus.selected[0] === hl ? 'tout afficher' : `n’afficher que ${hlLabel}`} · Ctrl+clic : {focus.selected.includes(hl!) ? 'retirer' : 'ajouter'}
            </p>
          ) : onSelect && focus ? (
            <p className="chart-tip-hint">Clic hors des barres : zoomer sur la période</p>
          ) : null}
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
  /** Survol ou focus de la ligne (ex. mettre la catégorie en avant dans un graphique). */
  onHover?: (on: boolean) => void;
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
          <li
            key={it.key}
            className={it.action ? 'rank-item has-action' : 'rank-item'}
            onMouseEnter={it.onHover ? () => it.onHover!(true) : undefined}
            onMouseLeave={it.onHover ? () => it.onHover!(false) : undefined}
            onFocus={it.onHover ? () => it.onHover!(true) : undefined}
            onBlur={it.onHover ? () => it.onHover!(false) : undefined}
          >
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
