import { useState } from 'react';
import { api, type Meta } from '../api';
import { categoryLabel } from '../categories';
import { CategoryPicker } from '../CategoryPicker';
import { Alert, Badge, Button, CategoryTag, Segmented } from '../ds';
import { Modal } from '../Modal';

/**
 * Correspondances des catégories d'import : chaque catégorie donnée par une source (BoursoBank,
 * Qonto, codes commerçant…) et la catégorie de l'application qu'elle devient. Les associations
 * livrées par défaut se corrigent ici ; une correction vaut aussi pour les opérations déjà importées.
 */

export type EtatCorrespondance = 'defaut' | 'nom' | 'modifiee' | 'ignoree' | 'a_associer';
export interface LigneCorrespondance {
  code: string;
  libelle: string;
  operations: number;
  exemple: string | null;
  categoryId: number | null;
  etat: EtatCorrespondance;
  choisie: boolean;
  suggestion: number | null;
}
export interface Correspondances {
  sources: { source: string; libelle: string; lignes: LigneCorrespondance[] }[];
  aAssocier: number;
}

const ETATS: Record<EtatCorrespondance, { label: string; tone?: 'neutral' | 'brand' | 'credit' | 'warning' }> = {
  a_associer: { label: 'À associer', tone: 'warning' },
  modifiee: { label: 'Modifiée', tone: 'brand' },
  defaut: { label: 'Par défaut', tone: 'neutral' },
  nom: { label: 'Même nom', tone: 'neutral' },
  ignoree: { label: 'Ignorée', tone: 'neutral' },
};

type Filtre = 'toutes' | 'a_associer' | 'modifiee';
const pluriel = (n: number, s: string) => `${n} ${s}${n > 1 ? 's' : ''}`;

/** Vue repliée : combien de codes, et combien restent à associer. */
export function CorrespondancesSummary({ data }: { data: Correspondances | null }) {
  if (!data) return null;
  const total = data.sources.reduce((n, s) => n + s.lignes.length, 0);
  return (
    <p className="fold-line">
      {total ? `${pluriel(total, 'catégorie')} de banque vue${total > 1 ? 's' : ''} : ${data.sources.map((s) => s.libelle).join(', ')}` : 'Aucune catégorie de banque importée pour l’instant.'}
      {data.aAssocier ? ` · ${data.aAssocier} à associer` : ''}
    </p>
  );
}

export function CorrespondancesTable({ data, meta, gestion, onChanged, filtreInitial = 'toutes', compact = false }: {
  data: Correspondances | null;
  meta: Meta | null;
  gestion: boolean;
  onChanged: () => void;
  filtreInitial?: Filtre;
  /** Fenêtre : l'exemple passe sous le code. */
  compact?: boolean;
}) {
  const sources = data?.sources ?? [];
  const [source, setSource] = useState<string | null>(null);
  const [filtre, setFiltre] = useState<Filtre>(filtreInitial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const courante = sources.find((s) => s.source === source) ?? sources.find((s) => s.lignes.some((l) => l.etat === 'a_associer')) ?? sources[0];
  if (!courante) return <div className="empty"><p>Les catégories de vos banques apparaîtront ici après le premier import.</p></div>;

  const compte = (f: Filtre) => (f === 'toutes' ? courante.lignes.length : courante.lignes.filter((l) => l.etat === f).length);
  const lignes = courante.lignes.filter((l) => filtre === 'toutes' || l.etat === filtre);
  const run = async (l: LigneCorrespondance, f: () => Promise<unknown>) => {
    setBusy(l.code);
    setError(null);
    try {
      await f();
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const choisir = (l: LigneCorrespondance, body: Record<string, unknown>) =>
    run(l, () => api('/api/correspondances', { method: 'PUT', body: { source: courante.source, code: l.code, ...body } }));
  const retablir = (l: LigneCorrespondance) =>
    run(l, () => api(`/api/correspondances?source=${encodeURIComponent(courante.source)}&code=${encodeURIComponent(l.code)}`, { method: 'DELETE' }));

  return (
    <div className="corr">
      <div className="corr-bar">
        {sources.length > 1 ? (
          <Segmented
            label="Source"
            value={courante.source}
            onChange={(v) => setSource(v)}
            options={sources.map((s) => ({ value: s.source, label: `${s.libelle} · ${s.lignes.length}` }))}
          />
        ) : (
          <span className="corr-source">{courante.libelle}</span>
        )}
        <Segmented
          label="Filtre"
          value={filtre}
          onChange={setFiltre}
          options={[
            { value: 'toutes', label: 'Toutes' },
            { value: 'a_associer', label: `À associer · ${compte('a_associer')}` },
            { value: 'modifiee', label: `Modifiées · ${compte('modifiee')}` },
          ]}
        />
      </div>
      {error ? <Alert tone="danger" title="Correspondance non enregistrée">{error}</Alert> : null}
      {!gestion ? <p className="corr-note">Seuls les membres qui gèrent le foyer peuvent modifier les correspondances.</p> : null}
      <div className="bd-table-wrap">
        <table className="bd-table simple-table corr-table">
          <thead>
            <tr>
              <th>Catégorie de la banque</th>
              <th className="bd-num">Opérations</th>
              {compact ? null : <th>Exemple</th>}
              <th>Catégorie Budgeto</th>
              <th>État</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {lignes.length ? (
              lignes.map((l) => {
                const sugg = l.suggestion ? categoryLabel(meta, l.suggestion) : null;
                const cat = categoryLabel(meta, l.categoryId);
                return (
                  <tr key={l.code} aria-busy={busy === l.code || undefined}>
                    <td>
                      <span className="raw raw-ink corr-code">{l.libelle}</span>
                      {compact && l.exemple ? <span className="raw corr-ex corr-ex-sub">{l.exemple}</span> : null}
                    </td>
                    <td className="bd-num">{l.operations}</td>
                    {compact ? null : <td><span className="raw corr-ex">{l.exemple ?? '—'}</span></td>}
                    <td>
                      {gestion ? (
                        <div className="corr-pick">
                          <CategoryPicker
                            meta={meta}
                            aria-label={`Catégorie Budgeto pour ${l.libelle}`}
                            emptyLabel={null}
                            placeholder={l.etat === 'ignoree' ? 'Ignorée' : 'Choisir une catégorie…'}
                            value={l.categoryId ? String(l.categoryId) : ''}
                            onChange={(v) => v && choisir(l, { category_id: Number(v) })}
                          />
                          {sugg?.name ? (
                            <button type="button" className="link-btn corr-sugg" onClick={() => choisir(l, { category_id: l.suggestion })}>
                              Suggestion : {sugg.parent ? `${sugg.parent} › ` : ''}{sugg.name} · Accepter
                            </button>
                          ) : null}
                        </div>
                      ) : cat.name ? (
                        <CategoryTag name={cat.name} parent={cat.parent} color={cat.color} />
                      ) : (
                        <span className="muted">—</span>
                      )}
                    </td>
                    <td><Badge tone={ETATS[l.etat].tone}>{ETATS[l.etat].label}</Badge></td>
                    <td className="bd-num">
                      {gestion ? (
                        <span className="row row-end">
                          {l.etat !== 'ignoree' ? <Button size="sm" variant="quiet" onClick={() => choisir(l, { ignoree: true })}>Ignorer</Button> : null}
                          {l.etat === 'a_associer' ? <Button size="sm" variant="quiet" onClick={() => choisir(l, { creer: true })}>Créer la catégorie</Button> : null}
                          {l.choisie ? <Button size="sm" variant="quiet" onClick={() => retablir(l)}>Rétablir</Button> : null}
                        </span>
                      ) : null}
                    </td>
                  </tr>
                );
              })
            ) : (
              <tr><td colSpan={compact ? 5 : 6} className="muted">Rien dans ce filtre.</td></tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="corr-note">
        « Ignorer » laisse ces opérations sans catégorie d'import. Une correction vaut aussi pour les opérations déjà importées, sauf celles d’un marchand du carnet ou choisies à la main.
      </p>
    </div>
  );
}

/** Bandeau (après un import) et fenêtre pour associer les catégories de banque jamais vues. */
export function AAssocierBanner({ data, meta, gestion, onChanged }: { data: Correspondances | null; meta: Meta | null; gestion: boolean; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  if (!data?.aAssocier) return null;
  const ops = data.sources.flatMap((s) => s.lignes).filter((l) => l.etat === 'a_associer').reduce((n, l) => n + l.operations, 0);
  return (
    <>
      <Alert
        tone="warning"
        title={`${pluriel(data.aAssocier, 'catégorie')} de banque à associer`}
        action={<Button size="sm" variant="primary" onClick={() => setOpen(true)}>Associer</Button>}
      >
        {pluriel(ops, 'opération')} attend{ops > 1 ? 'ent' : ''} une catégorie. Chaque choix vaut aussi pour les prochains imports.
      </Alert>
      {open ? (
        <Modal title="Associer les catégories de banque" large onClose={() => setOpen(false)}>
          <CorrespondancesTable data={data} meta={meta} gestion={gestion} onChanged={onChanged} filtreInitial="a_associer" compact />
          <div className="row row-end" style={{ marginTop: 12 }}>
            <Button variant="primary" onClick={() => setOpen(false)}>Terminé</Button>
          </div>
        </Modal>
      ) : null}
    </>
  );
}
