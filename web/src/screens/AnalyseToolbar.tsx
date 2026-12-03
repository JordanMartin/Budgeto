/** Barre d'outils de l'Analyse : période (raccourcis + plage de mois), sens, comptes, catégories, recherche. */
import { useEffect, useRef, useState } from 'react';
import { CalendarRange, Check, ChevronDown, ChevronLeft, ChevronRight, Search, X } from 'lucide-react';
import type { Meta } from '../api';
import { CategoryChecklist } from '../CategoryPicker';
import { Segmented } from '../ds';
import { useDismiss } from '../hooks';
import { foyerOf } from '../personnes';
import { addMonths, monthsBetween, monthShort, ym, type Reference, type Sens } from './AnalyseParts';

export type Preset = 'mois' | 'mois-1' | '6m' | '12m' | 'annee' | 'annee-1' | 'tout' | 'perso';
/** Période en mois entiers (AAAA-MM). */
export interface Periode {
  preset: Preset;
  from: string;
  to: string;
}

const PRESETS: { value: Exclude<Preset, 'perso'>; label: (y: number) => string }[] = [
  { value: 'mois', label: () => 'Ce mois-ci' },
  { value: 'mois-1', label: () => 'Mois dernier' },
  { value: '6m', label: () => '6 derniers mois' },
  { value: '12m', label: () => '12 derniers mois' },
  { value: 'annee', label: () => 'Cette année' },
  { value: 'annee-1', label: (y) => `Année ${y - 1}` },
  { value: 'tout', label: () => 'Tout l’historique' },
];

/** « Tout l'historique » : la période la plus longue que l'API accepte ; les premiers mois vides sont ensuite retirés. */
const HISTORIQUE_MOIS = 240;

export function presetPeriode(p: Exclude<Preset, 'perso'>): Periode {
  const cur = ym(new Date());
  const y = Number(cur.slice(0, 4));
  const range: Record<typeof p, [string, string]> = {
    mois: [cur, cur],
    'mois-1': [addMonths(cur, -1), addMonths(cur, -1)],
    '6m': [addMonths(cur, -5), cur],
    '12m': [addMonths(cur, -11), cur],
    annee: [`${y}-01`, cur],
    'annee-1': [`${y - 1}-01`, `${y - 1}-12`],
    tout: [addMonths(cur, -(HISTORIQUE_MOIS - 1)), cur],
  };
  return { preset: p, from: range[p][0], to: range[p][1] };
}

export function periodeTitle(p: Periode): { title: string; range: string } {
  const y = new Date().getFullYear();
  const range = p.from === p.to ? '' : `${monthShort(p.from)} – ${monthShort(p.to)}`;
  if (p.preset !== 'perso') {
    const label = PRESETS.find((x) => x.value === p.preset)!.label(y);
    if (p.preset === 'tout') return { title: label, range: '' };
    return { title: label, range: p.from === p.to ? monthShort(p.from) : range };
  }
  if (p.from === p.to) return { title: monthShort(p.from), range: '' };
  if (p.from.endsWith('-01') && p.to === `${p.from.slice(0, 4)}-12`) return { title: `Année ${p.from.slice(0, 4)}`, range: '' };
  return { title: range, range: '' };
}

/** Décale la période de sa propre durée (flèches ‹ ›). */
export function shiftPeriode(p: Periode, dir: -1 | 1): Periode {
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
  const canNext = value.to < cur;
  const pick = (m: string) => {
    if (!start) return setStart(m);
    const [from, to] = start <= m ? [start, m] : [m, start];
    onChange({ preset: 'perso', from, to });
    close();
  };
  return (
    <div className="an-period pop-anchor" ref={ref}>
      <button type="button" className="bd-btn bd-btn-quiet an-icon-btn" aria-label="Période précédente" title="Période précédente" disabled={value.preset === 'tout'} onClick={() => onChange(shiftPeriode(value, -1))}>
        <ChevronLeft size={16} strokeWidth={1.75} />
      </button>
      <button
        type="button"
        className={open ? 'an-period-btn is-open' : 'an-period-btn'}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          setYear(Number(value.to.slice(0, 4)));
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
                    const inRange = start ? m === start : m >= value.from && m <= value.to;
                    const edge = start ? m === start : m === value.from || m === value.to;
                    return (
                      <button key={m} type="button" disabled={m > cur} className={[inRange ? 'is-in' : '', edge ? 'is-edge' : ''].join(' ')} onClick={() => pick(m)}>
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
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

/** Personnes retenues : identifiants, « aucune » = opérations partagées. Masqué tant que le foyer compte moins de 2 personnes. */
function PersonFilter({ meta, value, onChange }: { meta: Meta | null; value: string[]; onChange: (v: string[]) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useDismiss(open, () => setOpen(false));
  const foyer = foyerOf(meta);
  if (foyer.length < 2 && !value.length) return null;
  const options = [...foyer.map((p) => ({ value: String(p.id), label: p.nom })), { value: 'aucune', label: 'Partagées' }];
  const chosen = options.filter((o) => value.includes(o.value));
  const toggle = (v: string) => onChange(value.includes(v) ? value.filter((x) => x !== v) : [...value, v]);
  const label = chosen.length === 0 ? null : chosen.map((o) => o.label).join(', ');
  return (
    <div className="pop-anchor" ref={ref}>
      <button type="button" className={label ? 'bd-chip bd-chip-active' : 'bd-chip'} aria-expanded={open} onClick={() => setOpen(!open)}>
        {label ? (
          <>
            Personne : <b>{label}</b>
          </>
        ) : (
          'Toutes les personnes'
        )}
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      {label ? (
        <button type="button" className="an-chip-x" aria-label="Retirer le filtre de personnes" onClick={() => onChange([])}>
          <X size={12} />
        </button>
      ) : null}
      {open ? (
        <div className="popover popover-right" role="dialog" aria-label="Personnes">
          <div className="check-list">
            <label>
              <input type="checkbox" checked={value.length === 0} onChange={() => onChange([])} />
              Toutes les personnes
            </label>
            {options.map((o) => (
              <label key={o.value}>
                <input type="checkbox" checked={value.includes(o.value)} onChange={() => toggle(o.value)} />
                {o.label}
              </label>
            ))}
          </div>
          <p className="caption">Carte : son porteur. Virement reçu : le titulaire du compte d’origine. Sinon le titulaire du compte, ou partagée.</p>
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

/** Filtre texte des opérations comptées : un bouton qui s'ouvre en champ ; « / » y amène depuis n'importe où sur la page. */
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
        title="Filtrer les opérations par libellé ou note ( / )"
        aria-label="Filtrer les opérations"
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
        placeholder="Filtrer : libellé, note…"
        aria-label="Filtrer les opérations"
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
  personnes: string[];
  onPersonnes: (p: string[]) => void;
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
        <PersonFilter meta={props.meta} value={props.personnes} onChange={props.onPersonnes} />
        <CategoryFilter meta={props.meta} value={props.categories} onChange={props.onCategories} />
        <SearchBox value={props.q} onChange={props.onQ} />
      </div>
    </div>
  );
}
