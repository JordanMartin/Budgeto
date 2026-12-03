import { Check, ChevronDown, Search } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { Meta } from './api';
import { CategoryTag } from './ds';

/**
 * Sélecteur de catégorie : un bouton qui ouvre une liste hiérarchique (niveau 1 puis sous-catégories)
 * avec recherche instantanée, sans casse ni accents. Clavier : ↑ ↓ pour se déplacer, Entrée pour choisir,
 * Échap pour fermer. `CategoryChecklist` est la variante à choix multiple, pour les filtres.
 */

type Cat = Meta['categories'][number];
interface Group {
  parent: Cat;
  children: Cat[];
}

export const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();

function buildTree(meta: Meta | null): Group[] {
  const cats = meta?.categories ?? [];
  return cats
    .filter((c) => c.parent_id === null)
    .map((parent) => ({ parent, children: cats.filter((c) => c.parent_id === parent.id) }));
}

/**
 * Garde les groupes qui correspondent à la recherche. Chaque mot doit apparaître dans « parent enfant » :
 * « alim courses » trouve Alimentation › Courses. Un parent trouvé par son nom garde toutes ses sous-catégories.
 */
export function filterTree(tree: Group[], query: string): Group[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return tree;
  const hit = (s: string) => words.every((w) => s.includes(w));
  return tree.flatMap((g) => {
    const p = fold(g.parent.nom);
    if (hit(p)) return [g];
    const children = g.children.filter((c) => hit(`${p} ${fold(c.nom)}`));
    return children.length ? [{ parent: g.parent, children }] : [];
  });
}

/** Met en évidence les mots cherchés dans un nom. */
function Highlight({ text, query }: { text: string; query: string }) {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return <>{text}</>;
  // fold() conserve la longueur des caractères latins usuels une fois les accents retirés.
  const folded = text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  if (folded.length !== text.length) return <>{text}</>;
  const marks = new Array<boolean>(text.length).fill(false);
  for (const w of words) {
    let i = folded.indexOf(w);
    while (i >= 0) {
      for (let k = i; k < i + w.length; k++) marks[k] = true;
      i = folded.indexOf(w, i + w.length);
    }
  }
  const out: ReactNode[] = [];
  let start = 0;
  for (let i = 1; i <= text.length; i++) {
    if (i === text.length || marks[i] !== marks[start]) {
      const part = text.slice(start, i);
      out.push(marks[start] ? <mark key={start}>{part}</mark> : part);
      start = i;
    }
  }
  return <>{out}</>;
}

const color = (c: Cat, parent?: Cat) => c.couleur || parent?.couleur || 'var(--chart-8)';

// ---------------------------------------------------------------- Liste (partagée)

interface Option {
  value: string;
  cat: Cat | null;
  parent?: Cat;
}

interface ListProps {
  meta: Meta | null;
  query: string;
  /** Option vide en tête de liste (sans recherche), ou null pour ne pas en proposer. */
  emptyLabel: string | null;
  isSelected: (value: string) => boolean;
  onPick: (value: string) => void;
  active: number;
  setActive: (i: number) => void;
  multi?: boolean;
  parentHint?: string;
  listId: string;
}

function useOptions(meta: Meta | null, query: string, emptyLabel: string | null) {
  return useMemo(() => {
    const groups = filterTree(buildTree(meta), query);
    const flat: Option[] = [];
    if (emptyLabel !== null && !query.trim()) flat.push({ value: '', cat: null });
    for (const g of groups) {
      flat.push({ value: String(g.parent.id), cat: g.parent });
      for (const c of g.children) flat.push({ value: String(c.id), cat: c, parent: g.parent });
    }
    return flat;
  }, [meta, query, emptyLabel]);
}

function OptionList({ meta, query, emptyLabel, isSelected, onPick, active, setActive, multi, parentHint, listId }: ListProps) {
  const options = useOptions(meta, query, emptyLabel);
  const ref = useRef<HTMLUListElement>(null);
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  if (!options.length) return <p className="catpick-empty caption">Aucune catégorie ne correspond à « {query.trim()} ».</p>;
  return (
    <ul ref={ref} className="catpick-list" role="listbox" id={listId} aria-multiselectable={multi || undefined}>
      {options.map((o, i) => {
        const selected = isSelected(o.value);
        const child = !!o.parent;
        return (
          <li
            key={o.value || 'none'}
            id={`${listId}-${i}`}
            data-index={i}
            role="option"
            aria-selected={selected}
            className={['catpick-opt', child ? 'catpick-child' : o.cat ? 'catpick-parent' : 'catpick-none', i === active && 'is-active', selected && 'is-selected']
              .filter(Boolean)
              .join(' ')}
            onMouseMove={() => i !== active && setActive(i)}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onPick(o.value)}
          >
            {multi ? <span className={`catpick-box${selected ? ' is-on' : ''}`}>{selected ? <Check size={12} strokeWidth={3} /> : null}</span> : null}
            {o.cat ? (
              <>
                <span className="bd-cat-dot" style={{ background: color(o.cat, o.parent) }} />
                <span className="catpick-name">
                  <Highlight text={o.cat.nom} query={query} />
                </span>
                {!child && parentHint ? <span className="catpick-hint">{parentHint}</span> : null}
              </>
            ) : (
              <span className="catpick-name muted">{emptyLabel}</span>
            )}
            {!multi && selected ? <Check size={16} className="catpick-check" /> : null}
          </li>
        );
      })}
    </ul>
  );
}

/** Clavier commun : ↑ ↓ Début Fin pour se déplacer, Entrée pour choisir. */
function listKeys(e: KeyboardEvent, count: number, active: number, setActive: (i: number) => void, pick: () => void) {
  if (e.key === 'ArrowDown') setActive(Math.min(count - 1, active + 1));
  else if (e.key === 'ArrowUp') setActive(Math.max(0, active - 1));
  else if (e.key === 'PageDown') setActive(Math.min(count - 1, active + 8));
  else if (e.key === 'PageUp') setActive(Math.max(0, active - 8));
  else if (e.key === 'Enter') pick();
  else return false;
  e.preventDefault();
  return true;
}

let seq = 0;
const useId = (prefix: string) => {
  const r = useRef<string>();
  if (!r.current) r.current = `${prefix}-${++seq}`;
  return r.current;
};

// ---------------------------------------------------------------- Choix simple

export interface CategoryPickerProps {
  meta: Meta | null;
  /** Identifiant en texte, '' pour aucune catégorie. */
  value: string;
  onChange: (value: string) => void;
  /** Libellé de l'option vide ; null pour l'interdire. */
  emptyLabel?: string | null;
  /** Texte du bouton quand rien n'est choisi. */
  placeholder?: string;
  /** Précision affichée à droite des catégories de niveau 1 (ex. « et sous-catégories »). */
  parentHint?: string;
  id?: string;
  'aria-label'?: string;
  className?: string;
}

export function CategoryPicker({ meta, value, onChange, emptyLabel = 'Sans catégorie', placeholder, parentHint, id, className, ...rest }: CategoryPickerProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [pos, setPos] = useState<{ left: number; width: number; top?: number; bottom?: number; maxHeight: number } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const listId = useId('catpick');
  const options = useOptions(meta, query, emptyLabel);

  const cat = meta?.categories.find((c) => String(c.id) === value) ?? null;
  const parent = cat?.parent_id ? meta?.categories.find((c) => c.id === cat.parent_id) : undefined;

  const close = (refocus = true) => {
    setOpen(false);
    setQuery('');
    if (refocus) btn.current?.focus();
  };
  const openMenu = () => {
    const i = options.findIndex((o) => o.value === value);
    setActive(i >= 0 ? i : 0);
    setOpen(true);
  };
  const pick = (v: string) => {
    if (v !== value) onChange(v);
    close();
  };

  // Le menu est posé dans <body> pour ne pas être rogné par un tableau ou un panneau qui défile.
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const r = btn.current!.getBoundingClientRect();
      const width = Math.min(Math.max(r.width, 300), window.innerWidth - 32);
      const left = Math.max(16, Math.min(r.left, window.innerWidth - width - 16));
      const below = window.innerHeight - r.bottom - 16;
      const above = r.top - 16;
      if (below >= 320 || below >= above) setPos({ left, width, top: r.bottom + 4, maxHeight: Math.min(420, below) });
      else setPos({ left, width, bottom: window.innerHeight - r.top + 4, maxHeight: Math.min(420, above) });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!pop.current?.contains(t) && !btn.current?.contains(t)) close(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
      document.removeEventListener('mousedown', onDown);
    };
  }, [open]);

  useEffect(() => setActive((a) => Math.min(a, Math.max(0, options.length - 1))), [options.length]);

  const onSearchKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      // Échap ferme le menu sans fermer le panneau qui le contient.
      e.preventDefault();
      e.stopPropagation();
      e.nativeEvent.stopImmediatePropagation();
      return close();
    }
    if (e.key === 'Tab') return close(false);
    listKeys(e, options.length, active, setActive, () => options[active] && pick(options[active].value));
  };

  return (
    <>
      <button
        ref={btn}
        id={id}
        type="button"
        className={`bd-input catpick-trigger${open ? ' is-open' : ''}${className ? ' ' + className : ''}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={rest['aria-label']}
        onClick={() => (open ? close() : openMenu())}
        onKeyDown={(e) => {
          if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
            e.preventDefault();
            openMenu();
          } else if (!open && e.key.length === 1 && /\S/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) {
            // Taper une lettre ouvre le menu et commence la recherche.
            e.preventDefault();
            setQuery(e.key);
            setActive(0);
            setOpen(true);
          }
        }}
      >
        <span className="catpick-value">
          {cat ? <CategoryTag name={cat.nom} parent={parent?.nom} color={cat.couleur || parent?.couleur} /> : <span className="muted">{placeholder ?? emptyLabel ?? 'Choisir…'}</span>}
        </span>
        <ChevronDown size={16} className="catpick-chevron" aria-hidden />
      </button>
      {open && pos
        ? createPortal(
            <div
              ref={pop}
              className="catpick-pop"
              style={{ left: pos.left, width: pos.width, top: pos.top, bottom: pos.bottom, maxHeight: pos.maxHeight }}
            >
              <label className="catpick-search">
                <Search size={16} aria-hidden />
                <input
                  autoFocus
                  placeholder="Rechercher une catégorie"
                  value={query}
                  role="combobox"
                  aria-expanded
                  aria-controls={listId}
                  aria-activedescendant={options.length ? `${listId}-${active}` : undefined}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setActive(0);
                  }}
                  onKeyDown={onSearchKey}
                />
              </label>
              <OptionList
                meta={meta}
                query={query}
                emptyLabel={emptyLabel}
                isSelected={(v) => v === value}
                onPick={pick}
                active={active}
                setActive={setActive}
                parentHint={parentHint}
                listId={listId}
              />
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

/** Le sélecteur avec un libellé et une aide, comme SelectField. */
export function CategoryField({ label, hint, className, ...picker }: CategoryPickerProps & { label: string; hint?: string }) {
  const fid = useId('catfield');
  return (
    <div className={`bd-field${className ? ' ' + className : ''}`}>
      <label className="bd-field-label" htmlFor={fid}>
        {label}
      </label>
      <CategoryPicker id={fid} {...picker} />
      {hint ? <span className="bd-field-hint">{hint}</span> : null}
    </div>
  );
}

// ---------------------------------------------------------------- Choix multiple (filtres)

export function CategoryChecklist({ meta, value, onChange }: { meta: Meta | null; value: number[]; onChange: (v: number[]) => void }) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const listId = useId('catcheck');
  // Focus sans défilement : avec autoFocus, le navigateur ferait défiler la page vers le champ avant
  // que le popover qui le contient n'ait été recalé dans l'écran.
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => search.current?.focus({ preventScroll: true }), []);
  const options = useOptions(meta, query, null);
  // Cocher une sous-catégorie décoche son parent (qui l'inclut déjà), et cocher un parent décoche ses
  // sous-catégories : sans quoi le filtre garderait toute la catégorie parent.
  const toggle = (v: string) => {
    const n = Number(v);
    if (value.includes(n)) return onChange(value.filter((x) => x !== n));
    const cat = meta?.categories.find((c) => c.id === n);
    const related = (x: number) => x === cat?.parent_id || meta?.categories.find((c) => c.id === x)?.parent_id === n;
    onChange([...value.filter((x) => !related(x)), n]);
  };
  if (!meta?.categories.length) return <span className="caption">Rien à filtrer pour l’instant.</span>;
  return (
    <div className="catpick-inline">
      <label className="catpick-search">
        <Search size={16} aria-hidden />
        <input
          ref={search}
          placeholder="Rechercher une catégorie"
          value={query}
          role="combobox"
          aria-expanded
          aria-controls={listId}
          aria-activedescendant={options.length ? `${listId}-${active}` : undefined}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={(e) => listKeys(e, options.length, active, setActive, () => options[active] && toggle(options[active].value))}
        />
      </label>
      <OptionList
        meta={meta}
        query={query}
        emptyLabel={null}
        isSelected={(v) => value.includes(Number(v))}
        onPick={toggle}
        active={active}
        setActive={setActive}
        multi
        listId={listId}
      />
    </div>
  );
}
