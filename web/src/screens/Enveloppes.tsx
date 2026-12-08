import { forwardRef, useImperativeHandle, useState } from 'react';
import { api } from '../api';
import type { ScreenProps } from '../App';
import { navigate } from '../App';
import { Meter } from '../charts';
import { CategoryField } from '../CategoryPicker';
import { Badge, Button, CategoryTag, Field, Panel } from '../ds';
import { formatCents, formatMonth, parseCents } from '../format';
import { FoldPanel, Gauge, paceOf, RankBars } from './BudgetFold';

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
export interface Budgets {
  mois: string;
  lignes: BudgetLine[];
  total: { budget: number; depense: number; reste: number };
  horsBudget: { categoryId: number | null; nom: string; couleur: string | null; depense: number }[];
}

const lastDay = (m: string) => {
  const [y, mm] = m.split('-').map(Number);
  return `${m}-${String(new Date(y, mm, 0).getDate()).padStart(2, '0')}`;
};
/** Montant proposé pour un nouveau budget : la dépense arrondie à la dizaine d'euros supérieure. */
const roundUp = (cents: number) => Math.max(1000, Math.ceil(cents / 1000) * 1000);
const euros = (cents: number) => (cents / 100).toLocaleString('fr-FR', { maximumFractionDigits: 2, useGrouping: false });

export interface EnveloppesHandle {
  /** Ouvre le formulaire d'une nouvelle enveloppe. */
  add: () => void;
}

/**
 * Enveloppes du mois dans l'écran Budget : budgets mensuels par catégorie, hors opérations des charges fixes,
 * puis les dépenses hors budget. Les données viennent de l'écran.
 */
export const EnveloppesSection = forwardRef<EnveloppesHandle, { mois: string; data: Budgets | null; reload: () => void; meta: ScreenProps['meta'] }>(
  function EnveloppesSection({ mois, data, reload, meta }, ref) {
    const [edit, setEdit] = useState<{ categoryId: string; montant: string } | null>(null);
    const [formError, setFormError] = useState<string | null>(null);

    useImperativeHandle(ref, () => ({
      add: () => {
        setFormError(null);
        setEdit({ categoryId: '', montant: '' });
        requestAnimationFrame(() => document.getElementById('enveloppes')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
      },
    }));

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
    const pace = paceOf(mois);
    const hors = data?.horsBudget ?? [];
    const horsTop = hors.slice(0, 5);
    const horsReste = hors.slice(5);
    // Sans catégorie : pas de filtre possible côté opérations, on propose de catégoriser.
    const voirOps = (categoryId: number | null) =>
      categoryId == null ? navigate('categories', { voir: 'revue' }) : navigate('transactions', { categories: String(categoryId), from: `${mois}-01`, to: lastDay(mois) });

    return (
      <section id="enveloppes" className="budget-section">
        {edit ? (
          <Panel title={edit.categoryId && data?.lignes.some((l) => String(l.categoryId) === edit.categoryId) ? 'Modifier l’enveloppe' : 'Nouvelle enveloppe'}>
            <div className="form-grid">
              <CategoryField
                label="Catégorie"
                meta={meta}
                emptyLabel={null}
                placeholder="Choisir une catégorie"
                parentHint="et sous-catégories"
                value={edit.categoryId}
                onChange={(v) => setEdit({ ...edit, categoryId: v })}
                hint={meta?.categories.find((c) => String(c.id) === edit.categoryId)?.parent_id === null ? 'Couvre aussi ses sous-catégories.' : undefined}
              />
              <Field label="Montant mensuel" amount inputMode="decimal" placeholder="400" value={edit.montant} onChange={(e) => setEdit({ ...edit, montant: e.target.value })} hint={`À partir de ${formatMonth(mois)}`} />
            </div>
            {formError ? <p className="error-text">{formError}</p> : null}
            <div className="row row-end">
              <Button variant="quiet" onClick={() => (setEdit(null), setFormError(null))}>
                Annuler
              </Button>
              <Button variant="primary" onClick={submit}>
                Enregistrer l’enveloppe
              </Button>
            </div>
          </Panel>
        ) : null}

        <FoldPanel
          id="enveloppes"
          title="Enveloppes"
          icon="inbox"
          foldable={!!data?.lignes.length}
          detailLabel="Gérer les enveloppes"
          summary={
            <div className="fold-body">
              <ul className="env-grid">
                {data?.lignes.map((l) => {
                  const over = l.depense > l.budget;
                  return (
                    <li key={l.categoryId} className="env-row">
                      <button type="button" className="link-btn env-name" onClick={() => voirOps(l.categoryId)}>
                        <CategoryTag name={l.nom} parent={l.parent} color={l.couleur} />
                      </button>
                      <Gauge value={l.depense} max={l.budget} pace={pace} label={l.nom} />
                      <span className="env-amount">
                        <b className="bd-amount">{formatCents(l.depense)}</b>
                        <span className="muted"> / {formatCents(l.budget)}</span>
                      </span>
                      <span className="env-state">
                        {over ? <Badge tone="warning">+{formatCents(-l.reste)}</Badge> : <span className="caption">reste {formatCents(l.reste)}</span>}
                      </span>
                    </li>
                  );
                })}
              </ul>
              {pace != null ? (
                <p className="caption dash-legend">
                  <span className="dash-legend-pace" aria-hidden="true" />
                  Rythme du mois : {pace} % du mois écoulé
                </p>
              ) : null}
            </div>
          }
          subtitle={
            data?.lignes.length && t
              ? `${formatCents(t.depense)} dépensés sur ${formatCents(t.budget)} · opérations des charges fixes non comptées`
              : 'Ce que vous vous autorisez à dépenser par catégorie, en plus des charges fixes.'
          }
        >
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
                        onClick={() => voirOps(l.categoryId)}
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
                        <Button data-ecriture size="sm" variant="quiet" onClick={() => setEdit({ categoryId: String(l.categoryId), montant: euros(l.budget) })}>
                          Modifier
                        </Button>
                        <Button data-ecriture size="sm" variant="quiet" onClick={() => save(l.categoryId, 0)} aria-label={`Arrêter l’enveloppe ${l.nom}`}>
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
              <p>Aucune enveloppe pour {formatMonth(mois)}.</p>
              <Button data-ecriture variant="primary" icon="plus" onClick={() => setEdit({ categoryId: '', montant: '' })}>
                Ajouter une enveloppe
              </Button>
            </div>
          )}
        </FoldPanel>

        {data?.horsBudget.length ? (
          <FoldPanel
            id="hors-budget"
            title="Dépenses hors budget"
            icon="dashed"
            subtitle={`${formatCents(hors.reduce((s, h) => s + h.depense, 0))} dans ${hors.length} catégorie${hors.length > 1 ? 's' : ''} sans enveloppe ni charge fixe.`}
            detailLabel="Voir la liste"
            summary={
              <div className="fold-body">
                <RankBars
                  rows={horsTop.map((h) => ({ key: String(h.categoryId), label: <CategoryTag name={h.categoryId == null ? null : h.nom} color={h.couleur} />, value: h.depense, onClick: () => voirOps(h.categoryId) }))}
                  rest={
                    horsReste.length
                      ? `et ${horsReste.length} autre${horsReste.length > 1 ? 's' : ''} catégorie${horsReste.length > 1 ? 's' : ''} · ${formatCents(horsReste.reduce((s, h) => s + h.depense, 0))}`
                      : undefined
                  }
                />
              </div>
            }
          >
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
                          <Button data-ecriture size="sm" onClick={() => setEdit({ categoryId: String(h.categoryId), montant: euros(roundUp(h.depense)) })}>
                            Poser une enveloppe
                          </Button>
                        ) : (
                          <Button data-ecriture size="sm" variant="quiet" onClick={() => navigate('categories', { voir: 'revue' })}>
                            Catégoriser
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </FoldPanel>
        ) : null}
      </section>
    );
  },
);
