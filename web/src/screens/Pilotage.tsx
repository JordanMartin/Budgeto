import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { api } from '../api';
import { Button, Field, Icon, Panel, RowMenu } from '../ds';
import { formatCents, formatDate, formatMonth, parseCents } from '../format';
import { guessIcon, IconBadge, IconGrid, ICON_SET, type IconKey } from '../icons';
import { Modal } from '../Modal';
import { useLectureSeule } from '../lecture';

/**
 * Pilotage du mois (écran Budget, vue Mois) : le reste à vivre, d'où vient l'argent et où il va (cinq pots),
 * le niveau de chaque pot, les projets, ce qui arrive d'ici la fin du mois et ce qui reste à traiter.
 * Calculs : server/src/domain/pilotage.ts.
 */

// ---------------------------------------------------------------- Types (réponse de /api/budget/pilotage)

export type ProjetStatut = 'a_l_heure' | 'en_retard' | 'en_cours' | 'atteint' | 'utilise' | 'a_reconstituer' | 'reconstitue' | 'a_venir' | 'cloture';
export interface EtatProjet {
  id: number;
  nom: string;
  icone: string | null;
  type: 'projet' | 'etalement';
  montant: number;
  part: number;
  mois_debut: string;
  mois_cible: string | null;
  cloture: string | null;
  partMois: number;
  misDeCote: number;
  depense: number;
  solde: number;
  manque: number;
  /** Sans date visée : mois avant d'être prêt au rythme prévu. */
  pretDans: number | null;
  statut: ProjetStatut;
  achats: { id: number | null; date: string; montant: number; libelle: string | null }[];
}
export interface AchatPonctuel {
  id: number;
  date: string;
  montant: number;
  libelle: string;
  categorie: string | null;
  compte: string;
}
export interface PilotageMois {
  mois: string;
  part: boolean;
  /** Mois terminé : épargne et versé au commun sont les montants réels. */
  termine: boolean;
  seuil: number;
  revenus: { total: number; recu: number; sources: { nom: string; montant: number; recu: boolean; date: string | null }[] };
  pots: {
    charges: { prevu: number; paye: number; reste: number; nombre: number };
    /** Vue Moi : versé aux comptes partagés (net), face à la part théorique des charges communes. */
    commun: { prevu: number; verse: number; recu: number; partTheorique: number } | null;
    enveloppes: { prevu: number; depense: number; reste: number; depassement: number };
    projets: { part: number; solde: number; cible: number; achats: number };
    /** objectif visé, realise = virements réels vers l'épargne, prevu = retenu dans le reste à vivre, prise = achats pris sur l'épargne. */
    epargne: { objectif: number; realise: number; prevu: number; prise: number };
    libre: { prevu: number; reste: number; horsBudget: number; depassements: number };
  };
  resteAVivre: { montant: number; depense: number; enveloppes: number; libre: number; fin: number; avancement: number };
  enveloppes: { categoryId: number; nom: string; couleur: string | null; budget: number; depense: number; reste: number }[];
  projets: EtatProjet[];
  aVenir: { date: string; nom: string; montant: number; sens: 'debit' | 'credit'; categorie: string | null }[];
  projetsPrets: { id: number; nom: string; solde: number; montant: number }[];
  aTraiter: {
    achats: AchatPonctuel[];
    depassees: { categoryId: number; nom: string; depassement: number; couvrirAvec: { categoryId: number; nom: string; reste: number } | null }[];
    detections: { charges: number; revenus: number };
  };
}

// ---------------------------------------------------------------- Outils

/** Couleurs des pots (tokens du design system, thèmes clair et sombre). */
export const POTS = {
  charges: { label: 'Charges fixes', color: 'var(--internal)', icon: 'house' as IconKey },
  commun: { label: 'Versé au commun', color: 'var(--chart-4)', icon: 'users' as IconKey },
  enveloppes: { label: 'Enveloppes', color: 'color-mix(in srgb, var(--brand) 55%, var(--surface))', icon: 'cart' as IconKey },
  projets: { label: 'Projets', color: 'var(--chart-3)', icon: 'gift' as IconKey },
  epargne: { label: 'Épargne', color: 'var(--brand)', icon: 'piggy' as IconKey },
  libre: { label: 'Libre', color: 'var(--credit)', icon: 'wallet' as IconKey },
};

const MOIS_COURTS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
export const moisCourt = (ym: string) => MOIS_COURTS[Number(ym.slice(5, 7)) - 1];
export const shiftMonth = (m: string, n: number) => {
  const [y, mm] = m.split('-').map(Number);
  const d = new Date(y, mm - 1 + n, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};
const monthsDiff = (a: string, b: string) => (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5, 7)) - Number(a.slice(5, 7));
/** Montant arrondi à l'euro, pour les grands chiffres. */
export const euros = (c: number, signed = false) => formatCents(Math.round(c / 100) * 100, { signed }).replace(/,00\s?€/, ' €');
const iconOf = (p: { icone: string | null; nom: string }): IconKey => (p.icone && p.icone in ICON_SET ? (p.icone as IconKey) : guessIcon(p.nom) ?? 'tag');

/** Largeur d'un conteneur, suivie au redimensionnement (graphiques SVG à taille réelle). */
export function useWidth<T extends HTMLElement>(): [RefObject<T>, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    setW(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

// ---------------------------------------------------------------- Diagramme de flux

export interface FluxSource {
  nom: string;
  montant: number;
  attendu?: boolean;
  sub?: string;
}
export interface FluxPot {
  nom: string;
  montant: number;
  color: string;
}

/** Diagramme de flux : les sources se rejoignent dans le total, qui se répartit entre les pots. */
/**
 * Centres des étiquettes d'une colonne : au plus près du milieu de leur bande, sans se chevaucher (écart minimal `pas`),
 * dans les limites [haut, bas]. Une étiquette décalée garde un trait vers sa bande.
 */
export function espacerEtiquettes(ideaux: number[], pas: number, haut: number, bas: number): number[] {
  const c = [...ideaux];
  for (let i = 0; i < c.length; i++) c[i] = Math.max(c[i], i ? c[i - 1] + pas : haut);
  for (let i = c.length - 1; i >= 0; i--) c[i] = Math.min(c[i], i < c.length - 1 ? c[i + 1] - pas : bas);
  for (let i = 0; i < c.length; i++) c[i] = Math.max(c[i], i ? c[i - 1] + pas : haut);
  return c;
}

export function Flux({ sources, pots, total, height = 300, label }: { sources: FluxSource[]; pots: FluxPot[]; total: number; height?: number; label: string }) {
  const [ref, W] = useWidth<HTMLDivElement>();
  // Écran étroit : les noms des sources passent à droite de leur barre, sur les rubans clairs, au lieu d'être coupés à gauche.
  const etroit = W > 0 && W < 520;
  const H = height;
  const nw = 12;
  const pts = pots.filter((p) => p.montant > 0);
  const srcs = sources.filter((s) => s.montant > 0);
  const out = pts.reduce((s, p) => s + p.montant, 0);
  const scaleTotal = Math.max(total, out, 1);
  const gap = 10;
  const sc = (H - 36 - gap * Math.max(0, pts.length - 1)) / scaleTotal;
  const labelL = etroit ? 2 : Math.min(130, W * 0.24);
  const labelR = Math.min(150, Math.max(108, W * 0.3));
  const lx = labelL;
  const rx = W - labelR - nw;
  const mx = lx + (rx - lx) * (etroit ? 0.62 : 0.45);
  const rib = (x0: number, y0: number, x1: number, y1: number, h: number) => {
    const m = (x0 + x1) / 2;
    return `M${x0} ${y0} C${m} ${y0} ${m} ${y1} ${x1} ${y1} L${x1} ${y1 + h} C${m} ${y1 + h} ${m} ${y0 + h} ${x0} ${y0 + h} Z`;
  };
  const sg = 14;
  const sh = srcs.reduce((s, r) => s + r.montant * sc, 0) + sg * Math.max(0, srcs.length - 1);
  let sy = Math.max(4, (H - sh) / 2);
  const S = srcs.map((r) => {
    const o = { ...r, y: sy, h: Math.max(2, r.montant * sc) };
    sy += o.h + sg;
    return o;
  });
  const my = (H - total * sc) / 2;
  let mo = my;
  // Bandes des pots, puis leurs étiquettes (nom + montant, deux lignes) espacées pour ne pas se chevaucher.
  let ry = 18;
  const P = pts.map((p) => {
    const h = p.montant * sc;
    const o = { ...p, y: ry, h };
    ry += h + gap;
    return o;
  });
  const LIGNE = 31;
  const centresP = espacerEtiquettes(P.map((p) => p.y + p.h / 2), LIGNE, 14, H - 18);
  const centresS = espacerEtiquettes(S.map((o) => o.y + o.h / 2), LIGNE, 14, H - 18);
  let mo2 = (H - out * sc) / 2;
  const xs = etroit ? lx + nw + 6 : lx - 8;
  const anchorS = etroit ? 'start' : 'end';
  // Nom de source raccourci à la place disponible (environ 7 px par caractère), le nom entier en info-bulle.
  const placeS = etroit ? mx - xs - 6 : lx - 12;
  const court = (nom: string) => {
    const max = Math.max(6, Math.floor(placeS / 6.6));
    return nom.length > max ? nom.slice(0, max - 1).trimEnd() + '…' : nom;
  };
  return (
    <div ref={ref} className="flux" style={{ height: H }} role="img" aria-label={label}>
      {W > 0 ? (
        <svg width={W} height={H}>
          {S.map((o) => {
            const d = rib(lx + nw, o.y, mx, mo, o.h);
            mo += o.h;
            return <path key={'s' + o.nom} d={d} className={'flux-rib is-in' + (o.attendu ? ' is-attendu' : '')} />;
          })}
          {P.map((p, i) => {
            const d = rib(mx + nw, mo2, rx, p.y, p.h);
            mo2 += p.h;
            const c = centresP[i];
            const decale = Math.abs(c - (p.y + p.h / 2)) > 2;
            return (
              <g key={'p' + p.nom}>
                <path d={d} fill={p.color} className="flux-rib" />
                <rect x={rx} y={p.y} width={nw} height={Math.max(2, p.h)} rx={3} fill={p.color} />
                {decale ? <path d={`M${rx + nw + 1} ${p.y + p.h / 2} L${rx + nw + 5} ${c - 6}`} className="flux-lead" /> : null}
                <text x={rx + nw + 8} y={c - 2} className="flux-name">{p.nom}</text>
                <text x={rx + nw + 8} y={c + 13} className="flux-sub">{euros(p.montant)} · {Math.round((p.montant / scaleTotal) * 100)} %</text>
              </g>
            );
          })}
          <rect x={mx} y={my} width={nw} height={Math.max(2, total * sc)} rx={3} className="flux-node" />
          <text x={mx + nw / 2} y={my - 6} textAnchor="middle" className="flux-name">{euros(total)}</text>
          {S.map((o, i) => (
            <g key={'n' + o.nom}>
              <rect x={lx} y={o.y} width={nw} height={o.h} rx={2} className={'flux-node' + (o.attendu ? ' is-attendu' : '')} />
              <text x={xs} y={centresS[i] - 2} textAnchor={anchorS} className="flux-name is-src">
                <title>{o.nom}</title>
                {court(o.nom)}
              </text>
              <text x={xs} y={centresS[i] + 13} textAnchor={anchorS} className={'flux-sub' + (o.attendu ? ' is-attendu' : '')}>{o.sub ?? euros(o.montant)}</text>
            </g>
          ))}
        </svg>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------- Pots

/** Un pot : ce qui reste, en niveau de liquide. */
function Pot({ label, icon, color, reste, sur, sub, empty, action }: { label: string; icon: IconKey; color: string; reste: number; sur: number; sub: ReactNode; empty?: boolean; action?: ReactNode }) {
  const C = ICON_SET[icon];
  const p = sur > 0 ? Math.max(0, Math.min(1, reste / sur)) : 0;
  const light = p > 0.62;
  return (
    <div className={'pot' + (empty ? ' is-empty' : '')} style={{ ['--c' as string]: color }}>
      <div className="pot-jar" role="meter" aria-label={`${label} : ${formatCents(reste)} sur ${formatCents(sur)}`} aria-valuemin={0} aria-valuemax={sur} aria-valuenow={Math.max(0, reste)}>
        <div className="pot-fill" style={{ height: `${p * 100}%` }} />
        <span className={'pot-ico' + (p > 0.92 ? ' is-light' : '')}>
          <C size={16} strokeWidth={1.9} />
        </span>
        <span className={'pot-value bd-amount' + (light ? ' is-light' : '')}>{empty ? '—' : euros(reste)}</span>
      </div>
      <div className="pot-label">{label}</div>
      <div className="caption pot-sub">{sub}</div>
      {action}
    </div>
  );
}

// ---------------------------------------------------------------- Vue du mois

export function PilotageMoisView({
  data, mois, reload, onVoir, autres, onVerifier, onAnomalies,
}: {
  data: PilotageMois;
  mois: string;
  reload: () => void;
  /** Opérations à vérifier et anomalies, pour le « À traiter » commun avec l'Accueil. */
  autres: ATraiterAutres;
  onVerifier: () => void;
  onAnomalies: () => void;
  /** Ouvre une section détaillée de l'écran (enveloppes, charges-fixes, revenus-fixes, chacun). */
  onVoir: (section: string) => void;
}) {
  const [projet, setProjet] = useState<EtatProjet | 'new' | null>(null);
  const [achat, setAchat] = useState<AchatPonctuel | null>(null);
  const [epargne, setEpargne] = useState(false);
  const { pots, resteAVivre: rav } = data;
  const now = new Date();
  const courant = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const enCours = mois === courant;
  const futur = mois > courant;
  const projetsActifs = data.projets.filter((p) => p.type === 'projet');

  return (
    <>
      <div className="pil-row">
        <ResteAVivre data={data} mois={mois} enCours={enCours} futur={futur} onEpargne={() => setEpargne(true)} />
        <Panel title="D’où vient l’argent, où il va" icon="transfer" subtitle={data.revenus.total ? `${euros(data.revenus.total)} prévus en ${formatMonth(mois).split(' ')[0]}${data.revenus.total - data.revenus.recu > 0 ? `, dont ${euros(data.revenus.total - data.revenus.recu)} encore à recevoir` : ''}` : undefined}>
          {data.revenus.total ? (
            <Flux
              label="Répartition des revenus du mois entre les pots"
              total={data.revenus.total}
              sources={data.revenus.sources.map((s) => ({ nom: s.nom, montant: s.montant, attendu: !s.recu, sub: s.recu ? undefined : s.date ? `attendu le ${formatDate(s.date, true)}` : 'attendu' }))}
              pots={[
                { nom: POTS.charges.label, montant: pots.charges.prevu, color: POTS.charges.color },
                ...(pots.commun ? [{ nom: POTS.commun.label, montant: pots.commun.prevu, color: POTS.commun.color }] : []),
                { nom: POTS.enveloppes.label, montant: pots.enveloppes.prevu, color: POTS.enveloppes.color },
                { nom: POTS.projets.label, montant: pots.projets.part, color: POTS.projets.color },
                { nom: POTS.epargne.label, montant: pots.epargne.prevu, color: POTS.epargne.color },
                { nom: POTS.libre.label, montant: Math.max(0, pots.libre.prevu), color: POTS.libre.color },
              ]}
            />
          ) : (
            <p className="caption pil-empty">Aucun revenu ce mois-ci : ajoutez vos revenus fixes (salaires, allocations…) pour voir comment ils se répartissent.</p>
          )}
          {pots.libre.prevu < 0 ? (
            <p className="pil-note is-warning">
              <Icon name="alert" /> Les pots dépassent les revenus de {euros(-pots.libre.prevu)} : réduisez une enveloppe, un projet ou l’objectif d’épargne{pots.commun ? ', ou ce que vous versez au commun' : ''}.
            </p>
          ) : null}
        </Panel>
      </div>

      <Panel title={`Niveau des pots${enCours ? ` au ${now.getDate()} ${formatMonth(mois).split(' ')[0]}` : ''}`} icon="layers" subtitle="Ce qui reste dans chaque pot">
        <div className={'pots' + (pots.commun ? ' is-6' : '')}>
          <Pot label={POTS.charges.label} icon={POTS.charges.icon} color={POTS.charges.color} reste={pots.charges.reste} sur={pots.charges.prevu} empty={!pots.charges.prevu}
            sub={pots.charges.prevu ? (pots.charges.reste ? `à payer sur ${euros(pots.charges.prevu)}` : `tout est payé · ${euros(pots.charges.prevu)}`) : data.part ? 'aucune sur vos comptes' : 'aucune charge fixe'} />
          {pots.commun ? (
            <Pot label={POTS.commun.label} icon={POTS.commun.icon} color={POTS.commun.color} reste={Math.max(0, pots.commun.prevu - (pots.commun.verse - pots.commun.recu))} sur={pots.commun.prevu} empty={!pots.commun.prevu}
              sub={<CommunSub c={pots.commun} />} />
          ) : null}
          <Pot label={POTS.enveloppes.label} icon={POTS.enveloppes.icon} color={POTS.enveloppes.color} reste={pots.enveloppes.reste} sur={pots.enveloppes.prevu} empty={!pots.enveloppes.prevu}
            sub={pots.enveloppes.prevu ? `restent sur ${euros(pots.enveloppes.prevu)}${pots.enveloppes.depassement ? ` · ${euros(pots.enveloppes.depassement)} de dépassement` : ''}` : 'aucune enveloppe'} />
          <Pot label={POTS.projets.label} icon={POTS.projets.icon} color={POTS.projets.color} reste={pots.projets.solde} sur={Math.max(pots.projets.cible, pots.projets.solde)} empty={!projetsActifs.length}
            sub={projetsActifs.length ? `de côté${pots.projets.cible ? ` sur ${euros(pots.projets.cible)}` : ''} · ${euros(pots.projets.part)} ce mois` : 'aucun projet'}
            action={!projetsActifs.length ? <button data-ecriture type="button" className="link-btn caption" onClick={() => setProjet('new')}>Créer un projet</button> : undefined} />
          <Pot label={POTS.epargne.label} icon={POTS.epargne.icon} color={POTS.epargne.color} reste={Math.max(0, pots.epargne.realise)} sur={Math.max(pots.epargne.objectif, pots.epargne.realise)} empty={!pots.epargne.objectif && !pots.epargne.realise}
            sub={<EpargneSub e={pots.epargne} />}
            action={!pots.epargne.objectif ? <button data-ecriture type="button" className="link-btn caption" onClick={() => setEpargne(true)}>Poser un objectif</button> : undefined} />
          <Pot label={POTS.libre.label} icon={POTS.libre.icon} color={POTS.libre.color} reste={pots.libre.reste} sur={Math.max(0, pots.libre.prevu)} empty={pots.libre.prevu <= 0}
            sub={pots.libre.prevu > 0 ? `sur ${euros(pots.libre.prevu)}${pots.libre.horsBudget ? `, ${euros(pots.libre.horsBudget)} hors budget` : ''}` : 'rien de libre ce mois'} />
        </div>
      </Panel>

      <div className="pil-row is-wide-left">
        <ProjetsPanel projets={data.projets} mois={mois} onNew={() => setProjet('new')} onEdit={setProjet} reload={reload} />
        <div className="pil-col">
          <AVenir data={data} mois={mois} futur={futur} />
          <ATraiter data={data} autres={autres} onAchat={setAchat} onVoir={onVoir} onVerifier={onVerifier} onAnomalies={onAnomalies} />
        </div>
      </div>

      {projet ? <ProjetModal projet={projet === 'new' ? null : projet} mois={mois} onClose={() => setProjet(null)} onSaved={() => (setProjet(null), reload())} /> : null}
      {achat ? <AchatModal achat={achat} data={data} onClose={() => setAchat(null)} onSaved={() => (setAchat(null), reload())} /> : null}
      {epargne ? <EpargneModal mois={mois} objectif={pots.epargne.objectif} onClose={() => setEpargne(false)} onSaved={() => (setEpargne(false), reload())} /> : null}
    </>
  );
}

/** Épargne du mois : virements réels vers les livrets et placements, face à l'objectif. */
function EpargneSub({ e }: { e: PilotageMois['pots']['epargne'] }) {
  const pris = e.prise ? ` · ${euros(e.prise)} pris pour un achat` : '';
  if (!e.objectif) return <>{e.realise ? `${euros(e.realise)} épargnés, sans objectif` : 'pas d’objectif'}{pris}</>;
  // Le pot Épargne se remplit avec les virements réels : vide tant que rien n'est épargné.
  const reste = e.objectif - Math.max(0, e.realise);
  return <>épargnés sur {euros(e.objectif)} visés{reste > 0 ? ` · encore ${euros(reste)}` : ' · objectif atteint'}{pris}</>;
}

/** Versé au commun : le réel, et la part théorique des charges communes comme repère. */
function CommunSub({ c }: { c: NonNullable<PilotageMois['pots']['commun']> }) {
  const net = c.verse - c.recu;
  return (
    <>
      {euros(net)} versés{c.partTheorique ? ` · votre part des charges communes : ${euros(c.partTheorique)}` : ''}
    </>
  );
}

function ResteAVivre({ data, mois, enCours, futur, onEpargne }: { data: PilotageMois; mois: string; enCours: boolean; futur: boolean; onEpargne: () => void }) {
  const rav = data.resteAVivre;
  const ep = data.pots.epargne;
  const nomMois = formatMonth(mois).split(' ')[0];
  const fin = new Date(Number(mois.slice(0, 4)), Number(mois.slice(5, 7)), 0).getDate();
  const parts = [
    { key: 'depense', label: 'Déjà dépensé (enveloppes et hors budget)', value: rav.depense, cls: 'is-depense' },
    { key: 'env', label: 'Encore dans les enveloppes', value: rav.enveloppes, cls: 'is-env' },
    { key: 'libre', label: 'Libre', value: Math.max(0, rav.libre), cls: 'is-libre' },
  ];
  const tot = parts.reduce((s, p) => s + p.value, 0) || 1;
  const neg = rav.montant < 0;
  let note: ReactNode = null;
  if (enCours) {
    note =
      rav.fin >= 0 ? (
        <>
          Au rythme actuel, il resterait environ <b>{euros(rav.fin)}</b> fin {nomMois}
          {ep.objectif ? ` : l’épargne de ${euros(ep.objectif)} tient${rav.fin < ep.objectif * 0.1 ? ', mais de justesse' : ''}.` : '.'}
        </>
      ) : (
        <>
          Au rythme actuel, il manquerait environ <b>{euros(-rav.fin)}</b> fin {nomMois}
          {ep.objectif ? ` : l’épargne de ${euros(ep.objectif)} serait entamée.` : '.'}
        </>
      );
  } else if (!futur)
    note =
      rav.montant >= 0 ? (
        <>Il restait <b>{euros(rav.montant)}</b> fin {nomMois}{ep.realise > 0 ? `, en plus des ${euros(ep.realise)} épargnés` : ''}.</>
      ) : (
        <>Le mois a dépassé de <b>{euros(-rav.montant)}</b> ce qui était prévu.</>
      );
  const tone = enCours ? (rav.fin < 0 ? 'is-danger' : rav.fin < Math.max(1, ep.objectif) * 0.1 ? 'is-warning' : 'is-ok') : neg ? 'is-danger' : 'is-ok';
  return (
    <Panel
      title="Reste à vivre"
      icon="wallet"
      className="rav"
      actions={
        <Button data-ecriture size="sm" icon="budget" onClick={onEpargne}>
          {ep.objectif ? `Épargne visée · ${euros(ep.objectif)}` : 'Objectif d’épargne'}
        </Button>
      }
    >
      <div className="rav-body">
        <div className="caption">Jusqu’au {fin} {nomMois}</div>
        <div className={'rav-amount bd-amount' + (neg ? ' is-neg' : '')}>{euros(rav.montant)}</div>
        <div className="rav-sub">après charges fixes, {data.pots.commun ? 'versé au commun, ' : ''}projets{ep.prevu ? ' et épargne' : ''}</div>
        <div className="rav-bar" role="img" aria-label={parts.map((p) => `${p.label} ${formatCents(p.value)}`).join(', ')}>
          {parts.map((p) => (p.value > 0 ? <span key={p.key} className={'rav-seg ' + p.cls} style={{ flexGrow: p.value / tot }} /> : null))}
          {enCours ? <span className="rav-pace" style={{ left: `${rav.avancement * 100}%` }} title="Part du mois écoulée" /> : null}
        </div>
        <ul className="rav-legend">
          {parts.map((p) => (
            <li key={p.key}>
              <i className={'rav-swatch ' + p.cls} aria-hidden="true" />
              <span>{p.label}</span>
              <b className="bd-amount">{euros(p.value)}</b>
            </li>
          ))}
          {rav.libre < 0 ? (
            <li className="is-warning">
              <i className="rav-swatch is-neg" aria-hidden="true" />
              <span>Dépassement au-delà du libre</span>
              <b className="bd-amount">{euros(rav.libre)}</b>
            </li>
          ) : null}
          {enCours ? (
            <li className="caption">
              <i className="rav-pace-swatch" aria-hidden="true" />
              <span>
                {Math.round(rav.avancement * 100)} % du mois écoulé, {Math.round((rav.depense / tot) * 100)} % du budget de vie dépensé
              </span>
            </li>
          ) : null}
        </ul>
        {note ? (
          <p className={'pil-note ' + tone}>
            <Icon name={tone === 'is-ok' ? 'check' : 'alert'} /> <span>{note}</span>
          </p>
        ) : null}
      </div>
    </Panel>
  );
}

// ---------------------------------------------------------------- Projets

const STATUTS: Record<ProjetStatut, { label: string; tone?: 'ok' | 'warn' }> = {
  a_l_heure: { label: 'à l’heure', tone: 'ok' },
  en_retard: { label: 'en retard', tone: 'warn' },
  en_cours: { label: 'en cours' },
  atteint: { label: 'prêt', tone: 'ok' },
  utilise: { label: 'utilisé' },
  a_reconstituer: { label: 'à reconstituer', tone: 'warn' },
  reconstitue: { label: 'reconstitué', tone: 'ok' },
  a_venir: { label: 'commence plus tard' },
  cloture: { label: 'clôturé' },
};

function ProjetsPanel({ projets, mois, onNew, onEdit, reload }: { projets: EtatProjet[]; mois: string; onNew: () => void; onEdit: (p: EtatProjet) => void; reload: () => void }) {
  const actifs = projets.filter((p) => p.type === 'projet');
  const misDeCote = actifs.reduce((s, p) => s + Math.max(0, p.solde), 0);
  const cible = actifs.filter((p) => !p.depense).reduce((s, p) => s + p.montant, 0);
  const part = projets.reduce((s, p) => s + p.partMois, 0);
  const run = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      reload();
    } catch (e) {
      alert((e as Error).message);
    }
  };
  return (
    <Panel
      id="projets"
      title="Projets"
      icon="layers"
      subtitle={projets.length ? `${euros(misDeCote)} mis de côté${cible ? ` sur ${euros(cible)} visés` : ''} · ${euros(part)} réservés ce mois` : 'Mettez de côté chaque mois pour les achats ponctuels : cadeaux, vacances, équipement…'}
      actions={
        <Button data-ecriture size="sm" icon="plus" onClick={onNew}>
          Projet
        </Button>
      }
    >
      {projets.length ? (
        <ul className="projets">
          {projets.map((p) => {
            const etale = p.type === 'etalement';
            const st = STATUTS[p.statut];
            // Repère : où devrait en être le projet ce mois-ci pour être prêt à la date visée.
            const total = p.mois_cible ? monthsDiff(p.mois_debut, p.mois_cible) + 1 : 0;
            const ecoules = p.mois_cible ? Math.min(total, Math.max(0, monthsDiff(p.mois_debut, mois) + 1)) : 0;
            const repere = !etale && total ? Math.min(1, (ecoules * p.part) / p.montant) : null;
            const pct = etale ? (p.montant + Math.min(0, p.solde)) / p.montant : Math.max(0, p.solde) / p.montant;
            return (
              <li key={p.id} className={'projet' + (etale ? ' is-etale' : '')}>
                <IconBadge icon={iconOf(p)} color={etale ? 'var(--warning)' : 'var(--chart-3)'} size="md" />
                <div className="projet-main">
                  <div className="projet-line">
                    <b className="projet-nom">{p.nom}</b>
                    <span className="bd-amount nowrap">
                      {etale ? (
                        p.solde < 0 ? (
                          <>
                            <b>{euros(p.solde)}</b> <span className="caption">à reconstituer</span>
                          </>
                        ) : (
                          <span className="caption">reconstitué</span>
                        )
                      ) : (
                        <>
                          <b>{euros(p.solde)}</b> <span className="caption">/ {euros(p.montant)}</span>
                        </>
                      )}
                    </span>
                  </div>
                  <span className="dash-bar projet-bar" role="meter" aria-valuemin={0} aria-valuemax={p.montant} aria-valuenow={Math.max(0, p.solde)} aria-label={p.nom}>
                    <span className={'dash-bar-fill' + (etale ? ' is-etale' : ' is-projet')} style={{ width: `${Math.max(0, Math.min(1, pct)) * 100}%` }} />
                    {repere != null && p.statut !== 'utilise' ? <span className="dash-bar-pace" style={{ left: `${repere * 100}%` }} /> : null}
                  </span>
                  <div className="projet-line caption">
                    <span>
                      {etale
                        ? `payé le ${formatDate(p.achats[0]?.date ?? '', true)} · étalé jusqu’en ${p.mois_cible ? formatMonth(p.mois_cible) : '?'}`
                        : p.depense
                          ? `${euros(p.depense)} dépensés${p.achats[0]?.libelle ? ` · ${p.achats[0].libelle}` : ''}`
                          : p.mois_cible
                            ? `pour ${formatMonth(p.mois_cible)}`
                            : p.pretDans
                              ? `sans date · prêt dans ${p.pretDans} mois à ce rythme`
                              : 'sans date'}
                      {p.manque ? <span className="is-warn-text"> · il manquerait {euros(p.manque)}</span> : null}
                    </span>
                    <span className="nowrap">
                      {p.partMois ? `${euros(p.partMois)}/mois · ` : ''}
                      <span className={st.tone === 'ok' ? 'is-ok-text' : st.tone === 'warn' ? 'is-warn-text' : undefined}>{st.label}</span>
                    </span>
                  </div>
                </div>
                <RowMenu
                  label={`Actions : ${p.nom}`}
                  items={[
                    ...(etale ? [] : [{ label: 'Modifier', icon: 'pencil' as const, onClick: () => onEdit(p) }]),
                    ...(!etale && !p.cloture ? [{ label: 'Clôturer', icon: 'check' as const, hint: 'Plus de part mise de côté à partir du mois suivant', onClick: () => run(() => api(`/api/projets/${p.id}`, { method: 'PATCH', body: { cloture: mois } })) }] : []),
                    {
                      label: 'Supprimer',
                      icon: 'x' as const,
                      hint: 'Ses achats redeviennent des achats ponctuels à traiter',
                      onClick: () => confirm(`Supprimer « ${p.nom} » ?`) && run(() => api(`/api/projets/${p.id}`, { method: 'DELETE' })),
                    },
                  ]}
                />
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="pil-empty">
          <Button data-ecriture icon="plus" onClick={onNew}>
            Créer un projet
          </Button>
        </div>
      )}
    </Panel>
  );
}

function ProjetModal({ projet, mois, onClose, onSaved }: { projet: EtatProjet | null; mois: string; onClose: () => void; onSaved: () => void }) {
  const [nom, setNom] = useState(projet?.nom ?? '');
  const [icone, setIcone] = useState<IconKey | null>(projet?.icone && projet.icone in ICON_SET ? (projet.icone as IconKey) : null);
  const [montant, setMontant] = useState(projet ? String(projet.montant / 100).replace('.', ',') : '');
  const [cible, setCible] = useState(projet?.mois_cible ?? '');
  const [part, setPart] = useState(projet ? String(projet.part / 100).replace('.', ',') : '');
  const [debut, setDebut] = useState(projet?.mois_debut ?? mois);
  const [icones, setIcones] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const icon = icone ?? guessIcon(nom) ?? 'tag';
  const m = parseCents(montant);
  const nbMois = cible && cible >= debut ? monthsDiff(debut, cible) + 1 : 0;
  const deja = projet ? projet.misDeCote : 0;
  const suggestion = m && nbMois ? Math.ceil((m - Math.min(deja, m)) / Math.max(1, nbMois - (projet ? Math.max(0, monthsDiff(debut, mois)) : 0)) / 100) * 100 : null;
  // Part proposée d'après le montant et la date, tant que l'utilisateur ne l'a pas saisie.
  const [partTouchee, setPartTouchee] = useState(!!projet);
  useEffect(() => {
    if (!partTouchee && suggestion) setPart(String(suggestion / 100));
  }, [suggestion, partTouchee]);
  const submit = async () => {
    const body = { nom, icone, montant: m, part: parseCents(part), mois_debut: debut, mois_cible: cible || null };
    if (!m) return setError('Indiquez le montant visé.');
    if (!body.part) return setError('Indiquez la part mise de côté chaque mois.');
    try {
      await api(projet ? `/api/projets/${projet.id}` : '/api/projets', { method: projet ? 'PATCH' : 'POST', body });
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <Modal title={projet ? 'Modifier le projet' : 'Nouveau projet'} subtitle="Un montant, une date si vous voulez, et une part mise de côté chaque mois. L’argent reste sur vos comptes." onClose={onClose}>
      <div className="form-grid">
        <div className="projet-nom-field span-2">
          <button type="button" className="projet-ico-btn" aria-label="Choisir l’icône" aria-expanded={icones} onClick={() => setIcones(!icones)}>
            <IconBadge icon={icon} color="var(--chart-3)" size="lg" />
          </button>
          <Field label="Nom" placeholder="Cadeaux de Noël, vélo, vacances…" value={nom} onChange={(e) => setNom(e.target.value)} autoFocus />
        </div>
        {icones ? (
          <div className="span-2">
            <IconGrid value={icon} color="var(--chart-3)" onChange={(k) => (setIcone(k), setIcones(false))} />
          </div>
        ) : null}
        <Field label="Montant visé" amount inputMode="decimal" placeholder="600" value={montant} onChange={(e) => setMontant(e.target.value)} />
        <Field label="Pour quand (facultatif)" type="month" value={cible} min={debut} onChange={(e) => setCible(e.target.value)} />
        <Field
          label="Part mise de côté chaque mois"
          amount
          inputMode="decimal"
          value={part}
          onChange={(e) => (setPart(e.target.value), setPartTouchee(true))}
          hint={suggestion ? `${euros(suggestion)}/mois pour être prêt en ${formatMonth(cible)}` : undefined}
        />
        <Field label="À partir de" type="month" value={debut} onChange={(e) => setDebut(e.target.value)} />
      </div>
      {error ? <p className="error-text">{error}</p> : null}
      <div className="row row-end">
        <Button variant="quiet" onClick={onClose}>
          Annuler
        </Button>
        <Button variant="primary" onClick={submit}>
          Enregistrer
        </Button>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- À venir et à traiter

function AVenir({ data, mois, futur }: { data: PilotageMois; mois: string; futur: boolean }) {
  const sorties = data.aVenir.filter((e) => e.montant < 0).reduce((s, e) => s - e.montant, 0);
  const entrees = data.aVenir.filter((e) => e.montant > 0).reduce((s, e) => s + e.montant, 0);
  const fin = new Date(Number(mois.slice(0, 4)), Number(mois.slice(5, 7)), 0).getDate();
  return (
    <Panel
      title={futur ? 'Attendu ce mois-ci' : `À venir d’ici le ${fin}`}
      icon="recurring"
      subtitle={data.aVenir.length ? [sorties ? `−${euros(sorties)}` : null, entrees ? `+${euros(entrees)}` : null].filter(Boolean).join(' · ') : undefined}
      flush
    >
      {data.aVenir.length || data.projetsPrets.length ? (
        <ul className="avenir">
          {data.aVenir.map((e, i) => (
            <li key={i}>
              <span className="avenir-date">
                <b>{Number(e.date.slice(8, 10))}</b>
                <span>{moisCourt(e.date)}</span>
              </span>
              <IconBadge icon={e.sens === 'credit' ? 'banknote' : guessIcon(e.categorie ?? e.nom) ?? 'receipt'} color={e.sens === 'credit' ? 'var(--credit)' : 'var(--internal)'} />
              <span className="avenir-nom">{e.nom}</span>
              <b className={'bd-amount nowrap' + (e.montant > 0 ? ' is-credit' : '')}>{formatCents(e.montant, { signed: e.montant > 0 })}</b>
            </li>
          ))}
          {data.projetsPrets.map((p) => (
            <li key={'p' + p.id}>
              <span className="avenir-date">
                <b>1</b>
                <span>{moisCourt(shiftMonth(mois, 1))}</span>
              </span>
              <IconBadge icon={guessIcon(p.nom) ?? 'gift'} color="var(--chart-3)" />
              <span className="avenir-nom">
                {p.nom} : {euros(p.solde)} disponibles
              </span>
              <span className="caption">projet</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="caption pil-empty">Plus rien d’attendu ce mois-ci.</p>
      )}
    </Panel>
  );
}

/** Ce qui attend une action en dehors du budget : opérations marquées « à vérifier », anomalies d'import. */
export interface ATraiterAutres {
  /** Opérations marquées « à vérifier » (nombre), et la liste détaillée quand on l'a (Accueil). */
  aVerifier: number;
  operations?: ReactNode;
  anomalies: number;
}

/** Consultation : les décisions (financer un achat, suivre un débit détecté) reviennent à qui gère l'espace. */
function pourLecture(data: PilotageMois, lecture: boolean): PilotageMois {
  return lecture ? { ...data, aTraiter: { ...data.aTraiter, achats: [], detections: { ...data.aTraiter.detections, charges: 0, revenus: 0 } } } : data;
}

/** Nombre d'éléments à traiter : le même compte sur l'Accueil et sur le Budget. */
export function nbATraiter(data: PilotageMois, autres: ATraiterAutres, lecture = false): number {
  const { achats, depassees, detections } = pourLecture(data, lecture).aTraiter;
  return achats.length + depassees.length + (detections.charges ? 1 : 0) + (detections.revenus ? 1 : 0) + (autres.aVerifier ? 1 : 0) + (autres.anomalies ? 1 : 0);
}

/**
 * « À traiter » : une seule liste, la même sur l'Accueil et sur le Budget. Achats ponctuels à financer, enveloppes
 * dépassées, débits et crédits réguliers détectés, opérations à vérifier, anomalies.
 */
export function ATraiterListe({
  data, autres, onAchat, onVoir, onVerifier, onAnomalies, extra,
}: {
  data: PilotageMois;
  autres: ATraiterAutres;
  onAchat: (a: AchatPonctuel) => void;
  onVoir: (s: string) => void;
  onVerifier: () => void;
  onAnomalies: () => void;
  extra?: ReactNode;
}) {
  const lecture = useLectureSeule();
  const { achats, depassees, detections } = pourLecture(data, lecture).aTraiter;
  const n = nbATraiter(data, autres, lecture);
  return (
    <>
      {n || extra ? (
        <ul className="todo-list">
          {achats.map((a) => (
            <li key={a.id}>
              <IconBadge icon={guessIcon(a.categorie ?? a.libelle) ?? 'bag'} color="var(--warning)" />
              <p>
                Achat ponctuel · {formatCents(a.montant)}
                <span className="caption">
                  {a.libelle}, le {formatDate(a.date, true)}
                  {a.categorie ? ` · ${a.categorie}` : ''}
                </span>
              </p>
              <Button size="sm" onClick={() => onAchat(a)}>
                Choisir
              </Button>
            </li>
          ))}
          {depassees.map((d) => (
            <li key={'d' + d.categoryId}>
              <IconBadge icon={guessIcon(d.nom) ?? 'tag'} color="var(--warning)" />
              <p>
                {d.nom} dépasse de {euros(d.depassement)}
                <span className="caption">{d.couvrirAvec ? `${d.couvrirAvec.nom} a encore ${euros(d.couvrirAvec.reste)}` : 'Pris sur le libre du mois'}</span>
              </p>
              <Button size="sm" onClick={() => onVoir('enveloppes')}>
                Voir
              </Button>
            </li>
          ))}
          {detections.charges ? (
            <li>
              <IconBadge icon="sparkles" color="var(--brand)" />
              <p>
                {detections.charges > 1 ? `${detections.charges} débits réguliers détectés` : 'Un débit régulier détecté'}
                <span className="caption">À suivre comme charge fixe ou à écarter</span>
              </p>
              <Button size="sm" onClick={() => onVoir('charges-detectees')}>
                Examiner
              </Button>
            </li>
          ) : null}
          {detections.revenus ? (
            <li>
              <IconBadge icon="banknote" color="var(--credit)" />
              <p>
                {detections.revenus > 1 ? `${detections.revenus} crédits réguliers détectés` : 'Un crédit régulier détecté'}
                <span className="caption">À suivre comme revenu fixe ou à écarter</span>
              </p>
              <Button size="sm" onClick={() => onVoir('revenus-detectes')}>
                Examiner
              </Button>
            </li>
          ) : null}
          {autres.anomalies ? (
            <li>
              <IconBadge icon="shield" color="var(--warning)" />
              <p>
                {autres.anomalies > 1 ? `${autres.anomalies} anomalies` : 'Une anomalie'}
                <span className="caption">Relevés manquants, soldes qui ne collent pas, charges absentes…</span>
              </p>
              <Button size="sm" onClick={onAnomalies}>
                Voir
              </Button>
            </li>
          ) : null}
          {autres.aVerifier ? (
            <li className={autres.operations ? 'todo-has-list' : undefined}>
              <IconBadge icon="file" color="var(--warning)" />
              <p>
                {autres.aVerifier > 1 ? `${autres.aVerifier} opérations à vérifier` : 'Une opération à vérifier'}
                <span className="caption">Marquées « à vérifier » dans les transactions</span>
              </p>
              <Button size="sm" onClick={onVerifier}>
                Tout voir
              </Button>
            </li>
          ) : null}
          {autres.aVerifier && autres.operations ? <li className="todo-sub">{autres.operations}</li> : null}
          {extra}
        </ul>
      ) : null}
      {!n ? <p className="caption pil-empty">Rien à traiter pour ce mois.</p> : null}
    </>
  );
}

function ATraiter({ data, autres, onAchat, onVoir, onVerifier, onAnomalies }: { data: PilotageMois; autres: ATraiterAutres; onAchat: (a: AchatPonctuel) => void; onVoir: (s: string) => void; onVerifier: () => void; onAnomalies: () => void }) {
  const n = nbATraiter(data, autres, useLectureSeule());
  return (
    <Panel title="À traiter" icon="inbox" subtitle={n ? `${n} élément${n > 1 ? 's' : ''}` : undefined} flush>
      <ATraiterListe
        data={data}
        autres={autres}
        onAchat={onAchat}
        onVoir={onVoir}
        onVerifier={onVerifier}
        onAnomalies={onAnomalies}
        extra={
          !data.part ? (
            <li>
              <IconBadge icon="users" color="var(--credit)" />
              <p>
                Ce que chacun paie
                <span className="caption">Charges et revenus fixes, selon la répartition</span>
              </p>
              <Button size="sm" variant="quiet" onClick={() => onVoir('chacun')}>
                Voir
              </Button>
            </li>
          ) : undefined
        }
      />
    </Panel>
  );
}

// ---------------------------------------------------------------- Fenêtres

type Choix = 'projet' | 'etale' | 'epargne' | 'mois';
const DUREES = [2, 3, 4, 6, 12];

export function AchatModal({ achat, data, onClose, onSaved }: { achat: AchatPonctuel; data: PilotageMois; onClose: () => void; onSaved: () => void }) {
  const projets = data.projets.filter((p) => p.type === 'projet' && p.statut !== 'cloture');
  const [choix, setChoix] = useState<Choix>(projets.some((p) => p.solde >= achat.montant) ? 'projet' : 'etale');
  const [projetId, setProjetId] = useState<number | null>([...projets].sort((a, b) => b.solde - a.solde)[0]?.id ?? null);
  const [duree, setDuree] = useState(3);
  const [error, setError] = useState<string | null>(null);
  const mois = data.mois;
  const nomMois = formatMonth(mois).split(' ')[0];
  const projet = projets.find((p) => p.id === projetId);
  const part = Math.ceil(achat.montant / duree);
  const rav = data.resteAVivre.montant;
  const ep = data.pots.epargne;
  const valider = async () => {
    try {
      await api(`/api/transactions/${achat.id}/financement`, { body: { choix, projet_id: projetId, mois: duree } });
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const Option = ({ value, icon, title, children, disabled }: { value: Choix; icon: IconKey; title: string; children: ReactNode; disabled?: boolean }) => {
    const C = ICON_SET[icon];
    return (
      <label className={'achat-opt' + (choix === value ? ' is-on' : '') + (disabled ? ' is-disabled' : '')}>
        <input type="radio" name="financement" checked={choix === value} disabled={disabled} onChange={() => setChoix(value)} />
        <span className="achat-opt-body">
          <span className="achat-opt-title">
            <C size={16} strokeWidth={1.9} aria-hidden="true" /> {title}
          </span>
          <span className="caption">{children}</span>
        </span>
      </label>
    );
  };
  const impact = (() => {
    if (choix === 'mois') return [{ m: mois, avant: rav, apres: rav - achat.montant }];
    if (choix === 'etale') return Array.from({ length: Math.min(duree, 4) }, (_, i) => ({ m: shiftMonth(mois, i + 1), avant: null, apres: -part }));
    return null;
  })();
  return (
    <Modal
      title={`Achat ponctuel · ${formatCents(achat.montant)}`}
      subtitle={`${achat.libelle} · ${formatDate(achat.date)} · ${achat.compte}${achat.categorie ? ` · ${achat.categorie}` : ''}`}
      onClose={onClose}
    >
      <p className="caption">Il est encore compté dans les dépenses du mois. Comment le financer ?</p>
      <div className="achat-opts" role="radiogroup" aria-label="Financement">
        <Option value="projet" icon="gift" title="Le payer avec un projet" disabled={!projets.length}>
          {projets.length ? (
            <>
              <select className="achat-select" value={projetId ?? ''} onChange={(e) => (setProjetId(Number(e.target.value)), setChoix('projet'))} aria-label="Projet">
                {projets.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.nom} · {euros(p.solde)} de côté
                  </option>
                ))}
              </select>
              {projet ? (projet.solde >= achat.montant ? ` Il resterait ${euros(projet.solde - achat.montant)}.` : ` Il manquerait ${euros(achat.montant - projet.solde)}, le projet passerait en négatif.`) : null}
            </>
          ) : (
            'Aucun projet en cours.'
          )}
        </Option>
        <Option value="etale" icon="repeat" title="L’étaler sur plusieurs mois">
          <span className="achat-durees">
            {DUREES.map((n) => (
              <button key={n} type="button" className={'chip' + (duree === n ? ' is-on' : '')} aria-pressed={duree === n} onClick={(e) => (e.preventDefault(), setDuree(n), setChoix('etale'))}>
                {n} mois
              </button>
            ))}
          </span>
          {euros(part)}/mois de {moisCourt(shiftMonth(mois, 1))} à {moisCourt(shiftMonth(mois, duree))}, réservés comme un projet.
        </Option>
        <Option value="epargne" icon="piggy" title="Le prendre sur l’épargne">
          {ep.objectif ? `L’épargne de ${nomMois} passerait de ${euros(ep.objectif - ep.prise)} à ${euros(ep.objectif - ep.prise - achat.montant)}.` : `Pris sur l’épargne déjà constituée, sans toucher au mois.`}
        </Option>
        <Option value="mois" icon="wallet" title="Le garder dans le mois">
          Le reste à vivre passerait de {euros(rav)} à {euros(rav - achat.montant)}.
        </Option>
      </div>
      {impact ? (
        <div className="achat-impact">
          <div className="caption">Effet sur le reste à vivre</div>
          <div className="achat-impact-grid">
            {impact.map((x) => (
              <div key={x.m}>
                <span className="caption">{moisCourt(x.m)}</span>
                <b className="bd-amount">{x.avant != null ? euros(x.apres) : euros(x.apres)}</b>
              </div>
            ))}
          </div>
        </div>
      ) : null}
      {error ? <p className="error-text">{error}</p> : null}
      <div className="row row-end">
        <span className="caption achat-seuil">Proposé au-delà de {euros(data.seuil)}, réglable dans Configuration</span>
        <Button variant="quiet" onClick={onClose}>
          Plus tard
        </Button>
        <Button variant="primary" icon="check" onClick={valider} disabled={choix === 'projet' && !projet}>
          Valider
        </Button>
      </div>
    </Modal>
  );
}

function EpargneModal({ mois, objectif, onClose, onSaved }: { mois: string; objectif: number; onClose: () => void; onSaved: () => void }) {
  const [montant, setMontant] = useState(objectif ? String(objectif / 100) : '');
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    const c = montant.trim() === '' ? 0 : parseCents(montant);
    if (c == null || c < 0) return setError('Montant illisible.');
    try {
      await api('/api/budget/epargne', { method: 'PUT', body: { mois_debut: mois, montant: c } });
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <Modal title="Objectif d’épargne" subtitle="Ce que vous voulez mettre de côté chaque mois. Il est réservé avant le reste à vivre." onClose={onClose}>
      <div className="form-grid">
        <Field label="Montant mensuel" amount inputMode="decimal" placeholder="500" value={montant} onChange={(e) => setMontant(e.target.value)} hint={`À partir de ${formatMonth(mois)} · 0 pour arrêter`} autoFocus />
      </div>
      {error ? <p className="error-text">{error}</p> : null}
      <div className="row row-end">
        <Button variant="quiet" onClick={onClose}>
          Annuler
        </Button>
        <Button variant="primary" onClick={submit}>
          Enregistrer
        </Button>
      </div>
    </Modal>
  );
}

export { ProjetModal };
