import { useEffect, useMemo, useRef, useState } from 'react';
import { useUrlState } from '../history';
import { vueMoi, type ScreenProps } from '../App';
import { Alert, Button, Icon, Panel, Stat } from '../ds';
import { formatCents, formatMonth } from '../format';
import { useApi } from '../hooks';
import { ym } from './Analyse';
import { BalanceView, type MonthBalance } from './Balance';
import { FoldContext, type FoldState } from './BudgetFold';
import { ChargesSection, PersonnesPanel, type ChargesHandle, type Overview } from './Charges';
import { EnveloppesSection, type Budgets, type EnveloppesHandle } from './Enveloppes';

const shift = (m: string, n: number) => {
  const [y, mm] = m.split('-').map(Number);
  return ym(new Date(y, mm - 1 + n, 1));
};

/**
 * Écran Budget : les revenus fixes (ce qui rentre), les charges fixes (ce qui tombe tout seul) et les
 * enveloppes par catégorie (ce qu'on s'autorise) d'un même mois, avec un total prévu commun et la balance
 * entre revenus fixes et dépenses prévues. Les opérations rattachées à une charge fixe ne comptent pas
 * dans les enveloppes, pour ne rien compter deux fois.
 *
 * Paramètres : `mois` (AAAA-MM) et `voir` (identifiant d'une section à afficher : revenus-fixes,
 * charges-fixes, enveloppes, chacun ; charges-detectees et revenus-detectes ouvrent la fenêtre des
 * éléments détectés de leur section).
 *
 * À l'arrivée, chaque section est repliée sur une vue graphique de son état ; « Voir le détail » déplie
 * la liste complète. La section demandée par `voir` arrive dépliée.
 */
export function BudgetScreen({ meta, refreshMeta, params, moi }: ScreenProps) {
  const prenom = vueMoi(moi) != null ? moi?.personne : null;
  const current = ym(new Date());
  const [mois, setMois] = useState(params.get('mois') || current);
  useUrlState('budget', { mois: mois === current ? undefined : mois });
  const charges = useApi<Overview>(`/api/recurring?mois=${mois}`);
  const revenus = useApi<Overview>(`/api/recurring?mois=${mois}&sens=credit`);
  const budgets = useApi<Budgets>(`/api/budgets?mois=${mois}`);
  const balance = useApi<MonthBalance>(`/api/budget/balance?mois=${mois}`);
  const chargesRef = useRef<ChargesHandle>(null);
  const revenusRef = useRef<ChargesHandle>(null);
  // Toute modification d'une section change aussi la balance.
  const reloadCharges = () => (charges.reload(), balance.reload());
  const reloadRevenus = () => (revenus.reload(), balance.reload());
  const reloadBudgets = () => (budgets.reload(), balance.reload());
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
  const loaded = !!charges.data && !!budgets.data && !!revenus.data;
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

  const c = charges.data?.total;
  const b = budgets.data?.total;
  const prevu = (c?.attendu ?? 0) + (b?.budget ?? 0);
  const depense = (c?.paye ?? 0) + (b?.depense ?? 0);
  const chargesRestantes = Math.max(0, (c?.attendu ?? 0) - (c?.paye ?? 0));
  const horsBudget = budgets.data?.horsBudget.reduce((s, h) => s + h.depense, 0) ?? 0;

  return (
    <main className="main">
      <header className="page-head">
        <div className="page-head-text">
          <h1 className="page-title">{prenom ? `Budget · ${prenom}` : 'Budget'}</h1>
          <p className="page-sub">
            {prenom
              ? `Vos enveloppes, comptées sur vos seules dépenses. Dans la balance, revenus et charges fixes sont votre part, selon leur répartition.`
              : 'Revenus fixes, charges fixes et enveloppes du mois. Un nouveau montant d’enveloppe vaut à partir du mois affiché.'}
          </p>
        </div>
        <div className="page-actions">
          <Button size="sm" variant="quiet" icon="prev" aria-label="Mois précédent" onClick={() => setMois(shift(mois, -1))} />
          <span className="month-label">{formatMonth(mois)}</span>
          <Button size="sm" variant="quiet" icon="next" aria-label="Mois suivant" onClick={() => setMois(shift(mois, 1))} />
          {mois !== current ? (
            <Button size="sm" onClick={() => setMois(current)}>
              Ce mois-ci
            </Button>
          ) : null}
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
                      revenusRef.current?.add();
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
                      chargesRef.current?.add();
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
                      enveloppesRef.current?.add();
                    }}
                  >
                    <Icon name="budget" />
                    <span>
                      <b>Une enveloppe</b>
                      <span className="caption">Montant à ne pas dépasser pour une catégorie</span>
                    </span>
                  </button>
                </div>
              </>
            ) : null}
          </div>
        </div>
      </header>

      {charges.error ? <Alert tone="danger" title="Charges fixes indisponibles">{charges.error}</Alert> : null}
      {budgets.error ? <Alert tone="danger" title="Enveloppes indisponibles">{budgets.error}</Alert> : null}
      {revenus.error ? <Alert tone="danger" title="Revenus fixes indisponibles">{revenus.error}</Alert> : null}

      <div className="stats">
        <Stat
          label="Prévu"
          icon="recurring"
          value={<span className="bd-amount bd-amount-lg">{formatCents(prevu)}</span>}
          hint={`${formatCents(c?.attendu ?? 0)} de charges fixes + ${formatCents(b?.budget ?? 0)} d’enveloppes`}
        />
        <Stat
          label="Dépensé"
          icon="spend"
          value={<span className="bd-amount bd-amount-lg">{formatCents(depense)}</span>}
          hint={prevu ? `${Math.round((depense / prevu) * 100)} % du prévu, dont ${formatCents(c?.paye ?? 0)} de charges` : undefined}
        />
        <Stat
          label="Reste"
          icon="wallet"
          cents={prevu - depense}
          hint={chargesRestantes ? `dont ${formatCents(chargesRestantes)} de charges pas encore passées` : prevu - depense < 0 ? 'Prévu dépassé' : undefined}
        />
        <Stat icon="dashed" label="Hors budget" value={<span className="bd-amount bd-amount-lg">{formatCents(horsBudget)}</span>} hint="Dépenses sans enveloppe ni charge fixe" />
      </div>

      {balance.data ? (
        <section id="balance" className="budget-section">
          <Panel icon="scale" title="Balance du mois" subtitle="Revenus fixes face aux dépenses prévues : charges fixes et enveloppes." flush>
            <BalanceView data={balance.data} onAddRevenu={() => revenusRef.current?.add()} />
          </Panel>
        </section>
      ) : null}

      <FoldContext.Provider value={fold}>
        <ChargesSection ref={revenusRef} sens="credit" mois={mois} data={revenus.data} reload={reloadRevenus} meta={meta} refreshMeta={refreshMeta} />
        <ChargesSection ref={chargesRef} mois={mois} data={charges.data} reload={reloadCharges} meta={meta} refreshMeta={refreshMeta} />
        <EnveloppesSection ref={enveloppesRef} mois={mois} data={budgets.data} reload={reloadBudgets} meta={meta} />
        <PersonnesPanel mois={mois} revenus={revenus.data} charges={charges.data} />
      </FoldContext.Provider>
    </main>
  );
}
