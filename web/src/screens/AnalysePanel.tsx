/**
 * Panneau latéral de l'Analyse : un mois, un poste, un poste sur un mois, ou les opérations trouvées par la recherche.
 * On y lit les opérations sans quitter la page ; un clic sur une opération l'ouvre pour la corriger.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, ExternalLink, X } from 'lucide-react';
import { qs, type Meta, type Tx } from '../api';
import { navigate } from '../App';
import { Alert } from '../ds';
import { formatCents } from '../format';
import { useApi } from '../hooks';
import {
  avg, Delta, euros, focusIndex, isPartial, keyLabel, keyRange, tickLabels, firstDay, endDay, MiniBars, RefBar, referenceAt, TxRows,
  type CategorySerie, type Reference, type Sens, type Stats,
} from './AnalyseParts';

export type Volet =
  | { kind: 'mois'; key: string }
  | { kind: 'poste'; id: number | null }
  | { kind: 'case'; id: number | null; key: string }
  | { kind: 'recherche' };

export interface PanelContext {
  meta: Meta | null;
  data: Stats;
  /** Stats de la même période un an plus tôt (référence « Année précédente »). */
  previous: Stats | null;
  reference: Reference;
  sens: Sens;
  list: CategorySerie[];
  from: string;
  to: string;
  account: string;
  /** Filtre Personne : identifiants, « aucune » = partagées. */
  personnes: string[];
  categories: number[];
  q: string;
  /** Change quand une opération a été modifiée : les listes se rechargent. */
  version: number;
}

interface TxPage {
  rows: Tx[];
  total: number;
  totaux: { nombre: number; depenses: number; revenus: number };
}

/** Paramètres de /api/transactions pour un poste (null : sans catégorie) sur un intervalle. */
/**
 * Catégorie parente prise seule : avec un filtre de catégories, la liste détaille les sous-catégories et la ligne
 * de la parente ne porte que ses propres opérations (« sans sous-catégorie »).
 */
function ownOnly(ctx: PanelContext, id: number | null | undefined): boolean {
  return id != null && ctx.categories.length > 0 && !!ctx.meta?.categories.some((c) => c.parent_id === id);
}
/** La catégorie a des sous-catégories à détailler dans ce volet. */
function detailsChildren(ctx: PanelContext, id: number | null): boolean {
  return id !== null && !ownOnly(ctx, id) && !!ctx.meta?.categories.some((c) => c.parent_id === id);
}

function txParams(ctx: PanelContext, id: number | null | undefined, from: string, to: string, extra: Record<string, unknown> = {}) {
  return {
    from,
    to,
    accounts: ctx.account,
    personnes: ctx.personnes,
    q: ctx.q.trim(),
    // Mêmes règles que les totaux de l'Analyse : un avoir carte est une dépense négative, pas un revenu.
    sens: ctx.sens,
    ...(id === undefined ? { categories: ctx.categories } : id === null ? { sansCategorie: '1' } : { categories: [id], exact: ownOnly(ctx, id) ? '1' : undefined }),
    ...extra,
  };
}
/** Bornes d'une colonne, ramenées à la période choisie (une période libre peut commencer en cours de mois). */
function clipRange(ctx: PanelContext, k: string): [string, string] {
  const [a, b] = keyRange(k);
  const lo = firstDay(ctx.from);
  const hi = endDay(ctx.to);
  return [a < lo ? lo : a, b > hi ? hi : b];
}

/**
 * Série d'un poste : celle de la liste affichée, ou, pour une sous-catégorie ouverte depuis son poste parent,
 * celle que renvoie /api/stats filtré sur elle (elle n'est pas dans la liste des postes de niveau 1).
 */
function usePosteSerie(ctx: PanelContext, id: number | null): { serie: CategorySerie | undefined; loading: boolean } {
  const inList = ctx.list.find((c) => c.id === id);
  const own = useApi<Stats>(!inList && id !== null ? `/api/stats?${qs({ from: ctx.from, to: ctx.to, accounts: ctx.account, personnes: ctx.personnes, categories: [id], q: ctx.q.trim() })}&_v=${ctx.version}` : null);
  if (inList) return { serie: inList, loading: false };
  const parts = own.data ? own.data[ctx.sens] : [];
  // Les clés de la réponse peuvent commencer avant celles de l'écran (premiers mois vides retirés) : on aligne sur la fin.
  const n = ctx.data.mois.length;
  const align = (m: number[]) => m.slice(Math.max(0, m.length - n));
  if (!parts.length) return { serie: undefined, loading: own.loading };
  const cat = ctx.meta?.categories.find((c) => c.id === id);
  const mois = ctx.data.mois.map((_, i) => parts.reduce((s, p) => s + (align(p.mois)[i] ?? 0), 0));
  const parent = cat?.parent_id ? (ctx.meta?.categories.find((c) => c.id === cat.parent_id)?.nom ?? null) : null;
  return {
    serie: { id, nom: cat?.nom ?? parts[0].nom, parent, couleur: cat?.couleur ?? null, total: mois.reduce((s, v) => s + v, 0), mois },
    loading: false,
  };
}

/** Les plus gros montants d'abord : c'est ce qu'on cherche à identifier. */
const biggest = (sens: Sens) => ({ sort: 'montant', dir: sens === 'depenses' ? 'asc' : 'desc' });

function openTransactions(params: Record<string, unknown>) {
  const p: Record<string, string> = {};
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '' && !(Array.isArray(v) && !v.length)) p[k] = Array.isArray(v) ? v.join(',') : String(v);
  delete p.pageSize;
  // L'écran Transactions n'a pas de filtre de libellé exact : la recherche texte s'en approche.
  if (p.libelle) (p.q = p.libelle, delete p.libelle);
  navigate('transactions', p);
}

function useTx(ctx: PanelContext, params: Record<string, unknown> | null) {
  return useApi<TxPage>(params ? `/api/transactions?${qs(params)}&_v=${ctx.version}` : null);
}

function Shell({ title, sub, nav, onClose, children }: { title: ReactNode; sub?: ReactNode; nav?: { prev?: () => void; next?: () => void }; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, textarea, select, .drawer')) return;
      if (e.key === 'Escape') onClose();
      if (nav?.prev && e.key === 'ArrowLeft') nav.prev();
      if (nav?.next && e.key === 'ArrowRight') nav.next();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose, nav]);
  return (
    <aside className="an-panel" aria-label={typeof title === 'string' ? title : 'Détail'}>
      <header className="an-panel-head">
        <div className="an-panel-titles">
          <h2 className="an-panel-title">{title}</h2>
          {sub ? <p className="an-panel-sub">{sub}</p> : null}
        </div>
        <div className="an-panel-actions">
          {nav ? (
            <>
              <button type="button" className="bd-btn bd-btn-quiet an-icon-btn" aria-label="Précédent" title="Précédent (←)" disabled={!nav.prev} onClick={nav.prev}>
                <ChevronLeft size={16} />
              </button>
              <button type="button" className="bd-btn bd-btn-quiet an-icon-btn" aria-label="Suivant" title="Suivant (→)" disabled={!nav.next} onClick={nav.next}>
                <ChevronRight size={16} />
              </button>
            </>
          ) : null}
          <button type="button" className="bd-btn bd-btn-quiet an-icon-btn" aria-label="Fermer" title="Fermer (Échap)" onClick={onClose}>
            <X size={16} />
          </button>
        </div>
      </header>
      <div className="an-panel-body">{children}</div>
    </aside>
  );
}

function TxBlock({ ctx, params, onOpen, showCategory, step = 6 }: { ctx: PanelContext; params: Record<string, unknown>; onOpen: (t: Tx) => void; showCategory?: boolean; step?: number }) {
  const [all, setAll] = useState(false);
  const { data, error, loading } = useTx(ctx, { ...params, pageSize: all ? 200 : step });
  if (error) return <Alert tone="danger" title="Opérations indisponibles">{error}</Alert>;
  if (!data) return <p className="caption">{loading ? 'Chargement…' : ''}</p>;
  if (!data.rows.length) return <p className="caption">Aucune opération.</p>;
  return (
    <div className="an-txblock">
      <TxRows rows={data.rows} showCategory={showCategory} onOpen={onOpen} />
      <div className="an-more">
        <span className="caption">
          {data.rows.length < data.total ? `${data.rows.length} sur ${data.total} opérations${params.sort === 'montant' ? ', les plus grosses d’abord' : ''}` : `${data.total} opération${data.total > 1 ? 's' : ''}`}
        </span>
        {!all && data.rows.length < data.total ? (
          <button type="button" className="bd-btn bd-btn-quiet bd-btn-sm" onClick={() => setAll(true)}>
            Tout afficher
          </button>
        ) : null}
        <button type="button" className="bd-btn bd-btn-quiet bd-btn-sm" onClick={() => openTransactions(params)}>
          <ExternalLink size={14} aria-hidden="true" /> Transactions
        </button>
      </div>
    </div>
  );
}

interface Groupes {
  groupes: { libelle: string; nb: number; total: number; derniere: string }[];
  total: number;
}

/**
 * Opérations regroupées par libellé affiché (un même commerçant : Auchan, Amazon…), les plus lourds d'abord.
 * Un clic sur un commerçant déplie ses opérations.
 */
function GroupesBlock({ ctx, params, onOpen, showCategory, step = 8 }: { ctx: PanelContext; params: Record<string, unknown>; onOpen: (t: Tx) => void; showCategory?: boolean; step?: number }) {
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const key = qs(params);
  useEffect(() => (setOpen(null), setAll(false)), [key]);
  const { data, error, loading } = useApi<Groupes>(`/api/transactions/groupes?${key}&_v=${ctx.version}`);
  if (error) return <Alert tone="danger" title="Opérations indisponibles">{error}</Alert>;
  if (!data) return <p className="caption">{loading ? 'Chargement…' : ''}</p>;
  if (!data.groupes.length) return <p className="caption">Aucune opération.</p>;
  const shown = all ? data.groupes : data.groupes.slice(0, step);
  const max = Math.max(1, ...data.groupes.map((g) => Math.abs(g.total)));
  const sum = data.groupes.reduce((s, g) => s + Math.abs(g.total), 0);
  return (
    <div className="an-txblock">
      <ul className="an-mlist an-glist">
        {shown.map((g) => {
          const isOpen = open === g.libelle;
          return (
            <li key={g.libelle} className={isOpen ? 'is-open' : undefined}>
              <button type="button" className="an-mlist-row" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : g.libelle)}>
                <span className="an-mlist-name">
                  {isOpen ? <ChevronDown size={14} className="an-chev" /> : <ChevronRight size={14} className="an-chev" />}
                  <span title={g.libelle}>{g.libelle}</span>
                </span>
                <span className="an-gbar" aria-hidden="true">
                  <span style={{ width: `${(Math.abs(g.total) / max) * 100}%` }} />
                </span>
                <span className="bd-amount an-num">{euros(g.total)}</span>
                <span className="caption an-gcount">
                  {g.nb > 1 ? `${g.nb} op.` : '1 op.'} · {sum ? Math.round((Math.abs(g.total) / sum) * 100) || '<1' : 0} %
                </span>
              </button>
              {isOpen ? (
                <div className="an-mlist-detail">
                  <TxBlock ctx={ctx} params={{ ...params, libelle: g.libelle, sort: 'date', dir: 'desc' }} onOpen={onOpen} showCategory={showCategory} step={10} />
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      <div className="an-more">
        <span className="caption">
          {shown.length < data.total ? `${shown.length} sur ${data.total} libellés` : `${data.total} libellé${data.total > 1 ? 's' : ''}`}
        </span>
        {!all && shown.length < data.total ? (
          <button type="button" className="bd-btn bd-btn-quiet bd-btn-sm" onClick={() => setAll(true)}>
            Tout afficher
          </button>
        ) : null}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- Un mois : chaque poste face à sa référence
function MonthPanel({ ctx, k, go, onClose, onOpen }: { ctx: PanelContext; k: string; go: (v: Volet) => void; onClose: () => void; onOpen: (t: Tx) => void }) {
  const [open, setOpen] = useState<number | null | undefined>(undefined);
  useEffect(() => setOpen(undefined), [k]);
  const keys = ctx.data.mois;
  const i = keys.indexOf(k);
  const sensKey = ctx.sens === 'depenses' ? 'depenses' : 'revenus';
  const totals = ctx.data.totaux.map((t) => t[sensKey]);
  const prevTotals = ctx.previous?.totaux.map((t) => t[sensKey]) ?? null;
  const base = referenceAt(totals, keys, i, ctx.reference, prevTotals);
  const prevList = ctx.previous ? ctx.previous[sensKey] : [];
  const rows = ctx.list
    .map((c) => ({ c, v: c.mois[i] ?? 0, base: referenceAt(c.mois, keys, i, ctx.reference, prevList.find((p) => p.id === c.id)?.mois ?? (ctx.previous ? [] : null)) }))
    .filter((r) => r.v > 0)
    .sort((a, b) => b.v - a.v);
  const max = Math.max(1, ...rows.map((r) => Math.max(r.v, r.base ?? 0)));
  const [from, to] = clipRange(ctx, k);
  const refLabel = ctx.reference === 'n1' ? 'un an plus tôt' : 'moyenne des autres mois';
  return (
    <Shell
      title={keyLabel(k, true)}
      sub={
        <>
          {euros(totals[i] ?? 0)} {ctx.sens === 'depenses' ? 'de dépenses' : 'de revenus'}
          {isPartial(k) ? ' · mois en cours' : ''} <Delta value={totals[i] ?? 0} base={base} suffix={ctx.reference === 'n1' ? 'vs N-1' : 'vs moy.'} />
        </>
      }
      nav={{ prev: i > 0 ? () => go({ kind: 'mois', key: keys[i - 1] }) : undefined, next: i < keys.length - 1 ? () => go({ kind: 'mois', key: keys[i + 1] }) : undefined }}
      onClose={onClose}
    >
      {k.length === 7 ? (
        <p className="an-legend caption">
          <span className="an-legend-item">
            <span className="an-key an-key-bar" /> {keyLabel(k)}
          </span>
          <span className="an-legend-item">
            <span className="an-key an-key-tick" /> {refLabel}
          </span>
        </p>
      ) : null}
      {rows.length ? (
        <ul className="an-mlist">
          {rows.map(({ c, v, base: b }) => {
            const isOpen = open === c.id;
            return (
              <li key={String(c.id)} className={isOpen ? 'is-open' : undefined}>
                <button type="button" className="an-mlist-row" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? undefined : c.id)}>
                  <span className="an-mlist-name">
                    {isOpen ? <ChevronDown size={14} className="an-chev" /> : <ChevronRight size={14} className="an-chev" />}
                    <span className={c.id === null ? 'bd-cat-none' : undefined}>{c.nom}</span>
                  </span>
                  <RefBar value={v} base={b} max={max} />
                  <span className="bd-amount an-num">{euros(v)}</span>
                  <span className="an-mlist-delta">
                    <Delta value={v} base={b} />
                  </span>
                </button>
                {isOpen ? (
                  <div className="an-mlist-detail">
                    <TxBlock ctx={ctx} params={{ ...txParams(ctx, c.id, from, to), ...biggest(ctx.sens) }} onOpen={onOpen} showCategory={c.id !== null} />
                    <button type="button" className="bd-btn bd-btn-quiet bd-btn-sm an-link" onClick={() => go({ kind: 'poste', id: c.id })}>
                      {c.nom} sur la période →
                    </button>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="caption">Rien sur cette période.</p>
      )}
    </Shell>
  );
}

// ---------------------------------------------------------------- Un poste sur la période
function PostePanel({ ctx, id, go, onClose, onOpen }: { ctx: PanelContext; id: number | null; go: (v: Volet) => void; onClose: () => void; onOpen: (t: Tx) => void }) {
  const { serie, loading } = usePosteSerie(ctx, id);
  const keys = ctx.data.mois;
  const hasChildren = detailsChildren(ctx, id);
  const sub = useApi<Stats>(
    hasChildren && serie ? `/api/stats?${qs({ from: ctx.from, to: ctx.to, accounts: ctx.account, personnes: ctx.personnes, categories: [id], q: ctx.q.trim() })}&_v=${ctx.version}` : null,
  );
  if (!serie) return <Shell title="Poste" onClose={onClose}><p className="caption">{loading ? 'Chargement…' : 'Ce poste n’a rien sur la période.'}</p></Shell>;
  const total = ctx.list.reduce((s, c) => s + c.total, 0);
  const complete = serie.mois.map((v, i) => ({ v, k: keys[i] })).filter((x) => !isPartial(x.k));
  const average = avg(complete.map((x) => x.v));
  const prevSerie = ctx.previous ? (ctx.previous[ctx.sens].find((c) => c.id === id) ?? null) : null;
  const subs = (sub.data ? sub.data[ctx.sens] : []).filter((s) => s.total > 0);
  const subMax = Math.max(1, ...subs.flatMap((s) => s.mois));
  const unit = ctx.data.pas === 'jour' ? 'jour' : 'mois';
  const ix = ctx.list.indexOf(serie);
  // Sous-catégorie ouverte depuis son poste : pas dans la liste, on remonte vers le parent.
  const parentId = ix < 0 && id !== null ? (ctx.meta?.categories.find((c) => c.id === id)?.parent_id ?? null) : null;
  return (
    <Shell
      title={
        parentId != null && serie.parent ? (
          <>
            <button type="button" className="link-btn" onClick={() => go({ kind: 'poste', id: parentId })}>
              {serie.parent}
            </button>{' '}
            › {serie.nom}
          </>
        ) : (
          serie.nom
        )
      }
      sub={
        <>
          {euros(serie.total)} sur la période · {euros(average)} par {unit} · {total ? Math.round((serie.total / total) * 100) : 0} % {ctx.sens === 'depenses' ? 'des dépenses' : 'des revenus'}
          {ctx.reference === 'n1' && ctx.previous ? (
            <>
              {' '}
              · <Delta value={serie.total} base={prevSerie?.total ?? 0} suffix="vs N-1" />
            </>
          ) : null}
        </>
      }
      nav={
        ix < 0
          ? undefined
          : {
              prev: ix > 0 ? () => go({ kind: 'poste', id: ctx.list[ix - 1].id }) : undefined,
              next: ix < ctx.list.length - 1 ? () => go({ kind: 'poste', id: ctx.list[ix + 1].id }) : undefined,
            }
      }
      onClose={onClose}
    >
      {subs.length > 1 ? (
        <section className="an-psection">
          <h3 className="an-psection-title">Sous-catégories <span className="caption">même échelle, un clic pour zoomer</span></h3>
          <div className="an-multiples">
            {subs.map((s) => (
              <button key={String(s.id)} type="button" className="an-multiple" onClick={() => go({ kind: 'poste', id: s.id === null ? id : s.id })} title={`Zoomer sur ${s.nom}`}>
                <span className="an-multiple-name">{s.nom.replace(/ \(sans sous-catégorie\)$/, ' (autre)')}</span>
                <span className="caption">
                  {euros(s.total)} · {serie.total ? Math.round((s.total / serie.total) * 100) : 0} %
                </span>
                <MiniBarsScaled values={s.mois} max={subMax} keys={keys} />
              </button>
            ))}
          </div>
        </section>
      ) : null}
      <section className="an-psection">
        <h3 className="an-psection-title">{ctx.sens === 'depenses' ? 'Par commerçant' : 'Par origine'} <span className="caption">opérations au même libellé regroupées</span></h3>
        <GroupesBlock ctx={ctx} params={txParams(ctx, id, firstDay(ctx.from), endDay(ctx.to))} onOpen={onOpen} showCategory={hasChildren} />
      </section>
      <section className="an-psection">
        <h3 className="an-psection-title">Plus grosses opérations de la période</h3>
        <TxBlock ctx={ctx} params={{ ...txParams(ctx, id, firstDay(ctx.from), endDay(ctx.to)), ...biggest(ctx.sens) }} onOpen={onOpen} showCategory={hasChildren} step={5} />
      </section>
    </Shell>
  );
}

/** Colonnes de sous-catégories sur une échelle commune, pour les comparer entre elles. */
function MiniBarsScaled({ values, max, keys }: { values: number[]; max: number; keys: string[] }) {
  return (
    <span className="an-mb an-mb-plain" style={{ height: 40 }} aria-hidden="true">
      {values.map((v, i) => (
        <span key={keys[i]} className="an-mb-col">
          <span className={isPartial(keys[i]) ? 'an-mb-bar is-partial' : 'an-mb-bar'} style={{ height: `${Math.max(v > 0 ? 3 : 0, (v / max) * 100)}%` }} />
        </span>
      ))}
    </span>
  );
}

// ---------------------------------------------------------------- Un poste sur un mois
function CasePanel({ ctx, id, k, go, onClose, onOpen }: { ctx: PanelContext; id: number | null; k: string; go: (v: Volet) => void; onClose: () => void; onOpen: (t: Tx) => void }) {
  const { serie, loading } = usePosteSerie(ctx, id);
  const keys = ctx.data.mois;
  const i = keys.indexOf(k);
  const [from, to] = clipRange(ctx, k);
  const hasChildren = detailsChildren(ctx, id);
  const params = { ...txParams(ctx, id, from, to), ...biggest(ctx.sens) };
  const { data, error } = useTx(ctx, hasChildren ? { ...params, pageSize: 200 } : null);
  if (!serie) return <Shell title="Poste" onClose={onClose}><p className="caption">{loading ? 'Chargement…' : 'Ce poste n’a rien sur la période.'}</p></Shell>;
  const v = serie.mois[i] ?? 0;
  const prevSerie = ctx.previous ? (ctx.previous[ctx.sens].find((c) => c.id === id)?.mois ?? []) : null;
  const base = referenceAt(serie.mois, keys, i, ctx.reference, prevSerie);
  // Opérations regroupées par sous-catégorie, les groupes les plus lourds d'abord.
  const groups = new Map<string, Tx[]>();
  for (const t of data?.rows ?? []) {
    const g = t.categorie_parent_nom ? (t.categorie_nom ?? '') : 'Directement dans la catégorie';
    groups.set(g, [...(groups.get(g) ?? []), t]);
  }
  const sorted = [...groups.entries()].map(([nom, rows]) => ({ nom, rows, sum: rows.reduce((s, t) => s + Math.abs(t.montant), 0) })).sort((a, b) => b.sum - a.sum);
  return (
    <Shell
      title={`${serie.nom} · ${keyLabel(k, true)}`}
      sub={
        <>
          {euros(v)}
          {isPartial(k) ? ' · mois en cours' : ''} <Delta value={v} base={base} suffix={ctx.reference === 'n1' ? 'vs N-1' : 'vs moy.'} />
        </>
      }
      nav={{ prev: i > 0 ? () => go({ kind: 'case', id, key: keys[i - 1] }) : undefined, next: i < keys.length - 1 ? () => go({ kind: 'case', id, key: keys[i + 1] }) : undefined }}
      onClose={onClose}
    >
      <button type="button" className="an-mini-evo" onClick={() => go({ kind: 'poste', id })} title={`${serie.nom} sur toute la période`}>
        <span className="caption">{serie.nom} sur la période</span>
        <MiniBars values={serie.mois} keys={keys} selected={i} focus={i} height={40} label={`${serie.nom} sur la période`} />
      </button>
      {hasChildren ? (
        error ? (
          <Alert tone="danger" title="Opérations indisponibles">{error}</Alert>
        ) : !data ? (
          <p className="caption">Chargement…</p>
        ) : !data.rows.length ? (
          <p className="caption">Aucune opération.</p>
        ) : (
          <>
            {sorted.map((g) => (
              <section key={g.nom} className="an-group">
                <header className="an-group-head">
                  <span className="label">{g.nom}</span>
                  <span className="bd-amount">{formatCents(g.sum)}</span>
                </header>
                <TxRows rows={g.rows} onOpen={onOpen} />
              </section>
            ))}
            <div className="an-more">
              <span className="caption">{data.total} opération{data.total > 1 ? 's' : ''}</span>
              <button type="button" className="bd-btn bd-btn-quiet bd-btn-sm" onClick={() => openTransactions(params)}>
                <ExternalLink size={14} aria-hidden="true" /> Transactions
              </button>
            </div>
          </>
        )
      ) : (
        <GroupesBlock ctx={ctx} params={txParams(ctx, id, from, to)} onOpen={onOpen} />
      )}
    </Shell>
  );
}

// ---------------------------------------------------------------- Opérations trouvées par la recherche
/** Les opérations que la recherche fait compter dans les chiffres, pour les contrôler ; les plus gros montants d'abord. */
function SearchPanel({ ctx, onClose, onOpen }: { ctx: PanelContext; onClose: () => void; onOpen: (t: Tx) => void }) {
  const params = { ...txParams(ctx, undefined, firstDay(ctx.from), endDay(ctx.to)), ...biggest(ctx.sens) };
  const { data, error, loading } = useTx(ctx, { ...params, pageSize: 50 });
  return (
    <Shell
      title={`Recherche « ${ctx.q} »`}
      sub={
        data ? (
          <>
            {data.total} opération{data.total > 1 ? 's' : ''} sur la période
            {ctx.sens === 'depenses' && data.totaux.depenses ? ` · ${euros(data.totaux.depenses)}` : ''}
            {ctx.sens === 'revenus' && data.totaux.revenus ? ` · ${euros(data.totaux.revenus)}` : ''}
          </>
        ) : loading ? (
          'Recherche…'
        ) : null
      }
      onClose={onClose}
    >
      {error ? <Alert tone="danger" title="Recherche impossible">{error}</Alert> : null}
      {data && !data.rows.length ? <p className="caption">Aucune opération ne correspond sur cette période.</p> : null}
      {data && data.rows.length ? (
        <>
          <TxRows rows={data.rows} showCategory onOpen={onOpen} />
          <div className="an-more">
            <span className="caption">{data.rows.length < data.total ? `${data.rows.length} premières sur ${data.total}` : ''}</span>
            <button type="button" className="bd-btn bd-btn-quiet bd-btn-sm" onClick={() => openTransactions(params)}>
              <ExternalLink size={14} aria-hidden="true" /> Transactions
            </button>
          </div>
        </>
      ) : null}
    </Shell>
  );
}

export function AnalysePanel({ ctx, volet, go, onClose, onOpen }: { ctx: PanelContext; volet: Volet; go: (v: Volet) => void; onClose: () => void; onOpen: (t: Tx) => void }) {
  switch (volet.kind) {
    case 'mois':
      return <MonthPanel ctx={ctx} k={volet.key} go={go} onClose={onClose} onOpen={onOpen} />;
    case 'poste':
      return <PostePanel key={String(volet.id)} ctx={ctx} id={volet.id} go={go} onClose={onClose} onOpen={onOpen} />;
    case 'case':
      return <CasePanel key={`${volet.id}-${volet.key}`} ctx={ctx} id={volet.id} k={volet.key} go={go} onClose={onClose} onOpen={onOpen} />;
    case 'recherche':
      return <SearchPanel ctx={ctx} onClose={onClose} onOpen={onOpen} />;
  }
}
