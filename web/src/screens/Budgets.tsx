import { useState } from 'react';
import { api } from '../api';
import type { ScreenProps } from '../App';
import { navigate } from '../App';
import { Meter } from '../charts';
import { Alert, Badge, Button, CategoryTag, Field, Panel, SelectField, Stat } from '../ds';
import { formatCents, formatMonth, parseCents } from '../format';
import { useApi } from '../hooks';
import { ym } from './Analyse';

interface BudgetLine {
  categoryId: number;
  nom: string;
  parent: string | null;
  couleur: string | null;
  budget: number;
  depense: number;
  reste: number;
  moyenne3: number;
  depuis: string;
}
interface Budgets {
  mois: string;
  lignes: BudgetLine[];
  total: { budget: number; depense: number; reste: number };
  horsBudget: { categoryId: number | null; nom: string; couleur: string | null; depense: number }[];
}

const shift = (m: string, n: number) => {
  const [y, mm] = m.split('-').map(Number);
  return ym(new Date(y, mm - 1 + n, 1));
};
const lastDay = (m: string) => {
  const [y, mm] = m.split('-').map(Number);
  return `${m}-${String(new Date(y, mm, 0).getDate()).padStart(2, '0')}`;
};
/** Montant proposé pour un nouveau budget : la dépense arrondie à la dizaine d'euros supérieure. */
const roundUp = (cents: number) => Math.max(1000, Math.ceil(cents / 1000) * 1000);
const euros = (cents: number) => (cents / 100).toLocaleString('fr-FR', { maximumFractionDigits: 2, useGrouping: false });

export function BudgetsScreen({ meta }: ScreenProps) {
  const current = ym(new Date());
  const [mois, setMois] = useState(current);
  const { data, error, reload } = useApi<Budgets>(`/api/budgets?mois=${mois}`);
  const [edit, setEdit] = useState<{ categoryId: string; montant: string } | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const cats = meta?.categories ?? [];
  const categoryOptions = [
    { value: '', label: 'Choisir une catégorie' },
    ...cats
      .filter((c) => c.parent_id === null)
      .flatMap((p) => [{ value: String(p.id), label: `${p.nom} (et sous-catégories)` }, ...cats.filter((c) => c.parent_id === p.id).map((c) => ({ value: String(c.id), label: `${p.nom} › ${c.nom}` }))]),
  ];

  const save = async (categoryId: number, cents: number) => {
    setFormError(null);
    try {
      await api('/api/budgets', { method: 'PUT', body: { category_id: categoryId, mois_debut: mois, montant: cents } });
      setEdit(null);
      reload();
    } catch (e) {
      setFormError((e as Error).message);
    }
  };
  const submit = () => {
    if (!edit?.categoryId) return setFormError('Choisissez une catégorie.');
    const c = parseCents(edit.montant);
    if (c === null || c < 0) return setFormError('Montant illisible.');
    save(Number(edit.categoryId), Math.abs(c));
  };

  const t = data?.total;
  const pct = t && t.budget ? Math.round((t.depense / t.budget) * 100) : 0;

  return (
    <main className="main main-narrow">
      <header className="page-head">
        <div className="page-head-text">
          <h1 className="page-title">Budgets</h1>
          <p className="page-sub">Budgets mensuels par catégorie. Un nouveau montant vaut à partir du mois affiché.</p>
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
          <Button variant="primary" icon="plus" onClick={() => setEdit({ categoryId: '', montant: '' })}>
            Ajouter un budget
          </Button>
        </div>
      </header>

      {error ? <Alert tone="danger" title="Budgets indisponibles">{error}</Alert> : null}

      <div className="stats">
        <Stat label="Budget du mois" value={<span className="bd-amount bd-amount-lg">{formatCents(t?.budget ?? 0)}</span>} />
        <Stat label="Dépensé" value={<span className="bd-amount bd-amount-lg">{formatCents(t?.depense ?? 0)}</span>} hint={t?.budget ? `${pct} % du budget` : undefined} />
        <Stat label="Reste" cents={t?.reste ?? 0} hint={t && t.reste < 0 ? 'Budget dépassé' : undefined} />
        <Stat label="Hors budget" value={<span className="bd-amount bd-amount-lg">{formatCents(data?.horsBudget.reduce((s, h) => s + h.depense, 0) ?? 0)}</span>} hint="Dépenses sans budget ce mois" />
      </div>

      {edit ? (
        <Panel title={edit.categoryId && data?.lignes.some((l) => String(l.categoryId) === edit.categoryId) ? 'Modifier le budget' : 'Nouveau budget'}>
          <div className="form-grid">
            <SelectField label="Catégorie" options={categoryOptions} value={edit.categoryId} onChange={(e) => setEdit({ ...edit, categoryId: e.target.value })} />
            <Field label="Montant mensuel" amount inputMode="decimal" placeholder="400" value={edit.montant} onChange={(e) => setEdit({ ...edit, montant: e.target.value })} hint={`À partir de ${formatMonth(mois)}`} />
          </div>
          {formError ? <p className="error-text">{formError}</p> : null}
          <div className="row row-end">
            <Button variant="quiet" onClick={() => (setEdit(null), setFormError(null))}>
              Annuler
            </Button>
            <Button variant="primary" onClick={submit}>
              Enregistrer le budget
            </Button>
          </div>
        </Panel>
      ) : null}

      <Panel title={`Suivi de ${formatMonth(mois)}`} flush>
        {data?.lignes.length ? (
          <ul className="budget-list">
            {data.lignes.map((l) => {
              const over = l.depense > l.budget;
              const ratio = l.budget ? l.depense / l.budget : 0;
              return (
                <li key={l.categoryId} className="budget-row">
                  <div className="budget-head">
                    <button
                      type="button"
                      className="link-btn"
                      onClick={() => navigate('transactions', { categories: String(l.categoryId), from: `${mois}-01`, to: lastDay(mois) })}
                    >
                      <CategoryTag name={l.nom} parent={l.parent} color={l.couleur} />
                    </button>
                    <span className="budget-amounts">
                      <strong className="amount">{formatCents(l.depense)}</strong>
                      <span className="muted"> sur {formatCents(l.budget)}</span>
                    </span>
                  </div>
                  <Meter value={l.depense} max={l.budget} tone={over ? 'warning' : 'brand'} />
                  <div className="budget-foot">
                    <span>
                      {over ? (
                        <Badge tone="warning">Dépassé de {formatCents(-l.reste)}</Badge>
                      ) : (
                        <span className="muted">
                          Reste {formatCents(l.reste)} · {Math.round(ratio * 100)} %
                        </span>
                      )}
                    </span>
                    <span className="caption">
                      Moyenne des 3 mois précédents : {formatCents(l.moyenne3)} · depuis {formatMonth(l.depuis)}
                    </span>
                    <span className="row">
                      <Button size="sm" variant="quiet" onClick={() => setEdit({ categoryId: String(l.categoryId), montant: euros(l.budget) })}>
                        Modifier
                      </Button>
                      <Button size="sm" variant="quiet" onClick={() => save(l.categoryId, 0)} aria-label={`Arrêter le budget ${l.nom}`}>
                        Arrêter
                      </Button>
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="empty">
            <p>Aucun budget pour {formatMonth(mois)}.</p>
            <Button variant="primary" icon="plus" onClick={() => setEdit({ categoryId: '', montant: '' })}>
              Ajouter un budget
            </Button>
          </div>
        )}
      </Panel>

      {data?.horsBudget.length ? (
        <Panel title="Dépenses hors budget" subtitle="Catégories dépensées ce mois sans budget." flush>
          <div className="bd-table-wrap">
            <table className="bd-table simple-table">
              <tbody>
                {data.horsBudget.map((h) => (
                  <tr key={String(h.categoryId)}>
                    <td>
                      <CategoryTag name={h.categoryId == null ? null : h.nom} color={h.couleur} />
                    </td>
                    <td className="bd-num">{formatCents(h.depense)}</td>
                    <td className="bd-num">
                      {h.categoryId != null ? (
                        <Button size="sm" onClick={() => setEdit({ categoryId: String(h.categoryId), montant: euros(roundUp(h.depense)) })}>
                          Poser un budget
                        </Button>
                      ) : (
                        <Button size="sm" variant="quiet" onClick={() => navigate('categorisation')}>
                          Catégoriser
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      ) : null}
    </main>
  );
}
