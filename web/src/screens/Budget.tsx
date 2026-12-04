import { useEffect, useMemo, useRef, useState } from 'react';
import { useUrlState } from '../history';
import { navigate, vueMoi, type ScreenProps } from '../App';
import { Alert, Button, Icon, Segmented } from '../ds';
import { formatMonth, moisParDefaut } from '../format';
import { useApi } from '../hooks';
import { ym } from './Analyse';
import { BudgetAnnee } from './BudgetAnnee';
import { FoldContext, type FoldState } from './BudgetFold';
import { PilotageMoisView, ProjetModal, type PilotageMois } from './Pilotage';
import { ChargesSection, PersonnesPanel, type ChargesHandle, type Overview } from './Charges';
import { EnveloppesSection, type Budgets, type EnveloppesHandle } from './Enveloppes';

const shift = (m: string, n: number) => {
  const [y, mm] = m.split('-').map(Number);
  return ym(new Date(y, mm - 1 + n, 1));
};

/**
 * Écran Budget, vue Mois : le pilotage du mois (reste à vivre, flux des revenus vers cinq pots, niveau des pots,
 * projets, à venir, à traiter), puis le détail des revenus fixes, charges fixes et enveloppes. Vue Année : les mêmes
 * pots sur douze mois (BudgetAnnee).
 *
 * Détail : les revenus fixes (ce qui rentre), les charges fixes (ce qui tombe tout seul) et les
 * enveloppes par catégorie (ce qu'on s'autorise) d'un même mois, avec un total prévu commun et la balance
 * entre revenus fixes et dépenses prévues. Les opérations rattachées à une charge fixe ne comptent pas
 * dans les enveloppes, pour ne rien compter deux fois.
 *
 * Paramètres : `periode` (annee), `annee`, `mois` (AAAA-MM) et `voir` (identifiant d'une section à afficher : revenus-fixes,
 * charges-fixes, enveloppes, chacun ; charges-detectees et revenus-detectes ouvrent la fenêtre des
 * éléments détectés de leur section).
 *
 * À l'arrivée, chaque section est repliée sur une vue graphique de son état ; « Voir le détail » déplie
 * la liste complète. La section demandée par `voir` arrive dépliée.
 */
export function BudgetScreen({ meta, refreshMeta, params, moi }: ScreenProps) {
  const prenom = vueMoi(moi) != null ? moi?.personne : null;
  // Même mois par défaut que l'Accueil.
  const current = moisParDefaut();
  const [mois, setMois] = useState(params.get('mois') || current);
  const [periode, setPeriode] = useState<'mois' | 'annee'>(params.get('periode') === 'annee' ? 'annee' : 'mois');
  const [annee, setAnnee] = useState(Number(params.get('annee')) || new Date().getFullYear());
  useUrlState('budget', {
    periode: periode === 'annee' ? 'annee' : undefined,
    annee: periode === 'annee' && annee !== new Date().getFullYear() ? String(annee) : undefined,
    mois: periode === 'mois' && mois !== current ? mois : undefined,
  });
  const vueMois = periode === 'mois';
  const charges = useApi<Overview>(vueMois ? `/api/recurring?mois=${mois}` : null);
  const revenus = useApi<Overview>(vueMois ? `/api/recurring?mois=${mois}&sens=credit` : null);
  const budgets = useApi<Budgets>(vueMois ? `/api/budgets?mois=${mois}` : null);
  const pilotage = useApi<PilotageMois>(vueMois ? `/api/budget/pilotage?mois=${mois}` : null);
  const chargesRef = useRef<ChargesHandle>(null);
  const revenusRef = useRef<ChargesHandle>(null);
  const [nouveauProjet, setNouveauProjet] = useState(false);
  // Toute modification d'une section change aussi le pilotage.
  const reloadCharges = () => (charges.reload(), pilotage.reload());
  const reloadRevenus = () => (revenus.reload(), pilotage.reload());
  const reloadBudgets = () => (budgets.reload(), pilotage.reload());
  const reloadPilotage = () => (pilotage.reload(), budgets.reload());
  const enveloppesRef = useRef<EnveloppesHandle>(null);
  const [menu, setMenu] = useState(false);
  const voir = params.get('voir');
  const [ouvertes, setOuvertes] = useState<Set<string>>(() => new Set(voir ? [voir] : []));
  const fold = useMemo<FoldState>(
    () => ({
      isOpen: (id) => ouvertes.has(id),
      toggle: (id, open) =>
        setOuvertes((prev) => {
          const next = new Set(prev);
          if (open ?? !next.has(id)) next.add(id);
          else next.delete(id);
          return next;
        }),
    }),
    [ouvertes],
  );

  // Section demandée par un lien (accueil, anomalies) : on y descend une fois les données chargées.
  const scrolled = useRef(false);
  const loaded = !!charges.data && !!budgets.data && !!revenus.data && (voir !== 'projets' || !!pilotage.data);
  useEffect(() => {
    if (!voir || !loaded || scrolled.current) return;
    scrolled.current = true;
    const cible = voir === 'charges-detectees' ? 'charges-fixes' : voir === 'revenus-detectes' ? 'revenus-fixes' : voir;
    requestAnimationFrame(() => document.getElementById(cible)?.scrollIntoView({ block: 'start' }));
  }, [voir, loaded]);

  useEffect(() => {
    if (!menu) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setMenu(false);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [menu]);

  /** Ouvre une section du détail (ou la fenêtre des éléments détectés) et y descend. */
  const voirSection = (section: string) => {
    if (section === 'charges-detectees') return chargesRef.current?.detect();
    if (section === 'revenus-detectes') return revenusRef.current?.detect();
    fold.toggle(section, true);
    requestAnimationFrame(() => document.getElementById(section)?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  };

  return (
    <main className="main">
      <header className="page-head">
        <div className="page-head-text">
          <h1 className="page-title">{prenom ? `Budget · ${prenom}` : 'Budget'}</h1>
          <p className="page-sub">
            {prenom
              ? `Ce qui entre sur vos comptes et ce qui en sort réellement : vos charges fixes, ce que vous versez au commun, vos dépenses. Votre part des charges communes n’est qu’un repère.`
              : 'Où vous en êtes ce mois-ci : ce qui est entré, ce qui est réservé, ce qui reste à vivre.'}
          </p>
        </div>
        <div className="page-actions">
          <Segmented
            label="Période"
            value={periode}
            onChange={setPeriode}
            options={[
              { value: 'mois', label: 'Mois' },
              { value: 'annee', label: 'Année' },
            ]}
          />
          {vueMois ? (
            <>
              <Button size="sm" variant="quiet" icon="prev" aria-label="Mois précédent" onClick={() => setMois(shift(mois, -1))} />
              <span className="month-label">{formatMonth(mois)}</span>
              <Button size="sm" variant="quiet" icon="next" aria-label="Mois suivant" onClick={() => setMois(shift(mois, 1))} />
              {mois !== current ? (
                <Button size="sm" onClick={() => setMois(current)}>
                  Mois par défaut
                </Button>
              ) : null}
            </>
          ) : (
            <>
              <Button size="sm" variant="quiet" icon="prev" aria-label="Année précédente" onClick={() => setAnnee(annee - 1)} />
              <span className="month-label">{annee}</span>
              <Button size="sm" variant="quiet" icon="next" aria-label="Année suivante" onClick={() => setAnnee(annee + 1)} />
              {annee !== new Date().getFullYear() ? (
                <Button size="sm" onClick={() => setAnnee(new Date().getFullYear())}>
                  Cette année
                </Button>
              ) : null}
            </>
          )}
          <div className="add-menu">
            <Button variant="primary" icon="plus" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(!menu)}>
              Ajouter
            </Button>
            {menu ? (
              <>
                <div className="add-menu-backdrop" onClick={() => setMenu(false)} />
                <div className="add-menu-list" role="menu">
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenu(false);
                      if (!vueMois) setPeriode('mois');
                      requestAnimationFrame(() => revenusRef.current?.add());
                    }}
                  >
                    <Icon name="income" />
                    <span>
                      <b>Un revenu fixe</b>
                      <span className="caption">Salaire, allocation ou autre crédit régulier</span>
                    </span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenu(false);
                      if (!vueMois) setPeriode('mois');
                      requestAnimationFrame(() => chargesRef.current?.add());
                    }}
                  >
                    <Icon name="recurring" />
                    <span>
                      <b>Une charge fixe</b>
                      <span className="caption">Prélèvement ou abonnement au montant connu</span>
                    </span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenu(false);
                      if (!vueMois) setPeriode('mois');
                      requestAnimationFrame(() => enveloppesRef.current?.add());
                    }}
                  >
                    <Icon name="inbox" />
                    <span>
                      <b>Une enveloppe</b>
                      <span className="caption">Montant à ne pas dépasser pour une catégorie</span>
                    </span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenu(false);
                      setNouveauProjet(true);
                    }}
                  >
                    <Icon name="layers" />
                    <span>
                      <b>Un projet</b>
                      <span className="caption">Mettre de côté pour un achat ponctuel</span>
                    </span>
                  </button>
                </div>
              </>
            ) : null}
          </div>
        </div>
      </header>

      {nouveauProjet ? <ProjetModal projet={null} mois={vueMois ? mois : current} onClose={() => setNouveauProjet(false)} onSaved={() => (setNouveauProjet(false), pilotage.reload())} /> : null}

      {!vueMois ? (
        <BudgetAnnee annee={annee} />
      ) : (
        <>
          {pilotage.error ? <Alert tone="danger" title="Pilotage indisponible">{pilotage.error}</Alert> : null}
          {charges.error ? <Alert tone="danger" title="Charges fixes indisponibles">{charges.error}</Alert> : null}
          {budgets.error ? <Alert tone="danger" title="Enveloppes indisponibles">{budgets.error}</Alert> : null}
          {revenus.error ? <Alert tone="danger" title="Revenus fixes indisponibles">{revenus.error}</Alert> : null}

          <FoldContext.Provider value={fold}>
            {pilotage.data ? <PilotageMoisView
                data={pilotage.data}
                mois={mois}
                reload={reloadPilotage}
                onVoir={voirSection}
                autres={{ aVerifier: meta?.marquees ?? 0, anomalies: meta?.anomalies ?? 0 }}
                onVerifier={() => navigate('transactions', { verifier: '1', accounts: 'tous' })}
                onAnomalies={() => navigate('anomalies')}
              /> : null}

            <h2 className="pil-section-title">Détail du mois</h2>
            {prenom ? <p className="caption">Revenus et charges fixes du foyer : seuls ceux de vos comptes entrent dans votre reste à vivre ; ceux des comptes partagés sont couverts par ce que vous versez au commun.</p> : null}
            <ChargesSection ref={revenusRef} sens="credit" mois={mois} data={revenus.data} reload={reloadRevenus} meta={meta} refreshMeta={refreshMeta} />
            <ChargesSection ref={chargesRef} mois={mois} data={charges.data} reload={reloadCharges} meta={meta} refreshMeta={refreshMeta} />
            <EnveloppesSection ref={enveloppesRef} mois={mois} data={budgets.data} reload={reloadBudgets} meta={meta} />
            <PersonnesPanel mois={mois} revenus={revenus.data} charges={charges.data} />
          </FoldContext.Provider>
        </>
      )}
    </main>
  );
}
