import { useState } from 'react';
import { api } from '../api';
import { Alert, Button, Icon, Panel, Stat } from '../ds';
import { formatCents, formatMonth } from '../format';
import { useApi } from '../hooks';
import { guessIcon, IconBadge, ICON_SET, type IconKey } from '../icons';
import { euros, Flux, moisCourt, POTS, useWidth, type ProjetStatut } from './Pilotage';

/**
 * Budget, vue Année : les mêmes pots sur douze mois. Réel pour les mois passés et le mois en cours, prévu ensuite.
 * Les achats ponctuels apparaissent le mois où ils tombent, avec le projet qui les a financés.
 */

export interface PilotageAnnee {
  annee: number;
  part: boolean;
  /** epargne : virements réels vers l'épargne (objectif pour les mois prévus) ; commun : versé au commun (vue Moi) ; solde : revenus − dépenses − commun. */
  /** etat : vide (avant les premières données), reel, en_cours (mois en cours, partiel), prevu. */
  mois: { mois: string; prevu: boolean; etat: 'vide' | 'reel' | 'en_cours' | 'prevu'; revenus: number; fixes: number; courant: number; achats: number; commun: number; epargne: number; solde: number }[];
  total: {
    revenus: number; fixes: number; courant: number; achats: number; commun: number; solde: number;
    /** Épargne réelle des mois écoulés, face à l'objectif de ces mois. */
    epargne: number; objectifEpargne: number; objectifEpargneAnnee: number;
    nbAchats: number; moisReels: number; moisTermines: number; premierMois: string;
  };
  projets: {
    id: number; nom: string; icone: string | null; type: 'projet' | 'etalement'; montant: number; mois_debut: string; mois_cible: string | null;
    statut: ProjetStatut; misDeCote: number; solde: number; achats: { date: string; montant: number }[];
  }[];
  enveloppes: { categoryId: number; nom: string; parent: string | null; couleur: string | null; budget: number; mois: { mois: string; budget: number; depense: number; reel: boolean }[] }[];
}

const monthsDiff = (a: string, b: string) => (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5, 7)) - Number(a.slice(5, 7));

export function BudgetAnnee({ annee }: { annee: number }) {
  const r = useApi<PilotageAnnee>(`/api/budget/annee?annee=${annee}`);
  const d = r.data;
  if (r.error) return <Alert tone="danger" title="Année indisponible">{r.error}</Alert>;
  if (!d) return <p className="caption">Chargement…</p>;
  const t = d.total;
  const prevus = d.mois.filter((m) => m.prevu);
  const enCours = d.mois.find((m) => m.etat === 'en_cours');
  const vides = d.mois.filter((m) => m.etat === 'vide');
  // Période couverte par les données : « sur 7 mois (depuis juin, décembre en cours) ».
  const couverture =
    `sur ${t.moisReels} mois` +
    (vides.length || enCours ? ` (${[vides.length ? `depuis ${nomMois(d.mois[vides.length].mois)}` : null, enCours ? `${nomMois(enCours.mois)} en cours` : null].filter(Boolean).join(', ')})` : '');
  // Épargne de l'année : réelle pour les mois écoulés, l'objectif pour les mois à venir.
  const epargneAnnee = Math.max(0, d.mois.reduce((s, m) => s + m.epargne, 0));
  // Flux de l'année : ce qui sort (épargne comprise) peut dépasser les revenus ; l'écart vient alors des réserves.
  const sorties = t.fixes + (d.part ? t.commun : 0) + t.courant + t.achats + epargneAnnee;
  const reserves = Math.max(0, sorties - t.revenus);
  return (
    <>
      <div className="stats stats-5">
        <Stat label={`Revenus ${annee}`} icon="income" value={<span className="bd-amount bd-amount-lg is-credit">{euros(t.revenus)}</span>} hint={prevus.length ? `dont ${euros(prevus.reduce((s, m) => s + m.revenus, 0))} prévus · réel ${couverture}` : couverture} />
        <Stat label="Dépenses courantes" icon="spend" value={<span className="bd-amount bd-amount-lg">{euros(t.fixes + t.courant)}</span>} hint={`${euros(t.fixes)} de charges fixes`} />
        <Stat label="Achats ponctuels" icon="layers" value={<span className="bd-amount bd-amount-lg">{euros(t.achats)}</span>} hint={t.nbAchats ? `${t.nbAchats} ${t.nbAchats > 1 ? 'achats cette année' : 'achat cette année'}` : 'aucun achat cette année'} />
        <Stat
          label="Épargne"
          icon="budget"
          value={<span className="bd-amount bd-amount-lg is-brand">{euros(t.epargne)}</span>}
          hint={t.objectifEpargne ? (t.epargne > 0 ? `sur ${euros(t.objectifEpargne)} visés · ${Math.round((t.epargne / t.objectifEpargne) * 100)} % de l’objectif` : `rien d’épargné sur ${euros(t.objectifEpargne)} visés`) : 'virements vers livrets et placements'}
        />
        <Stat
          label="Solde de l’année"
          icon="scale"
          value={<span className={'bd-amount bd-amount-lg' + (t.solde < 0 ? ' is-neg' : '')}>{euros(t.solde)}</span>}
          hint={d.part ? 'revenus − dépenses − versé au commun' : 'revenus − dépenses, épargne comprise'}
        />
      </div>

      <Panel
        title="Mois par mois"
        icon="chart"
        subtitle={
          `Barres : ce qui sort · trait vert : revenus · pastille : solde du mois (revenus − dépenses${d.part ? ' − versé au commun' : ''})` +
          (vides.length ? ` · pas de données avant ${nomMois(d.mois[vides.length].mois)}` : '') +
          (enCours ? ` · ${nomMois(enCours.mois)} en cours` : '')
        }
        actions={<Legende commun={d.part} />}
      >
        <Colonnes mois={d.mois} />
      </Panel>

      <div className="pil-row is-wide-left">
        <Panel title="Projets dans le temps" icon="recurring" subtitle="La barre se remplit chaque mois, le rond marque l’achat">
          {d.projets.length ? <Gantt annee={annee} projets={d.projets} /> : <p className="caption pil-empty">Aucun projet sur cette année. Créez-en depuis la vue Mois.</p>}
        </Panel>
        <Panel
          title={`Où sont allés les ${euros(t.revenus)}`}
          icon="transfer"
          subtitle={[
            prevus.length ? (prevus.length === 1 ? `${moisCourt(prevus[0].mois)} prévu, le reste réel` : `${moisCourt(prevus[0].mois)} à déc. prévus, le reste réel`) : null,
            reserves ? `${euros(reserves)} de plus que les revenus, pris sur les soldes et l’épargne` : null,
          ].filter(Boolean).join(' · ') || undefined}
        >
          {t.revenus > 0 ? (
            <Flux
              label="Répartition des revenus de l'année"
              height={260}
              total={t.revenus + reserves}
              sources={[{ nom: 'Revenus', montant: t.revenus }, { nom: 'Réserves', montant: reserves, attendu: true }]}
              pots={[
                { nom: POTS.charges.label, montant: t.fixes, color: POTS.charges.color },
                ...(d.part ? [{ nom: 'Au commun', montant: t.commun, color: POTS.commun.color }] : []),
                { nom: 'Courant', montant: t.courant, color: POTS.enveloppes.color },
                { nom: 'Achats ponctuels', montant: t.achats, color: POTS.projets.color },
                { nom: POTS.epargne.label, montant: epargneAnnee, color: POTS.epargne.color },
                { nom: 'Solde restant', montant: Math.max(0, t.solde - epargneAnnee), color: POTS.libre.color },
              ]}
            />
          ) : (
            <p className="caption pil-empty">Aucun revenu sur cette année.</p>
          )}
        </Panel>
      </div>

      {d.enveloppes.length ? <EnveloppesAnnee enveloppes={d.enveloppes} reload={r.reload} /> : null}
    </>
  );
}

/** Nom du mois seul, en minuscules : « juin ». */
const nomMois = (m: string) => formatMonth(m).split(' ')[0].toLowerCase();

function Legende({ commun }: { commun: boolean }) {
  return (
    <span className="legend">
      <span>
        <i className="swatch-sq" style={{ background: POTS.charges.color }} /> Charges fixes
      </span>
      {commun ? (
        <span>
          <i className="swatch-sq" style={{ background: POTS.commun.color }} /> Versé au commun
        </span>
      ) : null}
      <span>
        <i className="swatch-sq" style={{ background: POTS.enveloppes.color }} /> Courant
      </span>
      <span>
        <i className="swatch-sq" style={{ background: POTS.projets.color }} /> Achats ponctuels
      </span>
    </span>
  );
}

function Colonnes({ mois }: { mois: PilotageAnnee['mois'] }) {
  const [ref, W] = useWidth<HTMLDivElement>();
  const H = 300;
  const L = 48;
  const top = 34;
  const bot = 50;
  const max = Math.max(1, ...mois.map((m) => Math.max(m.revenus, m.fixes + m.commun + m.courant + m.achats))) * 1.08;
  const pas = max > 800000 ? 200000 : max > 400000 ? 100000 : 50000;
  const y = (v: number) => top + (H - top - bot) * (1 - v / max);
  const cw = (W - L) / 12;
  const bw = Math.min(56, cw * 0.56);
  const ticks: number[] = [];
  for (let v = 0; v <= max; v += pas) ticks.push(v);
  // Le trait des revenus commence au premier mois qui a des données.
  const debut = Math.max(0, mois.findIndex((m) => m.etat !== 'vide' && (m.prevu || m.revenus || m.fixes || m.courant || m.achats)));
  const ligne = mois.slice(debut).map((m, k) => `${k ? 'L' : 'M'}${L + (k + debut) * cw + cw / 2} ${y(m.revenus)}`).join(' ');
  // Mois marquants : le plus gros achat ponctuel de l'année, s'il y en a.
  const top1 = [...mois].sort((a, b) => b.achats - a.achats)[0];
  return (
    <div ref={ref} className="cols" style={{ height: H }} role="img" aria-label={mois.map((m) => `${moisCourt(m.mois)} : revenus ${formatCents(m.revenus)}, sorties ${formatCents(m.fixes + m.commun + m.courant + m.achats)}`).join(' ; ')}>
      {W > 0 ? (
        <svg width={W} height={H}>
          {ticks.map((v) => (
            <g key={v}>
              <line x1={L} x2={W} y1={y(v)} y2={y(v)} className="cols-grid" />
              <text x={L - 8} y={y(v) + 4} textAnchor="end" className="cols-tick">{v ? `${v / 100000} k€` : '0'}</text>
            </g>
          ))}
          {mois.map((m, k) => {
            const x = L + k * cw + (cw - bw) / 2;
            let b = 0;
            const segs = [
              [m.fixes, POTS.charges.color],
              [m.commun, POTS.commun.color],
              [m.courant, POTS.enveloppes.color],
              [m.achats, POTS.projets.color],
            ] as const;
            return (
              <g key={m.mois} className={m.prevu ? 'cols-prevu' : m.etat === 'vide' ? 'cols-vide' : undefined}>
                {segs.map(([v, c], i) => {
                  if (v <= 0) return null;
                  const r = <rect key={i} x={x} y={y(b + v)} width={bw} height={Math.max(1, y(b) - y(b + v) - 1)} fill={c} />;
                  b += v;
                  return r;
                })}
                {m.etat === 'vide' ? <rect x={x} y={top} width={bw} height={H - top - bot - 1} rx={4} className="cols-vide-zone" /> : null}
                <text x={x + bw / 2} y={H - bot + 16} textAnchor="middle" className={'cols-tick' + (m.etat === 'en_cours' ? ' is-en-cours' : '')}>
                  {moisCourt(m.mois)}
                  {m.etat === 'en_cours' ? '*' : ''}
                </text>
                {m.etat !== 'vide' && (m.revenus || m.fixes || m.courant) ? (
                  <g>
                    <rect x={x + bw / 2 - 27} y={H - bot + 24} width={54} height={18} rx={9} className={m.solde >= 0 ? 'cols-chip is-pos' : 'cols-chip is-neg'} />
                    <text x={x + bw / 2} y={H - bot + 37} textAnchor="middle" className={m.solde >= 0 ? 'cols-chip-t is-pos' : 'cols-chip-t is-neg'}>
                      {(m.solde >= 0 ? '+' : '−') + Math.abs(Math.round(m.solde / 100)).toLocaleString('fr-FR')}
                    </text>
                  </g>
                ) : null}
                {m === top1 && m.achats > 0 ? (
                  <text x={x + bw / 2} y={y(m.fixes + m.commun + m.courant + m.achats) - 8} textAnchor="middle" className="cols-note">
                    {euros(m.achats)} d’achats
                  </text>
                ) : null}
              </g>
            );
          })}
          <path d={ligne} className="cols-rev" />
          {mois.map((m, k) => k < debut ? null : (
            <circle key={m.mois} cx={L + k * cw + cw / 2} cy={y(m.revenus)} r={3.5} className={'cols-rev-pt' + (m.prevu ? ' is-prevu' : '')} />
          ))}
        </svg>
      ) : null}
    </div>
  );
}

function Gantt({ annee, projets }: { annee: number; projets: PilotageAnnee['projets'] }) {
  const debut = `${annee}-01`;
  const finMax = projets.reduce((m, p) => (p.mois_cible && p.mois_cible > m ? p.mois_cible : m), `${annee}-12`);
  const n = Math.min(24, monthsDiff(debut, finMax) + 1);
  const now = new Date();
  const aujourdhui = monthsDiff(debut, `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`) + now.getDate() / 31;
  const pos = (m: string, frac = 0) => `${Math.max(0, Math.min(n, monthsDiff(debut, m) + frac)) / n * 100}%`;
  const mois = Array.from({ length: n }, (_, i) => {
    const d = new Date(annee, i, 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  });
  return (
    <div className="gantt">
      <div className="gantt-head">
        <span />
        <div className="gantt-axis">
          {mois.map((m) => (
            <span key={m} className={m.endsWith('-01') ? 'is-year' : undefined}>
              {m.endsWith('-01') ? m.slice(0, 4) : moisCourt(m).slice(0, 1)}
            </span>
          ))}
        </div>
      </div>
      {projets.map((p) => {
        const etale = p.type === 'etalement';
        const fin = p.mois_cible ?? `${annee}-12`;
        const icon: IconKey = p.icone && p.icone in ICON_SET ? (p.icone as IconKey) : guessIcon(p.nom) ?? 'tag';
        const rempli = etale ? (p.montant + Math.min(0, p.solde)) / p.montant : Math.min(1, p.misDeCote / p.montant);
        const achat = p.achats[0];
        return (
          <div key={p.id} className="gantt-row">
            <span className="gantt-label">
              <IconBadge icon={icon} color={etale ? 'var(--warning)' : 'var(--chart-3)'} size="xs" />
              <span>{p.nom}</span>
            </span>
            <div className="gantt-track">
              <span className={'gantt-bar' + (etale ? ' is-etale' : '')} style={{ left: pos(p.mois_debut), right: `calc(100% - ${pos(fin, 1)})` }}>
                <i style={{ width: `${Math.max(0, rempli) * 100}%` }} />
              </span>
              {achat ? (
                <span className="gantt-dot is-done" style={{ left: pos(achat.date.slice(0, 7), Number(achat.date.slice(8, 10)) / 31) }} title={`Achat de ${formatCents(achat.montant)}`} />
              ) : !etale && p.mois_cible ? (
                <span className="gantt-dot" style={{ left: pos(p.mois_cible, 1) }} title={`Visé en ${formatMonth(p.mois_cible)}`} />
              ) : null}
              {!etale ? <span className="gantt-amount caption" style={{ left: `calc(${pos(achat ? achat.date.slice(0, 7) : fin, 1)} + 12px)` }}>{euros(p.montant)}</span> : null}
            </div>
          </div>
        );
      })}
      {aujourdhui >= 0 && aujourdhui <= n ? (
        <div className="gantt-now-wrap">
          <span />
          <div className="gantt-now-track">
            <span className="gantt-now" style={{ left: `${(aujourdhui / n) * 100}%` }} />
          </div>
        </div>
      ) : null}
      <div className="legend gantt-legend">
        <span>
          <i className="swatch-sq" style={{ background: 'var(--chart-3)' }} /> mis de côté
        </span>
        <span>
          <i className="swatch-sq" style={{ background: 'color-mix(in srgb, var(--chart-3) 22%, var(--surface))' }} /> reste à réunir
        </span>
        <span>
          <i className="swatch-sq is-hatch" /> achat étalé à reconstituer
        </span>
        <span>
          <Icon name="check" /> rond plein : acheté
        </span>
      </div>
    </div>
  );
}

function EnveloppesAnnee({ enveloppes, reload }: { enveloppes: PilotageAnnee['enveloppes']; reload: () => void }) {
  const now = new Date();
  const courant = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const [error, setError] = useState<string | null>(null);
  const ajuster = async (categoryId: number, montant: number) => {
    try {
      await api('/api/budgets', { method: 'PUT', body: { category_id: categoryId, mois_debut: courant, montant } });
      reload();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <Panel title="Enveloppes sur l’année" icon="inbox" subtitle="Chaque barre est un mois, en orange quand l’enveloppe a dépassé" flush>
      {error ? <p className="error-text">{error}</p> : null}
      <ul className="env-annee">
        {enveloppes.map((e) => {
          const reels = e.mois.filter((m) => m.reel && m.budget > 0);
          const moy = reels.length ? reels.reduce((s, m) => s + m.depense, 0) / reels.length : 0;
          const depasses = reels.filter((m) => m.depense > m.budget).length;
          const max = Math.max(1, ...e.mois.map((m) => Math.max(m.depense, m.budget))) ;
          const propose = Math.ceil(moy / 1000) * 1000;
          return (
            <li key={e.categoryId}>
              <span className="env-annee-nom">
                <IconBadge icon={guessIcon(e.nom) ?? guessIcon(e.parent) ?? 'tag'} color={e.couleur} />
                <span>{e.nom}</span>
              </span>
              <span className="caption nowrap">{euros(e.budget)}/mois</span>
              <span className="env-annee-bars" aria-label={`${e.nom} : dépense par mois`} role="img">
                {e.mois.map((m) => (
                  <i
                    key={m.mois}
                    title={`${moisCourt(m.mois)} : ${formatCents(m.depense)} sur ${formatCents(m.budget)}`}
                    className={!m.reel ? 'is-futur' : m.budget > 0 && m.depense > m.budget ? 'is-over' : undefined}
                    style={{ height: `${Math.max(m.reel ? 4 : 0, (m.depense / max) * 100)}%`, ['--c' as string]: e.couleur ?? 'var(--brand)' }}
                  />
                ))}
              </span>
              <span className="nowrap">
                moy. <b className="bd-amount">{euros(moy)}</b>
              </span>
              <span className={'caption nowrap' + (depasses >= Math.max(3, reels.length / 3) ? ' is-warn-text' : '')}>
                {depasses} {depasses > 1 ? 'mois dépassés' : 'mois dépassé'}
              </span>
              <span className="env-annee-action">
                {depasses >= Math.max(3, reels.length / 3) && propose > e.budget ? (
                  <Button data-ecriture size="sm" onClick={() => ajuster(e.categoryId, propose)} title={`À partir de ${formatMonth(courant)}`}>
                    Ajuster à {euros(propose)}
                  </Button>
                ) : null}
              </span>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}
