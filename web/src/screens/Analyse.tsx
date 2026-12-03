import { useMemo, useState } from 'react';
import { qs, type Meta } from '../api';
import type { ScreenProps } from '../App';
import { navigate } from '../App';
import { CategoryChecklist } from '../CategoryPicker';
import { ColumnChart, formatMonthLong, Legend, RankBars, useSeriesFocus, type Serie } from '../charts';
import { Alert, Amount, Button, FilterChip, Panel, Segmented, Stat } from '../ds';
import { formatCents, formatDate, formatMonth } from '../format';
import { useApi, useDismiss } from '../hooks';

export interface CategorySerie {
  id: number | null;
  nom: string;
  parent: string | null;
  couleur: string | null;
  total: number;
  mois: number[];
}
interface Stats {
  du: string;
  au: string;
  pas: 'jour' | 'mois';
  /** Clés des périodes : AAAA-MM par mois, AAAA-MM-JJ par jour. */
  mois: string[];
  totaux: { mois: string; depenses: number; revenus: number; epargne: number }[];
  total: { depenses: number; revenus: number; epargne: number };
  depenses: CategorySerie[];
  revenus: CategorySerie[];
  contributions: { contributeur: string; total: number; mois: number[] }[];
}

type Vue = 'depenses' | 'revenus';
const VUES: { value: Vue; label: string }[] = [
  { value: 'depenses', label: 'Dépenses' },
  { value: 'revenus', label: 'Revenus et contributions' },
];

type Periode = '6m' | '12m' | 'annee' | 'annee-1' | 'perso';
const PERIODES: { value: Periode; label: string }[] = [
  { value: '6m', label: '6 mois' },
  { value: '12m', label: '12 mois' },
  { value: 'annee', label: 'Cette année' },
  { value: 'annee-1', label: 'Année dernière' },
  { value: 'perso', label: 'Personnalisée' },
];

export function ym(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}
const lastDay = (m: string) => {
  const [y, mm] = m.split('-').map(Number);
  return `${m}-${String(new Date(y, mm, 0).getDate()).padStart(2, '0')}`;
};
/** Bornes (AAAA-MM-JJ) d'une période prédéfinie. */
function range(p: Exclude<Periode, 'perso'>): [string, string] {
  const now = new Date();
  const y = now.getFullYear();
  if (p === 'annee') return [`${y}-01-01`, lastDay(ym(now))];
  if (p === 'annee-1') return [`${y - 1}-01-01`, `${y - 1}-12-31`];
  const n = p === '6m' ? 6 : 12;
  return [`${ym(new Date(y, now.getMonth() - n + 1, 1))}-01`, lastDay(ym(now))];
}
function periodLabel(from: string, to: string) {
  if (from === to) return formatMonthLong(from);
  if (from.slice(8) === '01' && to === lastDay(to.slice(0, 7)))
    return from.slice(0, 7) === to.slice(0, 7) ? formatMonth(from.slice(0, 7)) : `De ${formatMonth(from.slice(0, 7))} à ${formatMonth(to.slice(0, 7))}`;
  return `Du ${formatDate(from)} au ${formatDate(to)}`;
}

const PALETTE = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)', 'var(--chart-5)', 'var(--chart-6)', 'var(--chart-7)'];
const TOP = 5;

/**
 * Couleur de chaque catégorie affichée : sa propre couleur (la couleur suit la catégorie, pas son rang),
 * sauf si une catégorie déjà affichée la porte ; on prend alors la première couleur libre.
 */
function colorize<T extends { id: number | null; couleur: string | null }>(items: T[]): Map<number | null, string> {
  const used = new Set<string>();
  const out = new Map<number | null, string>();
  for (const it of items) {
    let c = it.couleur && !used.has(it.couleur) ? it.couleur : PALETTE.find((p) => !used.has(p)) ?? 'var(--chart-8)';
    if (it.id === null) c = 'var(--chart-8)';
    used.add(c);
    out.set(it.id, c);
  }
  return out;
}

/** Les 5 premières catégories en séries, le reste (et « Sans catégorie ») dans « Autres » (chart-8). */
function topSeries(list: CategorySerie[], keys: string[], label: (c: CategorySerie) => string): Serie[] {
  const named = list.filter((c) => c.total > 0 && c.id !== null);
  const top = named.slice(0, TOP);
  const rest = list.filter((c) => !top.includes(c));
  const colors = colorize(top);
  const series: Serie[] = top.map((c) => ({ key: String(c.id), label: label(c), color: colors.get(c.id)!, values: c.mois.map((v) => Math.max(0, v)) }));
  if (rest.some((c) => c.total > 0))
    series.push({
      key: 'autres',
      label: rest.some((c) => c.id === null) ? 'Autres et sans catégorie' : 'Autres',
      color: 'var(--chart-8)',
      values: keys.map((_, i) => rest.reduce((s, c) => s + Math.max(0, c.mois[i]), 0)),
    });
  return series;
}

/** Montant sans signe ni couleur : une dépense n'est ni un débit à afficher en rouge ni un crédit. */
function Plain({ cents }: { cents: number }) {
  return <span className="bd-amount bd-amount-lg">{formatCents(cents)}</span>;
}

/** Ce qui définit la vue affichée ; chaque zoom empile l'état précédent pour pouvoir revenir. */
interface View {
  periode: Periode;
  from: string;
  to: string;
  categories: number[];
}

function CategoryFilter({ meta, value, onChange }: { meta: Meta | null; value: number[]; onChange: (v: number[]) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useDismiss(open, () => setOpen(false));
  const names = value.map((id) => meta?.categories.find((c) => c.id === id)?.nom).filter(Boolean) as string[];
  const label = names.length === 0 ? undefined : names.length === 1 ? names[0] : `${names.length} catégories`;
  return (
    <div className="pop-anchor" ref={ref}>
      <FilterChip label="Catégories" value={label} active={!!label} onClick={() => setOpen(!open)} onRemove={label ? () => onChange([]) : undefined} />
      {open ? (
        <div className="popover popover-right" role="dialog" aria-label="Filtre Catégories">
          <CategoryChecklist meta={meta} value={value} onChange={onChange} />
          <p className="caption">Une catégorie comprend ses sous-catégories.</p>
        </div>
      ) : null}
    </div>
  );
}

export function Analyse({ meta }: ScreenProps) {
  const [vue, setVue] = useState<Vue>('depenses');
  const [account, setAccount] = useState('');
  const [view, setView] = useState<View>(() => {
    const [from, to] = range('12m');
    return { periode: '12m', from, to, categories: [] };
  });
  const [history, setHistory] = useState<View[]>([]);
  const [showTable, setShowTable] = useState(false);
  const { from, to, categories } = view;
  const { data, error, loading } = useApi<Stats>(`/api/stats?${qs({ from, to, accounts: account, categories: categories.join(',') })}`);

  /** Change de vue ; un zoom garde la précédente dans l'historique. */
  const go = (next: Partial<View>, zoom = false) => {
    if (zoom) setHistory((h) => [...h.slice(-19), view]);
    setView((v) => ({ ...v, ...next }));
  };
  const back = () => {
    const prev = history[history.length - 1];
    if (!prev) return;
    setHistory(history.slice(0, -1));
    setView(prev);
  };
  const setPeriode = (p: Periode) => {
    if (p === 'perso') return go({ periode: 'perso' });
    const [f, t] = range(p);
    go({ periode: p, from: f, to: t });
  };

  const accounts = meta?.accounts.filter((a) => a.nature === 'imported' && a.actif) ?? [];
  const keys = data?.mois ?? [];
  const parJour = data?.pas === 'jour';
  const nbMonths = Math.max(parJour ? 1 : keys.length, 1);
  const hasChildren = (id: number | null) => id != null && !!meta?.categories.some((c) => c.parent_id === id);

  const txParams = (extra: Record<string, string> = {}, sens: Vue | null = vue) => ({
    ...(account ? { accounts: account } : {}),
    from,
    to,
    ...(categories.length ? { categories: categories.join(',') } : {}),
    ...(sens ? { sens: sens === 'depenses' ? 'debit' : 'credit' } : {}),
    ...extra,
  });
  const showTransactions = (extra?: Record<string, string>) => navigate('transactions', txParams(extra));

  /** Clic sur une colonne : un mois zoome sur ses jours ; un jour ouvre ses transactions (on ne peut pas zoomer plus). */
  const selectPeriod = (i: number) => {
    const k = keys[i];
    if (!k) return;
    if (k.length === 7) go({ periode: 'perso', from: `${k}-01`, to: lastDay(k) }, true);
    else showTransactions({ from: k, to: k });
  };
  /** Clic sur une catégorie : on la garde seule dans le filtre (et on voit ses sous-catégories). */
  const canZoomCategory = (id: number | null) => id != null && !(categories.length === 1 && categories[0] === id) && (!categories.length || hasChildren(id) || categories.length > 1);
  const zoomCategory = (id: number) => go({ categories: [id] }, true);

  const list = vue === 'depenses' ? (data?.depenses ?? []) : (data?.revenus ?? []);
  // Avec plusieurs catégories de niveau 1 en filtre, le nom de la parente lève l'ambiguïté.
  const multiParents = new Set(list.map((c) => c.parent).filter(Boolean)).size > 1;
  const catLabel = (c: CategorySerie) => (multiParents && c.parent ? `${c.parent} › ${c.nom}` : c.nom);
  const series = useMemo(() => (data ? topSeries(list, keys, catLabel) : []), [data, vue, multiParents]); // eslint-disable-line react-hooks/exhaustive-deps
  const ranked = list.filter((c) => c.total > 0);
  const totalRanked = ranked.reduce((s, c) => s + c.total, 0);

  const contributions: Serie[] = useMemo(() => {
    if (!data) return [];
    return data.contributions.slice(0, 6).map((c, i) => ({ key: c.contributeur, label: c.contributeur, color: PALETTE[i], values: c.mois }));
  }, [data]);
  const fluxSeries = useMemo(() => flux(data), [data]);

  // Survol, isolement et multi-sélection des séries de chaque graphique (légende et marques partagent l'état).
  const catFocus = useSeriesFocus(series);
  const fluxFocus = useSeriesFocus(fluxSeries);
  const contribFocus = useSeriesFocus(contributions);
  const changeVue = (v: Vue) => {
    catFocus.reset();
    setVue(v);
  };
  /** Clé de la série du graphique où tombe une catégorie du classement (hors des 5 premières : « Autres »). */
  const serieKeyOf = (id: number | null) => (series.some((s) => s.key === String(id)) ? String(id) : 'autres');

  const solde = (data?.total.revenus ?? 0) - (data?.total.depenses ?? 0);
  const unit = parJour ? 'jour' : 'mois';
  const catNames = categories.map((id) => meta?.categories.find((c) => c.id === id)?.nom).filter(Boolean);
  const totalVue = vue === 'depenses' ? (data?.total.depenses ?? 0) : (data?.total.revenus ?? 0);

  const rankItems = ranked.map((c) => {
    const zoomable = canZoomCategory(c.id);
    const catId = c.id;
    return {
      key: String(c.id),
      label: catLabel(c),
      dot: c.couleur,
      value: c.total,
      hint: parJour ? undefined : `${formatCents(Math.round(c.total / nbMonths))} / mois`,
      onClick: zoomable ? () => zoomCategory(catId!) : undefined,
      onHover: (on: boolean) => catFocus.setHighlight(on ? serieKeyOf(catId) : null),
      action: (
        <Button
          size="sm"
          variant="quiet"
          icon="list"
          aria-label={`Voir les transactions ${c.nom}`}
          title="Voir les transactions"
          onClick={() =>
            catId != null
              ? showTransactions({ categories: String(catId) })
              : navigate('transactions', { ...txParams(), categories: '', sources: 'aucune' })
          }
        />
      ),
    };
  });

  return (
    <main className="main">
      <header className="page-head">
        <div className="page-head-text">
          <h1 className="page-title">Analyse</h1>
          <p className="page-sub">
            {periodLabel(from, to)}
            {catNames.length ? ` · ${catNames.join(', ')}` : ''} · hors règlements carte et transferts internes · avoirs carte déduits
          </p>
        </div>
        <div className="page-actions">
          <Button icon="list" onClick={() => showTransactions()}>
            Voir les transactions
          </Button>
        </div>
      </header>

      <div className="analyse-filters">
        <Segmented label="Période" options={PERIODES} value={view.periode} onChange={setPeriode} />
        {view.periode === 'perso' ? (
          <span className="row analyse-dates">
            <input className="bd-input" type="date" aria-label="Du" value={from} max={to} onChange={(e) => e.target.value && go({ from: e.target.value })} />
            <span className="muted">au</span>
            <input className="bd-input" type="date" aria-label="Au" value={to} min={from} onChange={(e) => e.target.value && go({ to: e.target.value })} />
          </span>
        ) : null}
        <select className="bd-input select-inline" aria-label="Compte" value={account} onChange={(e) => setAccount(e.target.value)}>
          <option value="">Tous les comptes</option>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.nom}
            </option>
          ))}
        </select>
        <CategoryFilter meta={meta} value={categories} onChange={(v) => go({ categories: v })} />
        {history.length ? (
          <Button size="sm" variant="quiet" icon="undo" onClick={back}>
            Revenir
          </Button>
        ) : null}
      </div>

      {error ? <Alert tone="danger" title="Statistiques indisponibles">{error}</Alert> : null}

      <div className={loading && data ? 'stack-lg refetching' : 'stack-lg'}>
        <div className="stats">
          <Stat label="Dépenses" value={<Plain cents={data?.total.depenses ?? 0} />} hint={parJour ? 'sur la période' : `${formatCents(Math.round((data?.total.depenses ?? 0) / nbMonths))} par mois en moyenne`} />
          <Stat label="Revenus" value={<Amount cents={data?.total.revenus ?? 0} size="lg" />} hint={parJour ? 'sur la période' : `${formatCents(Math.round((data?.total.revenus ?? 0) / nbMonths))} par mois en moyenne`} />
          <Stat label="Solde de la période" cents={solde} hint="Revenus moins dépenses" />
          {categories.length ? null : <Stat label="Épargne" value={<Plain cents={data?.total.epargne ?? 0} />} hint="Versé vers livrets et placements, net des retraits" />}
        </div>

        <div className="analyse-tabs">
          <Segmented label="Analyse" options={VUES} value={vue} onChange={changeVue} />
        </div>

        <Panel
          title={`${vue === 'depenses' ? 'Dépenses' : 'Revenus'} par ${unit}`}
          subtitle={`Survolez une catégorie pour la suivre, cliquez pour n’afficher qu’elle (Ctrl+clic ou son carré pour en ajouter). Un clic hors des barres ${parJour ? 'ouvre les transactions du jour' : 'zoome sur les jours du mois'}.`}
          actions={<Legend series={series} focus={catFocus} />}
        >
          {series.length ? (
            <ColumnChart
              ariaLabel={`${vue === 'depenses' ? 'Dépenses' : 'Revenus'} par ${unit} et par catégorie`}
              categories={keys}
              series={series}
              stacked
              height={280}
              onSelect={selectPeriod}
              focus={catFocus}
            />
          ) : (
            <div className="empty">
              <p>{vue === 'depenses' ? 'Aucune dépense' : 'Aucun revenu'} sur cette période.</p>
            </div>
          )}
        </Panel>

        <div className="cols-2">
          <Panel
            title={`${vue === 'depenses' ? 'Dépenses' : 'Revenus'} par catégorie`}
            subtitle={`${formatCents(totalVue)} sur la période. Un clic zoome sur la catégorie ; l’icône ouvre ses transactions.`}
          >
            {ranked.length ? (
              <RankBars total={totalRanked} items={rankItems} />
            ) : (
              <div className="empty">
                <p>Rien sur cette période.</p>
              </div>
            )}
          </Panel>

          {vue === 'depenses' ? (
            <Panel title="Dépenses et revenus" subtitle={`Par ${unit}, pour comparer.`} actions={<Legend series={fluxSeries} focus={fluxFocus} />}>
              <ColumnChart ariaLabel={`Dépenses et revenus par ${unit}`} categories={keys} series={fluxSeries} height={240} onSelect={selectPeriod} focus={fluxFocus} />
            </Panel>
          ) : (
            <Panel title="Contributions au compte joint" subtitle={`Par contributeur et par ${unit}.`}>
              {contributions.length ? (
                <div className="stack">
                  <Legend series={contributions} focus={contribFocus} />
                  <ColumnChart ariaLabel={`Contributions par ${unit} et par contributeur`} categories={keys} series={contributions} height={220} onSelect={selectPeriod} focus={contribFocus} />
                  <p className="caption">{data!.contributions.map((c) => `${c.contributeur} : ${formatCents(c.total)}`).join(' · ')}</p>
                  <div className="row">
                    <Button size="sm" variant="quiet" icon="list" onClick={() => navigate('transactions', txParams({ types: 'contribution' }, null))}>
                      Voir les contributions
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="empty">
                  <p>Aucune contribution sur cette période.</p>
                </div>
              )}
            </Panel>
          )}
        </div>

        <Panel
          title={`Détail par ${unit}`}
          flush
          actions={
            <Button size="sm" onClick={() => setShowTable(!showTable)}>
              {showTable ? 'Masquer le tableau' : 'Afficher le tableau'}
            </Button>
          }
        >
          {showTable && data ? (
            <div className="bd-table-wrap">
              <table className="bd-table simple-table">
                <thead>
                  <tr>
                    <th>{parJour ? 'Jour' : 'Mois'}</th>
                    <th className="bd-num">Dépenses</th>
                    <th className="bd-num">Revenus</th>
                    <th className="bd-num">Solde</th>
                    {series.map((s) => (
                      <th key={s.key} className="bd-num">
                        {s.label}
                      </th>
                    ))}
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {data.totaux.map((t, i) => (
                    <tr key={t.mois}>
                      <td>{parJour ? formatDate(t.mois) : formatMonth(t.mois)}</td>
                      <td className="bd-num">{formatCents(t.depenses)}</td>
                      <td className="bd-num">{formatCents(t.revenus)}</td>
                      <td className="bd-num">
                        <Amount cents={t.revenus - t.depenses} variant="balance" />
                      </td>
                      {series.map((s) => (
                        <td key={s.key} className="bd-num">
                          {formatCents(s.values[i])}
                        </td>
                      ))}
                      <td className="bd-num">
                        <Button
                          size="sm"
                          variant="quiet"
                          icon="list"
                          aria-label="Voir les transactions"
                          title="Voir les transactions"
                          onClick={() => showTransactions(parJour ? { from: t.mois, to: t.mois } : { from: `${t.mois}-01`, to: lastDay(t.mois) })}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </Panel>
      </div>
    </main>
  );
}

function flux(data: Stats | null): Serie[] {
  return data
    ? [
        { key: 'depenses', label: 'Dépenses', color: 'var(--chart-1)', values: data.totaux.map((t) => t.depenses) },
        { key: 'revenus', label: 'Revenus', color: 'var(--credit)', values: data.totaux.map((t) => t.revenus) },
      ]
    : [];
}
