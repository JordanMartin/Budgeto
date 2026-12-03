/** Barre d'outils de l'Analyse : période (raccourcis + plage de mois), sens, comptes, catégories, recherche. */
import { useEffect, useRef, useState } from 'react';
import { CalendarRange, Check, ChevronDown, ChevronLeft, ChevronRight, Search, X } from 'lucide-react';
import type { Meta } from '../api';
import { CategoryChecklist } from '../CategoryPicker';
import { Segmented } from '../ds';
import { useDismiss } from '../hooks';
import { addMonths, endDay, firstDay, keyLabel, lastDay, monthsBetween, monthShort, ym, type Reference, type Sens } from './AnalyseParts';

export type Preset = 'mois' | 'mois-1' | '3m' | '6m' | '12m' | 'annee' | 'annee-1' | 'perso';
/** Période en mois entiers (AAAA-MM), ou en jours (AAAA-MM-JJ) pour une période libre. */
export interface Periode {
  preset: Preset;
  from: string;
  to: string;
}

const PRESETS: { value: Exclude<Preset, 'perso'>; label: (y: number) => string }[] = [
  { value: 'mois', label: () => 'Ce mois-ci' },
  { value: 'mois-1', label: () => 'Mois dernier' },
  { value: '3m', label: () => '3 derniers mois' },
  { value: '6m', label: () => '6 derniers mois' },
  { value: '12m', label: () => '12 derniers mois' },
  { value: 'annee', label: () => 'Cette année' },
  { value: 'annee-1', label: (y) => `Année ${y - 1}` },
];

export function presetPeriode(p: Exclude<Preset, 'perso'>): Periode {
  const cur = ym(new Date());
  const y = Number(cur.slice(0, 4));
  const range: Record<typeof p, [string, string]> = {
    mois: [cur, cur],
    'mois-1': [addMonths(cur, -1), addMonths(cur, -1)],
    '3m': [addMonths(cur, -2), cur],
    '6m': [addMonths(cur, -5), cur],
    '12m': [addMonths(cur, -11), cur],
    annee: [`${y}-01`, cur],
    'annee-1': [`${y - 1}-01`, `${y - 1}-12`],
  };
  return { preset: p, from: range[p][0], to: range[p][1] };
}

const dayLabel = (d: string) => `${keyLabel(d)} ${d.slice(0, 4)}`;

/** Période libre au jour près ; ramenée en mois entiers quand elle en couvre exactement. */
export function customPeriode(a: string, b: string): Periode {
  const [from, to] = a <= b ? [a, b] : [b, a];
  if (from.endsWith('-01') && to === lastDay(to.slice(0, 7))) return { preset: 'perso', from: from.slice(0, 7), to: to.slice(0, 7) };
  return { preset: 'perso', from, to };
}

export function periodeTitle(p: Periode): { title: string; range: string } {
  const y = new Date().getFullYear();
  if (p.from.length === 10 || p.to.length === 10) {
    const a = firstDay(p.from);
    const b = endDay(p.to);
    return { title: a === b ? dayLabel(a) : `${dayLabel(a)} – ${dayLabel(b)}`, range: '' };
  }
  const range = p.from === p.to ? '' : `${monthShort(p.from)} – ${monthShort(p.to)}`;
  if (p.preset !== 'perso') {
    const label = PRESETS.find((x) => x.value === p.preset)!.label(y);
    return { title: label, range: p.from === p.to ? monthShort(p.from) : range };
  }
  if (p.from === p.to) return { title: monthShort(p.from), range: '' };
  if (p.from.endsWith('-01') && p.to === `${p.from.slice(0, 4)}-12`) return { title: `Année ${p.from.slice(0, 4)}`, range: '' };
  return { title: range, range: '' };
}

/** Décale la période de sa propre durée (flèches ‹ ›). */
export function shiftPeriode(p: Periode, dir: -1 | 1): Periode {
  if (p.from.length === 10 || p.to.length === 10) {
    const day = 86_400_000;
    const a = Date.parse(firstDay(p.from) + 'T00:00:00Z');
    const b = Date.parse(endDay(p.to) + 'T00:00:00Z');
    const n = Math.round((b - a) / day) + 1;
    const iso = (t: number) => new Date(t + dir * n * day).toISOString().slice(0, 10);
    return { preset: 'perso', from: iso(a), to: iso(b) };
  }
  const n = monthsBetween(p.from, p.to);
  return { preset: 'perso', from: addMonths(p.from, dir * n), to: addMonths(p.to, dir * n) };
}

const MOIS_GRILLE = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];

function PeriodPicker({ value, onChange, reference, onReference }: { value: Periode; onChange: (p: Periode) => void; reference: Reference; onReference: (r: Reference) => void }) {
  const [open, setOpen] = useState(false);
  const [year, setYear] = useState(Number(value.to.slice(0, 4)));
  const [start, setStart] = useState<string | null>(null);
  const close = () => {
    setOpen(false);
    setStart(null);
  };
  const ref = useDismiss(open, close);
  const cur = ym(new Date());
  const { title, range } = periodeTitle(value);
  const today = new Date().toISOString().slice(0, 10);
  const canNext = value.to.length === 10 ? value.to < today : value.to < cur;
  const [du, setDu] = useState(firstDay(value.from));
  const [au, setAu] = useState(endDay(value.to));
  const okDates = /^\d{4}-\d{2}-\d{2}$/.test(du) && /^\d{4}-\d{2}-\d{2}$/.test(au);
  const pick = (m: string) => {
    if (!start) return setStart(m);
    const [from, to] = start <= m ? [start, m] : [m, start];
    onChange({ preset: 'perso', from, to });
    close();
  };
  return (
    <div className="an-period pop-anchor" ref={ref}>
      <button type="button" className="bd-btn bd-btn-quiet an-icon-btn" aria-label="Période précédente" title="Période précédente" onClick={() => onChange(shiftPeriode(value, -1))}>
        <ChevronLeft size={16} strokeWidth={1.75} />
      </button>
      <button
        type="button"
        className={open ? 'an-period-btn is-open' : 'an-period-btn'}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          setYear(Number(value.to.slice(0, 4)));
          setDu(firstDay(value.from));
          setAu(endDay(value.to));
          setOpen(!open);
        }}
      >
        <CalendarRange size={16} strokeWidth={1.75} aria-hidden="true" />
        <b>{title}</b>
        {range ? <span className="muted an-period-range">{range}</span> : null}
        <ChevronDown size={14} strokeWidth={1.75} aria-hidden="true" />
      </button>
      <button
        type="button"
        className="bd-btn bd-btn-quiet an-icon-btn"
        aria-label="Période suivante"
        title="Période suivante"
        disabled={!canNext}
        onClick={() => onChange(shiftPeriode(value, 1))}
      >
        <ChevronRight size={16} strokeWidth={1.75} />
      </button>
      {open ? (
        <div className="popover an-period-pop" role="dialog" aria-label="Choisir la période">
          <ul className="an-presets">
            {PRESETS.map((p) => (
              <li key={p.value}>
                <button
                  type="button"
                  className={value.preset === p.value ? 'is-on' : undefined}
                  onClick={() => {
                    onChange(presetPeriode(p.value));
                    close();
                  }}
                >
                  {p.label(new Date().getFullYear())}
                  {value.preset === p.value ? <Check size={14} aria-hidden="true" /> : null}
                </button>
              </li>
            ))}
          </ul>
          <div className="an-cal">
            <p className="caption an-cal-hint">{start ? `Du ${monthShort(start)} au… choisissez le dernier mois.` : 'Ou choisissez le premier puis le dernier mois.'}</p>
            {[year - 1, year].map((y) => (
              <div key={y}>
                <div className="an-cal-year">
                  {y === year - 1 ? (
                    <button type="button" className="bd-btn bd-btn-quiet an-icon-btn" aria-label="Années précédentes" onClick={() => setYear(year - 1)}>
                      <ChevronLeft size={14} />
                    </button>
                  ) : null}
                  <span className="label">{y}</span>
                  {y === year ? (
                    <button type="button" className="bd-btn bd-btn-quiet an-icon-btn" aria-label="Années suivantes" disabled={y >= Number(cur.slice(0, 4))} onClick={() => setYear(year + 1)}>
                      <ChevronRight size={14} />
                    </button>
                  ) : null}
                </div>
                <div className="an-cal-grid">
                  {MOIS_GRILLE.map((label, i) => {
                    const m = `${y}-${String(i + 1).padStart(2, '0')}`;
                    const vf = value.from.slice(0, 7);
                    const vt = value.to.slice(0, 7);
                    const inRange = start ? m === start : m >= vf && m <= vt;
                    const edge = start ? m === start : m === vf || m === vt;
                    return (
                      <button key={m} type="button" disabled={m > cur} className={[inRange ? 'is-in' : '', edge ? 'is-edge' : ''].join(' ')} onClick={() => pick(m)}>
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
            <form
              className="an-cal-custom"
              onSubmit={(e) => {
                e.preventDefault();
                if (!okDates) return;
                onChange(customPeriode(du, au));
                close();
              }}
            >
              <span className="caption">Ou des dates précises</span>
              <div className="an-cal-dates">
                <label>
                  <span className="caption">Du</span>
                  <input className="bd-input" type="date" value={du} max={today} onChange={(e) => setDu(e.target.value)} />
                </label>
                <label>
                  <span className="caption">Au</span>
                  <input className="bd-input" type="date" value={au} max={today} onChange={(e) => setAu(e.target.value)} />
                </label>
                <button type="submit" className="bd-btn bd-btn-sm" disabled={!okDates}>
                  Appliquer
                </button>
              </div>
            </form>
            <div className="an-cal-ref">
              <span className="caption">Écarts calculés par rapport à</span>
              <Segmented
                label="Référence des écarts"
                options={[
                  { value: 'moy', label: 'Moyenne de la période' },
                  { value: 'n1', label: 'Année précédente' },
                ]}
                value={reference}
                onChange={onReference}
              />
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** Comptes retenus : aucun coché = tous les comptes ; la valeur est la liste d'identifiants séparés par des virgules. */
function AccountFilter({ meta, value, onChange }: { meta: Meta | null; value: string; onChange: (v: string) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useDismiss(open, () => setOpen(false));
  const accounts = meta?.accounts.filter((a) => a.nature === 'imported' && a.actif) ?? [];
  const ids = value ? value.split(',').map(Number) : [];
  const chosen = accounts.filter((a) => ids.includes(a.id));
  if (accounts.length < 2 && !chosen.length) return null;
  const toggle = (id: number) => onChange((ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]).join(','));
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
        <button type="button" className="an-chip-x" aria-label="Retirer le filtre de comptes" onClick={() => onChange('')}>
          <X size={12} />
        </button>
      ) : null}
      {open ? (
        <div className="popover popover-right" role="dialog" aria-label="Comptes">
          <div className="check-list">
            <label>
              <input type="checkbox" checked={ids.length === 0} onChange={() => onChange('')} />
              Tous les comptes
            </label>
            {accounts.map((a) => (
              <label key={a.id}>
                <input type="checkbox" checked={ids.includes(a.id)} onChange={() => toggle(a.id)} />
                {a.nom}
              </label>
            ))}
          </div>
          <p className="caption">Cochez un ou plusieurs comptes.</p>
        </div>
      ) : null}
    </div>
  );
}

function CategoryFilter({ meta, value, onChange }: { meta: Meta | null; value: number[]; onChange: (v: number[]) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useDismiss(open, () => setOpen(false));
  const names = value.map((id) => meta?.categories.find((c) => c.id === id)?.nom).filter(Boolean) as string[];
  const label = names.length === 0 ? null : names.length === 1 ? names[0] : `${names.length} catégories`;
  return (
    <div className="pop-anchor" ref={ref}>
      <button type="button" className={label ? 'bd-chip bd-chip-active' : 'bd-chip'} aria-expanded={open} onClick={() => setOpen(!open)}>
        {label ? (
          <>
            Catégories : <b>{label}</b>
          </>
        ) : (
          'Catégories'
        )}
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      {label ? (
        <button type="button" className="an-chip-x" aria-label="Retirer le filtre de catégories" onClick={() => onChange([])}>
          <X size={12} />
        </button>
      ) : null}
      {open ? (
        <div className="popover popover-right" role="dialog" aria-label="Filtre Catégories">
          <CategoryChecklist meta={meta} value={value} onChange={onChange} />
          <p className="caption">Une catégorie comprend ses sous-catégories ; les tuiles montrent alors le détail.</p>
        </div>
      ) : null}
    </div>
  );
}

/** Recherche d'opérations : un bouton qui s'ouvre en champ ; « / » y amène depuis n'importe où sur la page. */
function SearchBox({ value, onChange }: { value: string; onChange: (q: string) => void }) {
  const [open, setOpen] = useState(!!value);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (e.key !== '/' || el.closest('input, textarea, select, [contenteditable]')) return;
      e.preventDefault();
      setOpen(true);
      setTimeout(() => input.current?.focus());
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
  if (!open)
    return (
      <button
        type="button"
        className="an-search-btn"
        title="Chercher une opération ( / )"
        aria-label="Chercher une opération"
        onClick={() => {
          setOpen(true);
          setTimeout(() => input.current?.focus());
        }}
      >
        <Search size={16} strokeWidth={1.75} />
      </button>
    );
  return (
    <label className="an-search">
      <Search size={16} strokeWidth={1.75} aria-hidden="true" />
      <input
        ref={input}
        value={value}
        placeholder="Chercher une opération"
        aria-label="Chercher une opération"
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            onChange('');
            setOpen(false);
          }
        }}
        onBlur={() => !value && setOpen(false)}
      />
      {value ? (
        <button type="button" className="an-search-clear" aria-label="Effacer la recherche" onClick={() => (onChange(''), setOpen(false))}>
          <X size={14} />
        </button>
      ) : null}
    </label>
  );
}

export function AnalyseToolbar(props: {
  meta: Meta | null;
  periode: Periode;
  onPeriode: (p: Periode) => void;
  reference: Reference;
  onReference: (r: Reference) => void;
  sens: Sens;
  onSens: (s: Sens) => void;
  account: string;
  onAccount: (a: string) => void;
  categories: number[];
  onCategories: (c: number[]) => void;
  q: string;
  onQ: (q: string) => void;
}) {
  return (
    <div className="an-top">
      <div className="an-toolbar">
        <h1 className="an-title">Analyse</h1>
        <PeriodPicker value={props.periode} onChange={props.onPeriode} reference={props.reference} onReference={props.onReference} />
        <Segmented
          label="Sens"
          options={[
            { value: 'depenses', label: 'Dépenses' },
            { value: 'revenus', label: 'Revenus' },
          ]}
          value={props.sens}
          onChange={props.onSens}
        />
        <span className="an-spacer" />
        <AccountFilter meta={props.meta} value={props.account} onChange={props.onAccount} />
        <CategoryFilter meta={props.meta} value={props.categories} onChange={props.onCategories} />
        <SearchBox value={props.q} onChange={props.onQ} />
      </div>
    </div>
  );
}
