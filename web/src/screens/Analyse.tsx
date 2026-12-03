/**
 * Analyse : où part l'argent sur une période, mois par mois et poste par poste.
 * Une barre d'outils (période, sens, filtres, recherche), un récap avec la frise des mois,
 * une tuile par poste ; le détail (mois, poste, poste × mois, recherche) s'ouvre dans un panneau à droite.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { qs, type Tx } from '../api';
import type { ScreenProps } from '../App';
import { navigate } from '../App';
import { Alert, Segmented } from '../ds';
import { useApi } from '../hooks';
import { AnalysePanel, type PanelContext, type Volet } from './AnalysePanel';
import {
  avg, Delta, endDay, firstDay, minusYear, monthShort, trimLeading, euros, focusIndex, isPartial, keyLabel, MiniBars, referenceAt,
  type CategorySerie, type Reference, type Sens, type Stats,
} from './AnalyseParts';
import { AnalyseToolbar, presetPeriode, type Periode } from './AnalyseToolbar';
import { TransactionDrawer } from './TransactionDrawer';

export { ym } from './AnalyseParts';
export type { CategorySerie } from './AnalyseParts';

type Tri = 'montant' | 'ecart' | 'nom';

export function Analyse({ meta }: ScreenProps) {
  const [periode, setPeriode] = useState<Periode>(() => presetPeriode('12m'));
  const [reference, setReference] = useState<Reference>('moy');
  const [sens, setSens] = useState<Sens>('depenses');
  const [account, setAccount] = useState('');
  const [categories, setCategories] = useState<number[]>([]);
  const [q, setQ] = useState('');
  const [tri, setTri] = useState<Tri>('montant');
  const [volet, setVolet] = useState<Volet | null>(null);
  const [editTx, setEditTx] = useState<Tx | null>(null);
  const [version, setVersion] = useState(0);

  const { from, to } = periode;
  const filters = { accounts: account, categories };
  const raw = useApi<Stats>(`/api/stats?${qs({ from, to, ...filters })}&_v=${version}`);
  const { error, loading, reload } = raw;
  const prev = useApi<Stats>(reference === 'n1' ? `/api/stats?${qs({ from: minusYear(from), to: minusYear(to), ...filters })}&_v=${version}` : null);
  // Les mois d'avant le premier relevé importé ne comptent pas (ni dans la frise, ni dans les moyennes).
  const trimmed = useMemo(() => (raw.data ? trimLeading(raw.data) : null), [raw.data]);
  const data = trimmed?.data ?? null;
  const skipped = trimmed?.start ?? 0;
  // Sans aucune donnée un an plus tôt, il n'y a pas de base de comparaison honnête.
  const previous = useMemo(
    () => (reference === 'n1' && prev.data && (prev.data.total.depenses || prev.data.total.revenus) ? trimLeading(prev.data, skipped).data : null),
    [reference, prev.data, skipped],
  );

  // La recherche ouvre son panneau ; l'effacer le referme.
  useEffect(() => {
    if (q.trim().length >= 2) setVolet({ kind: 'recherche' });
    else setVolet((v) => (v?.kind === 'recherche' ? null : v));
  }, [q]);
  // Une autre période ou d'autres filtres invalident le mois ou le poste ouvert.
  const resetPanel = () => setVolet((v) => (v?.kind === 'recherche' ? v : null));

  const keys = data?.mois ?? [];
  const focus = focusIndex(keys);
  const unit = data?.pas === 'jour' ? 'jour' : 'mois';
  const sensKey = sens;
  const totals = data?.totaux.map((t) => t[sensKey]) ?? [];
  const list = useMemo(() => (data ? data[sensKey].filter((c) => c.total > 0) : []), [data, sensKey]);
  const prevOf = (id: number | null) => (previous ? (previous[sensKey].find((c) => c.id === id)?.mois ?? []) : null);
  const deltaOf = (c: CategorySerie) => {
    const base = referenceAt(c.mois, keys, focus, reference, prevOf(c.id));
    return base && base > 0 ? (c.mois[focus] - base) / base : null;
  };
  const sorted = [...list].sort((a, b) =>
    tri === 'nom' ? a.nom.localeCompare(b.nom, 'fr') : tri === 'ecart' ? (deltaOf(b) ?? -Infinity) - (deltaOf(a) ?? -Infinity) : b.total - a.total,
  );
  const totalList = list.reduce((s, c) => s + c.total, 0);

  const ctx: PanelContext | null = data
    ? { meta, data, previous, reference, sens, list, from: skipped && data.mois[0] ? data.mois[0] : from, to, account, categories, q, version }
    : null;
  const selectedId = volet && (volet.kind === 'poste' || volet.kind === 'case') ? volet.id : undefined;
  const selectedKey = volet && (volet.kind === 'mois' || volet.kind === 'case') ? volet.key : undefined;

  return (
    <main className="main main-analyse">
      <AnalyseToolbar
        meta={meta}
        periode={periode}
        onPeriode={(p) => (setPeriode(p), resetPanel())}
        reference={reference}
        onReference={setReference}
        sens={sens}
        onSens={(s) => (setSens(s), resetPanel())}
        account={account}
        onAccount={(a) => (setAccount(a), resetPanel())}
        categories={categories}
        onCategories={(c) => (setCategories(c), resetPanel())}
        q={q}
        onQ={setQ}
      />

      {error ? <Alert tone="danger" title="Statistiques indisponibles">{error}</Alert> : null}

      {data ? (
        <div className={volet && ctx ? 'an-layout has-panel' : 'an-layout'}>
          <div className={loading ? 'an-content refetching' : 'an-content'}>
            <Recap data={data} previous={previous} reference={reference} sens={sens} selected={selectedKey} onSelect={(k) => setVolet({ kind: 'mois', key: k })} />
            {skipped && data.mois.length ? <p className="caption an-note">Aucune opération importée avant {monthShort(data.mois[0].slice(0, 7))} : la période commence là.</p> : null}

            <section className="an-section" aria-labelledby="an-postes">
              <div className="an-section-head">
                <h2 className="an-section-title" id="an-postes">
                  {categories.length ? 'Détail des catégories filtrées' : sens === 'depenses' ? 'Postes de dépense' : 'Sources de revenus'}
                </h2>
                <span className="caption an-section-hint">
                  {focus >= 0 && unit === 'mois' ? `La colonne foncée est ${keyLabel(keys[focus], true).toLowerCase()}, le pointillé la moyenne.` : 'Le pointillé est la moyenne.'} Un clic ouvre le détail.
                </span>
                <span className="an-spacer" />
                <Segmented
                  label="Trier les postes"
                  options={[
                    { value: 'montant', label: 'Montant' },
                    { value: 'ecart', label: 'Écart' },
                    { value: 'nom', label: 'A → Z' },
                  ]}
                  value={tri}
                  onChange={setTri}
                />
              </div>
              {sorted.length ? (
                <div className="an-tiles">
                  {sorted.map((c) => {
                    const prevSerie = prevOf(c.id);
                    const base = focus >= 0 ? referenceAt(c.mois, keys, focus, reference, prevSerie) : null;
                    const complete = c.mois.filter((_, i) => !isPartial(keys[i]));
                    return (
                      <Tile
                        key={String(c.id)}
                        title={c.nom}
                        none={c.id === null}
                        share={totalList ? Math.round((c.total / totalList) * 100) : 0}
                        total={c.total}
                        perUnit={`${euros(avg(complete.length ? complete : c.mois))} / ${unit}`}
                        values={c.mois}
                        keys={keys}
                        focus={unit === 'mois' ? focus : undefined}
                        selected={selectedId === c.id && volet?.kind === 'case' ? keys.indexOf(volet.key) : undefined}
                        active={selectedId === c.id}
                        footer={
                          focus >= 0 && unit === 'mois' ? (
                            <>
                              {keyLabel(keys[focus])} {euros(c.mois[focus])} <Delta value={c.mois[focus]} base={base} />
                            </>
                          ) : reference === 'n1' && previous ? (
                            <>
                              un an plus tôt {euros(prevSerie?.reduce((s, v) => s + v, 0) ?? 0)}{' '}
                              <Delta value={c.total} base={prevSerie?.reduce((s, v) => s + v, 0) ?? 0} />
                            </>
                          ) : null
                        }
                        onOpen={() => setVolet({ kind: 'poste', id: c.id })}
                        onBar={(i) => setVolet({ kind: 'case', id: c.id, key: keys[i] })}
                      />
                    );
                  })}
                </div>
              ) : (
                <div className="empty an-empty">
                  <p>{sens === 'depenses' ? 'Aucune dépense' : 'Aucun revenu'} sur cette période.</p>
                </div>
              )}
            </section>

            {sens === 'revenus' && data.contributions.length ? (
              <section className="an-section" aria-labelledby="an-contrib">
                <div className="an-section-head">
                  <h2 className="an-section-title" id="an-contrib">
                    Contributions au compte joint
                  </h2>
                  <span className="caption an-section-hint">Par contributeur. Un clic ouvre ses virements.</span>
                </div>
                <div className="an-tiles">
                  {data.contributions.map((c) => (
                    <Tile
                      key={c.contributeur}
                      title={c.contributeur}
                      total={c.total}
                      perUnit={`${euros(avg(c.mois))} / ${unit}`}
                      values={c.mois}
                      keys={keys}
                      focus={unit === 'mois' ? focus : undefined}
                      onOpen={() =>
                        navigate('transactions', {
                          types: 'contribution',
                          contributeur: c.contributeur,
                          from: firstDay(from),
                          to: endDay(to),
                          ...(account ? { accounts: account } : {}),
                        })
                      }
                    />
                  ))}
                </div>
              </section>
            ) : null}
          </div>

          {volet && ctx ? (
            <>
              <div className="an-panel-scrim" onClick={() => setVolet(null)} />
              <AnalysePanel ctx={ctx} volet={volet} go={setVolet} onClose={() => (volet.kind === 'recherche' ? setQ('') : setVolet(null))} onOpen={setEditTx} />
            </>
          ) : null}
        </div>
      ) : loading ? (
        <p className="caption">Chargement…</p>
      ) : null}

      {editTx ? (
        <TransactionDrawer
          tx={editTx}
          meta={meta}
          onClose={() => setEditTx(null)}
          onSaved={() => {
            setEditTx(null);
            setVersion((v) => v + 1);
            reload();
          }}
        />
      ) : null}
    </main>
  );
}

/** Chiffres clés de la période et frise des mois ; un clic sur un mois ouvre son détail. */
function Recap({ data, previous, reference, sens, selected, onSelect }: { data: Stats; previous: Stats | null; reference: Reference; sens: Sens; selected?: string; onSelect: (k: string) => void }) {
  const keys = data.mois;
  const values = data.totaux.map((t) => t[sens]);
  const complete = values.filter((_, i) => !isPartial(keys[i]));
  const average = avg(complete.length ? complete : values);
  const max = Math.max(1, ...values) * 1.08;
  const total = sens === 'depenses' ? data.total.depenses : data.total.revenus;
  const unit = data.pas === 'jour' ? 'jour' : 'mois';
  const solde = data.total.revenus - data.total.depenses;
  const last3 = complete.slice(-3);
  const maxI = values.indexOf(Math.max(...values));
  const step = Math.ceil(keys.length / 16);
  const trend =
    reference === 'n1' && previous ? (
      <>
        · <Delta value={total} base={sens === 'depenses' ? previous.total.depenses : previous.total.revenus} suffix="vs N-1" />
      </>
    ) : unit === 'mois' && complete.length >= 6 ? (
      <>
        · 3 derniers mois <Delta value={avg(last3)} base={average} />
      </>
    ) : null;
  return (
    <section className="an-recap" aria-label="Récapitulatif de la période">
      <div className="an-recap-kpis">
        <div className="an-recap-main">
          <span className="bd-stat-label">{sens === 'depenses' ? 'Dépenses' : 'Revenus'}</span>
          <span className={sens === 'revenus' ? 'an-recap-value bd-amount-credit' : 'an-recap-value'}>{euros(total)}</span>
          <span className="caption an-recap-trend">
            {euros(average)} / {unit} {trend}
          </span>
        </div>
        <dl className="an-recap-row">
          {sens === 'depenses' ? (
            <div>
              <dt className="caption">Revenus</dt>
              <dd className="bd-amount bd-amount-credit">+{euros(data.total.revenus)}</dd>
            </div>
          ) : (
            <div>
              <dt className="caption">Dépenses</dt>
              <dd className="bd-amount">{euros(data.total.depenses)}</dd>
            </div>
          )}
          <div>
            <dt className="caption">Solde</dt>
            <dd className={solde < 0 ? 'bd-amount bd-amount-negative' : 'bd-amount'}>
              {solde < 0 ? '−' : '+'}
              {euros(solde)}
            </dd>
          </div>
          <div title="Versé vers livrets et placements, net des retraits">
            <dt className="caption">Épargne</dt>
            <dd className="bd-amount">{euros(data.total.epargne)}</dd>
          </div>
          {data.total.depenses > 0 ? (
            <div title="Part des dépenses rattachées à une charge fixe (Budget)">
              <dt className="caption">Charges fixes</dt>
              <dd className="bd-amount">{Math.round((data.total.fixes / data.total.depenses) * 100)} %</dd>
            </div>
          ) : null}
        </dl>
      </div>
      <div className="an-strip">
        <div className="an-strip-bars" style={{ gridTemplateColumns: `repeat(${keys.length}, minmax(0, 1fr))` }}>
          {average > 0 ? <span className="an-strip-avg" style={{ bottom: `${(average / max) * 100}%` }} aria-hidden="true" /> : null}
          {values.map((v, i) => {
            const k = keys[i];
            const on = selected === k;
            const showValue = on || (!selected && i === maxI);
            return (
              <button
                key={k}
                type="button"
                className={['an-strip-col', on ? 'is-on' : '', selected && !on ? 'is-dim' : '', isPartial(k) ? 'is-partial' : ''].join(' ')}
                title={`${keyLabel(k, true)} : ${euros(v)}${isPartial(k) ? ' (en cours)' : ''}`}
                aria-label={`${keyLabel(k, true)} : ${euros(v)}`}
                aria-pressed={on}
                onClick={() => onSelect(k)}
              >
                <span className="an-strip-val">{showValue ? euros(v) : ''}</span>
                <span className="an-strip-bar" style={{ height: `${(v / max) * 100}%` }} />
              </button>
            );
          })}
        </div>
        <div className="an-strip-ticks" style={{ gridTemplateColumns: `repeat(${keys.length}, minmax(0, 1fr))` }} aria-hidden="true">
          {keys.map((k, i) => (
            <span key={k} className={selected === k ? 'is-on' : undefined}>
              {i % step === 0 ? keyLabel(k) : ''}
            </span>
          ))}
        </div>
        <p className="an-legend caption">
          <span className="an-legend-item">
            <span className="an-key an-key-bar" /> {sens === 'depenses' ? 'Dépenses' : 'Revenus'} par {unit}, cliquez pour le détail
          </span>
          <span className="an-legend-item">
            <span className="an-key an-key-avg" /> moyenne {euros(average)}
          </span>
          {keys.some(isPartial) ? (
            <span className="an-legend-item">
              <span className="an-key an-key-partial" /> en cours
            </span>
          ) : null}
        </p>
      </div>
    </section>
  );
}

function Tile(props: {
  title: string;
  none?: boolean;
  share?: number;
  total: number;
  perUnit: string;
  values: number[];
  keys: string[];
  focus?: number;
  selected?: number;
  active?: boolean;
  footer?: ReactNode;
  onOpen: () => void;
  onBar?: (i: number) => void;
}) {
  return (
    <article
      className={props.active ? 'an-tile is-active' : 'an-tile'}
      role="button"
      tabIndex={0}
      aria-pressed={props.active}
      onClick={props.onOpen}
      onKeyDown={(e) => {
        if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          props.onOpen();
        }
      }}
    >
      <header className="an-tile-head">
        <span className={props.none ? 'bd-cat-none an-tile-name' : 'an-tile-name'}>{props.title}</span>
        {props.share !== undefined ? <span className="caption">{props.share || '<1'} %</span> : <ChevronRight size={14} className="an-chev" />}
      </header>
      <div className="an-tile-amount">
        <span className="an-tile-total">{euros(props.total)}</span>
        <span className="caption">{props.perUnit}</span>
      </div>
      <MiniBars values={props.values} keys={props.keys} focus={props.focus} selected={props.selected} label={`${props.title} par période`} onBar={props.onBar} />
      {props.footer ? <footer className="an-tile-foot caption">{props.footer}</footer> : null}
    </article>
  );
}
