import { CategoryIcon, ICON_GROUPS, ICON_LABELS, ICON_SET, IconBadge, IconGrid, guessIcon, suggestCategoryIcon, type IconKey } from '../icons';
import { useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import type { ScreenProps } from '../App';
import { navigate } from '../App';
import { categoryLabel, LABEL_OPS } from '../categories';
import { CategoryField, CategoryPicker } from '../CategoryPicker';
import { Alert, Amount, Badge, Button, CategoryTag, Field, Panel, SelectField, Stat } from '../ds';
import { formatCents, formatDate, parseCents } from '../format';
import { useApi } from '../hooks';
import { Modal, OptionalLinks } from '../Modal';
import { FoldContext, FoldPanel, type FoldState } from './BudgetFold';
import { SimpleTable, useSave } from './Tables';
import { CorrespondancesSummary, CorrespondancesTable, type Correspondances } from './Correspondances';

type Op = 'contient' | 'commence' | 'egal';
interface Rule {
  id: number;
  nom: string | null;
  priorite: number;
  actif: boolean;
  origine: 'manual' | 'correction';
  conditions: { libelle?: { op: Op; valeur: string }; sens?: 'debit' | 'credit'; montantMin?: number; montantMax?: number; accountId?: number };
  actions: { categoryId: number };
  transactions: number;
}
interface LabelGroup {
  libelle_brut: string;
  nb: number;
  total: number;
  motif: string;
  derniere: string;
  category_id?: number | null;
  categorie_nom?: string | null;
  categorie_parent_nom?: string | null;
  categorie_couleur?: string | null;
}
interface Overview {
  compteurs: Record<string, number>;
  sansCategorie: LabelGroup[];
}

const ORIGINES: Record<Rule['origine'], string> = { manual: 'Créée ici', correction: 'Correction' };

interface Category { id: number; parent_id: number | null; nom: string; couleur: string | null; icone?: string | null }
const COLORS = Array.from({ length: 16 }, (_, i) => ({ value: `var(--chart-${i + 1})`, label: `Couleur ${i + 1}` }));

/**
 * Écran Catégories : suggestions à vérifier, puis les listes longues (libellés sans catégorie,
 * règles de catégorisation, catégories de base) repliées par défaut.
 */
export function Categories({ meta, refreshMeta, params, moi }: ScreenProps) {
  const voir = params.get('voir');
  useEffect(() => {
    if (voir) document.getElementById(voir)?.scrollIntoView({ block: 'start' });
  }, [voir]);
  const overview = useApi<Overview>('/api/categorisation');
  const rules = useApi<Rule[]>('/api/rules');
  const categories = useApi<Category[]>('/api/categories');
  const correspondances = useApi<Correspondances>('/api/correspondances');
  const [editing, setEditing] = useState<Partial<Rule> | null>(null);
  const [editCategory, setEditCategory] = useState<Partial<Category> | null>(null);
  const [opened, setOpened] = useState<Set<string>>(() => new Set(voir === 'regles' || voir === 'categories' || voir === 'sans-categorie' || voir === 'correspondances' ? [voir] : []));
  const fold = useMemo<FoldState>(
    () => ({
      isOpen: (id) => opened.has(id),
      toggle: (id, open) =>
        setOpened((cur) => {
          const next = new Set(cur);
          if (open ?? !next.has(id)) next.add(id);
          else next.delete(id);
          return next;
        }),
    }),
    [opened],
  );

  const refresh = () => {
    overview.reload();
    rules.reload();
    categories.reload();
    correspondances.reload();
    refreshMeta();
  };
  const cats = categories.data ?? [];
  const parents = cats.filter((x) => x.parent_id === null);


  const c = overview.data?.compteurs ?? {};
  const total = Object.values(c).reduce((s, n) => s + n, 0);

  return (
    <main className="main">
      <header className="page-head">
        <div className="page-head-text">
          <a className="page-crumb" href="#/configuration">Configuration ›</a>
          <h1 className="page-title">Catégories</h1>
          <p className="page-sub">Règles d'abord, puis catégorie reprise à l'import. Une correction devient une règle.</p>
        </div>
        <div className="page-actions">
          <Button icon="plus" onClick={() => setEditing({ priorite: 0, actif: true, conditions: { libelle: { op: 'contient', valeur: '' } }, actions: { categoryId: 0 } })}>
            Nouvelle règle
          </Button>
        </div>
      </header>

      <FoldContext.Provider value={fold}>

      <div className="stats">
        <Stat label="Par règle" value={<span className="amount-lg">{c.rule ?? 0}</span>} hint={pct(c.rule, total)} />
        <Stat label="Reprise de l’import" value={<span className="amount-lg">{c.import ?? 0}</span>} hint={pct(c.import, total)} />
        <Stat label="Choisies à la main" value={<span className="amount-lg">{c.manual ?? 0}</span>} hint={pct(c.manual, total)} />
        <Stat label="Sans catégorie" value={<span className="amount-lg">{c.aucune ?? 0}</span>} hint={pct(c.aucune, total)} />
      </div>

      {editing ? (
        <RuleEditor
          rule={editing}
          meta={meta}
          onCancel={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            refresh();
          }}
        />
      ) : null}


      <FoldPanel
        id="sans-categorie"
        icon="dashed"
        title="Libellés sans catégorie"
        subtitle="Les plus fréquents d'abord. Choisir une catégorie crée une règle."
        detailLabel="Voir les libellés"
        foldable={!!overview.data?.sansCategorie.length}
        summary={<SansCategorieSummary groups={overview.data?.sansCategorie ?? []} />}
      >
        {overview.data?.sansCategorie.length ? (
          <div className="scroll-panel">
            <LabelTable groups={overview.data.sansCategorie} meta={meta} action="Créer la règle" onDone={refresh} />
          </div>
        ) : (
          <div className="empty">
            <p>Toutes les transactions ont une catégorie.</p>
          </div>
        )}
      </FoldPanel>

      <FoldPanel
        id="correspondances"
        icon="layers"
        title="Correspondances d'import"
        subtitle="La catégorie donnée par chaque banque et celle qu'elle devient ici. Une correction vaut aussi pour les opérations déjà importées."
        detailLabel="Voir les correspondances"
        foldable={!!correspondances.data?.sources.length}
        summary={<CorrespondancesSummary data={correspondances.data} />}
      >
        <CorrespondancesTable data={correspondances.data} meta={meta} gestion={!!moi?.gestion} onChanged={refresh} />
      </FoldPanel>

      <FoldPanel
        id="regles"
        title="Règles de catégorisation"
        icon="filter"
        subtitle="Appliquées dans l'ordre de priorité, la plus haute d'abord ; à priorité égale, la plus ancienne."
        detailLabel="Voir les règles"
        foldable={!!rules.data?.length}
        summary={<RulesSummary rules={rules.data ?? []} />}
      >
        {rules.data?.length ? (
          <div className="bd-table-wrap">
            <table className="bd-table simple-table">
              <thead>
                <tr>
                  <th>Condition</th>
                  <th>Catégorie</th>
                  <th className="bd-num">Priorité</th>
                  <th className="bd-num">Transactions</th>
                  <th>Origine</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rules.data.map((r) => {
                  const cat = categoryLabel(meta, r.actions.categoryId);
                  return (
                    <tr key={r.id} className={r.actif ? undefined : 'row-off'}>
                      <td>
                        <RuleSummary rule={r} meta={meta} />
                      </td>
                      <td>
                        <CategoryTag name={cat.name} parent={cat.parent} color={cat.color} />
                      </td>
                      <td className="bd-num">{r.priorite}</td>
                      <td className="bd-num">
                        {r.transactions ? (
                          <button type="button" className="link-btn" onClick={() => navigate('transactions', { categories: String(r.actions.categoryId) })}>
                            {r.transactions}
                          </button>
                        ) : (
                          0
                        )}
                      </td>
                      <td>
                        {r.actif ? <Badge>{ORIGINES[r.origine]}</Badge> : <Badge tone="warning">Désactivée</Badge>}
                      </td>
                      <td className="bd-num">
                        <span className="row row-end">
                          <Button size="sm" variant="quiet" onClick={() => setEditing(r)}>
                            Modifier
                          </Button>
                          <Button
                            size="sm"
                            variant="quiet"
                            onClick={async () => {
                              await api(`/api/rules/${r.id}`, { method: 'DELETE' });
                              refresh();
                            }}
                          >
                            Supprimer
                          </Button>
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="empty">
            <p>Aucune règle. Corrigez la catégorie d'une transaction ou classez un libellé ci-dessus pour en créer une.</p>
          </div>
        )}
      </FoldPanel>

      <FoldPanel
        id="categories"
        title="Catégories"
        icon="tags"
        subtitle="Deux niveaux. Une base neuve démarre avec des catégories par défaut ; elles sont à vous : renommez, fusionnez, supprimez."
        actions={<Button size="sm" icon="plus" onClick={() => setEditCategory({ parent_id: null })}>Ajouter une catégorie</Button>}
        detailLabel="Voir les catégories"
        foldable={cats.length > 0}
        summary={
          <p className="fold-line">
            {parents.length} catégorie{parents.length > 1 ? 's' : ''} principale{parents.length > 1 ? 's' : ''} et {cats.length - parents.length} sous-catégorie{cats.length - parents.length > 1 ? 's' : ''}
            {parents.length ? ' : ' + parents.slice(0, 6).map((p) => p.nom).join(', ') + (parents.length > 6 ? '…' : '') : ''}
          </p>
        }
      >
        <SimpleTable
          head={['Catégorie', '']}
          empty="Aucune catégorie. Ajoutez-en, ou associez les catégories de vos banques ci-dessus."
          rows={parents
            .flatMap((p) => [p, ...cats.filter((x) => x.parent_id === p.id)])
            .map((x) => {
              const parent = cats.find((p) => p.id === x.parent_id);
              return [
                <span style={{ paddingLeft: parent ? 36 : 0, display: 'inline-flex', alignItems: 'center', gap: 10 }}>
                  <CategoryIcon size={parent ? 'sm' : 'md'} id={x.id} name={x.nom} parent={parent?.nom} color={x.couleur ?? parent?.couleur} />
                  <span style={{ fontWeight: parent ? 400 : 600 }}>{x.nom}</span>
                </span>,
                <Button size="sm" variant="quiet" onClick={() => setEditCategory(x)}>Modifier</Button>,
              ];
            })}
        />
      </FoldPanel>
      {editCategory ? (
        <CategoryDialog
          category={editCategory}
          parents={parents.filter((p) => p.id !== editCategory.id)}
          meta={meta}
          gestion={!!moi?.gestion}
          onClose={() => setEditCategory(null)}
          onSaved={() => (setEditCategory(null), refresh())}
        />
      ) : null}
      </FoldContext.Provider>
    </main>
  );
}

/** Vue repliée des règles : combien, et d'où elles viennent. */
function RulesSummary({ rules }: { rules: Rule[] }) {
  const actives = rules.filter((r) => r.actif).length;
  const by = (o: Rule['origine']) => rules.filter((r) => r.origine === o).length;
  const parts = (['manual', 'correction'] as const).filter((o) => by(o)).map((o) => `${by(o)} ${ORIGINES[o].toLowerCase()}`);
  return (
    <p className="fold-line">
      {rules.length} règle{rules.length > 1 ? 's' : ''}
      {actives < rules.length ? `, dont ${rules.length - actives} désactivée${rules.length - actives > 1 ? 's' : ''}` : ''}
      {parts.length ? ` · ${parts.join(' · ')}` : ''}
    </p>
  );
}

/** Choix de l'icône et de la couleur d'une catégorie, avec aperçu. `icone` null : icône proposée d'après le nom. */
function IconColorPicker({ nom, parent, icone, couleur, parentCouleur, onIcon, onColor }: {
  nom: string; parent: Category | undefined; icone: string | null; couleur: string | null; parentCouleur: string | null;
  onIcon: (v: IconKey | null) => void; onColor: (v: string | null) => void;
}) {
  const [q, setQ] = useState('');
  const auto = suggestCategoryIcon(nom, parent?.id);
  const chosen = icone && icone in ICON_SET ? (icone as IconKey) : null;
  const shown = chosen ?? auto;
  const color = couleur || parentCouleur || 'var(--chart-8)';
  const needle = q.trim().toLowerCase();
  const groups = ICON_GROUPS.map((g) => ({
    ...g,
    icons: needle ? g.icons.filter((k) => g.label.toLowerCase().includes(needle) || (ICON_LABELS[k] ?? k).toLowerCase().includes(needle)) : g.icons,
  })).filter((g) => g.icons.length);
  return (
    <div className="icp">
      <div className="icp-preview">
        <IconBadge icon={shown} color={color} size="lg" />
        <div>
          <div className="icp-name">{nom || 'Nouvelle catégorie'}</div>
          <div className="caption">{chosen ? 'Icône choisie' : parent && !guessIcon(nom) ? 'Icône de la catégorie parente' : 'Icône proposée d’après le nom'}</div>
        </div>
        {chosen ? <Button size="sm" variant="quiet" onClick={() => onIcon(null)}>Revenir à l’icône proposée</Button> : null}
      </div>
      <div>
        <div className="icp-label">Couleur</div>
        <div className="icp-colors" role="radiogroup" aria-label="Couleur">
          <button type="button" role="radio" className="icp-color icp-color-auto" aria-checked={!couleur} onClick={() => onColor(null)} title={parent ? 'Celle de la catégorie parente' : 'Gris'}>
            {parent ? 'Parente' : 'Gris'}
          </button>
          {COLORS.map((o) => (
            <button key={o.value} type="button" role="radio" className="icp-color" aria-checked={couleur === o.value} aria-label={o.label} title={o.label} style={{ background: o.value }} onClick={() => onColor(o.value)} />
          ))}
        </div>
      </div>
      <div>
        <div className="icp-label-row">
          <span className="icp-label">Icône</span>
          <input className="bd-input icp-search" placeholder="Filtrer : courses, sport…" aria-label="Filtrer les icônes" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        {groups.length ? <IconGrid value={shown} color={color} groups={groups} onChange={(k) => onIcon(k === auto && !chosen ? null : k)} /> : <p className="caption">Aucune icône ne correspond.</p>}
      </div>
    </div>
  );
}

function CategoryDialog({ category, parents, meta, gestion, onClose, onSaved }: {
  category: Partial<Category>; parents: Category[]; meta: ScreenProps['meta']; gestion: boolean; onClose: () => void; onSaved: () => void;
}) {
  const [c, setC] = useState(category);
  const { error, run } = useSave(onSaved);
  const [retrait, setRetrait] = useState(false);
  const isNew = !c.id;
  if (retrait && category.id) return <RetraitCategorie category={category as Category} meta={meta} gestion={gestion} onCancel={() => setRetrait(false)} onClose={onClose} onDone={onSaved} />;
  const save = () =>
    run(() => {
      const body = { nom: c.nom, parent_id: c.parent_id || null, couleur: c.couleur || null, icone: c.icone || null };
      return isNew ? api('/api/categories', { body }) : api(`/api/categories/${c.id}`, { method: 'PATCH', body });
    });
  return (
    <Modal title={isNew ? 'Ajouter une catégorie' : `Modifier ${c.nom}`} onClose={onClose}>
      <form className="stack" onSubmit={(e) => (e.preventDefault(), save())}>
        <div className="form-grid">
          <Field label="Nom" value={c.nom ?? ''} onChange={(e) => setC({ ...c, nom: e.target.value })} />
          <SelectField label="Catégorie parente" value={c.parent_id ?? ''} onChange={(e) => setC({ ...c, parent_id: e.target.value ? Number(e.target.value) : null })} options={[{ value: '', label: 'Aucune (niveau 1)' }, ...parents.map((p) => ({ value: p.id, label: p.nom }))]} />
        </div>
        <IconColorPicker
          nom={c.nom ?? ''}
          parent={parents.find((p) => p.id === c.parent_id)}
          icone={c.icone ?? null}
          couleur={c.couleur ?? null}
          parentCouleur={parents.find((p) => p.id === c.parent_id)?.couleur ?? null}
          onIcon={(v) => setC({ ...c, icone: v })}
          onColor={(v) => setC({ ...c, couleur: v })}
        />
        {error ? <Alert tone="danger" title="Catégorie non enregistrée">{error}</Alert> : null}
        <div className="row row-end">
          {isNew ? null : (
            <Button variant="quiet" icon="trash" onClick={() => setRetrait(true)} className="row-start-btn">Supprimer ou fusionner…</Button>
          )}
          <Button variant="quiet" onClick={onClose}>Annuler</Button>
          <Button variant="primary" type="submit" disabled={!c.nom?.trim()}>{isNew ? 'Ajouter la catégorie' : 'Enregistrer la catégorie'}</Button>
        </div>
      </form>
    </Modal>
  );
}

interface Usage { operations: number; parts: number; regles: number; charges: number; enveloppes: number; comptes: number; sousCategories: number }
const nb = (n: number, un: string, plusieurs: string) => `${n} ${n > 1 ? plusieurs : un}`;

/**
 * Supprimer une catégorie, ou la fusionner dans une autre : ce qu'elle porte (opérations, règles,
 * enveloppes, charges fixes) passe sur la cible ou repart en catégorie automatique.
 */
function RetraitCategorie({ category, meta, gestion, onCancel, onClose, onDone }: {
  category: Category; meta: ScreenProps['meta']; gestion: boolean; onCancel: () => void; onClose: () => void; onDone: () => void;
}) {
  const usage = useApi<Usage>(`/api/categories/${category.id}/usage`);
  const u = usage.data;
  const [mode, setMode] = useState<'fusion' | 'suppression'>('fusion');
  const [cible, setCible] = useState('');
  const { error, run } = useSave(onDone);
  const cibleLabel = cible ? categoryLabel(meta, Number(cible)) : null;
  const invalide = cible !== '' && (Number(cible) === category.id || meta?.categories.find((x) => x.id === Number(cible))?.parent_id === category.id);
  const porte = u
    ? [
        u.operations ? nb(u.operations, 'opération', 'opérations') : null,
        u.parts ? nb(u.parts, 'part d’opération découpée', 'parts d’opérations découpées') : null,
        u.regles ? nb(u.regles, 'règle', 'règles') : null,
        u.enveloppes ? nb(u.enveloppes, 'enveloppe', 'enveloppes') : null,
        u.charges ? nb(u.charges, 'charge ou revenu fixe', 'charges ou revenus fixes') : null,
        u.comptes ? nb(u.comptes, 'compte de passage', 'comptes de passage') : null,
        u.sousCategories ? nb(u.sousCategories, 'sous-catégorie', 'sous-catégories') : null,
      ].filter(Boolean)
    : [];
  const go = () =>
    run(() => api(`/api/categories/${category.id}${mode === 'fusion' ? `?vers=${cible}` : ''}`, { method: 'DELETE' }));
  const bloque = !u || !gestion || (mode === 'fusion' ? !cible || invalide : u.sousCategories > 0);
  return (
    <Modal title={`Supprimer ou fusionner ${category.nom}`} onClose={onClose}>
      <div className="stack">
        {usage.error && gestion ? <Alert tone="danger" title="Impossible de préparer l’opération">{usage.error}</Alert> : null}
        {u ? (
          <p className="muted">
            {porte.length ? <>Elle porte {porte.join(', ')}.</> : 'Rien ne l’utilise.'}
          </p>
        ) : null}
        <div className="vis-pick" role="radiogroup" aria-label="Que faire de cette catégorie">
          {[
            { m: 'fusion' as const, label: 'La fusionner dans une autre', hint: 'Opérations, règles, enveloppes et charges fixes passent sur la catégorie choisie. Deux enveloppes du même mois s’additionnent.' },
            {
              m: 'suppression' as const,
              label: 'La supprimer',
              hint: u?.sousCategories
                ? 'Impossible tant qu’elle a des sous-catégories : fusionnez-la, ou supprimez-les d’abord.'
                : 'Ses opérations reprennent leur catégorie automatique (règle, import) ou restent sans catégorie. Les règles et enveloppes qui la citent sont supprimées.',
            },
          ].map((o) => (
            <label key={o.m} className={'vis-opt' + (mode === o.m ? ' is-on' : '')}>
              <input type="radio" name="retrait" checked={mode === o.m} onChange={() => setMode(o.m)} />
              <span>
                <b>{o.label}</b>
                <span className="caption">{o.hint}</span>
              </span>
            </label>
          ))}
        </div>
        {mode === 'fusion' ? (
          <CategoryField
            label="Fusionner dans"
            meta={meta}
            emptyLabel={null}
            placeholder="Choisir la catégorie qui reste…"
            value={cible}
            onChange={setCible}
            hint={
              invalide
                ? 'Choisissez une catégorie en dehors de celle-ci et de ses sous-catégories.'
                : u?.sousCategories && cibleLabel
                  ? cibleLabel.parent
                    ? 'Ses sous-catégories seront fusionnées elles aussi dans cette catégorie.'
                    : 'Ses sous-catégories passeront sous cette catégorie (réunies avec celles du même nom).'
                  : undefined
            }
          />
        ) : null}
        {gestion ? null : (
          <Alert tone="warning" title="Réservé aux membres qui gèrent le foyer">La catégorie sert aux opérations de tout le foyer.</Alert>
        )}
        {error ? <Alert tone="danger" title="Catégorie non modifiée">{error}</Alert> : null}
        <div className="row row-end">
          <Button variant="quiet" onClick={onCancel}>Retour</Button>
          <Button variant="danger" icon={mode === 'fusion' ? 'merge' : 'trash'} disabled={bloque} onClick={go}>
            {mode === 'fusion' ? (cibleLabel && !invalide ? `Fusionner dans ${cibleLabel.name}` : 'Fusionner') : 'Supprimer la catégorie'}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

const pct = (n: number | undefined, total: number) => (total ? `${Math.round(((n ?? 0) / total) * 100)} % des transactions` : undefined);

function RuleSummary({ rule, meta }: { rule: Pick<Rule, 'conditions' | 'nom'>; meta: ScreenProps['meta'] }) {
  const c = rule.conditions;
  const parts: string[] = [];
  if (c.sens) parts.push(c.sens === 'debit' ? 'débit' : 'crédit');
  if (c.montantMin != null || c.montantMax != null)
    parts.push(
      c.montantMin != null && c.montantMax != null
        ? `de ${formatCents(c.montantMin)} à ${formatCents(c.montantMax)}`
        : c.montantMin != null
          ? `≥ ${formatCents(c.montantMin)}`
          : `≤ ${formatCents(c.montantMax!)}`,
    );
  if (c.accountId != null) parts.push(meta?.accounts.find((a) => a.id === c.accountId)?.nom ?? 'compte inconnu');
  return (
    <span className="stack" style={{ gap: 2 }}>
      {rule.nom ? <strong>{rule.nom}</strong> : null}
      {c.libelle ? (
        <span>
          <span className="muted">Libellé {LABEL_OPS.find((o) => o.value === c.libelle!.op)?.label} </span>
          <span className="raw raw-ink">{c.libelle.valeur}</span>
        </span>
      ) : null}
      {parts.length ? <span className="caption">{parts.join(' · ')}</span> : null}
    </span>
  );
}

/** Libellés groupés : choisir une catégorie et un motif, puis créer la règle. */
function LabelTable({ groups, meta, action, onDone }: { groups: LabelGroup[]; meta: ScreenProps['meta']; action: string; onDone: () => void }) {
  return (
    <div className="bd-table-wrap">
      <table className="bd-table simple-table label-table">
        <thead>
          <tr>
            <th>Libellé brut</th>
            <th className="bd-num">Opérations</th>
            <th>Motif de la règle</th>
            <th>Catégorie</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {groups.map((g) => (
            <LabelRow key={`${g.libelle_brut}-${g.category_id ?? ''}`} g={g} meta={meta} action={action} onDone={onDone} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function LabelRow({ g, meta, action, onDone }: { g: LabelGroup; meta: ScreenProps['meta']; action: string; onDone: () => void }) {
  const [category, setCategory] = useState(g.category_id ? String(g.category_id) : '');
  const [motif, setMotif] = useState(g.motif);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setError(null);
    try {
      await api('/api/rules', { body: { conditions: { libelle: { op: 'contient', valeur: motif } }, actions: { categoryId: Number(category) } } });
      onDone();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <tr>
      <td>
        <span className="stack" style={{ gap: 2 }}>
          <span className="raw">{g.libelle_brut}</span>
          <span className="caption">Dernière le {formatDate(g.derniere)}</span>
        </span>
      </td>
      <td className="bd-num">
        <span className="stack" style={{ gap: 2, alignItems: 'flex-end' }}>
          <span>{g.nb}</span>
          <Amount cents={g.total} />
        </span>
      </td>
      <td>
        <input className="bd-input raw-input" aria-label="Motif de la règle" value={motif} onChange={(e) => setMotif(e.target.value)} />
        {error ? <span className="error-text caption">{error}</span> : null}
      </td>
      <td>
        <CategoryPicker meta={meta} aria-label="Catégorie" emptyLabel={null} placeholder="Choisir…" value={category} onChange={setCategory} />
      </td>
      <td className="bd-num">
        <Button size="sm" variant="secondary" disabled={!category || !motif.trim()} onClick={save}>
          {action}
        </Button>
      </td>
    </tr>
  );
}

type RuleOption = 'sens' | 'montant' | 'compte' | 'priorite' | 'nom';
const RULE_OPTIONS: { key: RuleOption; label: string }[] = [
  { key: 'sens', label: 'Sens' },
  { key: 'montant', label: 'Montant' },
  { key: 'compte', label: 'Compte' },
  { key: 'priorite', label: 'Priorité' },
  { key: 'nom', label: 'Nom' },
];

/** Formulaire d'une règle (fenêtre modale), avec le nombre de transactions concernées avant d'enregistrer. */
function RuleEditor({ rule, meta, onCancel, onSaved }: { rule: Partial<Rule>; meta: ScreenProps['meta']; onCancel: () => void; onSaved: () => void }) {
  const c = rule.conditions ?? {};
  const [nom, setNom] = useState(rule.nom ?? '');
  const [op, setOp] = useState<Op>(c.libelle?.op ?? 'contient');
  const [valeur, setValeur] = useState(c.libelle?.valeur ?? '');
  const [sens, setSens] = useState(c.sens ?? '');
  const [min, setMin] = useState(c.montantMin != null ? String(c.montantMin / 100) : '');
  const [max, setMax] = useState(c.montantMax != null ? String(c.montantMax / 100) : '');
  const [accountId, setAccountId] = useState(c.accountId != null ? String(c.accountId) : '');
  const [category, setCategory] = useState(rule.actions?.categoryId ? String(rule.actions.categoryId) : '');
  const [priorite, setPriorite] = useState(String(rule.priorite ?? 0));
  const [actif, setActif] = useState(rule.actif ?? true);
  const [preview, setPreview] = useState<{ total: number; manuelles: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Critères facultatifs : repliés derrière un lien « + … » tant qu'ils sont vides.
  const [opened, setOpened] = useState<Set<RuleOption>>(() => {
    const v: Record<RuleOption, boolean> = {
      sens: !!c.sens, montant: c.montantMin != null || c.montantMax != null, compte: c.accountId != null, priorite: !!rule.priorite, nom: !!rule.nom,
    };
    return new Set((Object.keys(v) as RuleOption[]).filter((k) => v[k]));
  });
  const shown = (k: RuleOption) => opened.has(k);

  const conditions = () => {
    const out: Rule['conditions'] = {};
    if (valeur.trim()) out.libelle = { op, valeur: valeur.trim() };
    if (sens) out.sens = sens as 'debit' | 'credit';
    const a = min ? parseCents(min) : null;
    const b = max ? parseCents(max) : null;
    if (a != null) out.montantMin = Math.abs(a);
    if (b != null) out.montantMax = Math.abs(b);
    if (accountId) out.accountId = Number(accountId);
    return out;
  };

  useEffect(() => {
    const t = setTimeout(async () => {
      const cond = conditions();
      if (!cond.libelle && cond.accountId == null) return setPreview(null);
      setPreview(await api('/api/rules/preview', { body: { conditions: cond } }));
    }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [op, valeur, sens, min, max, accountId]);

  const save = async () => {
    setError(null);
    const body = { nom: nom.trim() || null, priorite: Number(priorite) || 0, actif, conditions: conditions(), actions: { categoryId: Number(category) } };
    try {
      if (rule.id) await api(`/api/rules/${rule.id}`, { method: 'PATCH', body });
      else await api('/api/rules', { body });
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const accounts = meta?.accounts.filter((a) => a.nature === 'imported') ?? [];
  return (
    <Modal title={rule.id ? 'Modifier la règle' : 'Nouvelle règle'} subtitle={rule.id ? undefined : 'Reconnaît des transactions par leur libellé brut et leur donne une catégorie.'} onClose={onCancel}>
      <div className="stack">
        <div className="form-grid">
          <SelectField label="Libellé brut" options={LABEL_OPS} value={op} onChange={(e) => setOp(e.target.value as Op)} />
          <Field label="Motif" value={valeur} onChange={(e) => setValeur(e.target.value)} placeholder="CARREFOUR" hint="Sans casse ni accents." />
          <CategoryField label="Catégorie" meta={meta} emptyLabel={null} placeholder="Choisir…" value={category} onChange={setCategory} />
        </div>
        {RULE_OPTIONS.some((o) => shown(o.key)) ? (
          <div className="form-grid">
            {shown('sens') ? (
              <SelectField label="Sens" options={[{ value: '', label: 'Débit ou crédit' }, { value: 'debit', label: 'Débit' }, { value: 'credit', label: 'Crédit' }]} value={sens} onChange={(e) => setSens(e.target.value)} />
            ) : null}
            {shown('montant') ? (
              <>
                <Field label="Montant minimum" amount inputMode="decimal" value={min} onChange={(e) => setMin(e.target.value)} placeholder="—" />
                <Field label="Montant maximum" amount inputMode="decimal" value={max} onChange={(e) => setMax(e.target.value)} placeholder="—" />
              </>
            ) : null}
            {shown('compte') ? (
              <SelectField label="Compte" options={[{ value: '', label: 'Tous les comptes' }, ...accounts.map((a) => ({ value: String(a.id), label: a.nom }))]} value={accountId} onChange={(e) => setAccountId(e.target.value)} />
            ) : null}
            {shown('priorite') ? <Field label="Priorité" type="number" value={priorite} onChange={(e) => setPriorite(e.target.value)} hint="La plus haute passe d'abord." /> : null}
            {shown('nom') ? <Field label="Nom" value={nom} onChange={(e) => setNom(e.target.value)} hint="Affiché au-dessus du motif." /> : null}
          </div>
        ) : null}
        <OptionalLinks options={RULE_OPTIONS.filter((o) => !shown(o.key))} onReveal={(k) => setOpened((o) => new Set([...o, k]))} />
        {rule.id ? (
          <label className="row">
            <input type="checkbox" checked={actif} onChange={(e) => setActif(e.target.checked)} /> Règle active
          </label>
        ) : null}
        {preview ? (
          <p className="muted" style={{ margin: 0 }}>
            S'applique à {preview.total} transaction{preview.total > 1 ? 's' : ''}
            {preview.manuelles ? `, dont ${preview.manuelles} catégorisée${preview.manuelles > 1 ? 's' : ''} à la main qui ne changeront pas` : ''}.
          </p>
        ) : null}
        {error ? <Alert tone="danger" title="Règle non enregistrée">{error}</Alert> : null}
        <div className="row row-end">
          <Button variant="quiet" onClick={onCancel}>
            Annuler
          </Button>
          <Button variant="primary" disabled={!category} onClick={save}>
            {rule.id ? 'Enregistrer la règle' : 'Créer la règle'}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

/** Vue repliée des libellés sans catégorie : combien, et les plus fréquents. */
function SansCategorieSummary({ groups }: { groups: LabelGroup[] }) {
  const n = groups.reduce((s, g) => s + g.nb, 0);
  return (
    <p className="fold-line">
      <span className="fold-line-text">
        {groups.length} libellé{groups.length > 1 ? 's' : ''} · {n} transaction{n > 1 ? 's' : ''}
        {groups.length ? ` · les plus fréquents : ${groups.slice(0, 3).map((g) => g.libelle_brut).join(', ')}` : ''}
      </span>
    </p>
  );
}
