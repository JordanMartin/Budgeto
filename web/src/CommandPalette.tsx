/**
 * Recherche rapide (Ctrl K / ⌘ K) : écrans, actions, catégories, comptes et opérations dans une seule liste, au
 * clavier. Une catégorie ouvre son poste dans Analyse, un compte ses transactions, une opération la liste des
 * transactions filtrée sur le texte saisi.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, type Meta, type Tx } from './api';
import { GOTO, navigate, type Screen } from './App';
import { Icon, type IconName } from './ds';
import { CategoryIcon } from './icons';
import { formatCents, formatDate } from './format';
import { useLectureSeule } from './lecture';
import { txLabel } from './categories';

type Item = { key: string; group: string; label: string; hint?: string; icon: ReactNode; run: () => void; right?: string; kbd?: string };

const badge = (name: IconName) => (
  <span className="cat-ico cat-ico-sm cat-ico-none" aria-hidden="true">
    <Icon name={name} />
  </span>
);

/** Lettre du raccourci « G » de chaque écran (calculée à l'usage : App importe ce module). */
const keyOf = (s: Screen) => Object.entries(GOTO).find(([, x]) => x === s)?.[0].toUpperCase();

const SCREENS: [Screen, string, IconName][] = [
  ['accueil', 'Accueil', 'home'],
  ['analyse', 'Analyse', 'chart'],
  ['budget', 'Budget', 'budget'],
  ['a-classer', 'À classer', 'todo'],
  ['transactions', 'Transactions', 'list'],
  ['regles', 'Règles', 'wand'],
  ['comptes', 'Comptes', 'wallet'],
  ['categories', 'Catégories', 'tags'],
  ['configuration', 'Configuration', 'settings'],
];

const norm = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

export function CommandPalette({ meta, open, onClose, onToggleTheme }: { meta: Meta | null; open: boolean; onClose: () => void; onToggleTheme: () => void }) {
  const [q, setQ] = useState('');
  // Consultation : seules restent les actions qui ne modifient rien.
  const lecture = useLectureSeule();
  const [sel, setSel] = useState(0);
  const [txs, setTxs] = useState<Tx[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const query = q.trim();

  useEffect(() => {
    if (!open) return;
    setQ('');
    setSel(0);
    setTxs([]);
    requestAnimationFrame(() => input.current?.focus());
  }, [open]);

  useEffect(() => {
    if (!open || query.length < 2) {
      setTxs([]);
      return;
    }
    let live = true;
    const t = setTimeout(() => {
      api<{ lignes: Tx[] }>(`/api/transactions?q=${encodeURIComponent(query)}&parPage=5`)
        .then((r) => live && setTxs(r.lignes))
        .catch(() => live && setTxs([]));
    }, 150);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [query, open]);

  const items = useMemo<Item[]>(() => {
    const match = (...s: (string | null | undefined)[]) => !query || s.some((x) => x && norm(x).includes(norm(query)));
    const go = (s: Screen, p?: Record<string, string>) => () => {
      onClose();
      navigate(s, p);
    };
    const out: Item[] = [];
    const actions: Item[] = [
      { key: 'a-sync', group: 'Actions', label: 'Synchroniser ou importer des opérations', icon: badge('refresh'), run: go('comptes') },
      { key: 'a-regle', group: 'Actions', label: 'Créer une règle', icon: badge('plus'), run: go('regles', { nouvelle: '1' }) },
      { key: 'a-theme', group: 'Actions', label: 'Changer de thème', icon: badge('moon'), run: () => (onToggleTheme(), onClose()) },
    ];
    const LECTURE = new Set(['a-theme']);
    out.push(...actions.filter((a) => (!lecture || LECTURE.has(a.key)) && match(a.label)));
    for (const [id, label, icon] of SCREENS) if (match(label)) out.push({ key: 's-' + id, group: 'Aller à', label, icon: badge(icon), run: go(id), kbd: keyOf(id) ? 'G ' + keyOf(id) : undefined });

    const cats = meta?.categories ?? [];
    const catItems: Item[] = [];
    for (const c of cats) {
      const p = c.parent_id ? cats.find((x) => x.id === c.parent_id) : undefined;
      // Sans texte saisi, seulement les catégories principales.
      if (query ? !match(c.nom, p?.nom) : p) continue;
      catItems.push({
        key: 'c-' + c.id,
        group: 'Catégories',
        label: c.nom,
        hint: p ? p.nom : undefined,
        icon: <CategoryIcon id={c.id} name={c.nom} parent={p?.nom} color={c.couleur ?? p?.couleur} />,
        run: go('analyse', { categories: String(c.id) }),
      });
    }
    out.push(...catItems.slice(0, query ? 6 : 8));
    for (const a of meta?.comptes ?? [])
      if (match(a.nom)) out.push({ key: 'acc-' + a.id, group: 'Comptes', label: a.nom, hint: 'transactions du compte', icon: badge(a.carte ? 'card' : 'wallet'), run: go('transactions', { comptes: String(a.id) }) });
    if (query.length >= 2) {
      for (const t of txs) {
        const c = cats.find((x) => x.id === t.category_id);
        const p = c?.parent_id ? cats.find((x) => x.id === c.parent_id) : undefined;
        out.push({
          key: 't-' + t.id,
          group: 'Opérations',
          label: txLabel(t),
          hint: formatDate(t.date) + (t.ignoree ? ' · ignorée' : ''),
          right: formatCents(t.montant),
          icon: t.ignoree ? badge('eyeOff') : <CategoryIcon id={c?.id} name={c?.nom} parent={p?.nom} color={c?.couleur ?? p?.couleur} />,
          run: go('transactions', { q: query }),
        });
      }
      out.push({ key: 'all', group: 'Opérations', label: `Toutes les opérations contenant « ${query} »`, icon: badge('search'), run: go('transactions', { q: query }) });
    }
    // Sans texte saisi : actions et écrans d'abord, puis les catégories principales.
    return query ? out : [...out.filter((i) => i.group === 'Actions').slice(0, 2), ...out.filter((i) => i.group !== 'Actions')];
  }, [query, meta, txs, onClose, onToggleTheme, lecture]);

  // Accolades : un effet ne doit rien renvoyer d'autre qu'une fonction de nettoyage (scrollIntoView peut renvoyer une promesse).
  useEffect(() => {
    setSel((s) => Math.min(s, Math.max(0, items.length - 1)));
  }, [items.length]);
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [sel]);

  if (!open) return null;
  let lastGroup = '';
  return (
    <div className="cmdk-backdrop" onMouseDown={onClose}>
      <div className="cmdk" role="dialog" aria-modal="true" aria-label="Recherche rapide" onMouseDown={(e) => e.stopPropagation()}>
        <label className="cmdk-input">
          <Icon name="search" />
          <input
            ref={input}
            value={q}
            role="combobox"
            aria-expanded="true"
            aria-controls="cmdk-list"
            aria-activedescendant={items[sel] ? 'cmdk-' + items[sel].key : undefined}
            placeholder="Aller à, catégorie, compte, opération…"
            onChange={(e) => (setQ(e.target.value), setSel(0))}
            onKeyDown={(e) => {
              if (e.key === 'Escape') onClose();
              else if (e.key === 'ArrowDown') (e.preventDefault(), setSel((s) => Math.min(items.length - 1, s + 1)));
              else if (e.key === 'ArrowUp') (e.preventDefault(), setSel((s) => Math.max(0, s - 1)));
              else if (e.key === 'Enter') (e.preventDefault(), items[sel]?.run());
            }}
          />
          <kbd>Échap</kbd>
        </label>
        <div className="cmdk-list" id="cmdk-list" role="listbox" ref={list}>
          {items.map((it, i) => {
            const head = it.group !== lastGroup ? <div className="cmdk-group">{(lastGroup = it.group)}</div> : null;
            return (
              <div key={it.key}>
                {head}
                <div id={'cmdk-' + it.key} role="option" aria-selected={i === sel} className="cmdk-item" onMouseMove={() => i !== sel && setSel(i)} onClick={it.run}>
                  {it.icon}
                  <span className="cmdk-label">{it.label}</span>
                  {it.hint ? <span className="cmdk-hint">{it.hint}</span> : null}
                  {it.right ? <span className="cmdk-right bd-amount">{it.right}</span> : null}
                  {it.kbd ? <kbd className="cmdk-right">{it.kbd}</kbd> : null}
                </div>
              </div>
            );
          })}
          {!items.length ? <div className="cmdk-empty">Aucun résultat pour « {query} »</div> : null}
        </div>
        <footer className="cmdk-foot">
          <span><kbd>↑</kbd> <kbd>↓</kbd> choisir</span>
          <span><kbd>↵</kbd> ouvrir</span>
          <span><kbd>G</kbd> puis une lettre : aller à un écran sans ouvrir la recherche</span>
        </footer>
      </div>
    </div>
  );
}
