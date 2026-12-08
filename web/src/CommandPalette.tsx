/**
 * Recherche rapide (Ctrl K / ⌘ K) : écrans, actions, catégories, comptes, charges et revenus fixes,
 * projets, enveloppes et opérations dans une seule liste, au clavier. Une catégorie ouvre son poste
 * dans Analyse, un compte ses transactions, une charge fixe, un projet ou une enveloppe sa section du
 * Budget, une opération la liste des transactions filtrée sur le texte saisi.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, type Meta, type Tx } from './api';
import { GOTO, navigate, type Screen } from './App';
import { Icon, type IconName } from './ds';
import { AccountIcon, CategoryIcon } from './icons';
import { formatCents, formatDate } from './format';
import { useLectureSeule } from './lecture';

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
  ['transactions', 'Transactions', 'list'],
  ['analyse', 'Analyse', 'chart'],
  ['budget', 'Budget', 'budget'],
  ['comptes', 'Comptes', 'wallet'],
  ['import', 'Import', 'upload'],
  ['anomalies', 'Anomalies', 'alert'],
  ['categories', 'Catégories', 'tags'],
  ['configuration', 'Configuration', 'settings'],
];

/** Projets et enveloppes du mois (de la vue en cours), chargés à l'ouverture de la recherche. */
interface Projet { id: number; nom: string; icone: string | null; type: 'projet' | 'etalement'; montant: number; misDeCote: number; solde: number; statut: string }
interface Enveloppe { categoryId: number; nom: string; parent: string | null; couleur: string | null; budget: number; reste: number }

const norm = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

export function CommandPalette({ meta, open, onClose, onToggleTheme }: { meta: Meta | null; open: boolean; onClose: () => void; onToggleTheme: () => void }) {
  const [q, setQ] = useState('');
  // Consultation : seules restent les actions qui ne modifient rien.
  const lecture = useLectureSeule();
  const [sel, setSel] = useState(0);
  const [txs, setTxs] = useState<Tx[]>([]);
  const [projets, setProjets] = useState<Projet[]>([]);
  const [enveloppes, setEnveloppes] = useState<Enveloppe[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const query = q.trim();

  useEffect(() => {
    if (!open) return;
    setQ('');
    setSel(0);
    setTxs([]);
    requestAnimationFrame(() => input.current?.focus());
    let live = true;
    api<Projet[]>('/api/projets').then((r) => live && setProjets(r)).catch(() => live && setProjets([]));
    api<{ lignes: Enveloppe[] }>('/api/budgets').then((r) => live && setEnveloppes(r.lignes)).catch(() => live && setEnveloppes([]));
    return () => {
      live = false;
    };
  }, [open]);

  useEffect(() => {
    if (!open || query.length < 2) {
      setTxs([]);
      return;
    }
    let live = true;
    const t = setTimeout(() => {
      api<{ rows: Tx[] }>(`/api/transactions?q=${encodeURIComponent(query)}&pageSize=5&sort=date&dir=desc`)
        .then((r) => live && setTxs(r.rows))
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
      { key: 'a-import', group: 'Actions', label: 'Importer des relevés', icon: badge('upload'), run: go('import') },
      { key: 'a-charge', group: 'Actions', label: 'Ajouter une charge ou un revenu fixe', icon: badge('plus'), run: go('budget', { voir: 'charges-fixes' }) },
      { key: 'a-revue', group: 'Actions', label: 'Revoir les catégories à valider', icon: badge('todo'), run: go('categories', { voir: 'revue' }) },
      { key: 'a-carnet', group: 'Actions', label: 'Ouvrir le carnet de marchands', icon: badge('list'), run: go('categories', { voir: 'carnet' }) },
      { key: 'a-icones', group: 'Actions', label: 'Modifier les catégories et leurs icônes', icon: badge('tags'), run: go('categories', { voir: 'categories' }) },
      { key: 'a-theme', group: 'Actions', label: 'Changer de thème', icon: badge('moon'), run: () => (onToggleTheme(), onClose()) },
    ];
    const LECTURE = new Set(['a-carnet', 'a-theme']);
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
    for (const a of meta?.accounts ?? [])
      if (a.actif && a.nature === 'imported' && match(a.nom))
        out.push({ key: 'acc-' + a.id, group: 'Comptes', label: a.nom, hint: 'transactions du compte', icon: <AccountIcon id={a.id} group={a.groupe_360} size="sm" />, run: go('transactions', { accounts: String(a.id) }) });
    if (query) {
      const charges = (meta?.charges ?? []).filter((c) => match(c.nom));
      for (const c of charges.slice(0, 5)) {
        const revenu = c.sens === 'credit';
        out.push({
          key: 'rf-' + c.id,
          group: 'Charges et revenus fixes',
          label: c.nom,
          hint: (revenu ? 'revenu fixe' : 'charge fixe') + (c.actif ? '' : ' · arrêté' + (revenu ? '' : 'e')),
          icon: badge(revenu ? 'income' : 'recurring'),
          run: go('budget', { voir: revenu ? 'revenus-fixes' : 'charges-fixes' }),
        });
      }
      for (const p of projets.filter((x) => match(x.nom)).slice(0, 5))
        out.push({
          key: 'p-' + p.id,
          group: 'Projets',
          label: p.nom,
          hint: p.type === 'etalement' ? 'achat étalé' : `projet · ${formatCents(p.misDeCote)} mis de côté`,
          right: formatCents(p.montant),
          icon: badge('flag'),
          run: go('budget'),
        });
      for (const e of enveloppes.filter((x) => match(x.nom, x.parent)).slice(0, 5)) {
        const c = cats.find((x) => x.id === e.categoryId);
        out.push({
          key: 'e-' + e.categoryId,
          group: 'Enveloppes',
          label: e.nom,
          hint: e.reste >= 0 ? `enveloppe · reste ${formatCents(e.reste)}` : `enveloppe · dépassée de ${formatCents(-e.reste)}`,
          right: formatCents(e.budget),
          icon: <CategoryIcon id={e.categoryId} name={e.nom} parent={e.parent ?? undefined} color={c?.couleur ?? e.couleur} />,
          run: go('budget', { voir: 'enveloppes' }),
        });
      }
    }
    if (query.length >= 2) {
      for (const t of txs) {
        const c = cats.find((x) => x.id === t.category_id);
        const p = c?.parent_id ? cats.find((x) => x.id === c.parent_id) : undefined;
        out.push({
          key: 't-' + t.id,
          group: 'Opérations',
          label: t.libelle_suggere || t.libelle_brut,
          hint: formatDate(t.date_budget) + (t.a_verifier ? ' · à vérifier' : ''),
          right: formatCents(t.montant),
          icon: t.type === 'transfert_interne' ? badge('transfer') : t.type === 'reglement_carte' ? badge('card') : <CategoryIcon id={c?.id} name={c?.nom} parent={p?.nom} color={c?.couleur ?? p?.couleur} />,
          run: go('transactions', { q: query }),
        });
      }
      out.push({ key: 'all', group: 'Opérations', label: `Toutes les opérations contenant « ${query} »`, icon: badge('search'), run: go('transactions', { q: query }) });
    }
    // Sans texte saisi : actions et écrans d'abord, puis les catégories principales.
    return query ? out : [...out.filter((i) => i.group === 'Actions').slice(0, 2), ...out.filter((i) => i.group !== 'Actions')];
  }, [query, meta, txs, projets, enveloppes, onClose, onToggleTheme, lecture]);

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
            placeholder="Aller à, catégorie, compte, charge fixe, projet, opération…"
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
