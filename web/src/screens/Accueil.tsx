import { CategoryIcon } from '../icons';
import { useUrlState } from '../history';
import { useState } from 'react';
import type { Tx } from '../api';
import type { ScreenProps } from '../App';
import { navigate } from '../App';
import { Alert, Badge, Button, Icon, Panel, Segmented, Stat } from '../ds';
import { formatCents, formatDate, formatMonth } from '../format';
import { useApi } from '../hooks';
import { AchatModal, ATraiterListe, euros, nbATraiter, POTS, type AchatPonctuel, type PilotageMois } from './Pilotage';
import { TransactionDrawer } from './TransactionDrawer';
import { PourBienDemarrer } from './PourBienDemarrer';
import { useLectureSeule } from '../lecture';

type Tone = 'neutral' | 'brand' | 'credit' | 'warning' | 'danger';

interface Dashboard {
  mois: string;
  ref: string;
  vue: 'moi' | 'foyer';
  /** Vue Moi : virements avec le commun, dépenses communes, ce que la personne a payé sur les comptes partagés. */
  commun: { verse: number; recu: number; depensesCommunes: number; partages: number[]; parMoi: number; partTheorique: number; parComptes: boolean } | null;
  moisParDefaut: boolean;
  rythme: number;
  derniereOperation: string | null;
  dernierImport: string | null;
  totaux: {
    depenses: number; revenus: number; epargne: number; solde: number; objectifEpargne: number; depensesMoyenne3: number;
    personnes: { id: number | null; nom: string; depenses: number; revenus: number }[];
  };
  categories: { id: number | null; nom: string; couleur: string | null; total: number; moyenne3: number | null }[];
  /** Pilotage du mois : le même calcul que l'écran Budget. */
  budget: PilotageMois;
  aTraiter: PilotageMois['aTraiter'] & { aVerifier: { total: number; operations: Tx[] } };
  patrimoine: {
    date: string; total: number; groupes: { groupe: 'courant' | 'epargne' | 'placement'; total: number }[]; enCours: number; variation: number | null; depuis: string;
    /** Vue Moi : comptes partagés, hors du total. */
    partages: { id: number; nom: string; solde: number; titulaires: string[] }[];
  };
  operations: Tx[];
}

const shift = (m: string, n: number) => {
  const [y, mm] = m.split('-').map(Number);
  const d = new Date(Date.UTC(y, mm - 1 + n, 1));
  return d.toISOString().slice(0, 7);
};
const lastDay = (m: string) => {
  const [y, mm] = m.split('-').map(Number);
  return `${m}-${String(new Date(y, mm, 0).getDate()).padStart(2, '0')}`;
};
const daysAgo = (iso: string, ref: string) => Math.round((Date.parse(ref) - Date.parse(iso.slice(0, 10))) / 86400000);

const GROUPES = { courant: 'Disponible', epargne: 'Épargne', placement: 'Placements' } as const;

function PanelLink({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" className="link-btn dash-link" onClick={onClick}>
      {label}
      <Icon name="next" />
    </button>
  );
}

function ecart(total: number, moyenne: number | null): string {
  if (moyenne == null || moyenne <= 0) return '';
  const p = Math.round(((total - moyenne) / moyenne) * 100);
  if (p === 0) return '= moyenne';
  return (p > 0 ? '+' : '−') + Math.abs(p) + ' %';
}

export function Accueil({ meta, params, refreshMeta, moi, setVue }: ScreenProps) {
  const [mois, setMois] = useState<string | null>(params.get('mois'));
  useUrlState('accueil', { mois });
  const [ouverte, setOuverte] = useState<Tx | null>(null);
  const [achat, setAchat] = useState<AchatPonctuel | null>(null);
  const { data, error, reload } = useApi<Dashboard>(`/api/dashboard${mois ? `?mois=${mois}` : ''}`);
  const shown = data?.mois ?? mois;
  const go = (n: number) => shown && setMois(shift(shown, n));

  const t = data?.totaux;
  const c = data?.commun ?? null;
  const prenom = data?.vue === 'moi' ? moi?.personne : null;
  // Revenus détaillés par personne quand ils viennent de plusieurs personnes.
  const parPersonne = (t?.personnes ?? []).filter((p) => p.id != null && p.revenus > 0);
  const pace = Math.round((data?.rythme ?? 0) * 100);
  const enCours = data ? data.rythme > 0 && data.rythme < 1 : false;
  const lecture = useLectureSeule();
  const autres = { aVerifier: data?.aTraiter.aVerifier.total ?? 0, anomalies: meta?.anomalies ?? 0 };
  const nbTodo = data ? nbATraiter(data.budget, autres, lecture) : 0;
  const fraicheur = data?.derniereOperation
    ? `Données importées jusqu’au ${formatDate(data.derniereOperation)}` +
      (() => {
        const n = daysAgo(data.derniereOperation!, data.ref);
        return n <= 0 ? '' : n === 1 ? ', hier' : `, il y a ${n} jours`;
      })()
    : 'Aucune donnée importée';

  return (
    <main className="main dash">
      {/* Mobile : la bascule Moi / Foyer de la barre latérale est rangée dans « Plus » ; on la garde à portée ici. */}
      {setVue && moi?.personne_id != null && (meta?.personnes.length ?? 0) > 1 ? (
        <div className="accueil-vue">
          <Segmented
            label="Vue"
            value={moi.vue}
            onChange={setVue}
            options={[
              { value: 'moi', label: moi.personne ?? 'Moi' },
              { value: 'foyer', label: 'Foyer' },
            ]}
          />
        </div>
      ) : null}
      <header className="page-head">
        <div className="page-head-text">
          <h1 className="page-title">{prenom ? `Accueil · ${prenom}` : 'Accueil'}</h1>
          <p className="page-sub">
            {fraicheur} · {prenom ? (c?.parComptes ? 'vos comptes ; ce que vous versez aux comptes partagés compte comme « versé au commun »' : 'vos opérations') : 'règlements carte et transferts internes exclus des totaux'}
          </p>
        </div>
        <div className="page-actions">
          <Button size="sm" variant="quiet" icon="prev" aria-label="Mois précédent" onClick={() => go(-1)} />
          <span className="month-label">{shown ? formatMonth(shown) : ''}</span>
          <Button size="sm" variant="quiet" icon="next" aria-label="Mois suivant" onClick={() => go(1)} />
          {mois ? (
            <Button size="sm" onClick={() => setMois(null)}>
              Mois par défaut
            </Button>
          ) : null}
        </div>
      </header>
      <PourBienDemarrer meta={meta} refreshMeta={refreshMeta} onChanged={reload} />

      {error ? <Alert tone="danger" title="Accueil indisponible">{error}</Alert> : null}

      {data ? (
        <>
          <section className={'stats' + (c?.parComptes ? ' stats-5' : '')} aria-label={`Totaux de ${formatMonth(data.mois)}`}>
            <Stat
              label={c ? 'Mes dépenses' : 'Dépenses du mois'}
              icon="spend"
              value={<span className="bd-amount bd-amount-lg">{formatCents(-t!.depenses)}</span>}
              hint={t!.depensesMoyenne3 ? `${formatCents(t!.depensesMoyenne3)} en moyenne sur 3 mois` : undefined}
            />
            <Stat
              label={c ? 'Mes revenus' : 'Revenus'}
              icon="receive"
              cents={t!.revenus}
              variant="transaction"
              hint={!c && parPersonne.length > 1 ? 'dont ' + parPersonne.map((p) => `${formatCents(p.revenus)} de ${p.nom}`).join(', ') : undefined}
            />
            {c?.parComptes ? (
              <Stat
                icon="users"
                label="Versé au commun"
                value={<span className="bd-amount bd-amount-lg">{formatCents(c.verse - c.recu)}</span>}
                hint={c.partTheorique ? `votre part des charges communes : ${formatCents(c.partTheorique)}` : c.recu ? `${formatCents(c.verse)} versés, ${formatCents(c.recu)} reçus` : c.partages.length ? 'vers les comptes partagés' : 'aucun compte partagé'}
              />
            ) : null}
            <Stat icon="scale" label="Solde du mois" cents={t!.solde} variant="transaction" hint={c?.parComptes ? 'revenus − dépenses − versé au commun' : 'revenus − dépenses'} />
            <Stat
              icon="budget"
              label="Épargne du mois"
              value={<span className="bd-amount bd-amount-lg">{formatCents(t!.epargne)}</span>}
              hint={t!.objectifEpargne ? `sur ${formatCents(t!.objectifEpargne)} visés` : 'vers livrets et placements'}
            />
          </section>

          <div className="dash-grid">
            <div className="dash-col dash-col-main">
              <BudgetPanel data={data} enCours={enCours} pace={pace} />

              <Panel
                className="dash-o4"
                icon="pie"
                title={c ? 'Où part mon argent' : 'Où part l’argent'}
                subtitle={
                  c
                    ? `Vos dépenses par catégorie, écart à la moyenne des 3 mois précédents${c.parComptes && c.depensesCommunes + c.parMoi ? ` · les comptes partagés à part : ${formatCents(c.depensesCommunes + c.parMoi)}` : ''}`
                    : 'Dépenses du mois par catégorie, écart à la moyenne des 3 mois précédents'
                }
                actions={<PanelLink label="Voir l’analyse" onClick={() => navigate('analyse')} />}
              >
                {data.categories.length ? (
                  <ul className="dash-cats">
                    {data.categories.map((c) => {
                      const max = data.categories[0].total || 1;
                      const autres = c.id == null && c.nom !== 'Sans catégorie';
                      const label = (
                        <>
                          <span className={'dash-cat-name' + (autres ? ' muted' : '')}><CategoryIcon size="sm" id={c.id} name={c.id == null ? null : c.nom} color={c.couleur} /><span>{c.nom}</span></span>
                          <span className="dash-cat-track">
                            <span className={'dash-cat-fill' + (autres ? ' is-other' : '')} style={{ width: `${Math.max(1, (c.total / max) * 100)}%` }} />
                          </span>
                          <span className="dash-cat-amount bd-amount">{formatCents(c.total)}</span>
                          <span className="dash-cat-delta caption">{ecart(c.total, c.moyenne3)}</span>
                        </>
                      );
                      return (
                        <li key={c.id ?? c.nom}>
                          {c.id != null ? (
                            <button
                              type="button"
                              className="dash-cat"
                              title="Voir les transactions"
                              onClick={() => navigate('transactions', { categories: String(c.id), from: `${data.mois}-01`, to: lastDay(data.mois) })}
                            >
                              {label}
                            </button>
                          ) : (
                            <div className="dash-cat">{label}</div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="muted dash-empty">Aucune dépense sur ce mois.</p>
                )}
              </Panel>

            </div>

            <div className="dash-col dash-col-side">
              <Panel className="dash-o1" icon="todo" title="À traiter" subtitle={nbTodo ? `${nbTodo} élément${nbTodo > 1 ? 's' : ''}` : 'Rien en attente'} flush>
                <ATraiterListe
                  data={data.budget}
                  autres={{
                    ...autres,
                    operations: data.aTraiter.aVerifier.operations.length ? (
                      <ul className="dash-list">
                        {data.aTraiter.aVerifier.operations.map((o) => {
                          const cat = o.categorie_nom ? (o.categorie_parent_nom ? `${o.categorie_parent_nom} › ${o.categorie_nom}` : o.categorie_nom) : 'Sans catégorie';
                          const where = o.carte_nom || (o.carte_last4 ? `Carte … ${o.carte_last4}` : o.compte_nom);
                          return (
                            <li key={o.id}>
                              <button type="button" className="dash-op dash-op-btn" title="Ouvrir la transaction" onClick={() => setOuverte(o)}>
                                <span className="caption dash-date">{formatDate(o.date_budget, true)}</span>
                                <span className="dash-op-text">
                                  <b>{o.libelle_perso ?? o.libelle_suggere ?? o.libelle_brut}</b>
                                  <span className="caption">
                                    {cat} · {where}
                                  </span>
                                </span>
                                <span className={'bd-amount' + (o.montant > 0 ? ' bd-amount-credit' : '')}>{formatCents(o.montant, { signed: true })}</span>
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    ) : undefined,
                  }}
                  onAchat={setAchat}
                  onVoir={(voir) => navigate('budget', { mois: data.mois, voir })}
                  onVerifier={() => navigate('transactions', { verifier: '1', accounts: 'tous' })}
                  onAnomalies={() => navigate('anomalies')}
                />
              </Panel>

              <Panel className="dash-o5" icon="landmark" title={c ? 'Mon patrimoine' : 'Patrimoine'} subtitle={c ? `Vos comptes au ${formatDate(data.patrimoine.date)}` : `Tous les comptes au ${formatDate(data.patrimoine.date)}`} actions={<PanelLink label="Comptes" onClick={() => navigate('comptes')} />}>
                <div className="dash-wealth">
                  <div className="dash-wealth-total">
                    <span className="bd-amount bd-amount-xl">{formatCents(data.patrimoine.total)}</span>
                    {data.patrimoine.variation != null ? (
                      <span className={'bd-amount' + (data.patrimoine.variation > 0 ? ' bd-amount-credit' : '')}>
                        {formatCents(data.patrimoine.variation, { signed: true })} depuis le {formatDate(data.patrimoine.depuis, true)}
                      </span>
                    ) : null}
                  </div>
                  {data.patrimoine.total > 0 ? (
                    <div className="dash-split" aria-hidden="true">
                      {data.patrimoine.groupes
                        .filter((g) => g.total > 0)
                        .map((g) => (
                          <span key={g.groupe} style={{ flex: `0 0 ${(g.total / data.patrimoine.total) * 100}%`, background: `var(--group-${g.groupe})` }} />
                        ))}
                    </div>
                  ) : null}
                  <ul className="dash-groups">
                    {data.patrimoine.groupes.map((g) => (
                      <li key={g.groupe}>
                        <span className="dash-group-name">
                          <span className="dash-swatch" style={{ background: `var(--group-${g.groupe})` }} />
                          {GROUPES[g.groupe]}
                          {data.patrimoine.total > 0 ? <span className="muted">{Math.round((g.total / data.patrimoine.total) * 100)} %</span> : null}
                        </span>
                        <span className="bd-amount">{formatCents(g.total)}</span>
                      </li>
                    ))}
                  </ul>
                  {data.patrimoine.partages.length ? (
                    <div className="dash-shared">
                      <span className="caption">Comptes partagés, hors total</span>
                      {data.patrimoine.partages.map((a) => (
                        <div key={a.id} className="dash-wealth-foot">
                          <span>
                            {a.nom} <span className="muted">· avec {a.titulaires.filter((n) => n !== prenom).join(', ')}</span>
                          </span>
                          <span className="bd-amount">{formatCents(a.solde)}</span>
                        </div>
                      ))}
                      {c?.depensesCommunes ? (
                        <div className="dash-wealth-foot">
                          <span className="muted">Dépenses communes du mois</span>
                          <span className="bd-amount muted">{formatCents(c.depensesCommunes)}</span>
                        </div>
                      ) : null}
                      {c?.parMoi ? (
                        <div className="dash-wealth-foot">
                          <span className="muted">Payé par vous sur les comptes partagés</span>
                          <span className="bd-amount muted">{formatCents(c.parMoi)}</span>
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                  {data.patrimoine.enCours ? (
                    <div className="dash-wealth-foot">
                      <span className="muted">En-cours cartes non réglé</span>
                      <span className="bd-amount">{formatCents(data.patrimoine.enCours)}</span>
                    </div>
                  ) : null}
                </div>
              </Panel>

              <Panel className="dash-o6" icon="history" title={c ? 'Mes dernières opérations' : 'Dernières opérations'} flush actions={<PanelLink label="Toutes les transactions" onClick={() => navigate('transactions')} />}>
                {data.operations.length ? (
                  <ul className="dash-list">
                    {data.operations.map((o) => {
                      const cat = o.categorie_nom ? (o.categorie_parent_nom ? `${o.categorie_parent_nom} › ${o.categorie_nom}` : o.categorie_nom) : 'Sans catégorie';
                      const where = o.carte_nom || (o.carte_last4 ? `Carte … ${o.carte_last4}` : o.compte_nom);
                      return (
                        <li key={o.id} className="dash-op">
                          <span className="caption dash-date">{formatDate(o.date_budget, true)}</span>
                          <span className="dash-op-text">
                            <b>{o.libelle_perso ?? o.libelle_suggere ?? o.libelle_brut}</b>
                            <span className="caption">
                              {cat} · {where}
                            </span>
                          </span>
                          <span className={'bd-amount' + (o.montant > 0 ? ' bd-amount-credit' : '')}>{formatCents(o.montant, { signed: true })}</span>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="muted dash-empty">Aucune opération importée.</p>
                )}
              </Panel>
            </div>
          </div>
        </>
      ) : null}

      {achat && data ? <AchatModal achat={achat} data={data.budget} onClose={() => setAchat(null)} onSaved={() => (setAchat(null), reload())} /> : null}
      {ouverte ? (
        <TransactionDrawer
          tx={ouverte}
          meta={meta}
          onClose={() => setOuverte(null)}
          onSaved={() => {
            setOuverte(null);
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

/**
 * Budget du mois sur l'Accueil : un résumé de l'écran Budget (même calcul) : reste à vivre, niveau des pots et
 * enveloppes les plus consommées.
 */
function BudgetPanel({ data, enCours, pace }: { data: Dashboard; enCours: boolean; pace: number }) {
  const b = data.budget;
  const rav = b.resteAVivre;
  const { pots } = b;
  const nomMois = formatMonth(data.mois).split(' ')[0];
  const vide = !b.revenus.total && !pots.charges.prevu && !pots.enveloppes.prevu;
  const parts = [
    { key: 'depense', label: 'Déjà dépensé', value: rav.depense, cls: 'is-depense' },
    { key: 'env', label: 'Encore dans les enveloppes', value: rav.enveloppes, cls: 'is-env' },
    { key: 'libre', label: 'Libre', value: Math.max(0, rav.libre), cls: 'is-libre' },
  ];
  const tot = parts.reduce((s, p) => s + p.value, 0) || 1;
  const net = pots.commun ? pots.commun.verse - pots.commun.recu : 0;
  const lignes = [
    { key: 'charges', ...POTS.charges, texte: pots.charges.prevu ? `${euros(pots.charges.paye)} payés sur ${euros(pots.charges.prevu)}` : 'aucune', fait: pots.charges.paye, sur: pots.charges.prevu },
    ...(pots.commun ? [{ key: 'commun', ...POTS.commun, texte: `${euros(net)} versés${pots.commun.partTheorique ? ` · votre part des charges communes ${euros(pots.commun.partTheorique)}` : ''}`, fait: net, sur: pots.commun.prevu }] : []),
    ...(pots.projets.part ? [{ key: 'projets', ...POTS.projets, texte: `${euros(pots.projets.part)} réservés ce mois · ${euros(pots.projets.solde)} de côté`, fait: pots.projets.part, sur: pots.projets.part }] : []),
    {
      key: 'libre',
      ...POTS.libre,
      texte: pots.libre.prevu > 0 ? `${euros(pots.libre.horsBudget + pots.libre.depassements)} utilisés sur ${euros(pots.libre.prevu)}` : 'rien de libre ce mois',
      fait: pots.libre.horsBudget + pots.libre.depassements,
      sur: Math.max(0, pots.libre.prevu),
    },
    {
      key: 'epargne',
      ...POTS.epargne,
      texte: pots.epargne.objectif ? `${euros(Math.max(0, pots.epargne.realise))} épargnés sur ${euros(pots.epargne.objectif)} visés` : pots.epargne.realise ? `${euros(pots.epargne.realise)} épargnés` : 'pas d’objectif',
      fait: Math.max(0, pots.epargne.realise),
      sur: pots.epargne.objectif || Math.max(0, pots.epargne.realise),
    },
  ];
  return (
    <Panel
      className="dash-o2"
      icon="budget"
      title={`Budget de ${nomMois}`}
      subtitle={b.revenus.total ? `${euros(b.revenus.total)} de revenus${b.revenus.total - b.revenus.recu > 0 ? `, dont ${euros(b.revenus.total - b.revenus.recu)} encore attendus` : ''}` : undefined}
      flush
      actions={<PanelLink label="Tout le budget" onClick={() => navigate('budget', { mois: data.mois })} />}
    >
      {vide ? (
        <div className="dash-empty row">
          <span className="muted">Ni revenu fixe, ni charge fixe, ni enveloppe sur ce mois.</span>
          <Button data-ecriture size="sm" onClick={() => navigate('budget', { mois: data.mois })}>
            Préparer le budget
          </Button>
        </div>
      ) : (
        <>
          <div className="dash-block dash-rav">
            <div className="dash-block-head">
              <h3 className="dash-block-title">Reste à vivre</h3>
              <span className="caption">après charges fixes, {pots.commun ? 'versé au commun, ' : ''}projets{pots.epargne.prevu ? ' et épargne' : ''}</span>
            </div>
            <div className={'rav-amount bd-amount' + (rav.montant < 0 ? ' is-neg' : '')}>{euros(rav.montant)}</div>
            <div className="rav-bar" role="img" aria-label={parts.map((p) => `${p.label} ${formatCents(p.value)}`).join(', ')}>
              {parts.map((p) => (p.value > 0 ? <span key={p.key} className={'rav-seg ' + p.cls} style={{ flexGrow: p.value / tot }} /> : null))}
              {enCours ? <span className="rav-pace" style={{ left: `${rav.avancement * 100}%` }} title="Part du mois écoulée" /> : null}
            </div>
            <ul className="rav-legend is-inline">
              {parts.map((p) => (
                <li key={p.key}>
                  <i className={'rav-swatch ' + p.cls} aria-hidden="true" />
                  <span>{p.label}</span>
                  <b className="bd-amount">{euros(p.value)}</b>
                </li>
              ))}
            </ul>
            {enCours ? (
              <p className={'caption' + (rav.fin < 0 ? ' is-warn-text' : '')}>
                Au rythme actuel, {rav.fin >= 0 ? `il resterait environ ${euros(rav.fin)}` : `il manquerait environ ${euros(-rav.fin)}`} fin {nomMois}.
              </p>
            ) : null}
          </div>

          <div className="dash-block">
            <div className="dash-block-head">
              <h3 className="dash-block-title">Pots</h3>
            </div>
            <div className="dash-budgets">
              {lignes.map((l) => (
                <div key={l.key} className="dash-budget">
                  <div className="dash-budget-head">
                    <span className="dash-budget-name">{l.label}</span>
                    <span className="caption">{l.texte}</span>
                  </div>
                  <div className="dash-bar" role="meter" aria-valuemin={0} aria-valuemax={l.sur} aria-valuenow={l.fait} aria-label={l.label}>
                    <span className="dash-bar-fill" style={{ width: `${l.sur > 0 ? Math.min(100, (l.fait / l.sur) * 100) : 0}%`, background: l.color }} />
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="dash-block">
            <div className="dash-block-head">
              <h3 className="dash-block-title">Enveloppes</h3>
              {b.enveloppes.length ? (
                <span className="caption">
                  {formatCents(pots.enveloppes.depense)} sur {formatCents(pots.enveloppes.prevu)}
                </span>
              ) : null}
            </div>
            {b.enveloppes.length ? (
              <div className="dash-budgets">
                {b.enveloppes.slice(0, 4).map((l) => {
                  const pct = l.budget ? (l.depense / l.budget) * 100 : 0;
                  const over = l.depense > l.budget;
                  const ahead = !over && enCours && pct > pace + 2;
                  return (
                    <div key={l.categoryId} className="dash-budget">
                      <div className="dash-budget-head">
                        <span className="dash-budget-name">
                          {l.nom}
                          {over ? <Badge tone="warning">Dépassé de {formatCents(l.depense - l.budget)}</Badge> : ahead ? <Badge tone="warning">Au-dessus du rythme</Badge> : null}
                        </span>
                        <span className="bd-amount">
                          <b>{formatCents(l.depense)}</b> <span className="muted">sur {formatCents(l.budget)}</span>
                        </span>
                      </div>
                      <div className="dash-bar" role="meter" aria-valuemin={0} aria-valuemax={l.budget} aria-valuenow={l.depense} aria-label={l.nom}>
                        <span className={'dash-bar-fill' + (over ? ' is-over' : '')} style={{ width: `${Math.min(100, Math.max(l.depense > 0 ? 1 : 0, pct))}%` }} />
                        {enCours ? <span className="dash-bar-pace" style={{ left: `${pace}%` }} /> : null}
                      </div>
                    </div>
                  );
                })}
                {b.enveloppes.length > 4 ? (
                  <button type="button" className="link-btn caption" onClick={() => navigate('budget', { mois: data.mois, voir: 'enveloppes' })}>
                    {b.enveloppes.length - 4} autre{b.enveloppes.length - 4 > 1 ? 's' : ''} enveloppe{b.enveloppes.length - 4 > 1 ? 's' : ''}
                  </button>
                ) : null}
              </div>
            ) : (
              <div className="row">
                <span className="muted">Aucune enveloppe sur ce mois.</span>
                <Button data-ecriture size="sm" onClick={() => navigate('budget', { mois: data.mois, voir: 'enveloppes' })}>
                  Poser une enveloppe
                </Button>
              </div>
            )}
          </div>
        </>
      )}
    </Panel>
  );
}
