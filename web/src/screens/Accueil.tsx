import { CategoryIcon } from '../icons';
import { useUrlState } from '../history';
import { useState } from 'react';
import type { Tx } from '../api';
import type { ScreenProps } from '../App';
import { navigate } from '../App';
import { Alert, Badge, Button, Icon, Panel, Segmented, Stat } from '../ds';
import { formatCents, formatDate, formatMonth } from '../format';
import { useApi } from '../hooks';
import { BalanceView, type MonthBalance } from './Balance';
import { TransactionDrawer } from './TransactionDrawer';

type Tone = 'neutral' | 'brand' | 'credit' | 'warning' | 'danger';

interface Dashboard {
  mois: string;
  ref: string;
  vue: 'moi' | 'foyer';
  /** Vue Moi : virements avec le commun et dépenses communes du mois. */
  commun: { verse: number; recu: number; depensesCommunes: number; partages: number[] } | null;
  moisParDefaut: boolean;
  rythme: number;
  derniereOperation: string | null;
  dernierImport: string | null;
  totaux: { depenses: number; revenus: number; epargne: number; depensesMoyenne3: number; personnes: { id: number | null; nom: string; depenses: number; revenus: number }[] };
  categories: { id: number | null; nom: string; couleur: string | null; total: number; moyenne3: number | null }[];
  budgets: {
    total: { budget: number; depense: number; reste: number };
    lignes: { categoryId: number; nom: string; parent: string | null; budget: number; depense: number; reste: number }[];
  };
  charges: {
    total: { attendu: number; paye: number; aVenir: number; alertes: number };
    nombre: number;
    payees: number;
    echeances: { id: number; nom: string; prevue: string; statut: string; montant: number }[];
    personnes: { personne: string | null; mois: number }[];
  };
  balance: MonthBalance;
  aVerifier: { total: number; operations: Tx[] };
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

const STATUTS: Record<string, { label: string; tone: Tone }> = {
  payee: { label: 'Payée', tone: 'credit' },
  montant_different: { label: 'Montant changé', tone: 'warning' },
  absente: { label: 'Absente', tone: 'warning' },
  a_venir: { label: 'À venir', tone: 'neutral' },
  non_importee: { label: 'Pas encore importée', tone: 'neutral' },
  externe: { label: 'Non suivie', tone: 'neutral' },
};
const GROUPES = { courant: 'Disponible', epargne: 'Épargne réglementée', placement: 'Placements' } as const;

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
  const { data, error, reload } = useApi<Dashboard>(`/api/dashboard${mois ? `?mois=${mois}` : ''}`);
  const shown = data?.mois ?? mois;
  const go = (n: number) => shown && setMois(shift(shown, n));

  const t = data?.totaux;
  const c = data?.commun ?? null;
  // Vue Moi : ce qui est versé au commun sort de « mes » finances, ce qui en revient y entre.
  const solde = t ? t.revenus - t.depenses - (c ? c.verse - c.recu : 0) : 0;
  const prenom = data?.vue === 'moi' ? moi?.personne : null;
  // Revenus détaillés par personne quand ils viennent de plusieurs personnes.
  const parPersonne = (t?.personnes ?? []).filter((p) => p.id != null && p.revenus > 0);
  const pace = Math.round((data?.rythme ?? 0) * 100);
  const prevu = data ? data.charges.total.attendu + data.budgets.total.budget : 0;
  const enCours = data ? data.rythme > 0 && data.rythme < 1 : false;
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
            {fraicheur} · {prenom ? 'vos opérations ; les virements vers les comptes partagés comptent comme « versé au commun »' : 'règlements carte et transferts internes exclus des totaux'}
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
          <Button variant="primary" icon="upload" onClick={() => navigate('import')}>
            Importer des relevés
          </Button>
        </div>
      </header>

      {error ? <Alert tone="danger" title="Accueil indisponible">{error}</Alert> : null}

      {data ? (
        <>
          <section className="stats" aria-label={`Totaux de ${formatMonth(data.mois)}`}>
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
            {c ? (
              <Stat
                icon="users"
                label="Versé au commun"
                value={<span className="bd-amount bd-amount-lg">{formatCents(c.verse - c.recu)}</span>}
                hint={c.recu ? `${formatCents(c.verse)} versés, ${formatCents(c.recu)} reçus` : c.partages.length ? 'vers les comptes partagés' : 'aucun compte partagé'}
              />
            ) : null}
            <Stat icon="scale" label={c ? 'Reste' : 'Solde du mois'} cents={solde} variant="transaction" hint={c ? 'revenus − dépenses − versé au commun' : 'revenus − dépenses'} />
            {c ? null : (
              <Stat icon="budget" label="Épargne du mois" value={<span className="bd-amount bd-amount-lg">{formatCents(t!.epargne)}</span>} hint="vers livrets et placements" />
            )}
          </section>

          <div className="dash-grid">
            <div className="dash-col dash-col-main">
              <Panel
                className="dash-o2"
                icon="budget"
                title={`Budget de ${formatMonth(data.mois).split(' ')[0]}`}
                subtitle={
                  prevu ? `${formatCents(data.charges.total.paye + data.budgets.total.depense)} dépensés sur ${formatCents(prevu)} prévus` : undefined
                }
                flush
                actions={<PanelLink label="Tout le budget" onClick={() => navigate('budget', { mois: data.mois })} />}
              >
                {prevu || data.balance.revenus.nombre ? (
                  <>
                    <div className="dash-block">
                      <div className="dash-block-head">
                        <h3 className="dash-block-title">Revenus et dépenses prévues</h3>
                        {data.balance.revenus.nombre ? (
                          <span className="caption">
                            {formatCents(data.balance.revenus.recu)} reçus sur {formatCents(data.balance.revenus.attendu)}
                          </span>
                        ) : null}
                      </div>
                      <BalanceView compact data={data.balance} onAddRevenu={() => navigate('budget', { mois: data.mois, voir: 'revenus-fixes' })} />
                    </div>

                    <div className="dash-block">
                      <div className="dash-block-head">
                        <h3 className="dash-block-title">Charges fixes</h3>
                        {data.charges.nombre ? (
                          <span className="caption">
                            {data.charges.payees} sur {data.charges.nombre} payées
                            {prenom ? ` · votre part ${formatCents(data.charges.personnes.find((p) => p.personne?.toLowerCase() === prenom.toLowerCase())?.mois ?? 0)}` : ''}
                          </span>
                        ) : null}
                      </div>
                      {data.charges.nombre ? (
                        <>
                          <div className="dash-charges-sum">
                            <span>
                              <b className="bd-amount">{formatCents(data.charges.total.paye)}</b>{' '}
                              <span className="muted">payés sur {formatCents(data.charges.total.attendu)}</span>
                            </span>
                          </div>
                          <div className="dash-bar">
                            <span className="dash-bar-fill is-paid" style={{ width: `${data.charges.total.attendu ? Math.min(100, (data.charges.total.paye / data.charges.total.attendu) * 100) : 0}%` }} />
                          </div>
                          <ul className="dash-list dash-dues">
                            {data.charges.echeances.slice(0, 3).map((e) => {
                              const st = STATUTS[e.statut] ?? { label: e.statut, tone: 'neutral' as Tone };
                              return (
                                <li key={e.id} className="dash-due">
                                  <span className="caption dash-date">{formatDate(e.prevue, true)}</span>
                                  <span className="dash-due-name">{e.nom}</span>
                                  <Badge tone={st.tone}>{st.label}</Badge>
                                  <span className="bd-amount">{formatCents(e.montant)}</span>
                                </li>
                              );
                            })}
                          </ul>
                          {data.charges.echeances.length > 3 ? (
                            <button type="button" className="link-btn caption" onClick={() => navigate('budget', { mois: data.mois, voir: 'charges-fixes' })}>
                              {data.charges.echeances.length - 3} autre{data.charges.echeances.length - 3 > 1 ? 's' : ''} échéance{data.charges.echeances.length - 3 > 1 ? 's' : ''}
                            </button>
                          ) : null}
                        </>
                      ) : (
                        <span className="muted">Aucune charge fixe attendue ce mois.</span>
                      )}
                    </div>

                    <div className="dash-block">
                      <div className="dash-block-head">
                        <h3 className="dash-block-title">Enveloppes</h3>
                        {data.budgets.lignes.length ? (
                          <span className="caption">
                            {formatCents(data.budgets.total.depense)} sur {formatCents(data.budgets.total.budget)}
                          </span>
                        ) : null}
                      </div>
                      {data.budgets.lignes.length ? (
                        <div className="dash-budgets">
                          {data.budgets.lignes.map((l) => {
                            const pct = l.budget ? (l.depense / l.budget) * 100 : 0;
                            const over = l.depense > l.budget;
                            const ahead = !over && enCours && pct > pace + 2;
                            return (
                              <div key={l.categoryId} className="dash-budget">
                                <div className="dash-budget-head">
                                  <span className="dash-budget-name">
                                    {l.nom}
                                    {over ? (
                                      <Badge tone="warning">Dépassé de {formatCents(l.depense - l.budget)}</Badge>
                                    ) : ahead ? (
                                      <Badge tone="warning">Au-dessus du rythme</Badge>
                                    ) : enCours ? (
                                      <Badge tone="credit">Dans le rythme</Badge>
                                    ) : null}
                                  </span>
                                  <span className="bd-amount">
                                    <b>{formatCents(l.depense)}</b> <span className="muted">sur {formatCents(l.budget)}</span>
                                  </span>
                                </div>
                                <div className="dash-bar" role="meter" aria-valuemin={0} aria-valuemax={l.budget} aria-valuenow={l.depense} aria-label={l.nom}>
                                  <span className={'dash-bar-fill' + (over ? ' is-over' : '')} style={{ width: `${Math.min(100, Math.max(l.depense > 0 ? 1 : 0, pct))}%` }} />
                                  {enCours ? <span className="dash-bar-pace" style={{ left: `${pace}%` }} /> : null}
                                </div>
                                <span className="caption">
                                  {Math.round(pct)} % consommé · {over ? 'au-delà de l’enveloppe' : `reste ${formatCents(l.reste)}`}
                                </span>
                              </div>
                            );
                          })}
                          {enCours ? (
                            <p className="caption dash-legend">
                              <span className="dash-legend-pace" aria-hidden="true" />
                              Rythme du mois : {pace} % du mois écoulé
                            </p>
                          ) : null}
                        </div>
                      ) : (
                        <div className="row">
                          <span className="muted">Aucune enveloppe sur ce mois.</span>
                          <Button size="sm" onClick={() => navigate('budget', { mois: data.mois, voir: 'enveloppes' })}>
                            Poser une enveloppe
                          </Button>
                        </div>
                      )}
                    </div>

                    {data.charges.personnes.length > 1 || data.charges.personnes[0]?.personne ? (
                      <div className="dash-foot">
                        <span>Ce que chacun paie (charges fixes)</span>
                        <span>
                          {data.charges.personnes.map((p, i) => (
                            <span key={p.personne ?? '-'}>
                              {i ? ' · ' : ''}
                              {p.personne ?? 'Non réparti'} <b className="bd-amount">{formatCents(p.mois)}</b>
                            </span>
                          ))}
                        </span>
                      </div>
                    ) : null}
                  </>
                ) : (
                  <div className="dash-empty row">
                    <span className="muted">Ni revenu fixe, ni charge fixe, ni enveloppe sur ce mois.</span>
                    <Button size="sm" onClick={() => navigate('budget', { mois: data.mois })}>
                      Préparer le budget
                    </Button>
                  </div>
                )}
              </Panel>

              <Panel
                className="dash-o4"
                icon="pie"
                title={c ? 'Où part mon argent' : 'Où part l’argent'}
                subtitle={
                  c
                    ? `Vos dépenses par catégorie, écart à la moyenne des 3 mois précédents${c.depensesCommunes ? ` · dépenses communes à part : ${formatCents(c.depensesCommunes)}` : ''}`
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
                          <span className={'dash-cat-name' + (autres ? ' muted' : '')}><CategoryIcon size="sm" id={c.id} name={c.id == null ? null : c.nom} color={c.couleur} />{c.nom}</span>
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
              <Panel
                className="dash-o1"
                icon="todo"
                title="À traiter"
                subtitle={data.aVerifier.total ? `${data.aVerifier.total} transaction${data.aVerifier.total > 1 ? 's' : ''} à vérifier` : 'Rien en attente'}
                flush
                actions={data.aVerifier.total > data.aVerifier.operations.length ? <PanelLink label="Tout voir" onClick={() => navigate('transactions', { verifier: '1', accounts: 'tous' })} /> : undefined}
              >
                {data.aVerifier.operations.length ? (
                  <ul className="dash-list">
                    {data.aVerifier.operations.map((o) => {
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
                ) : (
                  <p className="muted dash-empty">Aucune transaction marquée « à vérifier ».</p>
                )}
              </Panel>

              <Panel className="dash-o5" icon="landmark" title={c ? 'Mon patrimoine' : 'Patrimoine'} subtitle={c ? `Vos comptes au ${formatDate(data.patrimoine.date)}` : `Vue 360 au ${formatDate(data.patrimoine.date)}`} actions={<PanelLink label="Comptes" onClick={() => navigate('comptes')} />}>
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
