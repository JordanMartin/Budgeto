import { useMemo, useState } from 'react';
import { qs } from '../api';
import type { ScreenProps } from '../App';
import { navigate } from '../App';
import { ColumnChart, Legend, RankBars, type Serie } from '../charts';
import { Alert, Amount, Button, Panel, Segmented, Stat } from '../ds';
import { formatCents, formatMonth } from '../format';
import { useApi } from '../hooks';

export interface CategorySerie {
  id: number | null;
  nom: string;
  couleur: string | null;
  total: number;
  mois: number[];
}
interface Stats {
  mois: string[];
  totaux: { mois: string; depenses: number; revenus: number; epargne: number }[];
  total: { depenses: number; revenus: number; epargne: number };
  depenses: CategorySerie[];
  revenus: CategorySerie[];
  contributions: { contributeur: string; total: number; mois: number[] }[];
}

type Periode = '6m' | '12m' | 'annee' | 'annee-1';
const PERIODES: { value: Periode; label: string }[] = [
  { value: '6m', label: '6 mois' },
  { value: '12m', label: '12 mois' },
  { value: 'annee', label: 'Cette année' },
  { value: 'annee-1', label: 'Année dernière' },
];

export function ym(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}
function range(p: Periode): [string, string] {
  const now = new Date();
  const y = now.getFullYear();
  if (p === 'annee') return [`${y}-01`, ym(now)];
  if (p === 'annee-1') return [`${y - 1}-01`, `${y - 1}-12`];
  const n = p === '6m' ? 6 : 12;
  return [ym(new Date(y, now.getMonth() - n + 1, 1)), ym(now)];
}
const lastDay = (m: string) => {
  const [y, mm] = m.split('-').map(Number);
  return `${m}-${String(new Date(y, mm, 0).getDate()).padStart(2, '0')}`;
};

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

/** Montant sans signe ni couleur : une dépense n'est ni un débit à afficher en rouge ni un crédit. */
function Plain({ cents }: { cents: number }) {
  return <span className="bd-amount bd-amount-lg">{formatCents(cents)}</span>;
}

export function Analyse({ meta }: ScreenProps) {
  const [periode, setPeriode] = useState<Periode>('12m');
  const [account, setAccount] = useState('');
  const [parent, setParent] = useState<{ id: number; nom: string } | null>(null);
  const [showTable, setShowTable] = useState(false);
  const [from, to] = range(periode);
  const { data, error, loading } = useApi<Stats>(`/api/stats?${qs({ from, to, accounts: account, parent: parent?.id })}`);

  const accounts = meta?.accounts.filter((a) => a.nature === 'imported' && a.actif) ?? [];
  const months = data?.mois ?? [];
  const nbMonths = Math.max(months.length, 1);

  const goTransactions = (params: Record<string, string>) =>
    navigate('transactions', { ...(account ? { accounts: account } : {}), from: `${from}-01`, to: lastDay(to), ...params });

  const flux: Serie[] = data
    ? [
        { key: 'depenses', label: 'Dépenses', color: 'var(--chart-1)', values: data.totaux.map((t) => t.depenses) },
        { key: 'revenus', label: 'Revenus', color: 'var(--credit)', values: data.totaux.map((t) => t.revenus) },
      ]
    : [];

  // Évolution des principales catégories : les 5 premières, le reste (et « Sans catégorie ») dans « Autres » (chart-8).
  const evolution = useMemo<Serie[]>(() => {
    if (!data) return [];
    const named = data.depenses.filter((c) => c.total > 0 && c.id !== null);
    const top = named.slice(0, TOP);
    const rest = data.depenses.filter((c) => !top.includes(c));
    // Couleur propre de chaque catégorie (celle de ses étiquettes), sauf collision entre les 5 affichées.
    const colors = colorize(top);
    const series: Serie[] = top.map((c) => ({ key: String(c.id), label: c.nom, color: colors.get(c.id)!, values: c.mois.map((v) => Math.max(0, v)) }));
    if (rest.some((c) => c.total > 0))
      series.push({
        key: 'autres',
        label: rest.some((c) => c.id === null) ? 'Autres et sans catégorie' : 'Autres',
        color: 'var(--chart-8)',
        values: months.map((_, i) => rest.reduce((s, c) => s + Math.max(0, c.mois[i]), 0)),
      });
    return series;
  }, [data, months]);

  const contributions: Serie[] = useMemo(() => {
    if (!data) return [];
    return data.contributions.slice(0, 6).map((c, i) => ({ key: c.contributeur, label: c.contributeur, color: PALETTE[i], values: c.mois }));
  }, [data]);

  const cats = data?.depenses.filter((c) => c.total > 0) ?? [];
  const totalCats = cats.reduce((s, c) => s + c.total, 0);
  const hasChildren = (id: number | null) => id != null && !!meta?.categories.some((c) => c.parent_id === id);
  const solde = (data?.total.revenus ?? 0) - (data?.total.depenses ?? 0);

  return (
    <main className="main">
      <header className="page-head">
        <div className="page-head-text">
          <h1 className="page-title">Analyse</h1>
          <p className="page-sub">
            De {formatMonth(from)} à {formatMonth(to)} · hors règlements carte et transferts internes · avoirs carte déduits
          </p>
        </div>
        <div className="page-actions">
          <Segmented label="Période" options={PERIODES} value={periode} onChange={setPeriode} />
          <select className="bd-input select-inline" aria-label="Compte" value={account} onChange={(e) => setAccount(e.target.value)}>
            <option value="">Tous les comptes</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.nom}
              </option>
            ))}
          </select>
        </div>
      </header>

      {error ? <Alert tone="danger" title="Statistiques indisponibles">{error}</Alert> : null}

      <div className={loading && data ? 'stack-lg refetching' : 'stack-lg'}>
        <div className="stats">
          <Stat label="Dépenses" value={<Plain cents={data?.total.depenses ?? 0} />} hint={`${formatCents(Math.round((data?.total.depenses ?? 0) / nbMonths))} par mois en moyenne`} />
          <Stat label="Revenus" value={<Amount cents={data?.total.revenus ?? 0} size="lg" />} hint={`${formatCents(Math.round((data?.total.revenus ?? 0) / nbMonths))} par mois en moyenne`} />
          <Stat label="Solde de la période" cents={solde} hint="Revenus moins dépenses" />
          <Stat label="Épargne" value={<Plain cents={data?.total.epargne ?? 0} />} hint="Versé vers livrets et placements, net des retraits" />
        </div>

        <Panel
          title="Dépenses et revenus par mois"
          subtitle="Un clic sur un mois ouvre ses transactions."
          actions={<Legend series={flux} />}
        >
          <ColumnChart
            ariaLabel="Dépenses et revenus par mois"
            categories={months}
            series={flux}
            onSelect={(i) => navigate('transactions', { ...(account ? { accounts: account } : {}), from: `${months[i]}-01`, to: lastDay(months[i]) })}
            extra={(i) =>
              data ? (
                <>
                  <p className="chart-tip-row chart-tip-total">
                    <span className="chart-tip-label">Solde</span>
                    <strong>{formatCents(data.totaux[i].revenus - data.totaux[i].depenses, { signed: true })}</strong>
                  </p>
                  <p className="chart-tip-row">
                    <span className="chart-tip-label">Épargne</span>
                    <strong>{formatCents(data.totaux[i].epargne)}</strong>
                  </p>
                </>
              ) : null
            }
          />
        </Panel>

        <div className="cols-2">
          <Panel
            title={parent ? parent.nom : 'Dépenses par catégorie'}
            subtitle={parent ? 'Sous-catégories, sur toute la période.' : 'Sur toute la période. Un clic détaille la catégorie.'}
            actions={
              parent ? (
                <Button size="sm" variant="quiet" icon="prev" onClick={() => setParent(null)}>
                  Toutes les catégories
                </Button>
              ) : null
            }
          >
            {cats.length ? (
              <RankBars
                total={totalCats}
                items={cats.map((c) => ({
                  key: String(c.id),
                  label: c.nom,
                  dot: c.couleur,
                  value: c.total,
                  hint: `${formatCents(Math.round(c.total / nbMonths))} / mois`,
                  onClick: () => {
                    if (!parent && hasChildren(c.id)) setParent({ id: c.id!, nom: c.nom });
                    else if (c.id != null) goTransactions({ categories: String(c.id) });
                    else goTransactions({ sources: 'aucune' });
                  },
                }))}
              />
            ) : (
              <div className="empty">
                <p>Aucune dépense sur cette période.</p>
              </div>
            )}
          </Panel>

          <Panel title="Évolution des principales catégories" subtitle={`Les ${TOP} premières, le reste dans « Autres ».`}>
            <div className="stack">
              <Legend series={evolution} />
              <ColumnChart ariaLabel="Dépenses mensuelles par catégorie" categories={months} series={evolution} stacked height={260} />
            </div>
          </Panel>
        </div>

        <div className="cols-2">
          <Panel title="Revenus par catégorie" subtitle="Salaires, intérêts, contributions externes, remboursements…">
            {data?.revenus.length ? (
              <RankBars
                total={data.revenus.reduce((s, c) => s + c.total, 0)}
                items={data.revenus.map((c) => ({ key: String(c.id), label: c.nom, dot: c.couleur, value: c.total }))}
              />
            ) : (
              <div className="empty">
                <p>Aucun revenu sur cette période.</p>
              </div>
            )}
          </Panel>
          <Panel title="Contributions au compte joint" subtitle="Par contributeur et par mois.">
            {contributions.length ? (
              <div className="stack">
                <Legend series={contributions} />
                <ColumnChart ariaLabel="Contributions mensuelles par contributeur" categories={months} series={contributions} height={200} />
                <p className="caption">
                  {data!.contributions.map((c) => `${c.contributeur} : ${formatCents(c.total)}`).join(' · ')}
                </p>
              </div>
            ) : (
              <div className="empty">
                <p>Aucune contribution sur cette période.</p>
              </div>
            )}
          </Panel>
        </div>

        <Panel
          title="Détail mensuel"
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
                    <th>Mois</th>
                    <th className="bd-num">Dépenses</th>
                    <th className="bd-num">Revenus</th>
                    <th className="bd-num">Solde</th>
                    <th className="bd-num">Épargne</th>
                    {evolution.map((s) => (
                      <th key={s.key} className="bd-num">
                        {s.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.totaux.map((t, i) => (
                    <tr key={t.mois}>
                      <td>{formatMonth(t.mois)}</td>
                      <td className="bd-num">{formatCents(t.depenses)}</td>
                      <td className="bd-num">{formatCents(t.revenus)}</td>
                      <td className="bd-num">
                        <Amount cents={t.revenus - t.depenses} variant="balance" />
                      </td>
                      <td className="bd-num">{formatCents(t.epargne)}</td>
                      {evolution.map((s) => (
                        <td key={s.key} className="bd-num">
                          {formatCents(s.values[i])}
                        </td>
                      ))}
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
