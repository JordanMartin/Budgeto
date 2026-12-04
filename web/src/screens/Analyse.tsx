/**
 * Analyse : où part l'argent sur une période, mois par mois et poste par poste.
 * Une barre d'outils (période, sens, filtres, recherche qui filtre les opérations comptées), un récap avec la frise
 * des mois, une tuile par poste ; le détail (mois, poste, poste × mois) s'ouvre dans un panneau à droite.
 */
import { CategoryIcon } from '../icons';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ChevronRight, ZoomIn } from 'lucide-react';
import { qs, type Tx } from '../api';
import { filtreMoi, vueMoi, type ScreenProps } from '../App';
import { navigate } from '../App';
import { Alert, PersonTag, Segmented } from '../ds';
import { useApi } from '../hooks';
import { foyerOf } from '../personnes';
import { AnalysePanel, type PanelContext, type Volet } from './AnalysePanel';
import {
  avg, Delta, endDay, firstDay, minusYear, trimLeading, euros, focusIndex, isPartial, keyLabel, MiniBars, referenceAt, tickLabels,
  type Alimentation, type CategorySerie, type Reference, type Sens, type Stats,
} from './AnalyseParts';
import { AnalyseToolbar, presetPeriode, type Periode, type Preset } from './AnalyseToolbar';
import { TransactionDrawer } from './TransactionDrawer';
import { useUrlState } from '../history';

export { ym } from './AnalyseParts';
export type { CategorySerie } from './AnalyseParts';

type Tri = 'montant' | 'ecart' | 'nom';

// ---------------------------------------------------------------- État dans l'URL
// #/analyse?periode=12m (ou du=AAAA-MM&au=AAAA-MM)&sens=revenus&ref=n1&comptes=1,2&personnes=4,aucune&categories=3&tri=nom&q=…&volet=poste:12
const PRESETS: Preset[] = ['mois', 'mois-1', '6m', '12m', 'annee', 'annee-1', 'tout'];
const MONTH = /^\d{4}-\d{2}$/;
const idOf = (s: string) => (s === 'aucune' ? null : Number(s));
function readPeriode(p: URLSearchParams): Periode {
  const preset = p.get('periode') as Preset | null;
  if (preset && preset !== 'perso' && PRESETS.includes(preset)) return presetPeriode(preset as Exclude<Preset, 'perso'>);
  const du = p.get('du') ?? '';
  const au = p.get('au') ?? '';
  if (MONTH.test(du) && MONTH.test(au)) return { preset: 'perso', from: du <= au ? du : au, to: du <= au ? au : du };
  return presetPeriode('12m');
}
function readVolet(p: URLSearchParams): Volet | null {
  const [kind, a, b] = (p.get('volet') ?? '').split(':');
  if (kind === 'poste' && a) return { kind: 'poste', id: idOf(a) };
  if (kind === 'mois' && a) return { kind: 'mois', key: a };
  if (kind === 'case' && a && b) return { kind: 'case', id: idOf(a), key: b };
  return null;
}
function writeVolet(v: Volet | null): string | undefined {
  const id = (x: number | null) => (x === null ? 'aucune' : String(x));
  if (!v || v.kind === 'recherche') return undefined;
  return v.kind === 'poste' ? `poste:${id(v.id)}` : v.kind === 'mois' ? `mois:${v.key}` : `case:${id(v.id)}:${v.key}`;
}

export function Analyse({ meta, params, moi }: ScreenProps) {
  const [periode, setPeriode] = useState<Periode>(() => readPeriode(params));
  const [reference, setReference] = useState<Reference>(() => (params.get('ref') === 'n1' ? 'n1' : 'moy'));
  const [sens, setSens] = useState<Sens>(() => (params.get('sens') === 'revenus' ? 'revenus' : 'depenses'));
  // Vue Moi : ses comptes par défaut (ou ses opérations, sans compte à elle), comme le Budget. Un lien qui impose un filtre l'emporte.
  const defaut = params.get('comptes') || params.get('personnes') ? null : filtreMoi(moi);
  const [account, setAccount] = useState(() => params.get('comptes') ?? (defaut && 'accounts' in defaut ? defaut.accounts.join(',') : ''));
  const [personnes, setPersonnes] = useState<string[]>(() =>
    params.get('personnes') ? params.get('personnes')!.split(',').filter(Boolean) : defaut && 'personnes' in defaut ? defaut.personnes.map(String) : [],
  );
  const mesComptes = vueMoi(moi) != null && !!moi?.comptes?.length && account === [...moi.comptes].join(',');
  const [categories, setCategories] = useState<number[]>(() => (params.get('categories') ?? '').split(',').filter(Boolean).map(Number));
  const [q, setQ] = useState(() => params.get('q') ?? '');
  const [tri, setTri] = useState<Tri>(() => (['ecart', 'nom'].includes(params.get('tri') ?? '') ? (params.get('tri') as Tri) : 'montant'));
  const [volet, setVolet] = useState<Volet | null>(() => readVolet(params));

  // L'URL suit l'état de l'écran, une étape d'historique par changement : « Retour » annule le dernier
  // (filtre, période, volet ouvert…), un rechargement ou un lien rouvre la même vue.
  const perso = periode.preset === 'perso';
  useUrlState(
    'analyse',
    {
      periode: !perso && periode.preset !== '12m' ? periode.preset : undefined,
      du: perso ? periode.from : undefined,
      au: perso ? periode.to : undefined,
      sens: sens !== 'depenses' ? sens : undefined,
      ref: reference !== 'moy' ? reference : undefined,
      comptes: account,
      personnes: personnes.join(','),
      categories: categories.join(','),
      tri: tri !== 'montant' ? tri : undefined,
      q: q.trim() ? q : undefined,
      volet: writeVolet(volet),
    },
    ['q'],
  );
  const [editTx, setEditTx] = useState<Tx | null>(null);
  const [version, setVersion] = useState(0);

  const { from, to } = periode;
  // La recherche filtre les opérations comptées partout (frise, totaux, tuiles, panneau), après la fin de la frappe.
  const [search, setSearch] = useState(q.trim());
  useEffect(() => {
    const t = setTimeout(() => setSearch(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q]);
  const filters = { accounts: account, personnes, categories, q: search };
  // Une nouvelle recherche ouvre à droite la liste des opérations trouvées ; l'effacer la referme.
  useEffect(() => {
    if (search.length >= 2) setVolet({ kind: 'recherche' });
    else setVolet((v) => (v?.kind === 'recherche' ? null : v));
  }, [search]);
  const raw = useApi<Stats>(`/api/stats?${qs({ from, to, ...filters })}&_v=${version}`);
  const { error, loading, reload } = raw;
  // Qui alimente les comptes partagés : en revenus, sans filtre de personne (il répartit justement par personne).
  const foyer = foyerOf(meta);
  const alim = useApi<Alimentation[]>(sens === 'revenus' && foyer.length > 1 && !personnes.length ? `/api/alimentation?${qs({ from, to, accounts: account })}&_v=${version}` : null);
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

  // Le poste ouvert reste ouvert quand la période ou les filtres changent ; un mois précis n'a plus de sens sur une autre période.
  const keepPoste = () => setVolet((v) => (v?.kind === 'case' ? { kind: 'poste', id: v.id } : v?.kind === 'mois' ? null : v));
  // Changer de sens (dépenses / revenus) change de postes : le panneau se ferme.
  const resetPanel = () => setVolet(null);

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
    ? { meta, data, previous, reference, sens, list, from: skipped && data.mois[0] ? data.mois[0] : from, to, account, personnes, categories, q: search, version }
    : null;
  // Un mois venu d'un lien peut ne pas exister sur la période affichée : on retombe sur le poste.
  const shown: Volet | null =
    volet && (volet.kind === 'mois' || volet.kind === 'case') && data && !data.mois.includes(volet.key) ? (volet.kind === 'case' ? { kind: 'poste', id: volet.id } : null) : volet;
  const selectedId = shown && (shown.kind === 'poste' || shown.kind === 'case') ? shown.id : undefined;
  const selectedKey = shown && (shown.kind === 'mois' || shown.kind === 'case') ? shown.key : undefined;

  return (
    <main className="main main-analyse">
      <AnalyseToolbar
        meta={meta}
        periode={periode}
        onPeriode={(p) => (setPeriode(p), keepPoste())}
        reference={reference}
        onReference={setReference}
        sens={sens}
        onSens={(s) => (setSens(s), resetPanel())}
        account={account}
        onAccount={(a) => (setAccount(a), keepPoste())}
        personnes={personnes}
        onPersonnes={(p) => (setPersonnes(p), keepPoste())}
        categories={categories}
        onCategories={(c) => setCategories(c)}
        q={q}
        onQ={setQ}
      />

      {error ? <Alert tone="danger" title="Statistiques indisponibles">{error}</Alert> : null}
      {mesComptes ? (
        <p className="caption an-perimetre">
          Vos comptes, comme dans le Budget : ce que vous versez aux comptes partagés compte comme une dépense (versé au commun), et ce que vous payez depuis un
          compte partagé (avec la carte du compte joint, par exemple) n’est pas compté une seconde fois. Les mouvements d’épargne restent neutres.
        </p>
      ) : account ? (
        <p className="caption an-perimetre">
          Périmètre limité à {account.split(',').length > 1 ? 'ces comptes' : 'ce compte'} : les virements avec les autres comptes courants comptent comme revenus et
          dépenses (les virements des comptes perso deviennent les revenus d’un compte joint). Les mouvements d’épargne restent neutres.
        </p>
      ) : null}

      {data ? (
        <div className={shown && ctx ? 'an-layout has-panel' : 'an-layout'}>
          <div className={loading ? 'an-content refetching' : 'an-content'}>
            <Recap filtered={categories.length > 0} data={data} previous={previous} reference={reference} sens={sens} selected={selectedKey} onSelect={(k) => setVolet({ kind: 'mois', key: k })} />
            {search.length >= 2 && shown?.kind !== 'recherche' ? (
              <button type="button" className="link-btn caption an-matches-open" onClick={() => setVolet({ kind: 'recherche' })}>
                Voir les opérations trouvées pour « {search} »
              </button>
            ) : null}

            {!personnes.length && foyer.length > 1 ? (
              <PersonTiles data={data} sens={sens} keys={keys} focus={unit === 'mois' ? focus : undefined} unit={unit} onPick={(id) => (setPersonnes([id === null ? 'aucune' : String(id)]), keepPoste())} />
            ) : null}

            <section className="an-section" aria-labelledby="an-postes">
              <div className="an-section-head">
                <h2 className="an-section-title" id="an-postes">
                  {categories.length ? 'Détail des catégories filtrées' : sens === 'depenses' ? 'Postes de dépense' : 'Sources de revenus'}
                </h2>
                {categories.length ? (
                  <button type="button" className="link-btn caption" onClick={() => (setCategories([]), setVolet(null))}>
                    ← Tous les postes
                  </button>
                ) : null}
                <span className="caption an-section-hint">
                  {focus >= 0 && unit === 'mois' ? `La colonne foncée est ${keyLabel(keys[focus], true).toLowerCase()}, le pointillé la moyenne.` : 'Le pointillé est la moyenne.'}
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
                        icon={<CategoryIcon size="md" id={c.id} name={c.id === null ? null : c.nom} color={c.couleur} />}
                        none={c.id === null}
                        share={totalList ? Math.round((c.total / totalList) * 100) : 0}
                        total={c.total}
                        perUnit={`${euros(avg(complete.length ? complete : c.mois))} / ${unit}`}
                        values={c.mois}
                        keys={keys}
                        focus={unit === 'mois' ? focus : undefined}
                        selected={selectedId === c.id && shown?.kind === 'case' ? keys.indexOf(shown.key) : undefined}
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
                        onZoom={
                          c.id !== null && meta?.categories.some((x) => x.parent_id === c.id) && !(categories.length === 1 && categories[0] === c.id)
                            ? () => {
                                setCategories([c.id!]);
                                setVolet(null);
                              }
                            : undefined
                        }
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

            {sens === 'revenus' && alim.data?.length ? (
              <AlimentationSection comptes={alim.data} foyer={foyer} onPick={(id) => (setPersonnes([id === null ? 'aucune' : String(id)]), keepPoste())} />
            ) : null}
          </div>

          {shown && ctx ? (
            <>
              <div className="an-panel-scrim" onClick={() => setVolet(null)} />
              <AnalysePanel ctx={ctx} volet={shown} go={setVolet} onClose={() => setVolet(null)} onOpen={setEditTx} />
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
          onChanged={() => setVersion((v) => v + 1)}
        />
      ) : null}
    </main>
  );
}

/** Une tuile par personne (et une pour les opérations partagées) : un clic filtre l'écran sur elle. */
function PersonTiles({ data, sens, keys, focus, unit, onPick }: { data: Stats; sens: Sens; keys: string[]; focus?: number; unit: string; onPick: (id: number | null) => void }) {
  const rows = data.personnes.filter((p) => p[sens].total > 0);
  if (rows.length < 2) return null;
  const total = rows.reduce((s, p) => s + p[sens].total, 0);
  const order = data.personnes.filter((p) => p.id !== null).map((p) => p.id);
  return (
    <section className="an-section" aria-labelledby="an-personnes">
      <div className="an-section-head">
        <h2 className="an-section-title" id="an-personnes">Par personne</h2>
        <span className="caption an-section-hint">Un clic filtre l’écran sur la personne.</span>
      </div>
      <div className="an-tiles">
        {rows.map((p) => {
          const serie = p[sens];
          const complete = serie.mois.filter((_, i) => !isPartial(keys[i]));
          return (
            <Tile
              key={String(p.id)}
              title={p.id === null ? 'Partagées' : p.nom}
              icon={<PersonTag name={p.id === null ? null : p.nom} index={Math.max(0, order.indexOf(p.id))} label="" />}
              none={p.id === null}
              share={total ? Math.round((serie.total / total) * 100) : 0}
              total={serie.total}
              perUnit={`${euros(avg(complete.length ? complete : serie.mois))} / ${unit}`}
              values={serie.mois}
              keys={keys}
              focus={focus}
              onOpen={() => onPick(p.id)}
            />
          );
        })}
      </div>
    </section>
  );
}

/** Pour chaque compte partagé, ce que chaque personne y a versé sur la période (virements et autres entrées). */
function AlimentationSection({ comptes, foyer, onPick }: { comptes: Alimentation[]; foyer: { id: number; nom: string }[]; onPick: (id: number | null) => void }) {
  return (
    <section className="an-section" aria-labelledby="an-alim">
      <div className="an-section-head">
        <h2 className="an-section-title" id="an-alim">Qui alimente les comptes partagés</h2>
        <span className="caption an-section-hint">Entrées d’argent par personne, d’après le compte d’origine des virements.</span>
      </div>
      <div className="an-tiles">
        {comptes.map((c) => (
          <article key={c.compte.id} className="an-tile an-tile-static">
            <header className="an-tile-head">
              <span className="an-tile-title"><span className="an-tile-name">{c.compte.nom}</span></span>
              <span className="caption">{c.titulaires.join(' et ')}</span>
            </header>
            <div className="an-tile-amount">
              <span className="an-tile-total">{euros(c.total)}</span>
              <span className="caption">reçus sur la période</span>
            </div>
            <div className="alim-rows">
              {c.entrees.map((e) => {
                const i = foyer.findIndex((p) => p.id === e.personne);
                const share = c.total ? Math.round((e.total / c.total) * 100) : 0;
                return (
                  <div key={String(e.personne)} className="alim-row">
                    <button type="button" className="link-btn" onClick={() => onPick(e.personne)} aria-label={`Filtrer sur ${e.nom}`}>
                      <PersonTag name={e.personne === null ? null : e.nom} index={Math.max(0, i)} label={e.personne === null ? e.nom : undefined} />
                    </button>
                    <span className="bd-amount">{euros(e.total)} <span className="caption">{share} %</span></span>
                    <span className="alim-bar" aria-hidden="true">
                      <span style={{ width: `${share}%`, ['--p' as string]: e.personne === null ? 'var(--ink-faint)' : `var(--chart-${[2, 3, 4, 6][Math.max(0, i) % 4]})` }} />
                    </span>
                    <span className="caption" style={{ gridColumn: '1 / -1' }}>
                      {e.nb} entrée{e.nb > 1 ? 's' : ''}
                      {e.internes && e.externes ? ` · ${euros(e.internes)} depuis un compte importé, ${euros(e.externes)} d’ailleurs` : e.internes ? ' · depuis un compte importé' : ' · depuis un compte de passage ou l’extérieur'}
                    </span>
                  </div>
                );
              })}
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}

/** Chiffres clés de la période et frise des mois ; un clic sur un mois ouvre son détail. */
function Recap({ filtered, data, previous, reference, sens, selected, onSelect }: { filtered: boolean; data: Stats; previous: Stats | null; reference: Reference; sens: Sens; selected?: string; onSelect: (k: string) => void }) {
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
  const ticks = tickLabels(keys);
  const [hover, setHover] = useState<number | null>(null);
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
          {/* Avec un filtre de catégories, revenus, solde et épargne ne portent pas sur la même sélection : masqués. */}
          {filtered ? null : (
            <>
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
            </>
          )}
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
            // Valeur affichée : la colonne survolée, sinon la sélectionnée, sinon la plus haute.
            const shown = hover ?? (selected ? keys.indexOf(selected) : maxI);
            const showValue = i === shown;
            return (
              <button
                key={k}
                type="button"
                className={['an-strip-col', on ? 'is-on' : '', selected && !on ? 'is-dim' : '', isPartial(k) ? 'is-partial' : ''].join(' ')}
                onMouseEnter={() => setHover(i)}
                onMouseLeave={() => setHover(null)}
                onFocus={() => setHover(i)}
                onBlur={() => setHover(null)}
                aria-label={`${keyLabel(k, true)} : ${euros(v)}`}
                aria-pressed={on}
                onClick={() => onSelect(k)}
              >
                <span className={hover === i ? 'an-strip-val is-hover' : 'an-strip-val'}>
                  {showValue ? (
                    <>
                      {euros(v)}
                      {hover === i ? <span className="an-strip-val-key">{keyLabel(k, true)}{isPartial(k) ? ' (en cours)' : ''}</span> : null}
                    </>
                  ) : (
                    ''
                  )}
                </span>
                <span className="an-strip-bar" style={{ height: `${(v / max) * 100}%` }} />
              </button>
            );
          })}
        </div>
        <div className="an-strip-ticks" style={{ gridTemplateColumns: `repeat(${keys.length}, minmax(0, 1fr))` }} aria-hidden="true">
          {keys.map((k, i) => (
            <span key={k} className={selected === k ? 'is-on' : undefined}>
              {selected === k ? keyLabel(k) : ticks[i]}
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
  icon?: ReactNode;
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
  /** Zoom sur le poste : filtre sur lui, les tuiles montrent alors ses sous-catégories. */
  onZoom?: () => void;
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
        <span className="an-tile-title">{props.icon}<span className={props.none ? 'bd-cat-none an-tile-name' : 'an-tile-name'}>{props.title}</span></span>
        <span className="an-tile-head-right">
          {props.onZoom ? (
            <button
              type="button"
              className="an-tile-zoom"
              title="Zoomer sur ce poste (sous-catégories)"
              aria-label={`Zoomer sur ${props.title}`}
              onClick={(e) => {
                e.stopPropagation();
                props.onZoom!();
              }}
            >
              <ZoomIn size={14} />
            </button>
          ) : null}
          {props.share !== undefined ? <span className="caption">{props.share || '<1'} %</span> : <ChevronRight size={14} className="an-chev" />}
        </span>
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

