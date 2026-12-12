/**
 * Budget : un seul graphique, d'où vient l'argent et où il va sur la période. À gauche les revenus par catégorie,
 * à droite les dépenses par catégorie, l'épargne nette et ce qui reste. Un clic sur une branche montre ses
 * sous-catégories et ses opérations.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { qs, type Tx } from '../api';
import type { ScreenProps } from '../App';
import { Alert, Button, Stat } from '../ds';
import { useApi } from '../hooks';
import { useUrlState } from '../history';
import { ComptesFilter, nOps } from '../parts';
import { endDay, euros, firstDay, monthsBetween, TxRows, type CategorySerie, type Stats } from './AnalyseParts';
import { PeriodPicker, presetPeriode, type Periode, type Preset } from './AnalyseToolbar';
import { TransactionDrawer } from './TransactionDrawer';

type Cote = 'gauche' | 'droite';
interface Noeud {
  /** Identifiant stable de la branche (dans l'URL). */
  cle: string;
  nom: string;
  valeur: number;
  couleur: string;
  cote: Cote;
  /** Ce que montre le détail : une catégorie d'une famille, l'épargne entière, plusieurs petites catégories, ou rien. */
  detail?: { famille: 'depense' | 'revenu' | 'epargne'; categories?: (number | null)[] };
  note?: string;
}

const PRESETS: Preset[] = ['mois', 'mois-1', '6m', '12m', 'annee', 'annee-1', 'tout'];
const MONTH = /^\d{4}-\d{2}$/;
function readPeriode(p: URLSearchParams): Periode {
  const preset = p.get('periode') as Preset | null;
  if (preset && preset !== 'perso' && PRESETS.includes(preset)) return presetPeriode(preset);
  const du = p.get('du') ?? '';
  const au = p.get('au') ?? '';
  if (MONTH.test(du) && MONTH.test(au) && du <= au) return { preset: 'perso', from: du, to: au };
  return presetPeriode('12m');
}

/** Au-delà de ce nombre de branches d'un côté, les plus petites sont réunies. */
const MAX_BRANCHES = 10;

/** Branches du graphique. Les deux côtés ont toujours la même somme. */
function noeuds(data: Stats, avecEpargne: boolean): Noeud[] {
  const out: Noeud[] = [];
  const famille = (series: CategorySerie[], fam: 'depense' | 'revenu', cote: Cote, autres: string) => {
    const opp: Cote = cote === 'gauche' ? 'droite' : 'gauche';
    const pos = series.filter((s) => s.total > 0);
    const garde = pos.length > MAX_BRANCHES ? pos.slice(0, MAX_BRANCHES - 1) : pos;
    const reste = pos.slice(garde.length);
    const un = (s: CategorySerie, c: Cote, note?: string): Noeud => ({
      cle: `${fam}:${s.id ?? 'aucune'}`,
      nom: s.nom,
      valeur: Math.abs(s.total),
      couleur: s.id === null ? 'var(--ink-faint)' : (s.couleur ?? 'var(--chart-8)'),
      cote: c,
      detail: { famille: fam, categories: [s.id] },
      note,
    });
    for (const s of garde) out.push(un(s, cote));
    if (reste.length)
      out.push({
        cle: `${fam}:autres`,
        nom: autres,
        valeur: reste.reduce((t, s) => t + s.total, 0),
        couleur: 'var(--chart-8)',
        cote,
        detail: { famille: fam, categories: reste.map((s) => s.id) },
        note: `${reste.length} catégories`,
      });
    // Une catégorie dont le net est à l'envers (plus de remboursements que de dépenses) passe de l'autre côté.
    for (const s of series.filter((x) => x.total < 0)) out.push(un(s, opp, fam === 'depense' ? 'remboursements nets' : 'net négatif'));
  };
  famille(data.revenus, 'revenu', 'gauche', 'Autres revenus');
  famille(data.depenses, 'depense', 'droite', 'Autres dépenses');
  const epargne = avecEpargne ? data.total.epargne : 0;
  const reste = data.total.revenus - data.total.depenses - epargne;
  if (epargne > 0) out.push({ cle: 'epargne', nom: 'Épargne', valeur: epargne, couleur: 'var(--brand)', cote: 'droite', detail: { famille: 'epargne' }, note: 'versements moins retraits' });
  if (epargne < 0) out.push({ cle: 'epargne', nom: 'Puisé dans l’épargne', valeur: -epargne, couleur: 'var(--brand)', cote: 'gauche', detail: { famille: 'epargne' }, note: 'retraits moins versements' });
  if (reste > 0) out.push({ cle: 'reste', nom: 'Reste', valeur: reste, couleur: 'var(--credit)', cote: 'droite', note: 'non dépensé' });
  if (reste < 0) out.push({ cle: 'reste', nom: 'Dépassement', valeur: -reste, couleur: 'var(--danger)', cote: 'gauche', note: 'dépensé au-delà des revenus' });
  return out;
}

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(960);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const obs = new ResizeObserver(() => setW(Math.max(300, Math.round(el.clientWidth))));
    obs.observe(el);
    return () => obs.disconnect();
  }, []);
  return [ref, w] as const;
}

export function Budget({ meta, refreshMeta, params }: ScreenProps) {
  const [periode, setPeriode] = useState<Periode>(() => readPeriode(params));
  const [comptes, setComptes] = useState<number[]>(() => (params.get('comptes') ?? '').split(',').filter(Boolean).map(Number));
  const [avecEpargne, setAvecEpargne] = useState(() => params.get('epargne') !== '0');
  const [branche, setBranche] = useState<string | null>(() => params.get('branche'));
  const [version, setVersion] = useState(0);
  const perso = periode.preset === 'perso';
  useUrlState('budget', {
    periode: !perso && periode.preset !== '12m' ? periode.preset : undefined,
    du: perso ? periode.from : undefined,
    au: perso ? periode.to : undefined,
    comptes: comptes.join(','),
    epargne: avecEpargne ? undefined : '0',
    branche,
  });
  const { data, error, loading } = useApi<Stats>(`/api/stats?${qs({ from: periode.from, to: periode.to, comptes })}&_v=${version}`);
  const liste = useMemo(() => (data ? noeuds(data, avecEpargne) : []), [data, avecEpargne]);
  const choisi = liste.find((n) => n.cle === branche && n.detail) ?? null;
  // « Tout l'historique » : la moyenne se fait sur les mois qui ont des opérations.
  const premier = data?.totaux.find((t) => t.depenses || t.revenus || t.epargne)?.mois.slice(0, 7);
  const nbMois = data && premier ? monthsBetween(premier, periode.to) : 1;
  const parMois = (v: number) => (data?.pas === 'mois' && nbMois > 1 ? `${euros(v / nbMois)} par mois` : undefined);
  const epargne = data?.total.epargne ?? 0;
  const reste = data ? data.total.revenus - data.total.depenses - (avecEpargne ? epargne : 0) : 0;
  const vide = data && !liste.length;

  return (
    <main className="main">
      <header className="page-head">
        <div className="page-head-text">
          <h1 className="page-title">Budget</h1>
          <p className="page-sub">D’où vient l’argent, où il va</p>
        </div>
        <div className="page-actions">
          <PeriodPicker value={periode} onChange={setPeriode} />
          <ComptesFilter meta={meta} value={comptes} onChange={setComptes} />
        </div>
      </header>
      {error ? <Alert tone="danger" title="Budget indisponible">{error}</Alert> : null}
      {data ? (
        <>
          <div className="stats">
            <Stat label="Revenus" cents={data.total.revenus} variant="balance" hint={parMois(data.total.revenus)} icon="receive" />
            <Stat label="Dépenses" cents={data.total.depenses} variant="balance" hint={parMois(data.total.depenses)} icon="spend" />
            {avecEpargne ? <Stat label={epargne < 0 ? 'Puisé dans l’épargne' : 'Épargne'} cents={Math.abs(epargne)} variant="balance" hint={parMois(Math.abs(epargne))} icon="budget" /> : null}
            <Stat label={reste < 0 ? 'Dépassement' : 'Reste'} cents={reste} variant="balance" hint={avecEpargne ? 'revenus − dépenses − épargne' : 'revenus − dépenses'} icon="scale" />
          </div>
          <section className={loading ? 'bd-panel bg-panel refetching' : 'bd-panel bg-panel'}>
            {vide ? (
              <div className="empty">
                <p>Aucune opération comptée sur cette période.</p>
                <a href="#/comptes">Connecter une banque ou importer un fichier</a>
              </div>
            ) : (
              <Sankey noeuds={liste} choisi={choisi?.cle ?? null} onChoisir={(n) => setBranche(n.detail ? (branche === n.cle ? null : n.cle) : null)} />
            )}
            <div className="bg-foot">
              <label className="sel-bar-option" title="Sans elle, les versements d’épargne restent dans « Reste »">
                <input type="checkbox" checked={avecEpargne} onChange={(e) => setAvecEpargne(e.target.checked)} />
                Montrer l’épargne
              </label>
              <span className="caption">
                Les opérations ignorées ne sont pas comptées. Un remboursement réduit la dépense de sa catégorie ; un retrait d’épargne réduit l’épargne, ce n’est jamais un revenu.
                {meta?.aClasser ? (
                  <>
                    {' '}
                    <a href="#/a-classer">{nOps(meta.aClasser)} à classer</a> : elles paraissent sous « Sans catégorie ».
                  </>
                ) : null}
              </span>
            </div>
          </section>
          {choisi ? <Detail key={choisi.cle} noeud={choisi} periode={periode} comptes={comptes} version={version} meta={meta} onClose={() => setBranche(null)} onChanged={() => (setVersion((v) => v + 1), refreshMeta())} /> : null}
        </>
      ) : loading ? (
        <p className="caption">Chargement…</p>
      ) : null}
    </main>
  );
}

const BARRE = 14;
const ECART = 10;
const LIGNE_MIN = 34;

/** Diagramme de flux : chaque branche a l'épaisseur de son montant. */
function Sankey({ noeuds: liste, choisi, onChoisir }: { noeuds: Noeud[]; choisi: string | null; onChoisir: (n: Noeud) => void }) {
  const [ref, largeur] = useWidth();
  const [survol, setSurvol] = useState<string | null>(null);
  const etroit = largeur < 640;
  const marge = etroit ? Math.round(largeur * 0.36) : 220;
  const total = liste.filter((n) => n.cote === 'gauche').reduce((s, n) => s + n.valeur, 0) || 1;
  const hauteurCentre = etroit ? 300 : 380;
  const echelle = hauteurCentre / total;
  // Chaque branche a sa ligne (au moins LIGNE_MIN de haut, pour son nom et son montant) ; sa barre est centrée dedans.
  const colonne = (cote: Cote) => {
    let y = 0;
    return liste
      .filter((n) => n.cote === cote)
      .map((n) => {
        const h = Math.max(1.5, n.valeur * echelle);
        const ligne = Math.max(h, LIGNE_MIN);
        const pos = { n, y: y + (ligne - h) / 2, h, milieu: y + ligne / 2 };
        y += ligne + ECART;
        return pos;
      });
  };
  const gauche = colonne('gauche');
  const droite = colonne('droite');
  const haut = (c: typeof gauche) => (c.length ? c[c.length - 1].milieu + Math.max(c[c.length - 1].h, LIGNE_MIN) / 2 : 0);
  const H = Math.max(haut(gauche), haut(droite), hauteurCentre);
  const decale = (c: typeof gauche) => (H - haut(c)) / 2;
  const yCentre = (H - hauteurCentre) / 2;
  const xG = marge;
  const xD = largeur - marge - BARRE;
  const xC = (largeur - BARRE) / 2;
  const flux = (c: typeof gauche, cote: Cote) => {
    const dy = decale(c);
    let yc = yCentre;
    return c.map((p) => {
      const h = p.n.valeur * echelle;
      const y0 = p.y + dy + (p.h - h) / 2;
      const [xa, xb] = cote === 'gauche' ? [xG + BARRE, xC] : [xC + BARRE, xD];
      const [ya, yb] = cote === 'gauche' ? [y0, yc] : [yc, y0];
      const xm = (xa + xb) / 2;
      const d = `M${xa} ${ya}C${xm} ${ya} ${xm} ${yb} ${xb} ${yb}L${xb} ${yb + Math.max(h, 1)}C${xm} ${yb + Math.max(h, 1)} ${xm} ${ya + Math.max(h, 1)} ${xa} ${ya + Math.max(h, 1)}Z`;
      yc += h;
      return { ...p, d, yBarre: p.y + dy, yTexte: p.milieu + dy };
    });
  };
  const tout = [...flux(gauche, 'gauche'), ...flux(droite, 'droite')];
  const part = (v: number) => {
    const p = Math.round((v / total) * 100);
    return `${p || '<1'} %`;
  };
  return (
    <div className="bg-sankey" ref={ref}>
      <svg width={largeur} height={H + 8} viewBox={`0 -4 ${largeur} ${H + 8}`} role="group" aria-label="Flux des revenus vers les dépenses, l’épargne et le reste">
        <rect x={xC} y={yCentre} width={BARRE} height={hauteurCentre} rx={3} className="bg-centre" />
        {tout.map(({ n, d, yBarre, h, yTexte }) => {
          const actif = choisi === n.cle;
          const estompe = (choisi !== null && !actif) || (survol !== null && survol !== n.cle && choisi === null);
          const g = n.cote === 'gauche';
          const libelle = `${n.nom} : ${euros(n.valeur)}, ${part(n.valeur)}${n.note ? `, ${n.note}` : ''}`;
          return (
            <g
              key={n.cle + n.cote}
              className={['bg-branche', n.detail ? 'is-cliquable' : '', actif ? 'is-actif' : '', estompe ? 'is-estompe' : ''].join(' ')}
              role={n.detail ? 'button' : 'img'}
              tabIndex={n.detail ? 0 : undefined}
              aria-label={libelle}
              aria-pressed={n.detail ? actif : undefined}
              onMouseEnter={() => setSurvol(n.cle)}
              onMouseLeave={() => setSurvol(null)}
              onClick={() => onChoisir(n)}
              onKeyDown={(e) => {
                if (n.detail && (e.key === 'Enter' || e.key === ' ')) {
                  e.preventDefault();
                  onChoisir(n);
                }
              }}
            >
              <title>{libelle}</title>
              <path d={d} fill={n.couleur} className="bg-flux" />
              <rect x={g ? xG : xD} y={yBarre} width={BARRE} height={h} rx={2} fill={n.couleur} />
              {/* Zone de clic qui couvre aussi le nom de la branche. */}
              <rect x={g ? 0 : xD + BARRE} y={yTexte - LIGNE_MIN / 2} width={marge} height={LIGNE_MIN} fill="transparent" />
              <text x={g ? xG - 8 : xD + BARRE + 8} y={yTexte - 3} textAnchor={g ? 'end' : 'start'} className="bg-nom">
                {tronquer(n.nom, etroit ? 14 : 26)}
              </text>
              <text x={g ? xG - 8 : xD + BARRE + 8} y={yTexte + 13} textAnchor={g ? 'end' : 'start'} className="bg-montant">
                {euros(n.valeur)} · {part(n.valeur)}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
const tronquer = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);

interface Page {
  lignes: Tx[];
  nb: number;
}

/** Détail d'une branche : ses sous-catégories, puis ses plus grosses opérations. */
function Detail({ noeud, periode, comptes, version, meta, onClose, onChanged }: {
  noeud: Noeud;
  periode: Periode;
  comptes: number[];
  version: number;
  meta: ScreenProps['meta'];
  onClose: () => void;
  onChanged: () => void;
}) {
  const { famille, categories } = noeud.detail!;
  const [ouverte, setOuverte] = useState<Tx | null>(null);
  const [tout, setTout] = useState(false);
  const ids = categories?.map((c) => c ?? 0);
  // Sous-catégories : celles des catégories de la branche ; pour l'épargne entière, ses catégories.
  const avecEnfants = ids?.some((id) => id > 0);
  const sous = useApi<Stats>(ids && !avecEnfants ? null : `/api/stats?${qs({ from: periode.from, to: periode.to, comptes, categories: ids?.filter((id) => id > 0) })}&_v=${version}`);
  const champ = famille === 'depense' ? 'depenses' : famille === 'revenu' ? 'revenus' : 'epargne';
  const series = (sous.data?.[champ] ?? []).filter((s) => s.total !== 0);
  const max = Math.max(1, ...series.map((s) => Math.abs(s.total)));
  const filtres = { du: firstDay(periode.from), au: endDay(periode.to), comptes, etat: 'comptees', famille, categories: ids, tri: famille === 'revenu' ? 'montant_desc' : 'montant' };
  const ops = useApi<Page>(`/api/transactions?${qs({ ...filtres, parPage: tout ? 200 : 8 })}&_v=${version}`);
  const lien = `#/transactions?${qs(filtres)}`;
  return (
    <section className="bd-panel bg-detail" aria-label={`Détail de ${noeud.nom}`}>
      <header className="bd-panel-head">
        <div>
          <h2 className="bd-panel-title">{noeud.nom}</h2>
          <p className="bd-panel-sub">
            {euros(noeud.valeur)}
            {noeud.note ? ` · ${noeud.note}` : ''}
          </p>
        </div>
        <div className="bd-panel-actions">
          {categories?.length === 1 && categories[0] !== null ? (
            <a className="bd-btn bd-btn-quiet bd-btn-sm" href={`#/analyse?${qs({ du: periode.from, au: periode.to, comptes, sens: champ === 'depenses' ? undefined : champ, volet: `poste:${categories[0]}` })}`}>
              Évolution dans l’analyse
            </a>
          ) : null}
          <Button variant="quiet" size="sm" icon="x" aria-label="Fermer le détail" onClick={onClose} />
        </div>
      </header>
      <div className="bd-panel-body bg-detail-body">
        {series.length > 1 || (series.length === 1 && series[0].id !== categories?.[0]) ? (
          <div>
            <h3 className="an-psection-title">{famille === 'epargne' || (categories?.length ?? 0) > 1 ? 'Catégories' : 'Sous-catégories'}</h3>
            <ul className="bg-sous">
              {series.map((s) => (
                <li key={String(s.id)}>
                  <span className="bg-sous-nom">{s.nom.replace(/ \(sans sous-catégorie\)$/, ' (autre)')}</span>
                  <span className="an-gbar" aria-hidden="true">
                    <span style={{ width: `${(Math.abs(s.total) / max) * 100}%`, background: s.couleur ?? undefined }} />
                  </span>
                  <span className="bd-amount">{euros(s.total)}</span>
                  <span className="caption">{s.nb} op.</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <div>
          <h3 className="an-psection-title">Plus grosses opérations</h3>
          {ops.error ? <p className="caption error-text">{ops.error}</p> : null}
          {ops.data ? (
            <>
              <TxRows rows={ops.data.lignes} showCategory onOpen={setOuverte} />
              <div className="an-more">
                <span className="caption">{ops.data.lignes.length < ops.data.nb ? `${ops.data.lignes.length} sur ${nOps(ops.data.nb)}` : nOps(ops.data.nb)}</span>
                {!tout && ops.data.lignes.length < ops.data.nb ? (
                  <Button size="sm" variant="quiet" onClick={() => setTout(true)}>
                    Tout afficher
                  </Button>
                ) : null}
                <a className="bd-btn bd-btn-quiet bd-btn-sm" href={lien}>
                  Voir dans Transactions
                </a>
              </div>
            </>
          ) : null}
        </div>
      </div>
      {ouverte ? <TransactionDrawer key={ouverte.id} tx={ouverte} meta={meta} onClose={() => setOuverte(null)} onChanged={onChanged} /> : null}
    </section>
  );
}
