import { AccountIcon } from '../icons';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, PROPOSEES, qs, type Meta, type Tx } from '../api';
import { filtreMoi, type ScreenProps } from '../App';
import { Amount, Button, DEFAULT_TX_COLUMNS, FilterChip, Floating, Icon, Panel, Segmented, Stat, TransactionTable, TX_COLUMNS, type TransactionRow, type TxColumn, type TxSortKey } from '../ds';
import { formatCents, formatDate, formatMonth, parseCents, todayIso } from '../format';
import { useApi } from '../hooks';
import { TransactionDrawer } from './TransactionDrawer';
import { CategoryChecklist, CategoryPicker } from '../CategoryPicker';
import { foyerOf } from '../personnes';
import { useUrlState } from '../history';
import { useLectureSeule } from '../lecture';

type TypeKey = Tx['type'];
const TYPE_LABELS: Record<TypeKey, string> = {
  normal: 'Normal',
  transfert_interne: 'Transfert interne',
  reglement_carte: 'Règlement carte',
};
const DEFAULT_TYPES: TypeKey[] = ['normal'];
const SOURCE_LABELS: Record<string, string> = {
  marchand: 'Validée : carnet de marchands',
  manual: 'Validée : choisie à la main',
  compte: 'Validée : compte de passage',
  import: 'Proposée : banque',
  annuaire: 'Proposée : annuaire',
  mot: 'Proposée : mot du libellé',
};

interface Filters {
  q: string;
  accounts: number[];
  cards: number[];
  from: string;
  to: string;
  min: string;
  max: string;
  /** debit / credit : signe du montant ; depenses / revenus (liens depuis l'Analyse) : ce que l'Analyse compte. */
  sens: '' | 'debit' | 'credit' | 'depenses' | 'revenus';
  categories: number[];
  /** Catégories seules, sans leurs sous-catégories (lien depuis l'Analyse). */
  exact: boolean;
  types: TypeKey[];
  /** Personnes retenues : identifiants, « aucune » = opérations partagées. */
  personnes: string[];
  /** Origine de la catégorie (V2) : rule, import, manual. */
  sources: string[];
  /** Opérations sans catégorie, en plus des catégories cochées. */
  sansCategorie: boolean;
  /** Charges fixes (V3) : transactions rattachées. */
  charges: number[];
  /** Autre compte : identifiants, « aucun » = opérations avec l'extérieur (achats, salaires…). */
  autres: string[];
  /** Seulement les opérations marquées « à vérifier ». */
  verifier: boolean;
}

function monthRange(offset: number): [string, string] {
  const d = new Date();
  const start = new Date(d.getFullYear(), d.getMonth() + offset, 1);
  const end = new Date(d.getFullYear(), d.getMonth() + offset + 1, 0);
  const iso = (x: Date) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
  return [iso(start), iso(end)];
}

const ACCOUNTS_KEY = 'budgeto.transactions.comptes';
const COLUMNS_KEY = 'budgeto.transactions.colonnes';
const load = <T,>(key: string, fallback: T): T => {
  try {
    const v = localStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
};
const save = (key: string, value: unknown) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* stockage indisponible : le choix n'est simplement pas mémorisé */
  }
};
const savedAccounts = (): number[] => load<number[]>(ACCOUNTS_KEY, []);
/** Colonnes mémorisées ; les colonnes Personne et Autre compte, arrivées après coup, sont ajoutées une fois aux choix existants. */
const PERSON_COLUMN_KEY = 'budgeto.transactions.colonne-personne';
const OTHER_COLUMN_KEY = 'budgeto.transactions.colonne-autre';
function savedColumns(): TxColumn[] {
  let cols = load<TxColumn[]>(COLUMNS_KEY, DEFAULT_TX_COLUMNS);
  if (!load(PERSON_COLUMN_KEY, false) && !cols.includes('personne')) {
    save(PERSON_COLUMN_KEY, true);
    const i = cols.indexOf('compte');
    cols = i < 0 ? [...cols, 'personne'] : [...cols.slice(0, i), 'personne', ...cols.slice(i)];
  }
  if (!load(OTHER_COLUMN_KEY, false) && !cols.includes('autre')) {
    save(OTHER_COLUMN_KEY, true);
    const i = cols.indexOf('compte');
    cols = i < 0 ? [...cols.filter((c) => c !== 'montant'), 'autre', 'montant'] : [...cols.slice(0, i + 1), 'autre', ...cols.slice(i + 1)];
  }
  return cols;
}
// Sens de tri par défaut quand on clique une nouvelle colonne.
const FIRST_DIR: Record<TxSortKey, 'asc' | 'desc'> = { date: 'desc', montant: 'asc', libelle: 'asc', categorie: 'asc', compte: 'asc' };

function initialFilters(p: URLSearchParams, keepAccounts = true, moi: ReturnType<typeof filtreMoi> = null): Filters {
  const ids = (k: string) => (p.get(k) ? p.get(k)!.split(',').map(Number) : []);
  // Vue Moi : ses comptes (ou ses opérations, sans compte à elle) quand aucun lien n'impose de comptes ni de personnes.
  const defaut = p.get('accounts') || p.get('personnes') ? null : moi;
  return {
    q: p.get('q') ?? '',
    // Le choix de comptes est mémorisé ; un lien qui en impose un (depuis Comptes ou Anomalies) l'emporte.
    // « tous » : tous les comptes, choisi explicitement (retour dans l'historique).
    accounts: p.get('accounts') === 'tous' ? [] : p.get('accounts') ? ids('accounts') : defaut && 'accounts' in defaut ? defaut.accounts : keepAccounts ? savedAccounts() : [],
    cards: ids('cards'),
    from: p.get('from') ?? '',
    to: p.get('to') ?? '',
    min: p.get('min') ?? '',
    max: p.get('max') ?? '',
    sens: (p.get('sens') ?? '') as Filters['sens'],
    categories: ids('categories'),
    exact: p.get('exact') === '1',
    types: p.get('types') ? (p.get('types')!.split(',') as TypeKey[]) : DEFAULT_TYPES,
    // Le filtre de la vue Moi se retire comme les autres.
    personnes: p.get('personnes') ? p.get('personnes')!.split(',') : defaut && 'personnes' in defaut ? defaut.personnes.map(String) : [],
    // « aucune » dans les origines : ancien lien vers les opérations sans catégorie.
    sources: p.get('sources') ? p.get('sources')!.split(',').filter((x) => x !== 'aucune') : [],
    sansCategorie: p.get('sansCategorie') === '1' || !!p.get('sources')?.split(',').includes('aucune'),
    charges: ids('recurring'),
    autres: p.get('contreparties') ? p.get('contreparties')!.split(',') : [],
    verifier: p.get('verifier') === '1',
  };
}

export function Transactions({ meta, params, refreshMeta, moi }: ScreenProps) {
  const [f, setF] = useState<Filters>(() => initialFilters(params, true, filtreMoi(moi)));
  const [q, setQ] = useState(f.q);
  const [sort, setSort] = useState<TxSortKey>('date');
  const [columns, setColumns] = useState<TxColumn[]>(savedColumns);
  const [dir, setDir] = useState<'desc' | 'asc'>('desc');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Tx | null>(null);
  // Opérations cochées pour une catégorie en masse (gardées d'une page à l'autre, vidées quand les filtres changent).
  const [coches, setCoches] = useState<Set<number>>(new Set());
  // Consultation : pas de sélection pour catégoriser en masse.
  const lecture = useLectureSeule();
  const [masse, setMasse] = useState<{ busy: boolean; error: string | null; info: string | null }>({ busy: false, error: null, info: null });

  // Recherche : on attend la fin de la frappe.
  useEffect(() => {
    const t = setTimeout(() => setF((x) => (x.q === q ? x : { ...x, q })), 250);
    return () => clearTimeout(t);
  }, [q]);
  useEffect(() => setPage(1), [f, sort, dir]);
  useEffect(() => setCoches(new Set()), [f]);
  // Les filtres vont dans l'URL, une étape d'historique par changement : « Retour » annule le dernier.
  useUrlState(
    'transactions',
    {
      q: f.q,
      accounts: f.accounts.length ? f.accounts.join(',') : 'tous',
      cards: f.cards.join(','),
      from: f.from,
      to: f.to,
      min: f.min,
      max: f.max,
      sens: f.sens,
      categories: f.categories.join(','),
      exact: f.exact && f.categories.length ? '1' : '',
      types: f.types.join() !== DEFAULT_TYPES.join() ? f.types.join(',') : '',
      personnes: f.personnes.join(','),
      sources: f.sources.join(','),
      sansCategorie: f.sansCategorie ? '1' : '',
      recurring: f.charges.join(','),
      contreparties: f.autres.join(','),
      verifier: f.verifier ? '1' : '',
    },
    ['q'],
  );
  useEffect(() => save(ACCOUNTS_KEY, f.accounts), [f.accounts]);
  useEffect(() => save(COLUMNS_KEY, columns), [columns]);
  const onSort = (key: TxSortKey) => {
    if (key === sort) setDir(dir === 'asc' ? 'desc' : 'asc');
    else {
      setSort(key);
      setDir(FIRST_DIR[key]);
    }
  };
  // Un seul compte affiché : la colonne Compte n'apporte rien.
  const singleAccount = f.accounts.length === 1;
  // Moins de deux personnes dans le foyer : pas de colonne Personne.
  const foyer = foyerOf(meta);
  const shownColumns = columns.filter((c) => !(c === 'compte' && singleAccount) && !(c === 'personne' && foyer.length < 2));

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
    exact: f.exact && f.categories.length ? '1' : '',
    // Types par défaut : rien d'envoyé, le serveur garde les opérations comptées (dont un transfert qui sort du périmètre).
    // « À vérifier » et « Autre compte » montrent aussi les mouvements neutres (un virement vers le joint, par exemple).
    types: f.types.join() !== DEFAULT_TYPES.join() ? f.types : f.verifier || f.autres.length ? Object.keys(TYPE_LABELS) : [],
    personnes: f.personnes,
    verifier: f.verifier ? '1' : '',
    sources: f.sources,
    sansCategorie: f.sansCategorie ? '1' : '',
    recurring: f.charges,
    contreparties: f.autres,
    sort,
    dir,
    page,
    pageSize: 50,
  });
  const { data, reload } = useApi<{ rows: Tx[]; total: number; page: number; pageSize: number; totaux: { nombre: number; somme: number; moyenne: number; depenses: number; revenus: number } }>(
    `/api/transactions?${query}`,
  );
  // Catégorie en masse : la catégorie choisie (à la main), ou « auto » pour revenir au calcul (carnet, propositions).
  const categoriser = async (category_id: string) => {
    if (!coches.size || !category_id) return;
    setMasse({ busy: true, error: null, info: null });
    try {
      await api('/api/transactions/categorie', { body: { ids: [...coches], category_id: category_id === 'auto' ? 'auto' : Number(category_id) } });
      setMasse({ busy: false, error: null, info: `${coches.size} opération${coches.size > 1 ? 's' : ''} ${category_id === 'auto' ? 'rendue' + (coches.size > 1 ? 's' : '') + ' à la catégorie automatique' : 'catégorisée' + (coches.size > 1 ? 's' : '')}.` });
      setCoches(new Set());
      reload();
      refreshMeta();
    } catch (e) {
      setMasse({ busy: false, error: (e as Error).message, info: null });
    }
  };
  // Toutes les opérations du filtre, au-delà de la page affichée.
  const cocherTout = async () => {
    setMasse({ busy: true, error: null, info: null });
    try {
      const ids: number[] = [];
      const base = query.replace(/(^|&)(page|pageSize)=[^&]*/g, '');
      for (let p = 1; p <= 40; p++) {
        const r = await api<{ rows: { id: number }[]; total: number }>(`/api/transactions?${base}&page=${p}&pageSize=500`);
        ids.push(...r.rows.map((x) => x.id));
        if (ids.length >= r.total || !r.rows.length) break;
      }
      setCoches(new Set(ids));
      setMasse({ busy: false, error: null, info: null });
    } catch (e) {
      setMasse({ busy: false, error: (e as Error).message, info: null });
    }
  };
  const overview = useApi<{ groupes: { comptes: { id: number; nom: string; nature: string; solde: number; date: string | null; enCours: number }[] }[] }>('/api/overview');

  const set = <K extends keyof Filters>(k: K, v: Filters[K]) => setF((x) => ({ ...x, [k]: v }));
  // Comptes d'un autre membre qui ne partagent que leurs totaux : pas d'opérations à lister.
  const accounts = meta?.accounts.filter((a) => a.nature === 'imported' && a.actif && a.acces !== 1) ?? [];
  // Comptes proposés dans le filtre « Autre compte » : tous les comptes visibles, importés puis externes.
  const autresComptes = (meta?.accounts ?? []).filter((a) => a.actif).sort((a, b) => (a.nature === b.nature ? 0 : a.nature === 'imported' ? -1 : 1));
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
      ? { name: t.categorie_nom, parent: t.categorie_parent_nom, color: t.categorie_couleur || t.categorie_parent_couleur, proposed: t.nb_parts ? null : (PROPOSEES[t.category_source ?? ''] ?? null) }
      : null,
    account: t.compte_nom,
    // Le libellé de la carte (saisi dans Configuration) parle plus que ses derniers chiffres.
    card: t.carte_nom || (t.carte_last4 ? `Carte … ${t.carte_last4}` : null),
    cents: t.montant,
    parts: t.nb_parts || undefined,
    type: t.type,
    person: t.personne_nom,
    personIndex: foyer.findIndex((p) => p.id === t.personne_id),
    flagged: !!t.a_verifier,
    counted: !!t.comptee,
    other: t.contrepartie_nom ? { name: t.contrepartie_nom } : t.contrepartie_masquee ? { name: null, hidden: true } : null,
  }));

  const enCours = useMemo(() => {
    const all = overview.data?.groupes.flatMap((g) => g.comptes) ?? [];
    return all.filter((a) => f.accounts.length === 0 || f.accounts.includes(a.id)).reduce((s, a) => s + a.enCours, 0);
  }, [overview.data, f.accounts]);

  const hasFilters = f.q || f.cards.length || f.from || f.to || f.min || f.max || f.sens || f.categories.length || f.sansCategorie || f.personnes.length || f.sources.length || f.charges.length || f.autres.length || f.verifier || f.types.join() !== DEFAULT_TYPES.join();
  const clear = () => {
    setQ('');
    setF((x) => ({ ...initialFilters(new URLSearchParams(), false, filtreMoi(moi)), accounts: x.accounts }));
  };

  const catName = nameOf(meta?.categories ?? [], f.categories, (c) => c.nom);
  const categoryLabel =
    f.categories.length && f.sansCategorie
      ? `${f.categories.length === 1 ? catName : `${f.categories.length} catégories`} + sans catégorie`
      : f.categories.length
        ? `${catName}${f.exact ? ' (sans sous-catégorie)' : ''}`
        : f.sansCategorie
          ? 'Sans catégorie'
          : undefined;
  const advancedParts = [
    f.types.join() !== DEFAULT_TYPES.join() ? (f.types.length === Object.keys(TYPE_LABELS).length ? 'Tous types' : f.types.map((x) => TYPE_LABELS[x]).join(', ')) : null,
    f.sources.length ? f.sources.map((x) => SOURCE_LABELS[x] ?? x).join(', ') : null,
    f.charges.length ? (f.charges.length === 1 ? (meta?.charges.find((c) => c.id === f.charges[0])?.nom ?? '1 charge') : `${f.charges.length} charges`) : null,
  ].filter((x): x is string => !!x);
  const advancedCount = advancedParts.length;
  const advancedLabel = advancedCount === 0 ? undefined : advancedCount === 1 ? advancedParts[0] : `${advancedCount} filtres`;

  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const t = data?.totaux;

  // Flèches gauche / droite : page précédente / suivante, sauf pendant une saisie ou avec le volet ouvert.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || selected) return;
      const el = e.target as HTMLElement | null;
      if (el?.closest('input, textarea, select, [contenteditable="true"], [role="dialog"]')) return;
      const next = e.key === 'ArrowLeft' ? page - 1 : page + 1;
      if (next < 1 || next > pages) return;
      e.preventDefault();
      setPage(next);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [page, pages, selected]);

  const totauxSeuls = (meta?.accounts ?? []).filter((x) => x.acces === 1 && !x.passage).length;
  return (
    <main className="main">
      <header className="page-head">
        <div className="page-head-text">
          <h1 className="page-title">Transactions</h1>
          {totauxSeuls ? (
            <p className="page-sub">
              {totauxSeuls} compte{totauxSeuls > 1 ? 's' : ''} d’un autre membre ne partage{totauxSeuls > 1 ? 'nt' : ''} que ses totaux : leurs opérations ne sont pas listées.
            </p>
          ) : null}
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
                <AccountIcon id={a.id} group={a.groupe_360} size="sm" />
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

        {foyer.length > 1 ? (
          <ChipPopover
            label="Personne"
            value={f.personnes.length ? f.personnes.map((x) => (x === 'aucune' ? 'Partagées' : (foyer.find((p) => String(p.id) === x)?.nom ?? '?'))).join(', ') : undefined}
            onRemove={f.personnes.length ? () => set('personnes', []) : undefined}
          >
            <div className="check-list">
              {[...foyer.map((p) => ({ id: String(p.id), label: p.nom })), { id: 'aucune', label: 'Partagées (aucune personne)' }].map((it) => (
                <label key={it.id}>
                  <input
                    type="checkbox"
                    checked={f.personnes.includes(it.id)}
                    onChange={() => set('personnes', f.personnes.includes(it.id) ? f.personnes.filter((x) => x !== it.id) : [...f.personnes, it.id])}
                  />
                  {it.label}
                </label>
              ))}
            </div>
            <p className="caption">Opération carte : son porteur. Sinon : le titulaire du compte, ou du compte d’origine d’un virement.</p>
          </ChipPopover>
        ) : null}
        {meta?.marquees || f.verifier ? (
          <FilterChip
            label={f.verifier ? 'À vérifier' : `À vérifier (${meta?.marquees})`}
            active={f.verifier}
            onClick={() => set('verifier', !f.verifier)}
            onRemove={f.verifier ? () => set('verifier', false) : undefined}
          />
        ) : null}
        <ChipPopover label="Période" value={f.from || f.to ? periodLabel(f.from, f.to) : undefined} onRemove={f.from || f.to ? () => setF((x) => ({ ...x, from: '', to: '' })) : undefined}>
          <PeriodPicker from={f.from} to={f.to} onChange={(from, to) => setF((x) => ({ ...x, from, to }))} />
        </ChipPopover>
        <ChipPopover label="Carte" value={nameOf(meta?.cards ?? [], f.cards, (c) => c.nom)} onRemove={f.cards.length ? () => set('cards', []) : undefined}>
          <CheckList items={(meta?.cards ?? []).map((c) => ({ id: c.id, label: `${c.nom} · … ${c.last4}${c.date_fin ? ' (expirée)' : ''}` }))} value={f.cards} onChange={(v) => set('cards', v)} />
        </ChipPopover>
        <ChipPopover
          label="Autre compte"
          value={f.autres.length ? f.autres.map((x) => (x === 'aucun' ? 'Aucun' : (meta?.accounts.find((a) => String(a.id) === x)?.nom ?? '?'))).join(', ') : undefined}
          onRemove={f.autres.length ? () => set('autres', []) : undefined}
        >
          <div className="check-list">
            {[...autresComptes.map((a) => ({ id: String(a.id), label: a.nature === 'external' ? `${a.nom} (${a.passage ? 'compte de passage' : 'placement'})` : a.nom })), { id: 'aucun', label: 'Aucun (achats, salaires…)' }].map((it) => (
              <label key={it.id}>
                <input
                  type="checkbox"
                  checked={f.autres.includes(it.id)}
                  onChange={() => set('autres', f.autres.includes(it.id) ? f.autres.filter((x) => x !== it.id) : [...f.autres, it.id])}
                />
                {it.label}
              </label>
            ))}
          </div>
          <p className="caption">L’autre côté d’un virement, ou le compte externe reconnu dans le libellé. Les virements internes sont alors aussi listés.</p>
        </ChipPopover>
        <ChipPopover label="Montant" value={f.min || f.max ? amountLabel(f.min, f.max) : undefined} onRemove={f.min || f.max ? () => setF((x) => ({ ...x, min: '', max: '' })) : undefined}>
          <div className="form-grid" style={{ gridTemplateColumns: '1fr 1fr' }}>
            <AmountInput label="Minimum" value={f.min} onChange={(v) => set('min', v)} />
            <AmountInput label="Maximum" value={f.max} onChange={(v) => set('max', v)} />
          </div>
          <span className="caption">Montants en valeur absolue, débit comme crédit.</span>
        </ChipPopover>
        <ChipPopover
          label="Catégorie"
          value={categoryLabel}
          onRemove={f.categories.length || f.sansCategorie ? () => setF((x) => ({ ...x, categories: [], exact: false, sansCategorie: false })) : undefined}
        >
          <div className="check-list">
            <label>
              <input type="checkbox" checked={f.sansCategorie} onChange={() => set('sansCategorie', !f.sansCategorie)} />
              Sans catégorie
            </label>
          </div>
          <CategoryChecklist meta={meta} value={f.categories} onChange={(v) => setF((x) => ({ ...x, categories: v, exact: false }))} />
        </ChipPopover>
        <ChipPopover label="Avancé" value={advancedLabel} onRemove={advancedCount ? () => setF((x) => ({ ...x, types: DEFAULT_TYPES, sources: [], charges: [] })) : undefined}>
          <div className="pop-section">
            <span className="pop-section-title">Type</span>
            <CheckList
              items={(Object.keys(TYPE_LABELS) as TypeKey[]).map((k) => ({ id: k, label: TYPE_LABELS[k] }))}
              value={f.types}
              onChange={(v) => set('types', v.length ? v : DEFAULT_TYPES)}
            />
          </div>
          <div className="pop-section">
            <span className="pop-section-title">Catégorisation</span>
            <CheckList items={Object.entries(SOURCE_LABELS).map(([k, label]) => ({ id: k, label }))} value={f.sources} onChange={(v) => set('sources', v)} />
          </div>
          {meta?.charges.length || f.charges.length ? (
            <div className="pop-section">
              <span className="pop-section-title">Charge ou revenu fixe</span>
              <CheckList items={(meta?.charges ?? []).map((c) => ({ id: c.id, label: c.actif ? c.nom : `${c.nom} (arrêtée)` }))} value={f.charges} onChange={(v) => set('charges', v)} />
            </div>
          ) : null}
        </ChipPopover>
        <Segmented
          label="Sens"
          value={f.sens}
          onChange={(v) => set('sens', v)}
          options={[
            // Venu de l'Analyse : les dépenses ou revenus qu'elle compte (un avoir carte réduit les dépenses).
            ...(f.sens === 'depenses' ? [{ value: 'depenses' as const, label: 'Dépenses comptées' }] : []),
            ...(f.sens === 'revenus' ? [{ value: 'revenus' as const, label: 'Revenus comptés' }] : []),
            { value: 'debit', label: 'Débit' },
            { value: 'credit', label: 'Crédit' },
            { value: '', label: 'Tous' },
          ]}
        />
        {hasFilters ? <Button variant="quiet" size="sm" onClick={clear}>Effacer les filtres</Button> : null}
      </section>

      <section className="stats" aria-label="Totaux de la sélection">
        <Stat icon="spend" label="Dépenses" cents={t?.depenses ?? 0} variant="transaction" hint="avoirs carte déduits" />
        <Stat icon="receive" label="Revenus" cents={t?.revenus ?? 0} variant="transaction" hint="hors mouvements internes" />
        <Stat icon="scale" label="Solde de la sélection" cents={t?.somme ?? 0} hint="revenus − dépenses" />
        <Stat icon="card" label="En-cours cartes" cents={enCours} hint="opérations carte non encore réglées" />
      </section>

      <Panel flush>
        {data && data.total === 0 ? (
          <div className="empty">
            <p>Aucune transaction pour ces filtres.</p>
            {hasFilters ? <Button onClick={clear}>Effacer les filtres</Button> : <a href="#/import">Importer des exports CSV</a>}
          </div>
        ) : (
          <>
            <div className="pager pager-sticky">
              <span>
                {data ? `${data.total.toLocaleString('fr-FR')} transactions · page ${data.page} sur ${pages}` : 'Chargement…'}
              </span>
              <div className="row">
                <ChipPopover label="Colonnes">
                  <div className="check-list">
                    {TX_COLUMNS.map((c) => (
                      <label key={c.key}>
                        <input
                          type="checkbox"
                          disabled={c.required}
                          checked={c.required || columns.includes(c.key)}
                          onChange={(e) => setColumns(e.target.checked ? [...columns, c.key] : columns.filter((x) => x !== c.key))}
                        />
                        {c.label}
                        {c.key === 'compte' && singleAccount && columns.includes('compte') ? <span className="caption">masquée : un seul compte</span> : null}
                      </label>
                    ))}
                  </div>
                  <span className="caption">Cliquez un en-tête de colonne pour trier.</span>
                  <Button size="sm" variant="quiet" onClick={() => setColumns(DEFAULT_TX_COLUMNS)}>Colonnes par défaut</Button>
                </ChipPopover>
                <a className="bd-btn bd-btn-quiet bd-btn-sm" href={`/api/transactions/export?${query}`} download title="Exporter la sélection en CSV" style={{ textDecoration: 'none' }}>
                  <Icon name="download" />
                  CSV
                </a>
                <Button size="sm" icon="prev" aria-label="Page précédente" title="Page précédente (←)" disabled={page <= 1} onClick={() => setPage(page - 1)} />
                <Button size="sm" icon="next" aria-label="Page suivante" title="Page suivante (→)" disabled={page >= pages} onClick={() => setPage(page + 1)} />
              </div>
            </div>
            {coches.size ? (
              <div className="tx-masse" role="toolbar" aria-label="Opérations cochées">
                <span>
                  <strong>{coches.size}</strong> opération{coches.size > 1 ? 's' : ''} cochée{coches.size > 1 ? 's' : ''}
                </span>
                {data && coches.size < data.total ? (
                  <Button size="sm" variant="quiet" disabled={masse.busy} onClick={cocherTout}>
                    Cocher les {data.total.toLocaleString('fr-FR')} du filtre
                  </Button>
                ) : null}
                <span className="tx-masse-pick">
                  <CategoryPicker meta={meta} aria-label="Catégoriser les opérations cochées" emptyLabel={null} placeholder="Catégoriser…" value="" onChange={categoriser} />
                </span>
                <Button size="sm" variant="quiet" disabled={masse.busy} onClick={() => categoriser('auto')} title="Retirer le choix fait à la main : le carnet de marchands et les propositions reprennent la main">
                  Catégorie automatique
                </Button>
                <Button size="sm" variant="quiet" icon="x" onClick={() => setCoches(new Set())}>
                  Décocher
                </Button>
                {masse.error ? <span className="error-text caption">{masse.error}</span> : null}
              </div>
            ) : masse.info ? (
              <p className="tx-masse-info caption" role="status">{masse.info}</p>
            ) : null}
            <TransactionTable
              rows={rows}
              checked={coches}
              onCheck={lecture ? undefined : (id) =>
                setCoches((c) => {
                  const n = new Set(c);
                  if (n.has(id)) n.delete(id);
                  else n.add(id);
                  return n;
                })
              }
              onCheckAll={lecture ? undefined : (ids, on) =>
                setCoches((c) => {
                  const n = new Set(c);
                  for (const id of ids) on ? n.add(id) : n.delete(id);
                  return n;
                })
              }
              selectedId={selected?.id}
              onRowClick={(r) => setSelected(data?.rows.find((x) => x.id === r.id) ?? null)}
              columns={shownColumns}
              sort={{ key: sort, dir }}
              onSort={onSort}
            />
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
            refreshMeta();
          }}
          onChanged={() => {
            reload();
            refreshMeta();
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

function ChipPopover({ label, value, onRemove, up, children }: { label: string; value?: string; onRemove?: () => void; up?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  return (
    <div className="pop-anchor" ref={ref}>
      <FilterChip label={label} value={value} active={!!value} onClick={() => setOpen(!open)} onRemove={onRemove} />
      <Floating anchor={ref} open={open} onClose={() => setOpen(false)} placement={up ? 'top' : 'bottom'} align={up ? 'end' : 'start'} className="popover" role="dialog" aria-label={up ? label : `Filtre ${label}`}>
        {children}
      </Floating>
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
