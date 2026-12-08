import { CategoryIcon, ICON_GROUPS, ICON_LABELS, ICON_SET, IconBadge, IconGrid, guessIcon, suggestCategoryIcon, type IconKey } from '../icons';
import { useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import type { ScreenProps } from '../App';
import { navigate } from '../App';
import { categoryLabel } from '../categories';
import { CategoryField, CategoryPicker } from '../CategoryPicker';
import { Alert, Amount, Badge, Button, CategoryTag, Field, Panel, SelectField, Stat } from '../ds';
import { formatCents, formatDate, parseCents } from '../format';
import { useApi } from '../hooks';
import { Modal, OptionalLinks } from '../Modal';
import { FoldContext, FoldPanel, type FoldState } from './BudgetFold';
import { SimpleTable, useSave } from './Tables';
import { RevuePanel, RevueSummary, type Revue } from './Revue';
import { CarnetPanel, CarnetSummary, type Marchand } from './Carnet';
import { CorrespondancesSummary, CorrespondancesTable, type Correspondances } from './Correspondances';
import { useLectureSeule } from '../lecture';

interface Overview {
  compteurs: Record<string, number>;
  marchands: number;
  aValider: { operations: number; proposees: number };
}

interface Category { id: number; parent_id: number | null; nom: string; couleur: string | null; icone?: string | null }
const COLORS = Array.from({ length: 16 }, (_, i) => ({ value: `var(--chart-${i + 1})`, label: `Couleur ${i + 1}` }));

/**
 * Écran Catégories : la revue des marchands à valider, le carnet de ce que l'application a retenu,
 * les correspondances d'import et les catégories elles-mêmes, repliés par défaut.
 */
export function Categories({ meta, refreshMeta, params, moi }: ScreenProps) {
  // Consultation : pas de revue (elle valide des catégories pour tout l'espace).
  const lecture = useLectureSeule();
  const voir = params.get('voir');
  useEffect(() => {
    if (voir) document.getElementById(voir)?.scrollIntoView({ block: 'start' });
  }, [voir]);
  const overview = useApi<Overview>('/api/categorisation');
  const revue = useApi<Revue>('/api/revue');
  const carnet = useApi<Marchand[]>('/api/marchands');
  const categories = useApi<Category[]>('/api/categories');
  const correspondances = useApi<Correspondances>('/api/correspondances');
  const [editCategory, setEditCategory] = useState<Partial<Category> | null>(null);
  const [opened, setOpened] = useState<Set<string>>(() => new Set(voir === 'carnet' || voir === 'categories' || voir === 'revue' || voir === 'correspondances' ? [voir] : voir === 'sans-categorie' ? ['revue'] : voir === 'regles' ? ['carnet'] : []));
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
    revue.reload();
    carnet.reload();
    categories.reload();
    correspondances.reload();
    refreshMeta();
  };
  const cats = categories.data ?? [];
  const parents = cats.filter((x) => x.parent_id === null);


  const c = overview.data?.compteurs ?? {};
  const total = Object.values(c).reduce((s, n) => s + n, 0);
  const proposees = (c.import ?? 0) + (c.annuaire ?? 0) + (c.mot ?? 0);

  return (
    <main className="main">
      <header className="page-head">
        <div className="page-head-text">
          <a className="page-crumb" href="#/configuration">Configuration ›</a>
          <h1 className="page-title">Catégories</h1>
          <p className="page-sub">Classer un marchand range toutes ses opérations, passées et à venir. Ce que l'application devine reste une proposition, à valider.</p>
        </div>
      </header>

      <FoldContext.Provider value={fold}>

      <div className="stats">
        <Stat label="Validées par le carnet" value={<span className="amount-lg">{(c.marchand ?? 0) + (c.compte ?? 0)}</span>} hint={pct((c.marchand ?? 0) + (c.compte ?? 0), total)} />
        <Stat label="Choisies à la main" value={<span className="amount-lg">{c.manual ?? 0}</span>} hint={pct(c.manual, total)} />
        <Stat label="Proposées, à valider" value={<span className="amount-lg">{proposees}</span>} hint={pct(proposees, total)} />
        <Stat label="Sans catégorie" value={<span className="amount-lg">{c.aucune ?? 0}</span>} hint={pct(c.aucune, total)} />
      </div>

      {lecture ? null : (
      <FoldPanel
        id="revue"
        icon="todo"
        title="Revue des catégories"
        subtitle="Les marchands dont la catégorie n'est pas validée, les plus gros montants d'abord. Une touche par marchand."
        detailLabel="Revoir"
        foldable={!!revue.data?.groupes.length}
        summary={<RevueSummary revue={revue.data} />}
      >
        <RevuePanel meta={meta} onChanged={refresh} />
      </FoldPanel>
      )}

      <FoldPanel
        id="carnet"
        title="Carnet de marchands"
        icon="list"
        subtitle="Ce que l'application a retenu : pour chaque marchand, les libellés qui y mènent, sa catégorie et ses exceptions."
        detailLabel="Voir le carnet"
        foldable
        summary={<CarnetSummary marchands={carnet.data ?? []} />}
      >
        <CarnetPanel meta={meta} marchands={carnet.data ?? []} onChanged={refresh} />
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
        id="categories"
        title="Catégories"
        icon="tags"
        subtitle="Deux niveaux. Une base neuve démarre avec des catégories par défaut ; elles sont à vous : renommez, fusionnez, supprimez."
        actions={<Button data-ecriture size="sm" icon="plus" onClick={() => setEditCategory({ parent_id: null })}>Ajouter une catégorie</Button>}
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
                <Button data-ecriture size="sm" variant="quiet" onClick={() => setEditCategory(x)}>Modifier</Button>,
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

interface Usage { operations: number; parts: number; marchands: number; charges: number; enveloppes: number; comptes: number; sousCategories: number }
const nb = (n: number, un: string, plusieurs: string) => `${n} ${n > 1 ? plusieurs : un}`;

/**
 * Supprimer une catégorie, ou la fusionner dans une autre : ce qu'elle porte (opérations, marchands du carnet,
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
        u.marchands ? nb(u.marchands, 'marchand du carnet', 'marchands du carnet') : null,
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
            { m: 'fusion' as const, label: 'La fusionner dans une autre', hint: 'Opérations, marchands du carnet, enveloppes et charges fixes passent sur la catégorie choisie. Deux enveloppes du même mois s’additionnent.' },
            {
              m: 'suppression' as const,
              label: 'La supprimer',
              hint: u?.sousCategories
                ? 'Impossible tant qu’elle a des sous-catégories : fusionnez-la, ou supprimez-les d’abord.'
                : 'Ses opérations reviennent aux propositions (banque, annuaire) ou restent sans catégorie. Les marchands du carnet qui la posaient le quittent, ses enveloppes sont supprimées.',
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

