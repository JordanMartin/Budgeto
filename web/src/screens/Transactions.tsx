import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, qs, type Meta, type Tx } from '../api';
import type { ScreenProps } from '../App';
import { Amount, Button, FilterChip, Panel, Segmented, Stat, TransactionTable, type TransactionRow } from '../ds';
import { formatCents, formatDate, formatMonth, parseCents, todayIso } from '../format';
import { useApi, useDismiss } from '../hooks';
import { TransactionDrawer } from './TransactionDrawer';

type TypeKey = Tx['type'];
const TYPE_LABELS: Record<TypeKey, string> = {
  normal: 'Normal',
  contribution: 'Contribution',
  transfert_interne: 'Transfert interne',
  reglement_carte: 'Règlement carte',
};
const DEFAULT_TYPES: TypeKey[] = ['normal', 'contribution'];

interface Filters {
  q: string;
  accounts: number[];
  cards: number[];
  from: string;
  to: string;
  min: string;
  max: string;
  sens: '' | 'debit' | 'credit';
  categories: number[];
  types: TypeKey[];
  contributeur: string;
}

function monthRange(offset: number): [string, string] {
  const d = new Date();
  const start = new Date(d.getFullYear(), d.getMonth() + offset, 1);
  const end = new Date(d.getFullYear(), d.getMonth() + offset + 1, 0);
  const iso = (x: Date) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
  return [iso(start), iso(end)];
}

const ACCOUNTS_KEY = 'budgeto.transactions.comptes';
const savedAccounts = (): number[] => {
  try {
    return JSON.parse(localStorage.getItem(ACCOUNTS_KEY) ?? '[]');
  } catch {
    return [];
  }
};

function initialFilters(p: URLSearchParams, keepAccounts = true): Filters {
  const ids = (k: string) => (p.get(k) ? p.get(k)!.split(',').map(Number) : []);
  return {
    q: p.get('q') ?? '',
    // Le choix de comptes est mémorisé ; un lien qui en impose un (depuis Comptes ou Anomalies) l'emporte.
    accounts: p.get('accounts') ? ids('accounts') : keepAccounts ? savedAccounts() : [],
    cards: ids('cards'),
    from: p.get('from') ?? '',
    to: p.get('to') ?? '',
    min: '',
    max: '',
    sens: '',
    categories: ids('categories'),
    types: p.get('types') ? (p.get('types')!.split(',') as TypeKey[]) : DEFAULT_TYPES,
    contributeur: p.get('contributeur') ?? '',
  };
}

export function Transactions({ meta, params }: ScreenProps) {
  const [f, setF] = useState<Filters>(() => initialFilters(params));
  const [q, setQ] = useState(f.q);
  const [sort, setSort] = useState<'date' | 'montant'>('date');
  const [dir, setDir] = useState<'desc' | 'asc'>('desc');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Tx | null>(null);

  // Recherche : on attend la fin de la frappe.
  useEffect(() => {
    const t = setTimeout(() => setF((x) => (x.q === q ? x : { ...x, q })), 250);
    return () => clearTimeout(t);
  }, [q]);
  useEffect(() => setPage(1), [f, sort, dir]);
  useEffect(() => {
    try {
      localStorage.setItem(ACCOUNTS_KEY, JSON.stringify(f.accounts));
    } catch {
      /* stockage indisponible : le choix n'est simplement pas mémorisé */
    }
  }, [f.accounts]);

  const query = qs({
    q: f.q,
    accounts: f.accounts,
    cards: f.cards,
    from: f.from,
    to: f.to,
    min: f.min,
    max: f.max,
    sens: f.sens,
    categories: f.categories,
    types: f.types,
    contributeur: f.contributeur,
    sort,
    dir,
    page,
    pageSize: 50,
  });
  const { data, reload } = useApi<{ rows: Tx[]; total: number; page: number; pageSize: number; totaux: { nombre: number; somme: number; moyenne: number; depenses: number; revenus: number } }>(
    `/api/transactions?${query}`,
  );
  const overview = useApi<{ groupes: { comptes: { id: number; nom: string; nature: string; solde: number; date: string | null; enCours: number }[] }[] }>('/api/overview');

  const set = <K extends keyof Filters>(k: K, v: Filters[K]) => setF((x) => ({ ...x, [k]: v }));
  const accounts = meta?.accounts.filter((a) => a.nature === 'imported' && a.actif) ?? [];
  const balances = new Map((overview.data?.groupes.flatMap((g) => g.comptes) ?? []).map((c) => [c.id, c]));
  // Sélection : un clic ajoute ou retire le compte ; « Tous les comptes » vide la sélection.
  const toggleAccount = (id: number) => set('accounts', f.accounts.includes(id) ? f.accounts.filter((x) => x !== id) : [...f.accounts, id]);
  const nameOf = <T extends { id: number }>(list: T[], ids: number[], label: (x: T) => string) =>
    ids.length === 0 ? undefined : ids.length === 1 ? label(list.find((x) => x.id === ids[0]) ?? ({ id: ids[0] } as T)) ?? '1' : `${ids.length}`;

  const rows: TransactionRow[] = (data?.rows ?? []).map((t) => ({
    id: t.id,
    date: t.date_op,
    purchaseDate: t.date_achat,
    label: t.libelle_perso || t.libelle_suggere || t.libelle_brut,
    raw: t.libelle_brut,
    category: t.categorie_nom
      ? { name: t.categorie_nom, parent: t.categorie_parent_nom, color: t.categorie_couleur || t.categorie_parent_couleur }
      : null,
    account: t.compte_nom,
    card: t.carte_last4 ? `Carte … ${t.carte_last4}` : null,
    cents: t.montant,
    type: t.type,
    contributor: t.contributeur,
  }));

  const enCours = useMemo(() => {
    const all = overview.data?.groupes.flatMap((g) => g.comptes) ?? [];
    return all.filter((a) => f.accounts.length === 0 || f.accounts.includes(a.id)).reduce((s, a) => s + a.enCours, 0);
  }, [overview.data, f.accounts]);

  const subtitle = [
    f.from || f.to ? periodLabel(f.from, f.to) : 'Toutes les périodes',
    f.accounts.length ? accounts.filter((a) => f.accounts.includes(a.id)).map((a) => a.nom.toLowerCase()).join(', ') : 'tous les comptes',
    f.types.includes('reglement_carte') || f.types.includes('transfert_interne') ? 'mouvements internes affichés' : 'hors règlements carte et transferts internes',
  ].join(' · ');

  const hasFilters = f.q || f.cards.length || f.from || f.to || f.min || f.max || f.sens || f.categories.length || f.contributeur || f.types.join() !== DEFAULT_TYPES.join();
  const clear = () => {
    setQ('');
    setF((x) => ({ ...initialFilters(new URLSearchParams(), false), accounts: x.accounts }));
  };

  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const t = data?.totaux;

  return (
    <main className="main">
      <header className="page-head">
        <div className="page-head-text">
          <h1 className="page-title">Transactions</h1>
          <p className="page-sub">{subtitle}</p>
        </div>
        <div className="page-actions">
          <a className="bd-btn bd-btn-secondary" href={`/api/transactions/export?${query}`} download style={{ textDecoration: 'none' }}>
            Exporter en CSV
          </a>
        </div>
      </header>

      <section className="acct-picker" aria-label="Comptes affichés">
        <button type="button" className="acct-tab" aria-pressed={f.accounts.length === 0} onClick={() => set('accounts', [])}>
          <span className="acct-tab-name">Tous les comptes</span>
          <span className="acct-tab-sub">{accounts.length} compte{accounts.length > 1 ? 's' : ''}</span>
        </button>
        {accounts.map((a) => {
          const b = balances.get(a.id);
          const on = f.accounts.includes(a.id);
          return (
            <button key={a.id} type="button" className="acct-tab" aria-pressed={on} onClick={() => toggleAccount(a.id)} title={on ? 'Retirer de la sélection' : 'Ajouter à la sélection'}>
              <span className="acct-tab-name">
                <span className="acct-tab-check" aria-hidden="true">{on ? '✓' : ''}</span>
                {a.nom}
              </span>
              {b ? <Amount cents={b.solde} variant="balance" className="acct-tab-amount" /> : <span className="acct-tab-sub">—</span>}
            </button>
          );
        })}
      </section>

      <section className="filters" aria-label="Filtres">
        <label htmlFor="recherche" className="bd-sr">Rechercher</label>
        <input id="recherche" className="bd-input" type="search" placeholder="Rechercher un libellé, une note…" value={q} onChange={(e) => setQ(e.target.value)} />

        <ChipPopover label="Période" value={f.from || f.to ? periodLabel(f.from, f.to) : undefined} onRemove={f.from || f.to ? () => setF((x) => ({ ...x, from: '', to: '' })) : undefined}>
          <PeriodPicker from={f.from} to={f.to} onChange={(from, to) => setF((x) => ({ ...x, from, to }))} />
        </ChipPopover>
        <ChipPopover
          label="Type"
          value={f.types.join() === DEFAULT_TYPES.join() ? undefined : f.types.length === 4 ? 'Tous' : f.types.map((x) => TYPE_LABELS[x]).join(', ')}
          onRemove={f.types.join() !== DEFAULT_TYPES.join() ? () => set('types', DEFAULT_TYPES) : undefined}
        >
          <CheckList
            items={(Object.keys(TYPE_LABELS) as TypeKey[]).map((k) => ({ id: k, label: TYPE_LABELS[k] }))}
            value={f.types}
            onChange={(v) => set('types', v.length ? v : DEFAULT_TYPES)}
          />
        </ChipPopover>
        <ChipPopover label="Carte" value={nameOf(meta?.cards ?? [], f.cards, (c) => `… ${c.last4}`)} onRemove={f.cards.length ? () => set('cards', []) : undefined}>
          <CheckList items={(meta?.cards ?? []).map((c) => ({ id: c.id, label: `${c.nom} · … ${c.last4}${c.date_fin ? ' (expirée)' : ''}` }))} value={f.cards} onChange={(v) => set('cards', v)} />
        </ChipPopover>
        <ChipPopover label="Montant" value={f.min || f.max ? amountLabel(f.min, f.max) : undefined} onRemove={f.min || f.max ? () => setF((x) => ({ ...x, min: '', max: '' })) : undefined}>
          <div className="form-grid" style={{ gridTemplateColumns: '1fr 1fr' }}>
            <AmountInput label="Minimum" value={f.min} onChange={(v) => set('min', v)} />
            <AmountInput label="Maximum" value={f.max} onChange={(v) => set('max', v)} />
          </div>
          <span className="caption">Montants en valeur absolue, débit comme crédit.</span>
        </ChipPopover>
        <ChipPopover label="Sens" value={f.sens === 'debit' ? 'Débit' : f.sens === 'credit' ? 'Crédit' : undefined} onRemove={f.sens ? () => set('sens', '') : undefined}>
          <Segmented label="Sens" value={f.sens} onChange={(v) => set('sens', v)} options={[{ value: '', label: 'Tous' }, { value: 'debit', label: 'Débit' }, { value: 'credit', label: 'Crédit' }]} />
        </ChipPopover>
        <ChipPopover label="Catégorie" value={nameOf(meta?.categories ?? [], f.categories, (c) => c.nom)} onRemove={f.categories.length ? () => set('categories', []) : undefined}>
          <CategoryList meta={meta} value={f.categories} onChange={(v) => set('categories', v)} />
        </ChipPopover>
        <ChipPopover label="Contributeur" value={f.contributeur || undefined} onRemove={f.contributeur ? () => set('contributeur', '') : undefined}>
          <div className="check-list" role="radiogroup">
            {(meta?.contributeurs ?? []).map((c) => (
              <label key={c}>
                <input type="radio" name="contributeur" checked={f.contributeur === c} onChange={() => set('contributeur', c)} />
                {c}
              </label>
            ))}
            {meta?.contributeurs.length ? null : <span className="caption">Aucun contributeur : ajoutez une règle dans Configuration.</span>}
          </div>
        </ChipPopover>
        {hasFilters ? <Button variant="quiet" size="sm" onClick={clear}>Effacer les filtres</Button> : null}
      </section>

      <section className="stats" aria-label="Totaux de la sélection">
        <Stat label="Dépenses" cents={t?.depenses ?? 0} variant="transaction" hint="hors mouvements internes" />
        <Stat label="Revenus et contributions" cents={t?.revenus ?? 0} variant="transaction" hint="hors mouvements internes" />
        <Stat label="Solde de la sélection" cents={t?.somme ?? 0} hint="revenus − dépenses" />
        <Stat label="En-cours cartes" cents={enCours} hint="opérations carte non encore réglées" />
      </section>

      <Panel flush>
        {data && data.total === 0 ? (
          <div className="empty">
            <p>Aucune transaction pour ces filtres.</p>
            {hasFilters ? <Button onClick={clear}>Effacer les filtres</Button> : <a href="#/import">Importer des exports CSV</a>}
          </div>
        ) : (
          <>
            <TransactionTable
              rows={rows}
              selectedId={selected?.id}
              onRowClick={(r) => setSelected(data?.rows.find((x) => x.id === r.id) ?? null)}
              totals={t ? { count: t.nombre, average: t.moyenne, sum: t.somme } : null}
            />
            <div className="pager">
              <span>
                {data ? `${data.total.toLocaleString('fr-FR')} transactions · page ${data.page} sur ${pages}` : 'Chargement…'}
              </span>
              <div className="row">
                <Segmented
                  label="Trier par"
                  value={sort}
                  onChange={setSort}
                  options={[{ value: 'date', label: 'Date' }, { value: 'montant', label: 'Montant' }]}
                />
                <Button size="sm" variant="quiet" icon="sort" onClick={() => setDir(dir === 'desc' ? 'asc' : 'desc')}>
                  {sort === 'date' ? (dir === 'desc' ? 'Plus récent' : 'Plus ancien') : dir === 'asc' ? 'Débits d’abord' : 'Crédits d’abord'}
                </Button>
                <Button size="sm" icon="prev" aria-label="Page précédente" disabled={page <= 1} onClick={() => setPage(page - 1)} />
                <Button size="sm" icon="next" aria-label="Page suivante" disabled={page >= pages} onClick={() => setPage(page + 1)} />
              </div>
            </div>
          </>
        )}
      </Panel>

      {selected ? (
        <TransactionDrawer
          tx={selected}
          meta={meta}
          onClose={() => setSelected(null)}
          onSaved={() => {
            setSelected(null);
            reload();
          }}
        />
      ) : null}
    </main>
  );
}

function periodLabel(from: string, to: string) {
  if (from && to && from.slice(0, 7) === to.slice(0, 7) && from.endsWith('-01') && to === monthEnd(from)) {
    const m = formatMonth(from.slice(0, 7));
    return m[0].toUpperCase() + m.slice(1);
  }
  if (from && to) return `${formatDate(from)} → ${formatDate(to)}`;
  if (from) return `depuis le ${formatDate(from)}`;
  return `jusqu’au ${formatDate(to)}`;
}
function monthEnd(iso: string) {
  const [y, m] = iso.split('-').map(Number);
  const d = new Date(Date.UTC(y, m, 0));
  return d.toISOString().slice(0, 10);
}
function amountLabel(min: string, max: string) {
  const c = (s: string) => (parseCents(s) != null ? formatCents(Math.abs(parseCents(s)!)) : s);
  if (min && max) return `${c(min)} – ${c(max)}`;
  return min ? `≥ ${c(min)}` : `≤ ${c(max)}`;
}

// ---------------------------------------------------------------- Popovers de filtres

function ChipPopover({ label, value, onRemove, children }: { label: string; value?: string; onRemove?: () => void; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useDismiss(open, () => setOpen(false));
  return (
    <div className="pop-anchor" ref={ref}>
      <FilterChip label={label} value={value} active={!!value} onClick={() => setOpen(!open)} onRemove={onRemove} />
      {open ? (
        <div className="popover" role="dialog" aria-label={`Filtre ${label}`}>
          {children}
        </div>
      ) : null}
    </div>
  );
}

function CheckList<T extends string | number>({ items, value, onChange }: { items: { id: T; label: string; child?: boolean }[]; value: T[]; onChange: (v: T[]) => void }) {
  return (
    <div className="check-list">
      {items.map((it) => (
        <label key={String(it.id)} className={it.child ? 'child' : undefined}>
          <input
            type="checkbox"
            checked={value.includes(it.id)}
            onChange={(e) => onChange(e.target.checked ? [...value, it.id] : value.filter((v) => v !== it.id))}
          />
          {it.label}
        </label>
      ))}
      {items.length === 0 ? <span className="caption">Rien à filtrer pour l’instant.</span> : null}
    </div>
  );
}

function CategoryList({ meta, value, onChange }: { meta: Meta | null; value: number[]; onChange: (v: number[]) => void }) {
  const cats = meta?.categories ?? [];
  const items = cats
    .filter((c) => c.parent_id === null)
    .flatMap((p) => [{ id: p.id, label: p.nom }, ...cats.filter((c) => c.parent_id === p.id).map((c) => ({ id: c.id, label: c.nom, child: true }))]);
  return <CheckList items={items} value={value} onChange={onChange} />;
}

function PeriodPicker({ from, to, onChange }: { from: string; to: string; onChange: (from: string, to: string) => void }) {
  const year = todayIso().slice(0, 4);
  return (
    <>
      <div className="row">
        <Button size="sm" onClick={() => onChange(...monthRange(0))}>Ce mois</Button>
        <Button size="sm" onClick={() => onChange(...monthRange(-1))}>Mois dernier</Button>
        <Button size="sm" onClick={() => onChange(`${year}-01-01`, `${year}-12-31`)}>Cette année</Button>
      </div>
      <div className="form-grid" style={{ gridTemplateColumns: '1fr 1fr' }}>
        <div className="bd-field">
          <label className="bd-field-label" htmlFor="periode-du">Du</label>
          <input id="periode-du" className="bd-input" type="date" value={from} onChange={(e) => onChange(e.target.value, to)} />
        </div>
        <div className="bd-field">
          <label className="bd-field-label" htmlFor="periode-au">Au</label>
          <input id="periode-au" className="bd-input" type="date" value={to} onChange={(e) => onChange(from, e.target.value)} />
        </div>
      </div>
      <span className="caption">Les achats carte comptent à leur date d’achat.</span>
    </>
  );
}

function AmountInput({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const [v, setV] = useState(value);
  const bad = v !== '' && parseCents(v) == null;
  return (
    <div className={'bd-field' + (bad ? ' bd-field-error' : '')}>
      <label className="bd-field-label" htmlFor={'mt-' + label}>{label}</label>
      <input
        id={'mt-' + label}
        className="bd-input bd-input-amount"
        inputMode="decimal"
        placeholder="0,00"
        value={v}
        onChange={(e) => setV(e.target.value)}
        onBlur={() => !bad && onChange(v)}
        onKeyDown={(e) => e.key === 'Enter' && !bad && onChange(v)}
      />
    </div>
  );
}
