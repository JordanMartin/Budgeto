import { createContext, useContext, type ReactNode } from 'react';
import { Icon, Panel , type IconName } from '../ds';
import { formatCents } from '../format';

/**
 * Sections repliables de l'écran Budget. Repliée, une section montre une vue graphique de son état
 * (barre de statut, jauges, barres classées) ; dépliée, la liste complète avec ses actions.
 * L'écran garde l'état ouvert/fermé de chaque section : tout est replié à l'arrivée, sauf la section
 * demandée par un lien (`voir`).
 */
export interface FoldState {
  isOpen: (id: string) => boolean;
  toggle: (id: string, open?: boolean) => void;
}
export const FoldContext = createContext<FoldState>({ isOpen: () => true, toggle: () => {} });
export const useFold = () => useContext(FoldContext);

export function FoldPanel({
  id, title, subtitle, actions, summary, children, detailLabel = 'Voir le détail', foldable = true, icon,
}: {
  id: string;
  title: string;
  icon?: IconName;
  subtitle?: ReactNode;
  actions?: ReactNode;
  /** Vue repliée. */
  summary: ReactNode;
  /** Vue dépliée (liste complète). */
  children: ReactNode;
  detailLabel?: string;
  /** Faux quand il n'y a rien de plus à déplier (section vide) : panneau simple. */
  foldable?: boolean;
}) {
  const { isOpen, toggle } = useFold();
  const open = isOpen(id);
  if (!foldable)
    return (
      <Panel title={title} icon={icon} subtitle={subtitle} actions={actions} flush>
        {children}
      </Panel>
    );
  return (
    <Panel
      title={title}
      icon={icon}
      subtitle={subtitle}
      className={'fold' + (open ? ' is-open' : '')}
      actions={
        <>
          {actions}
          <button type="button" className="fold-toggle" aria-label={`${open ? 'Replier' : detailLabel} : ${title}`} aria-expanded={open} aria-controls={`${id}-corps`} onClick={() => toggle(id)}>
            <span>{open ? 'Replier' : detailLabel}</span>
            <Icon name="expand" className="fold-chevron" />
          </button>
        </>
      }
      flush
    >
      <div id={`${id}-corps`}>{open ? children : <div className="fold-summary">{summary}</div>}</div>
    </Panel>
  );
}

// ---------------------------------------------------------------- Vues graphiques

export interface StatusSegment {
  key: string;
  label: string;
  value: number;
  group: 'paid' | 'check' | 'todo' | 'off';
}
const GROUPS: { group: StatusSegment['group']; label: (n: number) => string }[] = [
  { group: 'paid', label: (n) => (n > 1 ? 'payées' : 'payée') },
  { group: 'check', label: () => 'à vérifier' },
  { group: 'todo', label: () => 'à venir' },
  { group: 'off', label: (n) => (n > 1 ? 'non suivies' : 'non suivie') },
];

/**
 * Barre unique découpée par échéance, largeur proportionnelle au montant, rangée par statut :
 * payées (vert), à vérifier (orange hachuré), à venir (vide), non suivies (gris). La légende donne
 * nombre et montant de chaque statut : la couleur n'est jamais la seule information.
 */
export function StatusBar({
  segments, ariaLabel, labels,
}: {
  segments: StatusSegment[];
  ariaLabel: string;
  /** Libellés de légende propres à un usage (revenus : « reçus », « non suivis »). */
  labels?: Partial<Record<StatusSegment['group'], (n: number) => string>>;
}) {
  const total = segments.reduce((s, x) => s + Math.max(0, x.value), 0) || 1;
  const ordered = GROUPS.flatMap((g) => segments.filter((s) => s.group === g.group));
  const sums = GROUPS.map((g) => {
    const list = segments.filter((s) => s.group === g.group);
    return { ...g, n: list.length, cents: list.reduce((s, x) => s + x.value, 0) };
  }).filter((g) => g.n);
  return (
    <div className="status-viz">
      <div className="status-bar" role="img" aria-label={ariaLabel}>
        {ordered.map((s) => (
          <span
            key={s.key}
            className={`status-seg is-${s.group}`}
            style={{ flexGrow: Math.max(0, s.value) / total, flexBasis: 0 }}
            title={`${s.label} · ${formatCents(s.value)}`}
          />
        ))}
      </div>
      <div className="legend status-legend">
        {sums.map((g) => (
          <span key={g.group}>
            <i className={`status-swatch is-${g.group}`} aria-hidden="true" />
            <b>{g.n}</b> {(labels?.[g.group] ?? g.label)(g.n)} · {formatCents(g.cents)}
          </span>
        ))}
      </div>
    </div>
  );
}

/** Jauge fine d'une enveloppe, avec le repère du rythme du mois (comme sur l'accueil). */
export function Gauge({ value, max, pace, label }: { value: number; max: number; pace: number | null; label: string }) {
  const pct = max > 0 ? (value / max) * 100 : value > 0 ? 100 : 0;
  const over = value > max;
  return (
    <span className="dash-bar" role="meter" aria-valuemin={0} aria-valuemax={max} aria-valuenow={value} aria-label={label}>
      <span className={'dash-bar-fill' + (over ? ' is-over' : '')} style={{ width: `${Math.min(100, Math.max(value > 0 ? 1 : 0, pct))}%` }} />
      {pace != null ? <span className="dash-bar-pace" style={{ left: `${pace}%` }} /> : null}
    </span>
  );
}

/** Barres horizontales classées, d'une seule couleur, valeur en clair à droite. */
export function RankBars({ rows, max, rest }: { rows: { key: string; label: ReactNode; value: number; onClick?: () => void }[]; max?: number; rest?: ReactNode }) {
  const top = max ?? Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="rank-bars">
      {rows.map((r) => {
        const inner = (
          <>
            <span className="rank-bars-label">{r.label}</span>
            <span className="rank-bars-track">
              <span className="rank-bars-fill" style={{ width: `${Math.max(r.value > 0 ? 1 : 0, (r.value / top) * 100)}%` }} />
            </span>
            <span className="bd-amount rank-bars-value">{formatCents(r.value)}</span>
          </>
        );
        return <li key={r.key}>{r.onClick ? <button type="button" className="rank-bars-row" onClick={r.onClick}>{inner}</button> : <div className="rank-bars-row">{inner}</div>}</li>;
      })}
      {rest ? <li className="caption rank-bars-rest">{rest}</li> : null}
    </ul>
  );
}

/** Part du mois écoulé (0 à 100) si le mois affiché est le mois en cours, sinon null. */
export function paceOf(mois: string): number | null {
  const now = new Date();
  const cur = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  if (mois !== cur) return null;
  const days = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  return Math.round((now.getDate() / days) * 100);
}
