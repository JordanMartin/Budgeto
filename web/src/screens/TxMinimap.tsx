import { useMemo, useState } from 'react';
import { Icon } from '../ds';
import { formatCents, formatDate, formatMonth } from '../format';

export interface SeriePoint {
  date: string;
  depenses: number;
  revenus: number;
}
type Grain = 'jour' | 'semaine' | 'mois';
interface Bucket {
  from: string;
  to: string;
  label: string;
  depenses: number;
  revenus: number;
}

const DAY = 86_400_000;
const toDate = (iso: string) => new Date(iso.slice(0, 10) + 'T00:00:00Z');
const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * DAY);
const monday = (d: Date) => addDays(d, -((d.getUTCDay() + 6) % 7));
const monthStart = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
const nextMonth = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));

/** Découpe la période en jours, semaines ou mois selon sa longueur, sans trou. */
function buckets(serie: SeriePoint[], from: string, to: string): { grain: Grain; list: Bucket[] } {
  const start = toDate(from || serie[0].date);
  const end = toDate(to || serie[serie.length - 1].date);
  const days = Math.round((end.getTime() - start.getTime()) / DAY) + 1;
  const grain: Grain = days <= 62 ? 'jour' : days <= 400 ? 'semaine' : 'mois';
  const list: Bucket[] = [];
  let cur = grain === 'jour' ? start : grain === 'semaine' ? monday(start) : monthStart(start);
  while (cur <= end && list.length < 400) {
    const next = grain === 'jour' ? addDays(cur, 1) : grain === 'semaine' ? addDays(cur, 7) : nextMonth(cur);
    const a = iso(cur);
    const b = iso(addDays(next, -1));
    const label = grain === 'jour' ? formatDate(a) : grain === 'semaine' ? `semaine du ${formatDate(a)}` : formatMonth(a.slice(0, 7));
    list.push({ from: a, to: b, label, depenses: 0, revenus: 0 });
    cur = next;
  }
  let i = 0;
  for (const p of serie) {
    const d = p.date.slice(0, 10);
    while (i < list.length && list[i].to < d) i++;
    if (i >= list.length) break;
    if (d < list[i].from) continue;
    list[i].depenses += p.depenses;
    list[i].revenus += p.revenus;
  }
  return { grain, list };
}

const GRAIN_LABEL: Record<Grain, string> = { jour: 'par jour', semaine: 'par semaine', mois: 'par mois' };

/** Frise horizontale des montants de la sélection : revenus au-dessus de l'axe, dépenses en dessous. */
export function TxMinimap({ serie, from, to, onPick, onHide }: { serie: SeriePoint[]; from: string; to: string; onPick: (from: string, to: string) => void; onHide: () => void }) {
  const data = useMemo(() => (serie.length ? buckets(serie, from, to) : null), [serie, from, to]);
  const max = data ? Math.max(1, ...data.list.map((b) => Math.max(b.revenus, -b.depenses))) : 1;
  const pct = (v: number) => `${Math.round((Math.abs(v) / max) * 100)}%`;
  const [hover, setHover] = useState<number | null>(null);
  const h = data && hover != null ? data.list[hover] : null;
  // Bulle au-dessus de la colonne survolée, gardée dans la frise près des bords.
  const tipLeft = data && hover != null ? ((hover + 0.5) / data.list.length) * 100 : 0;
  const tipAlign = tipLeft < 15 ? 'is-start' : tipLeft > 85 ? 'is-end' : '';
  return (
    <section className="minimap" aria-label="Montants dans le temps">
      <div className="minimap-head">
        <span className="caption">
          Montants {data ? GRAIN_LABEL[data.grain] : ''}
          <span className="minimap-key minimap-key-in">Revenus</span>
          <span className="minimap-key minimap-key-out">Dépenses</span>
        </span>
        <button type="button" className="link-btn caption" onClick={onHide} aria-expanded="true">
          Masquer
        </button>
      </div>
      {data ? (
        <>
          <div className="minimap-bars" onMouseLeave={() => setHover(null)}>
            {h ? (
              <div className={'minimap-tip ' + tipAlign} style={{ left: `${tipLeft}%` }} role="status">
                <strong>{h.label[0].toUpperCase() + h.label.slice(1)}</strong>
                <span className="minimap-tip-in">Revenus {formatCents(h.revenus, { signed: true })}</span>
                <span className="minimap-tip-out">Dépenses {formatCents(h.depenses)}</span>
                <span className="minimap-tip-net">Solde {formatCents(h.revenus + h.depenses, { signed: true })}</span>
                <span className="minimap-tip-hint">Cliquer pour filtrer cette période</span>
              </div>
            ) : null}
            {data.list.map((b, i) => (
              <button
                key={b.from}
                type="button"
                className={'minimap-col' + (hover === i ? ' is-hover' : '')}
                onMouseEnter={() => setHover(i)}
                onFocus={() => setHover(i)}
                onBlur={() => setHover(null)}
                aria-label={`${b.label} : revenus ${formatCents(b.revenus)}, dépenses ${formatCents(b.depenses)}`}
                onClick={() => onPick(b.from, b.to)}
              >
                <span className="minimap-half minimap-up">{b.revenus ? <span className="minimap-bar is-in" style={{ height: pct(b.revenus) }} /> : null}</span>
                <span className="minimap-half minimap-down">{b.depenses ? <span className="minimap-bar is-out" style={{ height: pct(b.depenses) }} /> : null}</span>
              </button>
            ))}
          </div>
          <div className="minimap-axis caption">
            <span>{data.list[0].label}</span>
            <span>{data.list[data.list.length - 1].label}</span>
          </div>
        </>
      ) : (
        <p className="caption">Aucun montant pour cette sélection.</p>
      )}
    </section>
  );
}

export function TxMinimapShow({ onShow }: { onShow: () => void }) {
  return (
    <button type="button" className="minimap-show link-btn caption" onClick={onShow} aria-expanded="false">
      <Icon name="chart" />
      Afficher les montants dans le temps
    </button>
  );
}
