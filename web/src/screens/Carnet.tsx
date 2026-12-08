import { useMemo, useState } from 'react';
import { api, type Meta } from '../api';
import { navigate } from '../App';
import { categoryLabel } from '../categories';
import { CategoryField, CategoryPicker, fold } from '../CategoryPicker';
import { Alert, Amount, Badge, Button, CategoryTag, Field } from '../ds';
import { formatCents, parseCents } from '../format';
import { useApi } from '../hooks';
import { Modal } from '../Modal';
import { useSave } from './Tables';

/**
 * Carnet de marchands : ce que l'application a retenu. Chaque marchand a un nom, les libellés qui y
 * mènent, sa catégorie et d'éventuelles exceptions (selon le sens, le compte ou le montant). Il remplace
 * les règles de catégorisation : on y lit et on y change ce qui classe les opérations.
 */

interface Exception {
  sens?: 'debit' | 'credit' | null;
  montant_min?: number | null;
  montant_max?: number | null;
  account_id?: number | null;
  categorie_id: number;
}
export interface Marchand {
  id: number;
  nom: string;
  enseigne: string | null;
  categorie_id: number | null;
  a_chaque_fois: boolean;
  origine: string;
  alias: string[];
  exceptions: Exception[];
  operations: number;
  total: number;
  derniere: string | null;
}

const ORIGINES: Record<string, string> = { revue: 'Appris dans la revue', correction: 'Appris depuis une opération', regle: 'Ancienne règle', manuel: 'Ajouté ici' };
const PAGE = 80;

export function CarnetSummary({ marchands }: { marchands: Marchand[] }) {
  if (!marchands.length) return <p className="fold-line">Le carnet est vide : validez des marchands dans la revue ci-dessus pour le remplir.</p>;
  const ops = marchands.reduce((s, m) => s + m.operations, 0);
  const chaque = marchands.filter((m) => m.a_chaque_fois).length;
  const top = [...marchands].sort((a, b) => b.operations - a.operations).slice(0, 5).map((m) => m.nom);
  return (
    <p className="fold-line">
      <strong>{marchands.length}</strong> marchand{marchands.length > 1 ? 's' : ''} classe{marchands.length > 1 ? 'nt' : ''} {ops} opération{ops > 1 ? 's' : ''}
      {chaque ? `, dont ${chaque} demandé${chaque > 1 ? 's' : ''} à chaque fois` : ''} : {top.join(', ')}
      {marchands.length > top.length ? '…' : ''}
    </p>
  );
}

function resumeException(e: Exception, meta: Meta | null): string {
  const parts = [
    e.sens === 'debit' ? 'dépense' : e.sens === 'credit' ? 'revenu' : null,
    e.account_id != null ? `sur ${meta?.accounts.find((a) => a.id === e.account_id)?.nom ?? 'un compte'}` : null,
    e.montant_min != null && e.montant_max != null ? `de ${formatCents(e.montant_min)} à ${formatCents(e.montant_max)}` : e.montant_min != null ? `dès ${formatCents(e.montant_min)}` : e.montant_max != null ? `jusqu’à ${formatCents(e.montant_max)}` : null,
  ].filter(Boolean);
  return parts.join(', ');
}

export function CarnetPanel({ meta, marchands, onChanged }: { meta: Meta | null; marchands: Marchand[]; onChanged: () => void }) {
  const [q, setQ] = useState('');
  const [filtre, setFiltre] = useState<'' | 'chaque' | 'exceptions' | 'sans'>('');
  const [limite, setLimite] = useState(PAGE);
  const [edition, setEdition] = useState<Marchand | 'nouveau' | null>(null);
  const [annuaire, setAnnuaire] = useState(false);
  const visibles = useMemo(() => {
    const k = fold(q);
    return marchands.filter(
      (m) =>
        (filtre === '' || (filtre === 'chaque' ? m.a_chaque_fois : filtre === 'exceptions' ? m.exceptions.length > 0 : m.categorie_id == null && !m.a_chaque_fois)) &&
        (!k || fold(`${m.nom} ${m.alias.join(' ')} ${categoryLabel(meta, m.categorie_id).name ?? ''}`).includes(k)),
    );
  }, [marchands, q, filtre, meta]);

  return (
    <>
      <div className="rules-bar">
        <input className="bd-input" type="search" placeholder="Chercher un marchand, un libellé, une catégorie" aria-label="Chercher dans le carnet" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="bd-input" aria-label="Filtrer le carnet" value={filtre} onChange={(e) => setFiltre(e.target.value as typeof filtre)}>
          <option value="">Tous les marchands ({marchands.length})</option>
          <option value="chaque">Demandés à chaque fois ({marchands.filter((m) => m.a_chaque_fois).length})</option>
          <option value="exceptions">Avec exception ({marchands.filter((m) => m.exceptions.length).length})</option>
          <option value="sans">Sans catégorie ({marchands.filter((m) => m.categorie_id == null && !m.a_chaque_fois).length})</option>
        </select>
        <span className="rules-spacer" />
        <Button size="sm" variant="quiet" icon="list" onClick={() => setAnnuaire(true)}>
          Consulter l’annuaire
        </Button>
        <Button data-ecriture size="sm" icon="plus" onClick={() => setEdition('nouveau')}>
          Ajouter un marchand
        </Button>
      </div>
      {marchands.length ? (
        <div className="bd-table-wrap">
          <table className="bd-table simple-table carnet-table">
            <thead>
              <tr>
                <th>Marchand</th>
                <th>Reconnu dans</th>
                <th>Catégorie</th>
                <th className="bd-num">Opérations</th>
                <th className="bd-num">Total</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {visibles.slice(0, limite).map((m) => {
                const cat = categoryLabel(meta, m.categorie_id);
                return (
                  <tr key={m.id}>
                    <td>
                      <strong>{m.nom}</strong>
                    </td>
                    <td>
                      <span className="carnet-alias">
                        {m.alias.slice(0, 3).map((a) => (
                          <span key={a} className="raw">
                            {a}
                          </span>
                        ))}
                        {m.alias.length > 3 ? <span className="caption">+ {m.alias.length - 3}</span> : null}
                        {!m.alias.length && m.enseigne ? <span className="caption">enseigne {m.enseigne}</span> : null}
                      </span>
                    </td>
                    <td>
                      {m.a_chaque_fois ? <Badge tone="brand">À chaque fois</Badge> : m.categorie_id != null ? <CategoryTag name={cat.name} parent={cat.parent} color={cat.color} /> : <Badge tone="warning">À classer</Badge>}
                      {m.exceptions.length ? (
                        <span className="caption carnet-exc" title={m.exceptions.map((e) => `${resumeException(e, meta)} : ${categoryLabel(meta, e.categorie_id).name}`).join('\n')}>
                          {' '}
                          + {m.exceptions.length} exception{m.exceptions.length > 1 ? 's' : ''}
                        </span>
                      ) : null}
                    </td>
                    <td className="bd-num">
                      {m.operations ? (
                        <button type="button" className="link-btn" onClick={() => navigate('transactions', { q: m.alias[0] ?? m.nom })}>
                          {m.operations}
                        </button>
                      ) : (
                        0
                      )}
                    </td>
                    <td className="bd-num">{m.operations ? <Amount cents={m.total} /> : null}</td>
                    <td className="bd-num">
                      <Button data-ecriture size="sm" variant="quiet" onClick={() => setEdition(m)}>
                        Modifier
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {visibles.length > limite ? (
            <p className="rules-info">
              <Button size="sm" variant="quiet" onClick={() => setLimite((l) => l + PAGE)}>
                Voir la suite ({visibles.length - limite} marchands)
              </Button>
            </p>
          ) : null}
          {!visibles.length ? <p className="caption rules-info">Aucun marchand pour ce filtre.</p> : null}
        </div>
      ) : (
        <div className="empty">
          <p>Le carnet est vide. Validez des marchands dans la revue, ou corrigez la catégorie d’une opération en choisissant « toujours ».</p>
        </div>
      )}
      {edition ? <MarchandDialog marchand={edition === 'nouveau' ? null : edition} tous={marchands} meta={meta} onClose={() => setEdition(null)} onSaved={() => (setEdition(null), onChanged())} /> : null}
      {annuaire ? <AnnuaireDialog meta={meta} onClose={() => setAnnuaire(false)} /> : null}
    </>
  );
}

interface ExceptionSaisie {
  sens: '' | 'debit' | 'credit';
  compte: string;
  min: string;
  max: string;
  categorie: string;
}
const euros = (c: number | null | undefined) => (c == null ? '' : (c / 100).toLocaleString('fr-FR', { useGrouping: false, maximumFractionDigits: 2 }));

function MarchandDialog({ marchand, tous, meta, onClose, onSaved }: { marchand: Marchand | null; tous: Marchand[]; meta: Meta | null; onClose: () => void; onSaved: () => void }) {
  const [nom, setNom] = useState(marchand?.nom ?? '');
  const [alias, setAlias] = useState<string[]>(marchand?.alias ?? []);
  const [nouvelAlias, setNouvelAlias] = useState('');
  const [categorie, setCategorie] = useState(marchand?.categorie_id != null ? String(marchand.categorie_id) : '');
  const [chaqueFois, setChaqueFois] = useState(!!marchand?.a_chaque_fois);
  const [exceptions, setExceptions] = useState<ExceptionSaisie[]>(
    (marchand?.exceptions ?? []).map((e) => ({ sens: e.sens ?? '', compte: e.account_id != null ? String(e.account_id) : '', min: euros(e.montant_min), max: euros(e.montant_max), categorie: String(e.categorie_id) })),
  );
  const [fusion, setFusion] = useState('');
  const { error, run } = useSave(onSaved);
  const comptes = (meta?.accounts ?? []).filter((a) => a.nature === 'imported');
  const ajouterAlias = () => {
    const v = nouvelAlias.trim().toUpperCase();
    if (v && !alias.includes(v)) setAlias([...alias, v]);
    setNouvelAlias('');
  };
  const setExc = (i: number, patch: Partial<ExceptionSaisie>) => setExceptions((l) => l.map((e, j) => (j === i ? { ...e, ...patch } : e)));
  const save = () =>
    run(() => {
      const tousAlias = nouvelAlias.trim() ? [...alias, nouvelAlias.trim()] : alias;
      const body = {
        nom: nom.trim(),
        categorie_id: chaqueFois || !categorie ? null : Number(categorie),
        a_chaque_fois: chaqueFois,
        alias: tousAlias,
        exceptions: exceptions.map((e) => ({
          sens: e.sens || null,
          account_id: e.compte ? Number(e.compte) : null,
          montant_min: e.min.trim() ? Math.abs(parseCents(e.min) ?? 0) : null,
          montant_max: e.max.trim() ? Math.abs(parseCents(e.max) ?? 0) : null,
          categorie_id: Number(e.categorie),
        })),
      };
      return marchand ? api(`/api/marchands/${marchand.id}`, { method: 'PATCH', body }) : api('/api/marchands', { body });
    });
  const pret = nom.trim() && (alias.length || nouvelAlias.trim() || marchand?.enseigne) && (chaqueFois || categorie || exceptions.length) && exceptions.every((e) => e.categorie);

  return (
    <Modal title={marchand ? `Modifier ${marchand.nom}` : 'Ajouter un marchand'} subtitle={marchand ? `${ORIGINES[marchand.origine] ?? ''}${marchand.operations ? ` · ${marchand.operations} opération${marchand.operations > 1 ? 's' : ''}` : ''}` : 'Ses opérations, passées et à venir, prendront sa catégorie.'} large onClose={onClose}>
      <form className="stack" onSubmit={(e) => (e.preventDefault(), save())}>
        <Field label="Nom" value={nom} onChange={(e) => setNom(e.target.value)} />
        <div className="bd-field">
          <span className="bd-field-label">Reconnu dans les libellés</span>
          <div className="carnet-alias carnet-alias-edit">
            {alias.map((a) => (
              <span key={a} className="raw carnet-alias-chip">
                {a}
                <button type="button" aria-label={`Retirer ${a}`} title="Retirer ce libellé" onClick={() => setAlias(alias.filter((x) => x !== a))}>
                  ×
                </button>
              </span>
            ))}
            <input
              className="bd-input raw-input carnet-alias-input"
              placeholder="Ajouter un libellé"
              aria-label="Ajouter un libellé"
              value={nouvelAlias}
              onChange={(e) => setNouvelAlias(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') (e.preventDefault(), ajouterAlias());
              }}
              onBlur={ajouterAlias}
            />
          </div>
          <span className="bd-field-hint">
            Le libellé de la banque sans la date, les numéros ni le moyen de paiement : « CARTE 12/03/26 GRAND FRAIS 4521 » se reconnaît à « GRAND FRAIS ».
            {marchand?.enseigne ? ` Enseigne de l’annuaire « ${marchand.enseigne} » : ses variantes de libellé s’ajoutent toutes seules.` : ''}
          </span>
        </div>
        <label className="row carnet-chaque">
          <input type="checkbox" checked={chaqueFois} onChange={(e) => setChaqueFois(e.target.checked)} />
          <span>
            Demander la catégorie à chaque opération <span className="muted">(marchand généraliste : chaque opération passe par la revue)</span>
          </span>
        </label>
        {chaqueFois ? null : <CategoryField label="Catégorie" meta={meta} value={categorie} onChange={setCategorie} emptyLabel="Aucune (exceptions seulement)" />}

        <fieldset className="carnet-exceptions">
          <legend className="bd-field-label">Exceptions</legend>
          {exceptions.map((e, i) => (
            <div key={i} className="carnet-exception">
              <select className="bd-input" aria-label="Sens" value={e.sens} onChange={(ev) => setExc(i, { sens: ev.target.value as ExceptionSaisie['sens'] })}>
                <option value="">Dépense ou revenu</option>
                <option value="debit">Dépense</option>
                <option value="credit">Revenu</option>
              </select>
              <select className="bd-input" aria-label="Compte" value={e.compte} onChange={(ev) => setExc(i, { compte: ev.target.value })}>
                <option value="">Tous les comptes</option>
                {comptes.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.nom}
                  </option>
                ))}
              </select>
              <span className="tri-montant">
                <input className="bd-input bd-input-amount" inputMode="decimal" placeholder="Montant min" aria-label="Montant minimum (€)" value={e.min} onChange={(ev) => setExc(i, { min: ev.target.value })} />
                <span className="muted">à</span>
                <input className="bd-input bd-input-amount" inputMode="decimal" placeholder="max" aria-label="Montant maximum (€)" value={e.max} onChange={(ev) => setExc(i, { max: ev.target.value })} />
                <span className="muted">€</span>
              </span>
              <CategoryPicker meta={meta} aria-label="Catégorie de l’exception" emptyLabel={null} placeholder="Catégorie…" value={e.categorie} onChange={(v) => setExc(i, { categorie: v })} />
              <Button size="sm" variant="quiet" icon="x" aria-label="Retirer l’exception" onClick={() => setExceptions(exceptions.filter((_, j) => j !== i))} />
            </div>
          ))}
          <button type="button" className="link-btn charge-optional-link" onClick={() => setExceptions([...exceptions, { sens: '', compte: '', min: '', max: '', categorie: '' }])}>
            + Une autre catégorie selon le sens, le compte ou le montant
          </button>
        </fieldset>

        {error ? <Alert tone="danger" title="Marchand non enregistré">{error}</Alert> : null}
        <div className="row row-end carnet-pied">
          {marchand ? (
            <>
              <Button variant="quiet" icon="trash" className="row-start-btn" title="Ses opérations reviennent aux propositions ; celles classées à la main ne changent pas." onClick={() => run(() => api(`/api/marchands/${marchand.id}`, { method: 'DELETE' }))}>
                Retirer du carnet
              </Button>
              {tous.length > 1 ? (
                <span className="carnet-fusion">
                  <select className="bd-input" aria-label="Fusionner dans un autre marchand" value={fusion} onChange={(e) => setFusion(e.target.value)}>
                    <option value="">Fusionner dans…</option>
                    {tous.filter((m) => m.id !== marchand.id).map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.nom}
                      </option>
                    ))}
                  </select>
                  {fusion ? (
                    <Button icon="merge" onClick={() => run(() => api(`/api/marchands/${marchand.id}/fusion`, { body: { vers: Number(fusion) } }))}>
                      Fusionner
                    </Button>
                  ) : null}
                </span>
              ) : null}
            </>
          ) : null}
          <Button variant="quiet" onClick={onClose}>
            Annuler
          </Button>
          <Button variant="primary" type="submit" disabled={!pret}>
            {marchand ? 'Enregistrer le marchand' : 'Ajouter le marchand'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

interface EntreeAnnuaire {
  nom: string;
  enseigne: boolean;
  variantes: string[];
  category_id: number | null;
}

/** L'annuaire livré avec l'application, en lecture : il ne fait que proposer. */
function AnnuaireDialog({ meta, onClose }: { meta: Meta | null; onClose: () => void }) {
  const annuaire = useApi<EntreeAnnuaire[]>('/api/annuaire');
  const [q, setQ] = useState('');
  const k = fold(q);
  const lignes = (annuaire.data ?? []).filter((e) => !k || fold(`${e.nom} ${e.variantes.join(' ')} ${categoryLabel(meta, e.category_id).name ?? ''}`).includes(k));
  return (
    <Modal title="Annuaire" subtitle="Enseignes et mots courants livrés avec l’application. L’annuaire ne classe rien de lui-même : il propose une catégorie, à valider dans la revue." large onClose={onClose}>
      <div className="stack">
        <input className="bd-input" type="search" placeholder="Chercher une enseigne ou un mot" aria-label="Chercher dans l’annuaire" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="bd-table-wrap carnet-annuaire">
          <table className="bd-table simple-table">
            <thead>
              <tr>
                <th>Entrée</th>
                <th>Cherchée dans le libellé</th>
                <th>Catégorie proposée</th>
              </tr>
            </thead>
            <tbody>
              {lignes.map((e) => {
                const cat = categoryLabel(meta, e.category_id);
                return (
                  <tr key={e.nom}>
                    <td>
                      <strong>{e.nom}</strong> {e.enseigne ? null : <Badge>Mot du libellé</Badge>}
                    </td>
                    <td>
                      <span className="raw">{e.variantes.slice(0, 6).join(' · ')}{e.variantes.length > 6 ? ` · + ${e.variantes.length - 6}` : ''}</span>
                    </td>
                    <td>{e.category_id != null ? <CategoryTag name={cat.name} parent={cat.parent} color={cat.color} proposed="Annuaire" /> : <span className="muted">Catégorie supprimée : ne propose rien</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </Modal>
  );
}
