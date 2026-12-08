import { forwardRef, useEffect, useImperativeHandle, useMemo, useState } from 'react';
import { api } from '../api';
import type { ScreenProps } from '../App';
import { navigate } from '../App';
import { CategoryField } from '../CategoryPicker';
import { LABEL_OPS } from '../categories';
import { Alert, Badge, Button, CategoryTag, Field, Icon, Panel, SelectField, type IconName } from '../ds';
import { formatCents, formatDate, formatMonth, parseCents } from '../format';
import { useApi } from '../hooks';
import { FoldPanel, StatusBar, useFold, type StatusSegment } from './BudgetFold';
import { Modal, OptionalLinks } from '../Modal';
import { nomPersonne, personnesOf } from '../personnes';

// ---------------------------------------------------------------- Types de l'API

type Periodicite = 'mensuel' | 'trimestriel' | 'semestriel' | 'annuel';
type Statut = 'payee' | 'montant_different' | 'a_venir' | 'non_importee' | 'absente' | 'externe';
/** « debit » : charges fixes ; « credit » : revenus fixes (même modèle, même écran). */
export type Sens = 'debit' | 'credit';

interface Echeance {
  mois: string;
  prevue: string;
  statut: Statut;
  transaction: { id: number; date: string; montant: number; libelle: string } | null;
  /** Toutes les opérations de l'échéance (plusieurs lignes possibles). */
  transactions?: { id: number; date: string; montant: number; libelle: string }[];
  paye: number | null;
  ecart: number | null;
}
interface Charge {
  id: number;
  nom: string;
  libelle_op: 'contient' | 'commence' | 'egal';
  libelle_valeur: string | null;
  account_id: number | null;
  category_id: number | null;
  montant_attendu: number | null;
  tolerance: number | null;
  jour: number | null;
  periodicite: Periodicite;
  mois_debut: string | null;
  mois_fin: string | null;
  actif: boolean;
  repartition: Record<string, number> | null;
  /** Répartition retenue dans les calculs : celle choisie, sinon le titulaire unique du compte. */
  repartitionEffective?: Record<string, number> | null;
  repartitionParDefaut?: boolean;
  note: string | null;
  jourEffectif: number;
  moisDebutEffectif: string;
  toleranceEffective: number;
  compte: string | null;
  categorie: { nom: string; parent: string | null; couleur: string | null } | null;
  nbTransactions: number;
  dernierMontant: number | null;
  mensuel: number;
  enCours: boolean;
  echeance: Echeance | null;
  historique: Echeance[];
  /** Ligne anonyme : les charges d'un compte que l'on voit en totaux seulement, regroupées (leur nombre). */
  regroupees?: number;
}
export interface Overview {
  mois: string;
  sens?: Sens;
  charges: Charge[];
  total: { attendu: number; paye: number; aVenir: number; mensuel: number; alertes: number };
  personnes: { personne: string | null; mois: number; mensuel: number; charges: number }[];
}
interface Detected {
  cle: string;
  nom: string;
  motif: string;
  accountId: number;
  compte: string;
  titulaires: string[];
  periodicite: Periodicite;
  jour: number;
  montant: number;
  dernierMontant: number;
  derniereDate: string;
  nb: number;
  moisDebut: string;
  categoryId: number | null;
  tolerance: number;
  exemple: string;
}
interface Preview {
  total: number;
  autres: number;
  jour: number | null;
  montant: number | null;
  premierMois: string | null;
  categoryId: number | null;
  exemples: { id: number; date: string; libelle: string; montant: number; compte: string }[];
}

// ---------------------------------------------------------------- Libellés

const PERIODICITES: { value: Periodicite; label: string; court: string }[] = [
  { value: 'mensuel', label: 'Tous les mois', court: 'mensuelle' },
  { value: 'trimestriel', label: 'Tous les 3 mois', court: 'trimestrielle' },
  { value: 'semestriel', label: 'Tous les 6 mois', court: 'semestrielle' },
  { value: 'annuel', label: 'Tous les ans', court: 'annuelle' },
];
const periodLabel = (p: Periodicite) => PERIODICITES.find((x) => x.value === p)?.court ?? p;

const STATUTS_DEBIT: Record<Statut, { label: string; tone: 'credit' | 'warning' | 'neutral' }> = {
  payee: { label: 'Payée', tone: 'credit' },
  montant_different: { label: 'Montant changé', tone: 'warning' },
  absente: { label: 'Absente', tone: 'warning' },
  a_venir: { label: 'À venir', tone: 'neutral' },
  non_importee: { label: 'Pas encore importée', tone: 'neutral' },
  externe: { label: 'Sans relevé', tone: 'neutral' },
};
const STATUTS_CREDIT: typeof STATUTS_DEBIT = {
  ...STATUTS_DEBIT,
  payee: { label: 'Reçu', tone: 'credit' },
  absente: { label: 'Absent', tone: 'warning' },
  non_importee: { label: 'Pas encore importé', tone: 'neutral' },
  externe: { label: 'Sans relevé', tone: 'neutral' },
};
export const statutsOf = (sens: Sens) => (sens === 'credit' ? STATUTS_CREDIT : STATUTS_DEBIT);

type GroupLabels = Partial<Record<StatusSegment['group'], (n: number) => string>>;

/** Textes qui changent entre charges fixes et revenus fixes. */
const TXT = {
  debit: {
    titre: 'Charges fixes',
    declarer: 'Déclarer une charge fixe',
    icone: 'recurring' as IconName,
    colonne: 'Charge',
    fait: 'Payé',
    faits: 'payés',
    id: 'charges-fixes',
    idDetectes: 'charges-detectees',
    sousTitre: 'Prélèvements et abonnements attendus, rapprochés des opérations réelles.',
    vide: 'Aucune charge fixe suivie pour l’instant.',
    videAide: 'Suivez une charge détectée, ou déclarez-la avec son motif de libellé.',
    sansRep: (n: number) => `${n} charge${n > 1 ? 's' : ''} sans répartition.`,
    detectes: 'Charges détectées',
    detectesSous: 'Débits réguliers qui ne sont pas encore des charges fixes : même libellé, au plus une fois par période, à jour presque fixe ou à montant constant.',
    suivre: 'Suivre cette charge',
    autres: 'Autres charges fixes',
    periodiques: 'trimestrielles, annuelles…',
    arretee: (n: number) => `arrêtée${n > 1 ? 's' : ''}`,
    arreteeSeule: 'Arrêtée',
    groupes: undefined as GroupLabels | undefined,
  },
  credit: {
    titre: 'Revenus fixes',
    declarer: 'Déclarer un revenu fixe',
    icone: 'income' as IconName,
    colonne: 'Revenu',
    fait: 'Reçu',
    faits: 'reçus',
    id: 'revenus-fixes',
    idDetectes: 'revenus-detectes',
    sousTitre: 'Salaires, allocations et autres crédits attendus, rapprochés des opérations réelles.',
    vide: 'Aucun revenu fixe suivi pour l’instant.',
    videAide: 'Suivez un revenu détecté, ou déclarez-le avec son motif de libellé.',
    sansRep: (n: number) => `${n} revenu${n > 1 ? 's' : ''} sans attribution.`,
    detectes: 'Revenus détectés',
    detectesSous:
      'Crédits réguliers qui ne sont pas encore des revenus fixes : même libellé, au plus une fois par période, à jour presque fixe ou à montant constant. Les virements venant de vos autres comptes importés n’en font pas partie.',
    suivre: 'Suivre ce revenu',
    autres: 'Autres revenus fixes',
    periodiques: 'trimestriels, annuels…',
    arretee: () => 'arrêtés',
    arreteeSeule: 'Arrêté',
    groupes: { paid: (n: number) => (n > 1 ? 'reçus' : 'reçu')} as GroupLabels | undefined,
  },
};

/** Regroupement des statuts pour la vue repliée. */
const GROUP: Record<Statut, StatusSegment['group']> = {
  payee: 'paid',
  montant_different: 'check',
  absente: 'check',
  a_venir: 'todo',
  non_importee: 'todo',
  externe: 'off',
};
/** Montant d'une échéance pour la barre : le payé s'il existe, sinon l'attendu. */
const dueAmount = (c: Charge) => c.echeance?.paye ?? c.montant_attendu ?? c.dernierMontant ?? 0;

const euros = (cents: number | null) =>
  cents == null ? '' : (cents / 100).toLocaleString('fr-FR', { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2, useGrouping: false });
const pct = (n: number) => `${String(Math.round(n * 100) / 100).replace('.', ',')} %`;

/** « Alex 70 % · Sam 30 % », « Alex (titulaire du compte) », ou « Non répartie ». */
function repartitionLabel(c: Pick<Charge, 'repartition' | 'repartitionEffective' | 'repartitionParDefaut'>) {
  const r = c.repartitionEffective ?? c.repartition;
  if (!r) return 'Non répartie';
  if (c.repartitionParDefaut) return `${Object.keys(r)[0]} (titulaire du compte)`;
  const e = Object.entries(r);
  if (e.length === 1) return e[0][0];
  return e.map(([p, v]) => `${p} ${pct(v)}`).join(' · ');
}

// ---------------------------------------------------------------- Formulaire

interface Part {
  personne: string;
  part: string;
}
interface Form {
  id?: number;
  nom: string;
  libelle_op: Charge['libelle_op'];
  libelle_valeur: string;
  account_id: string;
  category_id: string;
  montant: string;
  tolerance: string;
  jour: string;
  periodicite: Periodicite;
  mois_debut: string;
  mois_fin: string;
  actif: boolean;
  parts: Part[];
  note: string;
  /** Clé de la charge détectée dont vient le formulaire (écartée une fois suivie). */
  cle?: string;
}

const partsOf = (r: Record<string, number> | null): Part[] => Object.entries(r ?? {}).map(([personne, v]) => ({ personne, part: String(v).replace('.', ',') }));

function fromCharge(c: Charge): Form {
  return {
    id: c.id,
    nom: c.nom,
    libelle_op: c.libelle_op,
    libelle_valeur: c.libelle_valeur ?? '',
    account_id: c.account_id ? String(c.account_id) : '',
    category_id: c.category_id ? String(c.category_id) : '',
    montant: euros(c.montant_attendu),
    tolerance: euros(c.tolerance),
    jour: c.jour ? String(c.jour) : '',
    periodicite: c.periodicite,
    mois_debut: c.mois_debut ?? '',
    mois_fin: c.mois_fin ?? '',
    actif: c.actif,
    parts: partsOf(c.repartition),
    note: c.note ?? '',
  };
}

const EMPTY: Form = {
  nom: '', libelle_op: 'contient', libelle_valeur: '', account_id: '', category_id: '', montant: '', tolerance: '', jour: '',
  periodicite: 'mensuel', mois_debut: '', mois_fin: '', actif: true, parts: [], note: '',
};

// ---------------------------------------------------------------- Section de l'écran Budget

export interface ChargesHandle {
  /** Ouvre le formulaire d'une nouvelle charge. */
  add: () => void;
  /** Ouvre la fenêtre des éléments détectés. */
  detect: () => void;
}

/**
 * Charges fixes (ou revenus fixes) du mois, dans l'écran Budget : les échéances du mois, puis dans le
 * détail celles sans échéance ce mois-ci ou arrêtées. Les éléments détectés s'ouvrent dans une fenêtre
 * depuis l'en-tête de la section. Les données viennent de l'écran.
 */
export const ChargesSection = forwardRef<
  ChargesHandle,
  { mois: string; data: Overview | null; reload: () => void; meta: ScreenProps['meta']; refreshMeta: () => void; sens?: Sens }
>(function ChargesSection({ mois, data, reload, meta, refreshMeta, sens = 'debit' }, ref) {
  const detected = useApi<Detected[]>(`/api/recurring/detect?sens=${sens}`);
  const T = TXT[sens];
  const STATUTS = statutsOf(sens);
  const [form, setForm] = useState<Form | null>(null);

  // Personnes du foyer configurées, dans l'ordre de la configuration.
  const personnes = useMemo(() => personnesOf(meta), [meta]);

  /** Répartition proposée pour un compte : parts égales entre ses titulaires, sinon entre toutes les personnes du foyer. */
  const defaultParts = (accountId: number | null): Part[] => {
    const titulaires = (meta?.accounts.find((a) => a.id === accountId)?.titulaires ?? []).map((id) => nomPersonne(meta, id)).filter((n): n is string => !!n);
    const people = titulaires.length ? titulaires : personnes;
    if (!people.length) return [];
    const share = Math.floor(10000 / people.length) / 100;
    return people.map((p, i) => ({ personne: p, part: String(i === 0 ? Math.round((100 - share * (people.length - 1)) * 100) / 100 : share).replace('.', ',') }));
  };

  const add = () => {
    // Par défaut, le premier compte suivi ; « Hors comptes importés » reste au choix.
    const first = meta?.accounts.find((a) => a.nature === 'imported' && a.actif);
    setForm({ ...EMPTY, account_id: first ? String(first.id) : '', parts: [] });
  };
  // Fenêtre des éléments détectés ; un lien `voir=charges-detectees` l'ouvre à l'arrivée.
  const [detOpen, setDetOpen] = useState(false);
  useImperativeHandle(ref, () => ({ add, detect: () => setDetOpen(true) }));
  const { isOpen, toggle } = useFold();
  useEffect(() => {
    if (!detected.data?.length || !isOpen(T.idDetectes)) return;
    toggle(T.idDetectes, false);
    setDetOpen(true);
  }, [detected.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const refresh = () => {
    reload();
    detected.reload();
    refreshMeta();
  };

  const follow = (d: Detected) => {
    setDetOpen(false);
    setForm({
      ...EMPTY,
      nom: d.nom,
      libelle_valeur: d.motif,
      account_id: String(d.accountId),
      category_id: d.categoryId ? String(d.categoryId) : '',
      montant: euros(d.montant),
      tolerance: euros(d.tolerance),
      jour: String(d.jour),
      periodicite: d.periodicite,
      mois_debut: d.moisDebut,
      parts: defaultParts(d.accountId),
      cle: d.cle,
    });
  };

  const ignore = async (d: Detected) => {
    await api('/api/recurring/ignore', { body: { cle: d.cle } });
    detected.reload();
  };

  const charges = data?.charges ?? [];
  const dues = charges.filter((c) => c.echeance).sort((a, b) => a.echeance!.prevue.localeCompare(b.echeance!.prevue) || a.nom.localeCompare(b.nom, 'fr'));
  const autres = charges.filter((c) => !c.echeance);
  const t = data?.total;
  const aVerifier = dues.filter((c) => GROUP[c.echeance!.statut] === 'check');
  const detectes = detected.data ?? [];
  const prochaine = dues.find((c) => GROUP[c.echeance!.statut] === 'todo');
  const autresEnCours = autres.filter((c) => c.enCours).length;

  return (
    <>
      {form ? (
        <ChargeForm
          key={form.id ?? form.cle ?? 'new'}
          sens={sens}
          initial={form}
          meta={meta}
          personnes={personnes}
          charge={charges.find((c) => c.id === form.id) ?? null}
          defaultParts={defaultParts}
          onClose={() => setForm(null)}
          onSaved={() => {
            setForm(null);
            refresh();
          }}
        />
      ) : null}

      {detOpen && detectes.length ? <DetectesModal sens={sens} items={detectes} onFollow={follow} onIgnore={ignore} onClose={() => setDetOpen(false)} /> : null}

      <section id={T.id} className="budget-section">
        <FoldPanel
          id={T.id}
          title={T.titre}
          icon={T.icone}
          foldable={dues.length > 0}
          actions={
            detectes.length ? (
              <Button data-ecriture size="sm" variant="quiet" icon="sparkles" onClick={() => setDetOpen(true)} aria-label={`${T.detectes} : ${detectes.length}`}>
                {T.detectes} <Badge tone="neutral">{detectes.length}</Badge>
              </Button>
            ) : null
          }
          detailLabel={dues.length > 1 ? `Voir les ${dues.length} échéances` : 'Voir l’échéance'}
          summary={
            <div className="fold-body">
              <StatusBar
                labels={T.groupes}
                ariaLabel={`${T.titre} de ${formatMonth(mois)} : ${formatCents(t?.paye ?? 0)} ${T.faits} sur ${formatCents(t?.attendu ?? 0)}`}
                segments={dues.map((c): StatusSegment => ({ key: String(c.id), label: `${c.nom} · ${STATUTS[c.echeance!.statut].label}`, value: dueAmount(c), group: GROUP[c.echeance!.statut] }))}
              />
              {aVerifier.length ? (
                <ul className="fold-alerts">
                  {aVerifier.map((c) => (
                    <li key={c.id}>
                      <button type="button" className="link-btn" onClick={() => setForm(fromCharge(c))}>
                        {c.nom}
                      </button>
                      <Badge tone="warning">{STATUTS[c.echeance!.statut].label}</Badge>
                      <span className="caption">
                        prévue le {formatDate(c.echeance!.prevue, true)}
                        {c.echeance!.statut === 'montant_different' && c.echeance!.ecart != null
                          ? ` · ${c.echeance!.ecart > 0 ? '+' : '−'}${formatCents(Math.abs(c.echeance!.ecart))}`
                          : ''}
                      </span>
                      <span className="bd-amount">{formatCents(dueAmount(c))}</span>
                    </li>
                  ))}
                </ul>
              ) : null}
              {prochaine ? (
                <p className="caption fold-next">
                  Prochaine échéance : <b>{prochaine.nom}</b> le {formatDate(prochaine.echeance!.prevue, true)} · {formatCents(dueAmount(prochaine))}
                </p>
              ) : null}
              {autres.length ? (
                <p className="caption fold-next">
                  {T.autres} :{' '}
                  {autresEnCours ? `${autresEnCours} sans échéance en ${formatMonth(mois).split(' ')[0]} (${T.periodiques})` : ''}
                  {autresEnCours && autres.length - autresEnCours ? ' · ' : ''}
                  {autres.length - autresEnCours ? `${autres.length - autresEnCours} ${T.arretee(autres.length - autresEnCours)} ou hors période` : ''}
                </p>
              ) : null}
            </div>
          }
          subtitle={
            dues.length && t
              ? `${formatCents(t.paye)} ${T.faits} sur ${formatCents(t.attendu)} · ${dues.length} échéance${dues.length > 1 ? 's' : ''}` +
                (t.alertes ? ` · ${t.alertes} à vérifier` : '') +
                (t.mensuel !== t.attendu ? ` · ${formatCents(t.mensuel)} par mois en moyenne` : '')
              : T.sousTitre
          }
        >
          {dues.length ? (
            <div className="bd-table-wrap">
              <table className="bd-table simple-table charges-table">
                <thead>
                  <tr>
                    <th>{T.colonne}</th>
                    <th>Prévue</th>
                    <th>Opération</th>
                    <th className="bd-num">Attendu</th>
                    <th className="bd-num">{T.fait}</th>
                    <th>Statut</th>
                    <th>Répartition</th>
                    <th aria-label="Actions" />
                  </tr>
                </thead>
                <tbody>
                  {dues.map((c) => {
                    const e = c.echeance!;
                    const s = STATUTS[e.statut];
                    return (
                      <tr key={c.id}>
                        <td>
                          <div className="charge-name">
                            {c.regroupees ? (
                              <span title="Compte visible en totaux seulement : le détail n’est pas partagé.">{c.nom}</span>
                            ) : (
                              <button type="button" className="link-btn" onClick={() => setForm(fromCharge(c))}>
                                {c.nom}
                              </button>
                            )}
                            <span className="caption">
                              {c.regroupees
                                ? `${c.regroupees} ${sens === 'credit' ? (c.regroupees > 1 ? 'revenus regroupés' : 'revenu') : c.regroupees > 1 ? 'charges regroupées' : 'charge'} · détail non partagé`
                                : [c.compte ?? 'Hors comptes importés', c.periodicite !== 'mensuel' ? periodLabel(c.periodicite) : null].filter(Boolean).join(' · ')}
                            </span>
                          </div>
                        </td>
                        <td>{formatDate(e.prevue, true)}</td>
                        <td>
                          {e.transaction ? formatDate(e.transaction.date, true) : <span className="muted">—</span>}
                          {(e.transactions?.length ?? 0) > 1 ? <span className="caption"> · {e.transactions!.length} lignes</span> : null}
                        </td>
                        <td className="bd-num">{c.montant_attendu != null ? formatCents(c.montant_attendu) : <span className="muted">—</span>}</td>
                        <td className="bd-num">{e.paye != null ? formatCents(e.paye) : <span className="muted">—</span>}</td>
                        <td>
                          <Badge tone={s.tone}>{s.label}</Badge>
                          {e.statut === 'montant_different' && e.ecart != null ? (
                            <span className="caption"> {e.ecart > 0 ? '+' : '−'}{formatCents(Math.abs(e.ecart))}</span>
                          ) : null}
                        </td>
                        <td className="caption">{repartitionLabel(c)}</td>
                        <td className="bd-num">
                          {c.account_id && !c.regroupees ? (
                            <Button size="sm" variant="quiet" onClick={() => navigate('transactions', { recurring: String(c.id), accounts: String(c.account_id) })}>
                              Opérations
                            </Button>
                          ) : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="empty empty-ico">
              {charges.length ? null : <span className="empty-badge" aria-hidden="true"><Icon name={T.icone} /></span>}
              <p>{charges.length ? `Aucune échéance en ${formatMonth(mois)}.` : T.vide}</p>
              {charges.length ? null : <p className="caption">{T.videAide}</p>}
              {charges.length ? null : (
                <div className="row empty-actions">
                  <Button data-ecriture size="sm" icon="plus" onClick={add}>{T.declarer}</Button>
                  {detectes.length ? <Button data-ecriture size="sm" variant="quiet" icon="sparkles" onClick={() => setDetOpen(true)}>{`Voir ${T.detectes.toLowerCase()} (${detectes.length})`}</Button> : null}
                </div>
              )}
            </div>
          )}
          {autres.length ? (
            <div className="charges-autres">
              <h3 className="charges-subhead">
                {T.autres}
                <span className="caption"> · sans échéance en {formatMonth(mois)}, ou {T.arretee(2)}</span>
              </h3>
              <div className="bd-table-wrap">
                <table className="bd-table simple-table">
                  <tbody>
                    {autres.map((c) => (
                      <tr key={c.id} className={c.enCours ? undefined : 'row-off'}>
                        <td>
                          {c.regroupees ? (
                            <span>{c.nom}</span>
                          ) : (
                            <button type="button" className="link-btn" onClick={() => setForm(fromCharge(c))}>
                              {c.nom}
                            </button>
                          )}
                        </td>
                        <td>{c.regroupees ? <span className="caption">détail non partagé</span> : c.compte ?? <span className="muted">Hors comptes importés</span>}</td>
                        <td>{c.enCours ? (c.regroupees ? 'En cours' : `${periodLabel(c.periodicite)}, vers le ${c.jourEffectif}`) : c.actif ? 'Hors période' : T.arreteeSeule}</td>
                        <td className="bd-num">{formatCents(c.montant_attendu ?? c.dernierMontant ?? 0)}</td>
                        <td className="caption">{repartitionLabel(c)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}
        </FoldPanel>
      </section>
    </>
  );
});

// ---------------------------------------------------------------- Revenus et charges de chacun

/**
 * Revenus fixes et charges fixes de chaque personne du mois, en barres symétriques : les revenus à
 * gauche (vert), les charges à droite (rouge), sur une même échelle. « Non réparti » regroupe ce qui
 * n'a ni attribution ni répartition.
 */
export function PersonnesPanel({ mois, revenus, charges }: { mois: string; revenus: Overview | null; charges: Overview | null }) {
  const rows = useMemo(() => {
    const map = new Map<string | null, { personne: string | null; rev: number; chg: number; revMoy: number; chgMoy: number }>();
    const get = (p: string | null) => map.get(p) ?? map.set(p, { personne: p, rev: 0, chg: 0, revMoy: 0, chgMoy: 0 }).get(p)!;
    for (const p of revenus?.personnes ?? []) Object.assign(get(p.personne), { rev: p.mois, revMoy: p.mensuel });
    for (const p of charges?.personnes ?? []) Object.assign(get(p.personne), { chg: p.mois, chgMoy: p.mensuel });
    // Personnes nommées d'abord (ordre d'arrivée), « Non réparti » en dernier.
    return [...map.values()].sort((a, b) => Number(a.personne == null) - Number(b.personne == null));
  }, [revenus, charges]);
  if (!rows.length) return null;
  const top = Math.max(1, ...rows.flatMap((r) => [r.rev, r.chg]));
  const w = (v: number) => `${v > 0 ? Math.max(1, (v / top) * 100) : 0}%`;
  const nom = (p: string | null) => p ?? <span className="muted">Non réparti</span>;
  const sansRev = (revenus?.charges ?? []).filter((c) => c.enCours && !(c.repartitionEffective ?? c.repartition)).length;
  const sansChg = (charges?.charges ?? []).filter((c) => c.enCours && !(c.repartitionEffective ?? c.repartition)).length;
  const manque = [sansRev ? TXT.credit.sansRep(sansRev) : '', sansChg ? TXT.debit.sansRep(sansChg) : ''].filter(Boolean).join(' ');

  return (
    <section id="chacun" className="budget-section">
      <FoldPanel
        id="chacun"
        title="Revenus et charges de chacun"
        icon="users"
        subtitle={`Revenus fixes selon l’attribution, charges fixes selon la répartition.${manque ? ` ${manque}` : ''}`}
        summary={
          <div className="fold-body">
            <div className="duo-bars" role="img" aria-label={rows.map((r) => `${r.personne ?? 'Non réparti'} : ${formatCents(r.rev)} de revenus, ${formatCents(r.chg)} de charges`).join(' ; ')}>
              <div className="duo-head caption" aria-hidden="true">
                <span />
                <span />
                <span className="duo-axis">
                  <span className="duo-head-rev">Revenus</span>
                  <span className="duo-head-chg">Charges</span>
                </span>
              </div>
              {rows.map((r) => (
                <div key={r.personne ?? '—'} className="duo-row">
                  <span className="duo-label">{nom(r.personne)}</span>
                  <span className="bd-amount duo-val duo-val-rev">{r.rev ? formatCents(r.rev) : '—'}</span>
                  <span className="duo-axis">
                    <span className="duo-track duo-track-rev">
                      <span className="duo-fill" style={{ width: w(r.rev) }} />
                    </span>
                    <span className="duo-track duo-track-chg">
                      <span className="duo-fill" style={{ width: w(r.chg) }} />
                    </span>
                  </span>
                  <span className="bd-amount duo-val">{r.chg ? formatCents(r.chg) : '—'}</span>
                </div>
              ))}
            </div>
          </div>
        }
      >
        <div className="bd-table-wrap">
          <table className="bd-table simple-table">
            <thead>
              <tr>
                <th>Personne</th>
                <th className="bd-num">{`Revenus en ${formatMonth(mois)}`}</th>
                <th className="bd-num">{`Charges en ${formatMonth(mois)}`}</th>
                <th className="bd-num">Reste</th>
                <th className="bd-num">Revenus moyens</th>
                <th className="bd-num">Charges moyennes</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.personne ?? '—'}>
                  <td>{nom(r.personne)}</td>
                  <td className="bd-num">{formatCents(r.rev)}</td>
                  <td className="bd-num">{formatCents(r.chg)}</td>
                  <td className="bd-num">{formatCents(r.rev - r.chg)}</td>
                  <td className="bd-num">{formatCents(r.revMoy)}</td>
                  <td className="bd-num">{formatCents(r.chgMoy)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </FoldPanel>
    </section>
  );
}

/** Fenêtre des débits (ou crédits) réguliers pas encore suivis : les suivre ou les écarter. */
function DetectesModal({ sens, items, onFollow, onIgnore, onClose }: { sens: Sens; items: Detected[]; onFollow: (d: Detected) => void; onIgnore: (d: Detected) => void; onClose: () => void }) {
  const T = TXT[sens];
  return (
    <Modal large title={`${T.detectes} (${items.length})`} subtitle={T.detectesSous} onClose={onClose}>
      <div className="bd-table-wrap">
        <table className="bd-table simple-table">
          <thead>
            <tr>
              <th>Libellé</th>
              <th>Compte</th>
              <th>Rythme</th>
              <th className="bd-num">Montant</th>
              <th aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            {items.map((d) => (
              <tr key={d.cle}>
                <td>
                  <div className="charge-name">
                    <span>{d.nom}</span>
                    <span className="raw">{d.motif}</span>
                  </div>
                </td>
                <td>{d.compte}</td>
                <td>
                  <span>{periodLabel(d.periodicite)}, vers le {d.jour}</span>
                  <span className="caption"> · {d.nb} fois depuis {formatMonth(d.moisDebut)}</span>
                </td>
                <td className="bd-num">
                  {formatCents(d.montant)}
                  {d.dernierMontant !== d.montant ? <span className="caption"> (dernier {formatCents(d.dernierMontant)})</span> : null}
                </td>
                <td className="bd-num">
                  <span className="row row-end">
                    <Button size="sm" onClick={() => onFollow(d)}>
                      {T.suivre}
                    </Button>
                    <Button size="sm" variant="quiet" onClick={() => onIgnore(d)}>
                      Écarter
                    </Button>
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- Formulaire d'une charge

type OptionKey = 'montant' | 'tolerance' | 'jour' | 'categorie' | 'debut' | 'fin' | 'repartition';
const OPTION_LIST: { key: OptionKey; label: string }[] = [
  { key: 'montant', label: 'Montant attendu' },
  { key: 'tolerance', label: 'Tolérance' },
  { key: 'jour', label: 'Jour du prélèvement' },
  { key: 'categorie', label: 'Catégorie' },
  { key: 'repartition', label: 'Répartition entre les personnes' },
  { key: 'debut', label: 'Première échéance' },
  { key: 'fin', label: 'Dernière échéance' },
];

function ChargeForm({
  initial, meta, personnes, charge, defaultParts, onClose, onSaved, sens,
}: {
  sens: Sens;
  initial: Form;
  meta: ScreenProps['meta'];
  personnes: string[];
  charge: Charge | null;
  defaultParts: (accountId: number | null) => Part[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [f, setF] = useState<Form>(initial);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => ({ ...x, [k]: v }));
  const isNew = f.id == null;
  const externe = !f.account_id;
  const revenu = sens === 'credit';
  const STATUTS = statutsOf(sens);
  /** Signe des montants d'opération : un débit est positif pour une charge, un crédit pour un revenu. */
  const sign = revenu ? 1 : -1;

  // Critères facultatifs : repliés derrière un lien tant qu'ils sont vides.
  const [opened, setOpened] = useState<Set<OptionKey>>(() => {
    const v: Record<OptionKey, boolean> = {
      montant: !!initial.montant, tolerance: !!initial.tolerance, jour: !!initial.jour, categorie: !!initial.category_id,
      debut: !!initial.mois_debut, fin: !!initial.mois_fin, repartition: initial.parts.length > 0,
    };
    return new Set((Object.keys(v) as OptionKey[]).filter((k) => v[k]));
  });
  const reveal = (...keys: OptionKey[]) => setOpened((o) => new Set([...o, ...keys]));
  const OPTIONS = OPTION_LIST.filter((o) => !(externe && (o.key === 'montant' || o.key === 'tolerance')) && !(o.key === 'tolerance' && !f.montant.trim() && !opened.has('tolerance')));
  const shown = (k: OptionKey) => opened.has(k);

  // Aperçu des opérations reconnues par le motif ; une nouvelle charge reprend leur jour, montant et catégorie.
  useEffect(() => {
    if (externe || !f.libelle_valeur.trim()) return setPreview(null);
    const h = setTimeout(async () => {
      try {
        const p = await api<Preview>('/api/recurring/preview', {
          body: { libelle_op: f.libelle_op, libelle_valeur: f.libelle_valeur, account_id: f.account_id ? Number(f.account_id) : null, id: f.id, sens },
        });
        setPreview(p);
        if (isNew && p.total) {
          reveal(...([p.jour ? 'jour' : null, p.montant ? 'montant' : null, p.categoryId ? 'categorie' : null, p.premierMois ? 'debut' : null].filter(Boolean) as OptionKey[]));
          setF((x) => ({
            ...x,
            jour: x.jour || (p.jour ? String(p.jour) : ''),
            montant: x.montant || euros(p.montant),
            category_id: x.category_id || (p.categoryId ? String(p.categoryId) : ''),
            mois_debut: x.mois_debut || p.premierMois || '',
          }));
        }
      } catch {
        setPreview(null);
      }
    }, 300);
    return () => clearTimeout(h);
  }, [f.libelle_op, f.libelle_valeur, f.account_id, f.id, isNew, externe, sens]);

  const partsTotal = f.parts.reduce((s, p) => s + (Number(p.part.replace(',', '.')) || 0), 0);
  const partsOk = !f.parts.length || Math.abs(partsTotal - 100) < 0.01;
  const libres = personnes.filter((p) => !f.parts.some((x) => x.personne === p));

  const save = async () => {
    setError(null);
    const montant = f.montant.trim() ? parseCents(f.montant) : null;
    const tolerance = f.tolerance.trim() ? parseCents(f.tolerance) : null;
    if (f.montant.trim() && montant === null) return setError('Montant attendu illisible.');
    if (f.tolerance.trim() && tolerance === null) return setError('Tolérance illisible.');
    if (!partsOk) return setError(`La répartition fait ${pct(partsTotal)} au lieu de 100 %.`);
    const repartition = f.parts.length ? Object.fromEntries(f.parts.filter((p) => p.personne.trim()).map((p) => [p.personne.trim(), Number(p.part.replace(',', '.'))])) : null;
    const body = {
      nom: f.nom,
      libelle_op: f.libelle_op,
      libelle_valeur: externe ? null : f.libelle_valeur,
      account_id: f.account_id ? Number(f.account_id) : null,
      category_id: f.category_id ? Number(f.category_id) : null,
      montant_attendu: montant == null ? null : Math.abs(montant),
      tolerance: externe || tolerance == null ? null : Math.abs(tolerance),
      jour: f.jour ? Number(f.jour) : null,
      periodicite: f.periodicite,
      mois_debut: f.mois_debut || null,
      mois_fin: f.mois_fin || null,
      actif: f.actif,
      repartition,
      note: f.note || null,
      sens,
      ...(isNew && f.cle ? { ignorer: f.cle } : {}),
    };
    setBusy(true);
    try {
      if (isNew) await api('/api/recurring', { body });
      else await api(`/api/recurring/${f.id}`, { method: 'PATCH', body });
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    await api(`/api/recurring/${f.id}`, { method: 'DELETE' });
    onSaved();
  };

  const accounts = (meta?.accounts ?? []).filter((a) => a.nature === 'imported');

  return (
    <Modal
      large
      title={isNew ? (revenu ? 'Nouveau revenu fixe' : 'Nouvelle charge fixe') : `Modifier « ${initial.nom} »`}
      label={isNew ? (revenu ? 'Nouveau revenu fixe' : 'Nouvelle charge fixe') : `Modifier ${initial.nom}`}
      subtitle={isNew && !externe ? 'Le motif de libellé reconnaît ses opérations, comme une règle de catégorisation.' : undefined}
      onClose={onClose}
    >
      <div className="stack">
        <div className="form-grid">
          <Field label="Nom" placeholder={revenu ? 'Salaire' : 'Électricité'} value={f.nom} onChange={(e) => set('nom', e.target.value)} />
          <SelectField
            label="Compte"
            value={f.account_id}
            onChange={(e) => {
              const v = e.target.value;
              setF((x) => ({ ...x, account_id: v, parts: x.parts.length || !shown('repartition') ? x.parts : defaultParts(v ? Number(v) : null) }));
            }}
            options={[...accounts.map((a) => ({ value: String(a.id), label: a.nom })), { value: '', label: 'Hors comptes importés' }]}
            hint={
              externe
                ? revenu
                  ? 'Reçu sur un compte qui n’est pas importé (un compte de passage, par exemple) : compté pour son montant attendu, sans rapprochement.'
                  : 'Payée depuis un compte qui n’est pas importé (un compte de passage, par exemple) : comptée pour son montant attendu, sans rapprochement.'
                : undefined
            }
          />
          <SelectField label="Périodicité" value={f.periodicite} onChange={(e) => set('periodicite', e.target.value as Periodicite)} options={PERIODICITES} />
          {externe ? <Field label="Montant attendu" amount placeholder={revenu ? '2000' : '45'} value={f.montant} onChange={(e) => set('montant', e.target.value)} hint="Par échéance." /> : null}
        </div>

        {externe ? null : (
          <div className="bd-field">
            <span className="bd-field-label">Motif de libellé</span>
            <div className="charge-motif">
              <select className="bd-input" aria-label="Condition" value={f.libelle_op} onChange={(e) => set('libelle_op', e.target.value as Form['libelle_op'])}>
                {LABEL_OPS.map((o) => (
                  <option key={o.value} value={o.value}>
                    Libellé {o.label}
                  </option>
                ))}
              </select>
              <input className="bd-input raw-input" aria-label="Motif" placeholder={revenu ? 'VIR SEPA RECU SALAIRE' : 'PRLV SEPA EDF'} value={f.libelle_valeur} onChange={(e) => set('libelle_valeur', e.target.value)} />
            </div>
            <span className="bd-field-hint">
              {preview
                ? preview.total
                  ? `${preview.total} opération${preview.total > 1 ? 's' : ''} ${revenu ? 'au crédit' : 'au débit'} reconnue${preview.total > 1 ? 's' : ''}${preview.autres ? `, dont ${preview.autres} déjà rattachée${preview.autres > 1 ? 's' : ''} à un autre élément fixe` : ''}.`
                  : `Aucune opération ${revenu ? 'au crédit' : 'au débit'} ne correspond pour l’instant.`
                : `Reconnaît les opérations ${revenu ? 'du revenu' : 'de la charge'}, sans tenir compte de la casse ni des accents.`}
            </span>
            {preview?.exemples.length ? (
              <ul className="charge-examples">
                {preview.exemples.slice(0, 3).map((x) => (
                  <li key={x.id}>
                    <span className="caption">{formatDate(x.date)}</span>
                    <span className="raw">{x.libelle}</span>
                    <span className="bd-num">{formatCents(sign * x.montant)}</span>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        )}

        {OPTIONS.some((o) => shown(o.key)) ? (
          <div className="form-grid">
            {shown('montant') && !externe ? (
              <Field label="Montant attendu" amount placeholder="80" value={f.montant} onChange={(e) => set('montant', e.target.value)} hint="Par échéance, pour signaler un changement de montant." />
            ) : null}
            {shown('tolerance') && !externe ? (
              <Field
                label="Tolérance"
                amount
                placeholder={f.montant && parseCents(f.montant) ? euros(Math.max(100, Math.round(Math.abs(parseCents(f.montant)!) * 0.05))) : '1'}
                value={f.tolerance}
                onChange={(e) => set('tolerance', e.target.value)}
                hint="Écart accepté. Vide : 5 %, au moins 1 €."
              />
            ) : null}
            {shown('jour') ? (
              <Field label={revenu ? 'Jour du versement' : 'Jour du prélèvement'} inputMode="numeric" placeholder={charge ? String(charge.jourEffectif) : '5'} value={f.jour} onChange={(e) => set('jour', e.target.value.replace(/\D/g, '').slice(0, 2))} hint={externe ? undefined : 'Vide : jour habituel des opérations.'} />
            ) : null}
            {shown('categorie') ? (
              <CategoryField label="Catégorie" meta={meta} value={f.category_id} onChange={(v) => set('category_id', v)} hint="Pour mémoire ; la catégorie des opérations reste celle des règles." />
            ) : null}
            {shown('debut') ? (
              <Field
                label="Première échéance"
                type="month"
                value={f.mois_debut}
                onChange={(e) => set('mois_debut', e.target.value)}
                hint={externe ? undefined : !f.mois_debut && charge ? `Vide : ${formatMonth(charge.moisDebutEffectif)}, première opération.` : 'Vide : première opération reconnue.'}
              />
            ) : null}
            {shown('fin') ? <Field label="Dernière échéance" type="month" value={f.mois_fin} onChange={(e) => set('mois_fin', e.target.value)} hint={revenu ? 'Pour un revenu qui s’arrête.' : 'Pour une charge résiliée.'} /> : null}
          </div>
        ) : null}

        {shown('repartition') ? (
        <fieldset className="charge-parts">
          <legend className="bd-field-label">{revenu ? 'Attribution aux personnes' : 'Répartition entre les personnes'}</legend>
          {f.parts.map((p, i) => (
            <div key={i} className="charge-part">
              <select
                className="bd-input"
                aria-label={`Personne ${i + 1}`}
                value={p.personne}
                onChange={(e) => set('parts', f.parts.map((x, j) => (j === i ? { ...x, personne: e.target.value } : x)))}
              >
                <option value="">Choisir…</option>
                {[...personnes, ...(p.personne && !personnes.includes(p.personne) ? [p.personne] : [])].map((n) => (
                  <option key={n} value={n} disabled={n !== p.personne && f.parts.some((x) => x.personne === n)}>
                    {personnes.includes(n) ? n : `${n} (inconnu)`}
                  </option>
                ))}
              </select>
              <span className="charge-part-pct">
                <input
                  className="bd-input bd-input-amount"
                  inputMode="decimal"
                  aria-label={`Part de ${p.personne || `la personne ${i + 1}`} en %`}
                  value={p.part}
                  onChange={(e) => set('parts', f.parts.map((x, j) => (j === i ? { ...x, part: e.target.value } : x)))}
                />
                <span aria-hidden="true">%</span>
              </span>
              <Button size="sm" variant="quiet" icon="x" aria-label={`Retirer ${p.personne || `la personne ${i + 1}`}`} onClick={() => set('parts', f.parts.filter((_, j) => j !== i))} />
            </div>
          ))}
          {personnes.length ? null : <p className="caption" style={{ margin: 0 }}>Ajoutez d’abord les personnes du foyer dans Configuration.</p>}
          <div className="row" style={{ flexWrap: 'wrap' }}>
            <Button
              size="sm"
              variant="quiet"
              icon="plus"
              disabled={!libres.length}
              onClick={() => set('parts', [...f.parts, { personne: libres[0] ?? '', part: f.parts.length ? String(Math.max(0, Math.round((100 - partsTotal) * 100) / 100)).replace('.', ',') : '100' }])}
            >
              Ajouter une personne
            </Button>
            {personnes.length > 1 ? (
              <Button size="sm" variant="quiet" onClick={() => set('parts', defaultParts(null))}>
                Parts égales
              </Button>
            ) : null}
            {personnes.map((p) => (
              <Button key={p} size="sm" variant="quiet" onClick={() => set('parts', [{ personne: p, part: '100' }])}>
                100 % {p}
              </Button>
            ))}
            <span className={partsOk ? 'caption' : 'error-text'}>
              {f.parts.length ? (partsOk ? 'Total 100 %' : `Total ${pct(partsTotal)}`) : revenu ? 'Non attribué : le revenu compte dans « Non réparti ».' : 'Non répartie : la charge compte dans « Non réparti ».'}
            </span>
          </div>
        </fieldset>
        ) : null}

        <OptionalLinks
          options={OPTIONS.filter((o) => !shown(o.key)).map((o) => (revenu ? { ...o, label: o.key === 'jour' ? 'Jour du versement' : o.key === 'repartition' ? 'Attribution aux personnes' : o.label } : o))}
          onReveal={(k) => {
            if (k === 'repartition' && !f.parts.length) set('parts', defaultParts(f.account_id ? Number(f.account_id) : null));
            reveal(k);
          }}
        />

        <label className="row">
          <input type="checkbox" checked={f.actif} onChange={(e) => set('actif', e.target.checked)} />
          {revenu ? 'Revenu suivi (décoché, il n’a plus d’échéance ni d’alerte)' : 'Charge suivie (décochée, elle n’a plus d’échéance ni d’alerte)'}
        </label>

        {charge?.historique.length ? (
          <div className="stack" style={{ gap: 'var(--space-2)' }}>
            <span className="bd-field-label">Dernières échéances</span>
            <div className="bd-table-wrap">
              <table className="bd-table simple-table">
                <tbody>
                  {charge.historique.map((e) => (
                    <tr key={e.mois}>
                      <td>{formatMonth(e.mois)}</td>
                      <td className="caption">prévue le {formatDate(e.prevue, true)}</td>
                      <td>{e.transaction ? formatDate(e.transaction.date, true) : <span className="muted">—</span>}</td>
                      <td className="bd-num">{e.paye != null ? formatCents(e.paye) : <span className="muted">—</span>}</td>
                      <td>
                        <Badge tone={STATUTS[e.statut].tone}>{STATUTS[e.statut].label}</Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}

        {error ? <Alert tone="danger" title={revenu ? 'Revenu non enregistré' : 'Charge non enregistrée'}>{error}</Alert> : null}
        <div className="row row-end" style={{ flexWrap: 'wrap' }}>
          {!isNew ? (
            confirmDelete ? (
              <>
                <span className="caption">Ses opérations ne seront plus rattachées.</span>
                <Button data-ecriture variant="danger" onClick={remove}>
                  Supprimer définitivement
                </Button>
              </>
            ) : (
              <Button data-ecriture variant="quiet" onClick={() => setConfirmDelete(true)}>
                {revenu ? 'Supprimer le revenu' : 'Supprimer la charge'}
              </Button>
            )
          ) : null}
          <span style={{ flex: 1 }} />
          <Button variant="quiet" onClick={onClose}>
            Annuler
          </Button>
          <Button data-ecriture variant="primary" onClick={save} disabled={busy}>
            {isNew ? (revenu ? 'Suivre ce revenu' : 'Suivre cette charge') : revenu ? 'Enregistrer le revenu' : 'Enregistrer la charge'}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
