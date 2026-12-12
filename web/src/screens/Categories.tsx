/**
 * Catégories : deux niveaux, rangées par famille. La famille dit comment compte une catégorie : dépense, revenu
 * ou épargne (versements moins retraits, jamais un revenu).
 */
import { useState } from 'react';
import { api, FAMILLES, type Categorie, type Famille, type Meta } from '../api';
import type { ScreenProps } from '../App';
import { CategoryPicker } from '../CategoryPicker';
import { Alert, Button, Field, Panel, SelectField } from '../ds';
import { useApi } from '../hooks';
import { CategoryIcon, categoryIconKey, IconGrid, type IconKey } from '../icons';
import { useLectureSeule } from '../lecture';
import { Modal } from '../Modal';
import { nOps, PageHead } from '../parts';

type Usage = Record<number, { operations: number; regles: number }>;
interface Edition {
  id?: number;
  nom: string;
  parent_id: number | null;
  famille: Famille;
  couleur: string | null;
  icone: string | null;
}

const COULEURS = Array.from({ length: 16 }, (_, i) => `var(--chart-${i + 1})`);
const AIDE: Record<Famille, string> = {
  depense: 'Ce que vous dépensez. Un remboursement rangé ici réduit la dépense.',
  revenu: 'Ce que vous gagnez : salaires, allocations, ventes.',
  epargne: 'L’argent mis de côté : versements moins retraits. Un retrait d’épargne ne compte jamais comme un revenu.',
};

export function Categories({ meta, refreshMeta }: ScreenProps) {
  const lecture = useLectureSeule();
  const { data, error, reload } = useApi<{ categories: Categorie[]; usage: Usage }>('/api/categories');
  const [edition, setEdition] = useState<Edition | null>(null);
  const cats = data?.categories ?? [];
  const usage = data?.usage ?? {};
  const fini = () => (setEdition(null), reload(), refreshMeta());
  const total = (c: Categorie) => (usage[c.id]?.operations ?? 0) + cats.filter((x) => x.parent_id === c.id).reduce((s, x) => s + (usage[x.id]?.operations ?? 0), 0);

  return (
    <main className="main main-narrow">
      <PageHead title="Catégories" sub="Rangées par famille : c’est elle qui dit si une opération compte en dépense, en revenu ou en épargne" />
      {error ? <Alert tone="danger" title="Catégories indisponibles">{error}</Alert> : null}
      {data
        ? FAMILLES.map((f) => {
            const racines = cats.filter((c) => c.parent_id === null && c.famille === f.value);
            return (
              <Panel
                key={f.value}
                title={f.pluriel}
                subtitle={AIDE[f.value]}
                flush
                actions={
                  <Button size="sm" icon="plus" data-ecriture="" onClick={() => setEdition({ nom: '', parent_id: null, famille: f.value, couleur: COULEURS[(racines.length * 3) % 16], icone: null })}>
                    Catégorie
                  </Button>
                }
              >
                {racines.length ? (
                  <ul className="cat-liste">
                    {racines.map((c) => {
                      const enfants = cats.filter((x) => x.parent_id === c.id);
                      const ouvrir = (x: Categorie) => setEdition({ id: x.id, nom: x.nom, parent_id: x.parent_id, famille: x.famille, couleur: x.couleur, icone: x.icone });
                      return (
                        <li key={c.id} className="cat-bloc">
                          <div className="cat-racine">
                            <button type="button" className="cat-nom" onClick={() => ouvrir(c)} title={lecture ? undefined : 'Modifier la catégorie'}>
                              <CategoryIcon size="md" id={c.id} name={c.nom} color={c.couleur} />
                              <b>{c.nom}</b>
                            </button>
                            <span className="caption">{total(c) ? nOps(total(c)) : 'aucune opération'}</span>
                          </div>
                          <div className="cat-enfants">
                            {enfants.map((x) => (
                              <button key={x.id} type="button" className="cat-enfant" onClick={() => ouvrir(x)} title={usage[x.id]?.operations ? nOps(usage[x.id].operations) : 'aucune opération'}>
                                <CategoryIcon size="xs" id={x.id} name={x.nom} parent={c.nom} color={x.couleur ?? c.couleur} />
                                {x.nom}
                              </button>
                            ))}
                            <button type="button" className="cat-enfant cat-ajout" data-ecriture="" onClick={() => setEdition({ nom: '', parent_id: c.id, famille: c.famille, couleur: null, icone: null })}>
                              + Sous-catégorie
                            </button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="muted cat-vide">Aucune catégorie dans cette famille.</p>
                )}
              </Panel>
            );
          })
        : null}
      {edition ? <CategorieDialog meta={meta} cats={cats} usage={usage} edition={edition} onClose={() => setEdition(null)} onSaved={fini} /> : null}
    </main>
  );
}

function CategorieDialog({ meta, cats, usage, edition, onClose, onSaved }: { meta: Meta | null; cats: Categorie[]; usage: Usage; edition: Edition; onClose: () => void; onSaved: () => void }) {
  const lecture = useLectureSeule();
  const [e, setE] = useState(edition);
  const [suppression, setSuppression] = useState(false);
  const [vers, setVers] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const parent = e.parent_id ? cats.find((c) => c.id === e.parent_id) : undefined;
  const enfants = e.id ? cats.filter((c) => c.parent_id === e.id) : [];
  const couleur = e.couleur ?? parent?.couleur ?? 'var(--chart-8)';
  const icone = (e.icone as IconKey | null) ?? categoryIconKey({ name: e.nom, parent: parent?.nom });
  const lies = [e.id, ...enfants.map((c) => c.id)].filter((x): x is number => x != null);
  const ops = lies.reduce((s, id) => s + (usage[id]?.operations ?? 0), 0);
  const regles = lies.reduce((s, id) => s + (usage[id]?.regles ?? 0), 0);

  const envoyer = async (f: () => Promise<unknown>) => {
    setBusy(true);
    setErreur(null);
    try {
      await f();
      onSaved();
    } catch (x) {
      setErreur((x as Error).message);
      setBusy(false);
    }
  };
  const enregistrer = () =>
    envoyer(() => {
      const body = { nom: e.nom, parent_id: e.parent_id, famille: e.famille, couleur: e.couleur, icone: e.icone };
      return e.id ? api(`/api/categories/${e.id}`, { method: 'PATCH', body }) : api('/api/categories', { body });
    });
  const supprimer = () => envoyer(() => api(`/api/categories/${e.id}${vers ? `?vers=${vers}` : ''}`, { method: 'DELETE' }));
  // Catégories qui peuvent reprendre les opérations : toutes sauf celle-ci et ses sous-catégories.
  const autres: Meta | null = meta ? { ...meta, categories: meta.categories.filter((c) => !lies.includes(c.id)) } : null;

  if (suppression)
    return (
      <Modal title={`Supprimer « ${edition.nom} »`} onClose={onClose}>
        <div className="stack">
          <p>
            {enfants.length ? `Ses ${enfants.length} sous-catégorie${enfants.length > 1 ? 's' : ''} ${enfants.length > 1 ? 'sont supprimées' : 'est supprimée'} avec elle. ` : ''}
            {ops || regles
              ? `Elle porte ${nOps(ops)}${regles ? ` et ${regles} règle${regles > 1 ? 's' : ''}` : ''}.`
              : 'Aucune opération ni règle ne l’utilise.'}
          </p>
          {ops || regles ? (
            <div className="bd-field">
              <span className="bd-field-label">Reporter sur</span>
              <CategoryPicker meta={autres} value={vers} onChange={setVers} emptyLabel="Aucune : les opérations redeviennent à classer" aria-label="Catégorie qui reprend les opérations" />
              <span className="bd-field-hint">{vers ? 'Les opérations et les règles passent à cette catégorie.' : 'Sans report, ses règles sont supprimées.'}</span>
            </div>
          ) : null}
          {erreur ? <Alert tone="danger" title="Suppression impossible">{erreur}</Alert> : null}
          <div className="row row-end">
            <Button variant="quiet" onClick={() => setSuppression(false)}>
              Annuler
            </Button>
            <Button variant="danger" disabled={busy} onClick={supprimer}>
              Supprimer
            </Button>
          </div>
        </div>
      </Modal>
    );

  return (
    <Modal title={e.id ? (e.parent_id ? 'Sous-catégorie' : 'Catégorie') : e.parent_id ? `Nouvelle sous-catégorie de ${parent?.nom ?? ''}` : 'Nouvelle catégorie'} onClose={onClose}>
      <fieldset className="stack cat-form" disabled={lecture}>
        <Field label="Nom" value={e.nom} maxLength={60} autoFocus={!e.id} onChange={(x) => setE({ ...e, nom: x.target.value })} />
        {e.parent_id === null ? (
          <SelectField
            label="Famille"
            value={e.famille}
            onChange={(x) => setE({ ...e, famille: x.target.value as Famille })}
            options={FAMILLES.map((f) => ({ value: f.value, label: f.label }))}
            hint={AIDE[e.famille]}
          />
        ) : e.id ? (
          <SelectField
            label="Rangée sous"
            value={e.parent_id}
            onChange={(x) => setE({ ...e, parent_id: Number(x.target.value) })}
            options={cats.filter((c) => c.parent_id === null).map((c) => ({ value: c.id, label: c.nom }))}
          />
        ) : null}
        <div className="bd-field">
          <span className="bd-field-label">Couleur</span>
          <div className="cat-couleurs" role="radiogroup" aria-label="Couleur">
            {e.parent_id !== null ? (
              <button type="button" role="radio" aria-checked={e.couleur === null} className="cat-couleur cat-couleur-auto" onClick={() => setE({ ...e, couleur: null })} title="Celle de la catégorie">
                auto
              </button>
            ) : null}
            {COULEURS.map((c, i) => (
              <button key={c} type="button" role="radio" aria-checked={e.couleur === c} aria-label={`Couleur ${i + 1}`} className="cat-couleur" style={{ background: c }} onClick={() => setE({ ...e, couleur: c })} />
            ))}
          </div>
        </div>
        <div className="bd-field">
          <span className="bd-field-label">Icône</span>
          <div className="cat-icones">
            <IconGrid value={icone} color={couleur} onChange={(k) => setE({ ...e, icone: k })} />
          </div>
          {e.icone ? (
            <button type="button" className="link-btn caption" onClick={() => setE({ ...e, icone: null })}>
              Revenir à l’icône proposée d’après le nom
            </button>
          ) : null}
        </div>
      </fieldset>
      {erreur ? <Alert tone="danger" title="Enregistrement impossible">{erreur}</Alert> : null}
      <div className="row row-end dialog-foot" data-ecriture="">
        {e.id ? (
          <Button variant="quiet" className="danger-text dialog-foot-start" icon="trash" onClick={() => (setErreur(null), setSuppression(true))}>
            Supprimer…
          </Button>
        ) : null}
        <Button variant="quiet" onClick={onClose}>
          Annuler
        </Button>
        <Button variant="primary" disabled={busy || !e.nom.trim()} onClick={enregistrer}>
          {e.id ? 'Enregistrer' : 'Créer'}
        </Button>
      </div>
    </Modal>
  );
}
