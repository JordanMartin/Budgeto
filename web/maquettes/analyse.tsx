/* Maquettes statiques de la refonte de l'écran Analyse (non livrées dans l'app). ?v=a1|a2|b1|b2 [&theme=dark] */
import { createRoot } from 'react-dom/client';
import type { ReactNode } from 'react';
import { ArrowDownRight, ArrowUpRight, ChevronDown, ChevronLeft, ChevronRight, ExternalLink, Minus, Plus, X } from 'lucide-react';
import '../src/ds/tokens.css';
import '../src/ds/components.css';
import '../src/app.css';
import './analyse.css';
import { AppNav, Button, FilterChip, Panel, Segmented } from '../src/ds';

const params = new URLSearchParams(location.search);
const V = params.get('v') ?? 'a1';
document.documentElement.dataset.theme = params.get('theme') === 'dark' ? 'dark' : 'light';

// ------------------------------------------------------------------ Données de démonstration (12 mois)
const MOIS = ['déc.', 'janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.'];
const MOIS_LONG = ['décembre 2025', 'janvier 2026', 'février 2026', 'mars 2026', 'avril 2026', 'mai 2026', 'juin 2026', 'juillet 2026', 'août 2026', 'septembre 2026', 'octobre 2026', 'novembre 2026'];
const NOV = 11;

interface Cat { nom: string; v: number[]; subs?: { nom: string; v: number[] }[] }
const CATS: Cat[] = [
  { nom: 'Logement', v: [1262, 1288, 1271, 1236, 1198, 1172, 1160, 1158, 1161, 1170, 1214, 1247], subs: [
    { nom: 'Loyer', v: Array(12).fill(950) },
    { nom: 'Énergie', v: [262, 288, 271, 236, 198, 172, 160, 158, 161, 170, 214, 247] },
  ] },
  { nom: 'Alimentation', v: [742, 668, 641, 702, 688, 715, 731, 664, 598, 709, 726, 846], subs: [
    { nom: 'Courses', v: [528, 512, 498, 531, 520, 529, 534, 471, 402, 538, 541, 566] },
    { nom: 'Restaurants', v: [168, 118, 106, 132, 128, 146, 158, 162, 168, 131, 142, 238] },
    { nom: 'Boulangerie', v: [46, 38, 37, 39, 40, 40, 39, 31, 28, 40, 43, 42] },
  ] },
  { nom: 'Transports', v: [312, 296, 288, 334, 301, 318, 342, 486, 642, 318, 309, 297], subs: [
    { nom: 'Carburant', v: [186, 172, 164, 198, 176, 188, 204, 312, 418, 190, 181, 172] },
    { nom: 'Transports en commun', v: [86, 86, 86, 86, 86, 86, 86, 86, 86, 86, 86, 86] },
    { nom: 'Péages et parking', v: [40, 38, 38, 50, 39, 44, 52, 88, 138, 42, 42, 39] },
  ] },
  { nom: 'Loisirs', v: [218, 164, 142, 196, 238, 264, 312, 684, 742, 186, 204, 228] },
  { nom: 'Shopping', v: [688, 212, 268, 194, 246, 228, 301, 286, 214, 352, 248, 394] },
  { nom: 'Impôts et taxes', v: [0, 0, 0, 0, 0, 0, 0, 0, 0, 1184, 0, 0] },
  { nom: 'Santé', v: [64, 148, 92, 58, 212, 74, 66, 48, 92, 138, 76, 112] },
  { nom: 'Abonnements', v: [94, 94, 94, 94, 94, 94, 94, 94, 94, 106, 106, 106] },
  { nom: 'Cadeaux', v: [412, 24, 48, 0, 36, 82, 0, 64, 0, 42, 38, 96] },
  { nom: 'Sans catégorie', v: [42, 68, 31, 54, 22, 47, 39, 61, 88, 24, 52, 84] },
];
const sum = (a: number[]) => a.reduce((s, x) => s + x, 0);
const avg = (a: number[]) => sum(a) / a.length;
const TOTAUX = MOIS.map((_, i) => sum(CATS.map((c) => c.v[i])));
const RANKED = [...CATS].sort((a, b) => sum(b.v) - sum(a.v));

const eur0 = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
const eur2 = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });
const e0 = (x: number) => eur0.format(Math.round(x));
const e2 = (x: number) => eur2.format(x);
const k = (x: number) => (x >= 1000 ? `${(x / 1000).toFixed(1).replace('.', ',')} k` : String(Math.round(x)));
const pct = (x: number, ref: number) => Math.round(((x - ref) / ref) * 100);

const TX_ALIM = [
  { d: '28/11', l: 'Carrefour Market', raw: 'CARTE 27/11 CARREFOUR MARKET LYON 3', s: 'Courses', m: 87.42 },
  { d: '27/11', l: 'Le Comptoir des Halles', raw: 'CARTE 26/11 SUMUP *COMPTOIR HALLES', s: 'Restaurants', m: 64.5 },
  { d: '25/11', l: 'Picard', raw: 'CARTE 24/11 PICARD SURGELES 0412', s: 'Courses', m: 42.18 },
  { d: '22/11', l: 'Uber Eats', raw: 'CARTE 21/11 UBER *EATS PENDING', s: 'Restaurants', m: 31.9 },
  { d: '21/11', l: 'Lidl', raw: 'CARTE 20/11 LIDL 1784', s: 'Courses', m: 58.07 },
  { d: '19/11', l: 'Brasserie du Parc (anniversaire)', raw: 'CARTE 18/11 ZETTLE *BRASSERIE PARC', s: 'Restaurants', m: 96.0 },
  { d: '18/11', l: 'Boulangerie Paul', raw: 'CARTE 18/11 PAUL GARE PART DIEU', s: 'Boulangerie', m: 8.6 },
  { d: '15/11', l: 'Carrefour Market', raw: 'CARTE 14/11 CARREFOUR MARKET LYON 3', s: 'Courses', m: 112.35 },
];

// ------------------------------------------------------------------ Habillage
function Shell({ children, wide }: { children: ReactNode; wide?: boolean }) {
  return (
    <div className="app">
      <AppNav
        active="analyse"
        onSelect={() => {}}
        items={[
          { id: 'accueil', label: 'Accueil', icon: 'home' },
          { id: 'transactions', label: 'Transactions', icon: 'list' },
          { id: 'analyse', label: 'Analyse', icon: 'chart' },
          { id: 'budget', label: 'Budget', icon: 'budget' },
          { id: 'comptes', label: 'Comptes', icon: 'wallet' },
          { id: 'anomalies', label: 'Anomalies', icon: 'alert' },
          { id: 'configuration', label: 'Configuration', icon: 'settings' },
        ]}
      />
      <main className={wide ? 'main mq-main-wide' : 'main'}>{children}</main>
    </div>
  );
}

const PERIODES = [
  { value: '6m', label: '6 mois' },
  { value: '12m', label: '12 mois' },
  { value: 'annee', label: 'Cette année' },
  { value: 'annee-1', label: 'Année dernière' },
  { value: 'perso', label: 'Personnalisée' },
];

function Head({ sub, crumbs }: { sub: string; crumbs?: ReactNode }) {
  return (
    <>
      <header className="page-head">
        <div className="page-head-text">
          {crumbs}
          <h1 className="page-title">Analyse</h1>
          <p className="page-sub">{sub}</p>
        </div>
      </header>
      <div className="analyse-filters">
        <Segmented label="Période" options={PERIODES} value="12m" onChange={() => {}} />
        <select className="bd-input select-inline" aria-label="Compte" defaultValue="">
          <option value="">Tous les comptes</option>
        </select>
        <FilterChip label="Catégories" />
        <span className="mq-spacer" />
        <Segmented label="Sens" options={[{ value: 'd', label: 'Dépenses' }, { value: 'r', label: 'Revenus' }]} value="d" onChange={() => {}} />
      </div>
    </>
  );
}

/** Écart à la moyenne : texte + flèche, jamais la couleur seule. Au-delà de +15 % : ton « warning ». */
function Delta({ v, base: r, short }: { v: number; base: number; short?: boolean }) {
  if (r === 0) return <span className="mq-delta muted">{v ? 'inhabituel' : '—'}</span>;
  const p = pct(v, r);
  const Icon = p > 3 ? ArrowUpRight : p < -3 ? ArrowDownRight : Minus;
  const tone = p > 15 ? 'mq-delta-up' : 'muted';
  return (
    <span className={`mq-delta ${tone}`}>
      <Icon size={14} strokeWidth={2} aria-hidden />
      {p > 0 ? '+' : p < 0 ? '−' : ''}
      {Math.abs(p)} %{short ? '' : ' vs moy.'}
    </span>
  );
}

// ------------------------------------------------------------------ Graphiques (SVG)
function Bars({ values, labels, height = 160, hi, avgLine, faded, showValues }: {
  values: number[]; labels: string[]; height?: number; hi?: number; avgLine?: number; faded?: boolean; showValues?: 'hi' | 'all';
}) {
  const W = 100 * values.length;
  const top = 22;
  const H = height;
  const max = Math.max(...values, avgLine ?? 0) * 1.08 || 1;
  const y = (v: number) => H - (v / max) * (H - top);
  const bw = 56;
  return (
    <div className="mq-barsbox">
      <svg className="mq-bars" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" style={{ height: H }}>
        <line x1={0} x2={W} y1={H} y2={H} className="mq-axis" vectorEffect="non-scaling-stroke" />
        {values.map((v, i) => {
          const x = i * 100 + (100 - bw) / 2;
          const h = Math.max(H - y(v), v > 0 ? 2 : 0);
          const cls = hi === undefined ? 'mq-bar' : i === hi ? 'mq-bar mq-bar-hi' : faded ? 'mq-bar mq-bar-dim' : 'mq-bar';
          return <rect key={i} x={x} y={H - h} width={bw} height={h} rx={4} className={cls} />;
        })}
        {avgLine !== undefined ? <line x1={0} x2={W} y1={y(avgLine)} y2={y(avgLine)} className="mq-avg" vectorEffect="non-scaling-stroke" /> : null}
      </svg>
      {showValues
        ? values.map((v, i) =>
            showValues === 'all' || i === hi ? (
              <span key={i} className="mq-val" style={{ left: `${((i + 0.5) / values.length) * 100}%`, top: y(v) - 18 }}>
                {e0(v)}
              </span>
            ) : null,
          )
        : null}
      <div className="mq-ticks" style={{ gridTemplateColumns: `repeat(${values.length}, 1fr)` }}>
        {labels.map((l, i) => (
          <span key={i} className={i === hi ? 'mq-tick-hi' : undefined}>{l}</span>
        ))}
      </div>
    </div>
  );
}

/** Graphique en barres avec légende HTML de la ligne de moyenne (le SVG est étiré, le texte reste en HTML). */
function BarsCard({ values, hi, height, faded, legend }: { values: number[]; hi?: number; height?: number; faded?: boolean; legend?: ReactNode }) {
  return (
    <div className="mq-chart">
      <Bars values={values} labels={MOIS} hi={hi} avgLine={avg(values)} height={height} faded={faded} />
      <div className="mq-chart-legend caption">
        <span className="mq-key mq-key-bar" /> Dépenses du mois <span className="mq-key mq-key-avg" /> Moyenne : {e0(avg(values))}
        {legend}
      </div>
    </div>
  );
}

function Spark({ values, w = 96, h = 24, hi }: { values: number[]; w?: number; h?: number; hi?: number }) {
  const max = Math.max(...values) || 1;
  const pts = values.map((v, i) => [2 + (i * (w - 4)) / (values.length - 1), h - 2 - (v / max) * (h - 4)]);
  const last = hi ?? values.length - 1;
  return (
    <svg width={w} height={h} className="mq-spark" aria-hidden>
      <polyline points={pts.map((p) => p.join(',')).join(' ')} />
      <circle cx={pts[last][0]} cy={pts[last][1]} r={2.5} />
    </svg>
  );
}

function Lines({ a, b }: { a: { nom: string; v: number[] }; b: { nom: string; v: number[] } }) {
  const W = 500;
  const H = 150;
  const max = Math.max(...a.v, ...b.v) * 1.1;
  const p = (vs: number[]) => vs.map((v, i) => `${30 + (i * (W - 130)) / 11},${H - (v / max) * (H - 16)}`).join(' ');
  const end = (vs: number[]) => H - (vs[11] / max) * (H - 16);
  const ticks = [0, 250, 500, 750];
  return (
    <svg className="mq-lines" viewBox={`0 0 ${W} ${H + 24}`}>
      {ticks.map((t) => (
        <g key={t}>
          <line x1={30} x2={W - 100} y1={H - (t / max) * (H - 16)} y2={H - (t / max) * (H - 16)} className={t ? 'mq-grid' : 'mq-axis'} />
        </g>
      ))}
      <polyline points={p(a.v)} className="mq-line mq-line-1" />
      <polyline points={p(b.v)} className="mq-line mq-line-2" />
      {a.v.map((v, i) => <circle key={'a' + i} cx={30 + (i * (W - 130)) / 11} cy={H - (v / max) * (H - 16)} r={3.5} className="mq-dot-1" />)}
      {b.v.map((v, i) => <rect key={'b' + i} x={26 + (i * (W - 130)) / 11} y={H - (v / max) * (H - 16) - 4} width={7} height={7} className="mq-dot-2" />)}
      <text x={W - 92} y={end(a.v) + 4} className="mq-direct">{a.nom}</text>
      <text x={W - 92} y={end(b.v) + 4} className="mq-direct">{b.nom}</text>
      {MOIS.map((m, i) => (
        <text key={m} x={30 + (i * (W - 130)) / 11} y={H + 18} className="mq-tick" textAnchor="middle">{m}</text>
      ))}
    </svg>
  );
}

// ------------------------------------------------------------------ Direction A : tableau croisé + panneau latéral
function Heatmap({ col, row, expanded, compact }: { col?: number; row?: string; expanded?: string; compact?: boolean }) {
  const maxTot = Math.max(...TOTAUX);
  const rows: { cat: Cat; sub?: { nom: string; v: number[] } }[] = [];
  for (const c of RANKED) {
    rows.push({ cat: c });
    if (c.nom === expanded) for (const s of c.subs ?? []) rows.push({ cat: c, sub: s });
  }
  return (
    <div className="mq-heat-wrap">
      <table className={compact ? 'mq-heat mq-heat-compact' : 'mq-heat'}>
        <thead>
          <tr className="mq-heat-bars">
            <th />
            {TOTAUX.map((t, i) => (
              <th key={i} className={i === col ? 'mq-col-on' : undefined}>
                <div className="mq-minibar"><span style={{ height: `${(t / maxTot) * 100}%` }} /></div>
              </th>
            ))}
            <th colSpan={3} />
          </tr>
          <tr>
            <th className="mq-heat-cat">Catégorie</th>
            {MOIS.map((m, i) => (
              <th key={m} className={i === col ? 'mq-col-on mq-heat-m' : 'mq-heat-m'}>
                {m}
                <span className="mq-heat-tot">{k(TOTAUX[i])}</span>
              </th>
            ))}
            <th className="bd-num">Total</th>
            <th className="bd-num">Moy. / mois</th>
            <th className="bd-num">3 der. mois</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ cat, sub }) => {
            const vals = sub ? sub.v : cat.v;
            const a = avg(vals);
            const recent = avg(vals.slice(9));
            const isSel = !sub && cat.nom === row;
            return (
              <tr key={cat.nom + (sub?.nom ?? '')} className={[sub ? 'mq-heat-sub' : '', isSel ? 'mq-row-on' : ''].join(' ')}>
                <th className="mq-heat-cat" scope="row">
                  {sub ? null : cat.subs ? (
                    cat.nom === expanded ? <ChevronDown size={14} className="mq-chev" /> : <ChevronRight size={14} className="mq-chev" />
                  ) : (
                    <span className="mq-chev-sp" />
                  )}
                  <span className={cat.nom === 'Sans catégorie' ? 'bd-cat-none' : undefined}>{sub ? sub.nom : cat.nom}</span>
                </th>
                {vals.map((v, i) => {
                  // Intensité relative à l'habitude de la catégorie : la moyenne donne une teinte moyenne, un pic ressort foncé.
                  const p = v ? Math.min(84, 8 + (v / (a || 1)) * 30) : 0;
                  return (
                    <td
                      key={i}
                      className={[i === col ? 'mq-col-on' : '', p > 50 ? 'mq-cell-dark' : '', !v ? 'mq-cell-zero' : ''].join(' ')}
                      style={{ ['--p' as string]: `${p}%` }}
                      title={`${sub?.nom ?? cat.nom} · ${MOIS_LONG[i]} : ${e2(v)}`}
                    >
                      {v ? k(v) : '·'}
                    </td>
                  );
                })}
                <td className="bd-num mq-strong">{e0(sum(vals))}</td>
                <td className="bd-num">{e0(a)}</td>
                <td className="bd-num">
                  <Delta v={recent} base={a} short />
                </td>
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr>
            <th className="mq-heat-cat">Total</th>
            {TOTAUX.map((t, i) => (
              <td key={i} className={i === col ? 'mq-col-on bd-num' : 'bd-num'}>{k(t)}</td>
            ))}
            <td className="bd-num mq-strong">{e0(sum(TOTAUX))}</td>
            <td className="bd-num">{e0(avg(TOTAUX))}</td>
            <td className="bd-num"><Delta v={avg(TOTAUX.slice(9))} base={avg(TOTAUX)} short /></td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function SynthStats() {
  const maxI = TOTAUX.indexOf(Math.max(...TOTAUX));
  const recurrent = sum(CATS[0].v) + sum(CATS[7].v) + 12 * 86; // charges fixes suivies (V3) : loyer, énergie, abonnements, pass transport
  return (
    <div className="stats">
      <div className="bd-stat"><span className="bd-stat-label">Dépenses sur 12 mois</span><span className="bd-stat-value"><span className="bd-amount bd-amount-lg">{e0(sum(TOTAUX))}</span></span><span className="bd-stat-hint">{e0(avg(TOTAUX))} par mois en moyenne</span></div>
      <div className="bd-stat"><span className="bd-stat-label">Mois le plus cher</span><span className="bd-stat-value"><span className="bd-amount bd-amount-lg">{e0(TOTAUX[maxI])}</span></span><span className="bd-stat-hint">{MOIS_LONG[maxI]} · Impôts et taxes</span></div>
      <div className="bd-stat"><span className="bd-stat-label">3 derniers mois</span><span className="bd-stat-value"><span className="bd-amount bd-amount-lg">{e0(avg(TOTAUX.slice(9)))}</span> <span className="mq-stat-delta"><Delta v={avg(TOTAUX.slice(9))} base={avg(TOTAUX)} short /></span></span><span className="bd-stat-hint">par mois, contre {e0(avg(TOTAUX))} sur la période</span></div>
      <div className="bd-stat"><span className="bd-stat-label">Charges fixes</span><span className="bd-stat-value"><span className="bd-amount bd-amount-lg">{Math.round((recurrent / sum(TOTAUX)) * 100)} %</span></span><span className="bd-stat-hint">des dépenses · le reste est pilotable</span></div>
    </div>
  );
}

function Drawer({ title, sub, nav, children }: { title: string; sub: ReactNode; nav?: boolean; children: ReactNode }) {
  return (
    <aside className="mq-drawer" aria-label={title}>
      <header className="mq-drawer-head">
        <div>
          <h2 className="heading mq-m0">{title}</h2>
          <p className="caption mq-m0">{sub}</p>
        </div>
        <div className="row">
          {nav ? (
            <>
              <button className="bd-btn bd-btn-quiet bd-btn-sm" aria-label="Mois précédent"><ChevronLeft size={16} /></button>
              <button className="bd-btn bd-btn-quiet bd-btn-sm" aria-label="Mois suivant"><ChevronRight size={16} /></button>
            </>
          ) : null}
          <button className="bd-btn bd-btn-quiet bd-btn-sm" aria-label="Fermer"><X size={16} /></button>
        </div>
      </header>
      <div className="mq-drawer-body">{children}</div>
    </aside>
  );
}

/** Barre horizontale du mois + repère de la moyenne de la catégorie. */
function MonthBar({ v, a, max }: { v: number; a: number; max: number }) {
  return (
    <span className="mq-mbar">
      <span className="mq-mbar-fill" style={{ width: `${(v / max) * 100}%` }} />
      {a ? <span className="mq-mbar-avg" style={{ left: `${(a / max) * 100}%` }} title={`Moyenne ${e0(a)}`} /> : null}
    </span>
  );
}

function TxList({ rows, sub }: { rows: typeof TX_ALIM; sub?: boolean }) {
  return (
    <ul className="mq-tx">
      {rows.map((t, i) => (
        <li key={i}>
          <span className="mq-tx-date">{t.d}</span>
          <span className="mq-tx-label">
            <span>{t.l}</span>
            <span className="bd-tx-raw">{t.raw}</span>
          </span>
          {sub ? <span className="mq-tx-sub">{t.s}</span> : null}
          <span className="bd-amount">{e2(-t.m).replace('-', '−')}</span>
        </li>
      ))}
    </ul>
  );
}

function A0() {
  return (
    <Shell wide>
      <Head sub="De déc. 2025 à nov. 2026 · hors règlements carte et transferts internes" />
      <SynthStats />
      <Panel
        title="Dépenses par catégorie et par mois"
        subtitle="Plus la case est foncée, plus le mois dépasse l’habitude de la catégorie. Cliquez un mois, une catégorie ou une case pour ouvrir son détail à droite."
        actions={<span className="mq-heat-legend caption">habituel <span className="mq-ramp" /> au-dessus</span>}
      >
        <Heatmap />
      </Panel>
    </Shell>
  );
}

function A1() {
  const month = RANKED.map((c) => ({ c, v: c.v[NOV], a: avg(c.v.slice(0, 11)) })).filter((x) => x.v > 0);
  const max = Math.max(...month.map((x) => Math.max(x.v, x.a)));
  return (
    <Shell wide>
      <Head sub="De déc. 2025 à nov. 2026 · hors règlements carte et transferts internes" />
      <SynthStats />
      <div className="mq-with-drawer">
        <Panel title="Dépenses par catégorie et par mois" subtitle="Plus la case est foncée, plus le mois dépasse l’habitude de la catégorie. Cliquez un mois, une catégorie ou une case.">
          <Heatmap col={NOV} compact />
        </Panel>
        <Drawer title="Novembre 2026" nav sub={<>{e0(TOTAUX[NOV])} de dépenses · <Delta v={TOTAUX[NOV]} base={avg(TOTAUX.slice(0, 11))} /></>}>
          <div className="mq-legend-row caption">
            <span className="mq-key mq-key-bar" /> novembre <span className="mq-key mq-key-tick" /> moyenne des 11 mois précédents
          </div>
          <ul className="mq-mlist">
            {month.map(({ c, v, a }) => (
              <li key={c.nom} className={c.nom === 'Alimentation' ? 'mq-mlist-open' : undefined}>
                <div className="mq-mlist-row">
                  <span className="mq-mlist-name">
                    {c.nom === 'Alimentation' ? <ChevronDown size={14} className="mq-chev" /> : <ChevronRight size={14} className="mq-chev" />}
                    {c.nom}
                  </span>
                  <MonthBar v={v} a={a} max={max} />
                  <span className="bd-amount mq-mlist-v">{e0(v)}</span>
                  <Delta v={v} base={a} short />
                </div>
                {c.nom === 'Alimentation' ? (
                  <div className="mq-mlist-detail">
                    <div className="mq-subchips">
                      {c.subs!.map((s) => (
                        <span key={s.nom} className="mq-subchip">
                          {s.nom} <b>{e0(s.v[NOV])}</b> <Delta v={s.v[NOV]} base={avg(s.v.slice(0, 11))} short />
                        </span>
                      ))}
                    </div>
                    <TxList rows={TX_ALIM.slice(0, 6)} sub />
                    <div className="mq-more">
                      <span className="caption">6 sur 23 opérations</span>
                      <button className="bd-btn bd-btn-quiet bd-btn-sm">Tout afficher</button>
                      <button className="bd-btn bd-btn-quiet bd-btn-sm"><ExternalLink size={14} /> Transactions</button>
                    </div>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        </Drawer>
      </div>
    </Shell>
  );
}

function A2() {
  const c = CATS[1];
  const max = Math.max(...c.subs!.flatMap((s) => s.v));
  return (
    <Shell wide>
      <Head sub="De déc. 2025 à nov. 2026 · hors règlements carte et transferts internes" />
      <SynthStats />
      <div className="mq-with-drawer">
        <Panel title="Dépenses par catégorie et par mois" subtitle="Plus la case est foncée, plus le mois dépasse l’habitude de la catégorie. Cliquez un mois, une catégorie ou une case.">
          <Heatmap row="Alimentation" expanded="Alimentation" compact />
        </Panel>
        <Drawer title="Alimentation" sub={<>{e0(sum(c.v))} sur 12 mois · {e0(avg(c.v))} par mois · {Math.round((sum(c.v) / sum(TOTAUX)) * 100)} % des dépenses</>}>
          <div className="mq-drawer-section">
            <div className="mq-section-head">
              <span className="label">Évolution mensuelle</span>
              <span className="bd-chip bd-chip-sm"><Plus size={14} /> Comparer</span>
            </div>
            <BarsCard values={c.v} hi={NOV} height={130} />
            <div className="mq-kpis">
              <div><span className="caption">Plus haut</span><b>{e0(Math.max(...c.v))}</b><span className="caption">nov. 2026</span></div>
              <div><span className="caption">Plus bas</span><b>{e0(Math.min(...c.v))}</b><span className="caption">août 2026</span></div>
              <div><span className="caption">3 derniers mois</span><b>{e0(avg(c.v.slice(9)))}</b><Delta v={avg(c.v.slice(9))} base={avg(c.v)} short /></div>
            </div>
          </div>
          <div className="mq-drawer-section">
            <div className="mq-section-head">
              <span className="label">Sous-catégories, même échelle</span>
            </div>
            <div className="mq-multiples">
              {c.subs!.map((s) => (
                <div key={s.nom} className="mq-multiple">
                  <div className="mq-multiple-head">
                    <span>{s.nom}</span>
                    <span className="bd-amount">{e0(avg(s.v))} / mois</span>
                  </div>
                  <MiniBars values={s.v} max={max} hi={NOV} />
                </div>
              ))}
            </div>
          </div>
          <div className="mq-drawer-section">
            <div className="mq-section-head">
              <span className="label">Plus grosses opérations sur 12 mois</span>
            </div>
            <TxList
              sub
              rows={[
                { d: '12/12/25', l: 'Traiteur Maison Pignol (réveillon)', raw: 'CARTE 11/12 MAISON PIGNOL LYON', s: 'Restaurants', m: 148.0 },
                { d: '14/11/26', l: 'Carrefour Market', raw: 'CARTE 14/11 CARREFOUR MARKET LYON 3', s: 'Courses', m: 112.35 },
                { d: '19/11/26', l: 'Brasserie du Parc (anniversaire)', raw: 'CARTE 18/11 ZETTLE *BRASSERIE PARC', s: 'Restaurants', m: 96.0 },
              ]}
            />
          </div>
        </Drawer>
      </div>
    </Shell>
  );
}

function MiniBars({ values, max, hi }: { values: number[]; max: number; hi?: number }) {
  return (
    <div className="mq-minibars">
      {values.map((v, i) => (
        <span key={i} className={i === hi ? 'mq-minibars-hi' : undefined} style={{ height: `${Math.max(2, (v / max) * 100)}%` }} title={`${MOIS_LONG[i]} : ${e0(v)}`} />
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ Direction B : frise + liste + détail
function Frise({ hi }: { hi?: number }) {
  return (
    <Panel
      title="Dépenses par mois"
      subtitle={hi === undefined ? 'Cliquez un mois pour l’analyser ; la période reste affichée pour garder le repère.' : 'Novembre est sélectionné. Cliquez à nouveau pour revenir aux 12 mois.'}
      actions={
        <div className="mq-frise-kpi">
          <span className="caption">Total</span> <b className="bd-amount">{e0(sum(TOTAUX))}</b>
          <span className="caption">Moyenne</span> <b className="bd-amount">{e0(avg(TOTAUX))}</b>
        </div>
      }
    >
      <div className="mq-chart">
        <Bars values={TOTAUX} labels={MOIS} hi={hi} faded={hi !== undefined} avgLine={avg(TOTAUX)} height={hi === undefined ? 150 : 110} showValues={hi === undefined ? undefined : 'hi'} />
        <div className="mq-chart-legend caption">
          <span className="mq-key mq-key-bar" /> Dépenses du mois <span className="mq-key mq-key-avg" /> Moyenne de la période
        </div>
      </div>
    </Panel>
  );
}

function B1() {
  const total = sum(TOTAUX);
  const a = CATS[1];
  const b = CATS[3];
  return (
    <Shell>
      <Head sub="De déc. 2025 à nov. 2026 · hors règlements carte et transferts internes" />
      <Frise />
      <div className="mq-split">
        <Panel title="Postes de dépense" subtitle="12 mois · triés par montant. La courbe montre chaque mois de la période.">
          <ul className="mq-postes">
            <li className="mq-postes-head caption">
              <span>Catégorie</span>
              <span>12 mois</span>
              <span className="bd-num">Total</span>
              <span className="bd-num">Par mois</span>
              <span>Part</span>
            </li>
            {RANKED.map((c) => (
              <li key={c.nom} className={c.nom === 'Alimentation' ? 'mq-postes-on' : c.nom === 'Loisirs' ? 'mq-postes-cmp' : undefined}>
                <span className={c.nom === 'Sans catégorie' ? 'bd-cat-none' : 'mq-postes-name'}>{c.nom}</span>
                <Spark values={c.v} />
                <span className="bd-amount bd-num">{e0(sum(c.v))}</span>
                <span className="bd-num muted">{e0(avg(c.v))}</span>
                <span className="mq-share">
                  <span className="mq-share-bar"><span style={{ width: `${(sum(c.v) / sum(RANKED[0].v)) * 100}%` }} /></span>
                  <span className="caption">{Math.round((sum(c.v) / total) * 100)} %</span>
                </span>
              </li>
            ))}
          </ul>
        </Panel>
        <Panel
          title="Alimentation"
          subtitle={<>{e0(sum(a.v))} sur 12 mois · {e0(avg(a.v))} par mois</>}
          actions={<button className="bd-btn bd-btn-quiet bd-btn-sm"><ExternalLink size={14} /> Transactions</button>}
        >
          <div className="stack">
            <div className="row">
              <span className="caption">Comparer avec</span>
              <FilterChip label="Loisirs" active onRemove={() => {}} />
              <span className="bd-chip"><Plus size={14} /> Ajouter</span>
            </div>
            <Lines a={a} b={b} />
            <div className="mq-chart-legend caption">
              <span className="mq-key mq-key-l1" /> Alimentation <span className="mq-key mq-key-l2" /> Loisirs
              <span className="mq-legend-note">Loisirs dépasse Alimentation en juillet et août (vacances).</span>
            </div>
            <div className="mq-kpis">
              <div><span className="caption">Alimentation, 3 der. mois</span><b>{e0(avg(a.v.slice(9)))}</b><Delta v={avg(a.v.slice(9))} base={avg(a.v)} short /></div>
              <div><span className="caption">Loisirs, 3 der. mois</span><b>{e0(avg(b.v.slice(9)))}</b><Delta v={avg(b.v.slice(9))} base={avg(b.v)} short /></div>
            </div>
            <div className="label">Sous-catégories d’Alimentation</div>
            <ul className="mq-sublist">
              {a.subs!.map((s) => (
                <li key={s.nom}>
                  <span>{s.nom}</span>
                  <Spark values={s.v} w={120} />
                  <span className="bd-amount bd-num">{e0(sum(s.v))}</span>
                  <Delta v={avg(s.v.slice(9))} base={avg(s.v)} short />
                </li>
              ))}
            </ul>
          </div>
        </Panel>
      </div>
    </Shell>
  );
}

function B2() {
  const month = RANKED.map((c) => ({ c, v: c.v[NOV], a: avg(c.v.slice(0, 11)) })).filter((x) => x.v > 0);
  const max = Math.max(...month.map((x) => Math.max(x.v, x.a)));
  const a = CATS[1];
  return (
    <Shell>
      <Head
        sub={`Novembre 2026 · ${e0(TOTAUX[NOV])} de dépenses`}
        crumbs={
          <nav className="mq-crumbs caption">
            <a>12 mois</a> <ChevronRight size={12} /> <span>Novembre 2026</span>
          </nav>
        }
      />
      <Frise hi={NOV} />
      <div className="mq-split">
        <Panel title="Postes de dépense en novembre" subtitle="Comparés à leur moyenne des 11 mois précédents (trait vertical).">
          <ul className="mq-mlist mq-mlist-b">
            {month.map(({ c, v, a: m }) => (
              <li key={c.nom} className={c.nom === 'Alimentation' ? 'mq-postes-on' : undefined}>
                <div className="mq-mlist-row">
                  <span className={c.nom === 'Sans catégorie' ? 'bd-cat-none mq-mlist-name' : 'mq-mlist-name'}>{c.nom}</span>
                  <MonthBar v={v} a={m} max={max} />
                  <span className="bd-amount mq-mlist-v">{e0(v)}</span>
                  <Delta v={v} base={m} short />
                </div>
              </li>
            ))}
          </ul>
          <p className="caption mq-note">Masquées car nulles ce mois-ci : Impôts et taxes (habituellement 99 € / mois).</p>
        </Panel>
        <Panel
          title="Alimentation · novembre"
          subtitle={<>{e0(a.v[NOV])} · <Delta v={a.v[NOV]} base={avg(a.v.slice(0, 11))} /> · 23 opérations</>}
          actions={<button className="bd-btn bd-btn-quiet bd-btn-sm"><ExternalLink size={14} /> Transactions</button>}
        >
          <div className="stack">
            <div className="mq-mini-evo">
              <span className="caption">Alimentation sur 12 mois</span>
              <MiniBars values={a.v} max={Math.max(...a.v)} hi={NOV} />
            </div>
            {a.subs!.map((s) => {
              const rows = TX_ALIM.filter((t) => t.s === s.nom);
              return (
                <div key={s.nom} className="mq-group">
                  <div className="mq-group-head">
                    <span className="label">{s.nom}</span>
                    <span className="bd-amount">{e0(s.v[NOV])}</span>
                    <Delta v={s.v[NOV]} base={avg(s.v.slice(0, 11))} short />
                  </div>
                  <TxList rows={rows.slice(0, s.nom === 'Courses' ? 3 : 3)} />
                  {s.nom === 'Courses' ? <button className="bd-btn bd-btn-quiet bd-btn-sm mq-more-btn">+ 11 autres opérations</button> : null}
                </div>
              );
            })}
          </div>
        </Panel>
      </div>
    </Shell>
  );
}

const SCREENS: Record<string, () => JSX.Element> = { a0: A0, a1: A1, a2: A2, b1: B1, b2: B2 };
const S = SCREENS[V] ?? A1;
createRoot(document.getElementById('root')!).render(<S />);
