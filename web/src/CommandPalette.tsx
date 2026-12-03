/**
 * Prototype : palette de recherche rapide (Ctrl+K / ⌘K).
 * Écrans, catégories, comptes, actions et opérations dans une seule liste au clavier.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeftRight, ChartColumn, CornerDownLeft, House, Landmark, List, PiggyBank, Plus, Search, SlidersHorizontal, TriangleAlert, Upload, Wallet, type LucideIcon } from 'lucide-react';
import { api, type Meta, type Tx } from './api';
import { navigate, type Screen } from './App';
import { CategoryIcon } from './categoryIcons';
import { formatCents, formatDate } from './format';

type Item = { key: string; group: string; label: string; hint?: string; icon: React.ReactNode; run: () => void; right?: string };

const ico = (C: LucideIcon) => (
  <span className="cat-ico cat-ico-sm cat-ico-none">
    <C size={14} strokeWidth={1.9} />
  </span>
);

const SCREENS: [Screen, string, LucideIcon][] = [
  ['accueil', 'Accueil', House],
  ['transactions', 'Transactions', List],
  ['analyse', 'Analyse', ChartColumn],
  ['budget', 'Budget', PiggyBank],
  ['comptes', 'Comptes', Wallet],
  ['anomalies', 'Anomalies', TriangleAlert],
  ['configuration', 'Configuration', SlidersHorizontal],
];

const norm = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

export function CommandPalette({ meta, open, onClose, initial = '' }: { meta: Meta | null; open: boolean; onClose: () => void; initial?: string }) {
  const [q, setQ] = useState(initial);
  const [sel, setSel] = useState(0);
  const [txs, setTxs] = useState<Tx[]>([]);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQ(initial);
      setSel(0);
      setTimeout(() => input.current?.focus(), 0);
    }
  }, [open, initial]);

  useEffect(() => {
    if (q.trim().length < 2) return setTxs([]);
    const t = setTimeout(() => {
      api<{ rows: Tx[] }>(`/api/transactions?q=${encodeURIComponent(q)}&pageSize=4&sort=date&dir=desc`)
        .then((r) => setTxs(r.rows))
        .catch(() => setTxs([]));
    }, 150);
    return () => clearTimeout(t);
  }, [q]);

  const items = useMemo<Item[]>(() => {
    const m = (s: string) => !q.trim() || norm(s).includes(norm(q.trim()));
    const out: Item[] = [];
    const cats = meta?.categories ?? [];
    const go = (s: Screen, p?: Record<string, string>) => () => {
      navigate(s, p);
      onClose();
    };
    if (!q.trim()) {
      out.push({ key: 'a-import', group: 'Actions', label: 'Importer des relevés', icon: ico(Upload), run: go('import') });
      out.push({ key: 'a-charge', group: 'Actions', label: 'Ajouter une charge fixe', icon: ico(Plus), run: go('budget') });
    }
    for (const [id, label, C] of SCREENS) if (m(label)) out.push({ key: 's-' + id, group: 'Aller à', label, icon: ico(C), run: go(id) });
    for (const c of cats) {
      const p = c.parent_id ? cats.find((x) => x.id === c.parent_id) : undefined;
      if (!m(c.nom) && !(p && m(p.nom))) continue;
      if (!q.trim() && c.parent_id) continue;
      out.push({
        key: 'c-' + c.id,
        group: 'Catégories',
        label: c.nom,
        hint: p ? p.nom : 'Voir le poste dans Analyse',
        icon: <CategoryIcon size="sm" name={c.nom} parent={p?.nom} color={c.couleur ?? p?.couleur} />,
        run: go('analyse', { categories: String(c.id) }),
      });
    }
    for (const a of meta?.accounts ?? [])
      if (a.actif && m(a.nom)) out.push({ key: 'acc-' + a.id, group: 'Comptes', label: a.nom, hint: 'Transactions du compte', icon: ico(a.groupe_360 === 'epargne' ? PiggyBank : a.nature === 'external' ? Landmark : Wallet), run: go('transactions', { accounts: String(a.id) }) });
    for (const t of txs) {
      const c = cats.find((x) => x.id === t.category_id);
      const p = c?.parent_id ? cats.find((x) => x.id === c.parent_id) : undefined;
      out.push({
        key: 't-' + t.id,
        group: 'Opérations',
        label: t.libelle_suggere || t.libelle_brut,
        hint: formatDate(t.date_budget),
        right: formatCents(t.montant),
        icon: t.type === 'transfert_interne' ? ico(ArrowLeftRight) : <CategoryIcon size="sm" name={c?.nom} parent={p?.nom} color={c?.couleur ?? p?.couleur} />,
        run: go('transactions', { q }),
      });
    }
    if (q.trim().length >= 2) out.push({ key: 'all', group: 'Opérations', label: `Toutes les opérations contenant « ${q.trim()} »`, icon: ico(Search), run: go('transactions', { q: q.trim() }) });
    return q.trim() ? out.slice(0, 14) : out.slice(0, 12);
  }, [q, meta, txs, onClose]);

  useEffect(() => setSel((s) => Math.min(s, Math.max(0, items.length - 1))), [items.length]);

  if (!open) return null;
  let lastGroup = '';
  return (
    <div className="cmdk-backdrop" onMouseDown={onClose}>
      <div className="cmdk" role="dialog" aria-label="Recherche rapide" onMouseDown={(e) => e.stopPropagation()}>
        <label className="cmdk-input">
          <Search size={18} strokeWidth={1.9} />
          <input
            ref={input}
            value={q}
            placeholder="Aller à, catégorie, compte, opération…"
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') onClose();
              if (e.key === 'ArrowDown') (e.preventDefault(), setSel((s) => Math.min(items.length - 1, s + 1)));
              if (e.key === 'ArrowUp') (e.preventDefault(), setSel((s) => Math.max(0, s - 1)));
              if (e.key === 'Enter') items[sel]?.run();
            }}
          />
          <kbd>Échap</kbd>
        </label>
        <div className="cmdk-list" role="listbox">
          {items.map((it, i) => {
            const head = it.group !== lastGroup ? <div className="cmdk-group">{(lastGroup = it.group)}</div> : null;
            return (
              <div key={it.key}>
                {head}
                <button type="button" role="option" aria-selected={i === sel} className="cmdk-item" onMouseEnter={() => setSel(i)} onClick={it.run}>
                  {it.icon}
                  <span className="cmdk-label">{it.label}</span>
                  {it.hint ? <span className="cmdk-hint">{it.hint}</span> : null}
                  {it.right ? <span className="cmdk-right bd-amount">{it.right}</span> : null}
                  {i === sel ? <CornerDownLeft className="cmdk-enter" size={14} /> : null}
                </button>
              </div>
            );
          })}
          {!items.length ? <div className="cmdk-empty">Aucun résultat</div> : null}
        </div>
        <footer className="cmdk-foot">
          <span><kbd>↑</kbd><kbd>↓</kbd> naviguer</span>
          <span><kbd>↵</kbd> ouvrir</span>
          <span><kbd>G</kbd> puis <kbd>T</kbd> Transactions, <kbd>A</kbd> Analyse, <kbd>B</kbd> Budget</span>
        </footer>
      </div>
    </div>
  );
}
