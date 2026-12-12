import { useEffect, useMemo, useState } from 'react';
import { api, type Meta } from '../api';
import { navigate } from '../App';
import { categoryLabel } from '../categories';
import { CategoryField, CategoryPicker, fold } from '../CategoryPicker';
import { Alert, Amount, Badge, Button, CategoryTag, Field } from '../ds';
import { formatCents, formatDate, parseCents } from '../format';
import { useApi } from '../hooks';
import { Modal } from '../Modal';
import { useSave } from './Tables';

/**
 * Carnet des tiers : ce que l'application a retenu. Chaque tiers a un nom, les libellés qui y
 * mènent, ses règles de libellé (contient, est exactement, ne contient pas), sa catégorie et d'éventuelles exceptions (selon le sens, le compte ou le montant). Il remplace
 * les règles de catégorisation : on y lit et on y change ce qui classe les opérations.
 */

interface Exception {
  sens?: 'debit' | 'credit' | null;
  montant_min?: number | null;
  montant_max?: number | null;
  account_id?: number | null;
  categorie_id: number;
}
type OpCondition = 'contient' | 'egal' | 'ne_contient_pas';
interface Condition {
  op: OpCondition;
  valeur: string;
}
const OPS: Record<OpCondition, string> = { contient: 'contient', egal: 'est exactement', ne_contient_pas: 'ne contient pas' };

/** « contient « LOYER » et ne contient pas « CAF » » */
export const resumeRegle = (r: Condition[]) => r.map((c) => `${OPS[c.op]} « ${c.valeur} »`).join(' et ');

export interface Marchand {
  id: number;
  nom: string;
  enseigne: string | null;
  categorie_id: number | null;
  a_chaque_fois: boolean;
  origine: string;
  alias: string[];
  /** Règles de libellé : l'une suffit ; toutes les conditions d'une règle doivent valoir. */
  conditions: Condition[][];
  exceptions: Exception[];
  operations: number;
  total: number;
  derniere: string | null;
}

const ORIGINES: Record<string, string> = { revue: 'Appris dans la revue', correction: 'Appris depuis une opération', regle: 'Ancienne règle', manuel: 'Ajouté ici' };
const PAGE = 80;

export function CarnetSummary({ marchands }: { marchands: Marchand[] }) {
  if (!marchands.length) return <p className="fold-line">Le carnet est vide : validez des tiers dans la revue ci-dessus pour le remplir.</p>;
  const ops = marchands.reduce((s, m) => s + m.operations, 0);
  const chaque = marchands.filter((m) => m.a_chaque_fois).length;
  const top = [...marchands].sort((a, b) => b.operations - a.operations).slice(0, 5).map((m) => m.nom);
  return (
    <p className="fold-line">
      <strong>{marchands.length}</strong> tiers classe{marchands.length > 1 ? 'nt' : ''} {ops} opération{ops > 1 ? 's' : ''}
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
        (!k || fold(`${m.nom} ${m.alias.join(' ')} ${m.conditions.flat().map((c) => c.valeur).join(' ')} ${categoryLabel(meta, m.categorie_id).name ?? ''}`).includes(k)),
    );
  }, [marchands, q, filtre, meta]);

  return (
    <>
      <div className="rules-bar">
        <input className="bd-input" type="search" placeholder="Chercher un tiers, un libellé, une catégorie" aria-label="Chercher dans le carnet" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="bd-input" aria-label="Filtrer le carnet" value={filtre} onChange={(e) => setFiltre(e.target.value as typeof filtre)}>
          <option value="">Tous les tiers ({marchands.length})</option>
          <option value="chaque">Demandés à chaque fois ({marchands.filter((m) => m.a_chaque_fois).length})</option>
          <option value="exceptions">Avec exception ({marchands.filter((m) => m.exceptions.length).length})</option>
          <option value="sans">Sans catégorie ({marchands.filter((m) => m.categorie_id == null && !m.a_chaque_fois).length})</option>
        </select>
        <span className="rules-spacer" />
        <Button size="sm" variant="quiet" icon="list" onClick={() => setAnnuaire(true)}>
          Consulter l’annuaire
        </Button>
        <Button data-ecriture size="sm" icon="plus" onClick={() => setEdition('nouveau')}>
          Ajouter un tiers
        </Button>
      </div>
      {marchands.length ? (
        <div className="bd-table-wrap">
          <table className="bd-table simple-table carnet-table">
            <thead>
              <tr>
                <th>Tiers</th>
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
                        {m.conditions.slice(0, 2).map((r, i) => (
                          <span key={`r${i}`} className="carnet-regle-resume" title="Règle de libellé">
                            {resumeRegle(r)}
                          </span>
                        ))}
                        {m.conditions.length > 2 ? <span className="caption">+ {m.conditions.length - 2} règles</span> : null}
                        {!m.alias.length && !m.conditions.length && m.enseigne ? <span className="caption">enseigne {m.enseigne}</span> : null}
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
                        <button type="button" className="link-btn" onClick={() => navigate('transactions', { q: m.alias[0] ?? m.conditions.flat().find((c) => c.op !== 'ne_contient_pas')?.valeur ?? m.nom })}>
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
          {!visibles.length ? <p className="caption rules-info">Aucun tiers pour ce filtre.</p> : null}
        </div>
      ) : (
        <div className="empty">
          <p>Le carnet est vide. Validez des tiers dans la revue, ou corrigez la catégorie d’une opération en choisissant « toujours ».</p>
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
  const [regles, setRegles] = useState<Condition[][]>(marchand?.conditions ?? []);
  const [fusion, setFusion] = useState('');
  const { error, run } = useSave(onSaved);
  const reglesSaisies = regles.map((r) => r.filter((c) => c.valeur.trim())).filter((r) => r.length);
  const regleSansRecherche = reglesSaisies.some((r) => r.every((c) => c.op === 'ne_contient_pas'));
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
        conditions: reglesSaisies,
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
  const pret = nom.trim() && (alias.length || nouvelAlias.trim() || reglesSaisies.length || marchand?.enseigne) && !regleSansRecherche && (chaqueFois || categorie || exceptions.length) && exceptions.every((e) => e.categorie);

  return (
    <Modal title={marchand ? `Modifier ${marchand.nom}` : 'Ajouter un tiers'} subtitle={marchand ? `${ORIGINES[marchand.origine] ?? ''}${marchand.operations ? ` · ${marchand.operations} opération${marchand.operations > 1 ? 's' : ''}` : ''}` : 'Ses opérations, passées et à venir, prendront sa catégorie.'} large onClose={onClose}>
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
        <ReglesLibelle marchandId={marchand?.id ?? null} regles={regles} onChange={setRegles} sansRecherche={regleSansRecherche} saisies={reglesSaisies} />
        <label className="row carnet-chaque">
          <input type="checkbox" checked={chaqueFois} onChange={(e) => setChaqueFois(e.target.checked)} />
          <span>
            Demander la catégorie à chaque opération <span className="muted">(tiers généraliste : chaque opération passe par la revue)</span>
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

        {error ? <Alert tone="danger" title="Tiers non enregistré">{error}</Alert> : null}
        <div className="row row-end carnet-pied">
          {marchand ? (
            <>
              <Button variant="quiet" icon="trash" className="row-start-btn" title="Ses opérations reviennent aux propositions ; celles classées à la main ne changent pas." onClick={() => run(() => api(`/api/marchands/${marchand.id}`, { method: 'DELETE' }))}>
                Retirer du carnet
              </Button>
              {tous.length > 1 ? (
                <span className="carnet-fusion">
                  <select className="bd-input" aria-label="Fusionner dans un autre tiers" value={fusion} onChange={(e) => setFusion(e.target.value)}>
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
            {marchand ? 'Enregistrer le tiers' : 'Ajouter le tiers'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

interface Apercu {
  operations: number;
  total: number;
  exemples: { id: number; date: string; libelle: string; montant: number }[];
  pris: { id: number; nom: string; operations: number }[];
  gardees: { id: number; nom: string; operations: number }[];
}

const plur = (n: number, un: string, plusieurs = `${un}s`) => `${n} ${n > 1 ? plusieurs : un}`;

/**
 * Règles de libellé d'un tiers : chaque règle réunit des conditions qui doivent toutes valoir (« contient
 * LOYER et ne contient pas CAF ») ; une seule règle suffit. L'aperçu montre ce qu'elles rattacheraient.
 */
function ReglesLibelle({ marchandId, regles, onChange, sansRecherche, saisies }: { marchandId: number | null; regles: Condition[][]; onChange: (r: Condition[][]) => void; sansRecherche: boolean; saisies: Condition[][] }) {
  const [apercu, setApercu] = useState<Apercu | null>(null);
  const cle = JSON.stringify(saisies);
  useEffect(() => {
    if (!saisies.length || sansRecherche) return setApercu(null);
    let actif = true;
    const t = setTimeout(() => {
      api<Apercu>('/api/marchands/apercu', { body: { id: marchandId, conditions: saisies } })
        .then((a) => actif && setApercu(a))
        .catch(() => actif && setApercu(null));
    }, 300);
    return () => ((actif = false), clearTimeout(t));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cle, marchandId, sansRecherche]);
  const setCond = (i: number, j: number, patch: Partial<Condition>) => onChange(regles.map((r, a) => (a === i ? r.map((c, b) => (b === j ? { ...c, ...patch } : c)) : r)));
  const retirer = (i: number, j: number) => onChange(regles.map((r, a) => (a === i ? r.filter((_, b) => b !== j) : r)).filter((r) => r.length));
  return (
    <fieldset className="carnet-regles">
      <legend className="bd-field-label">Règles de libellé</legend>
      {regles.map((r, i) => (
        <div key={i} className="carnet-regle">
          {i > 0 ? <span className="carnet-regle-ou">ou</span> : null}
          {r.map((c, j) => (
            <div key={j} className="carnet-condition">
              <span className="carnet-condition-et muted">{j === 0 ? 'Le libellé' : 'et'}</span>
              <select className="bd-input" aria-label="Condition" value={c.op} onChange={(e) => setCond(i, j, { op: e.target.value as OpCondition })}>
                {(Object.keys(OPS) as OpCondition[]).map((op) => (
                  <option key={op} value={op}>
                    {OPS[op]}
                  </option>
                ))}
              </select>
              <input className="bd-input raw-input" aria-label="Texte du libellé" placeholder={c.op === 'egal' ? 'Libellé complet de la banque' : 'Texte, par exemple LOYER'} value={c.valeur} onChange={(e) => setCond(i, j, { valeur: e.target.value })} />
              <Button size="sm" variant="quiet" icon="x" aria-label="Retirer la condition" onClick={() => retirer(i, j)} />
            </div>
          ))}
          <button type="button" className="link-btn charge-optional-link carnet-condition-et-lien" onClick={() => onChange(regles.map((x, a) => (a === i ? [...x, { op: 'ne_contient_pas', valeur: '' }] : x)))}>
            + et une autre condition
          </button>
        </div>
      ))}
      <button type="button" className="link-btn charge-optional-link" onClick={() => onChange([...regles, [{ op: 'contient', valeur: '' }]])}>
        {regles.length ? '+ Une autre règle (l’une ou l’autre suffit)' : '+ Une règle de libellé : contient, est exactement, ne contient pas'}
      </button>
      {regles.length ? (
        <span className="bd-field-hint">
          Sur le libellé complet de la banque, sans tenir compte des majuscules ni des accents. Une règle passe avant les libellés reconnus ; si les règles de deux tiers valent, la plus précise l’emporte.
        </span>
      ) : null}
      {sansRecherche ? <Alert tone="warning" title="Règle incomplète">Chaque règle doit contenir ou valoir exactement un texte : « ne contient pas » seul prendrait toutes les opérations.</Alert> : null}
      {apercu ? (
        <div className="carnet-apercu">
          <p className="carnet-apercu-titre">
            {apercu.operations ? (
              <>
                <strong>{plur(apercu.operations, 'opération')}</strong> rattachée{apercu.operations > 1 ? 's' : ''} par ces règles · <Amount cents={apercu.total} />
              </>
            ) : (
              'Aucune opération ne correspond pour l’instant ; les suivantes seront rattachées dès leur import.'
            )}
          </p>
          {apercu.exemples.length ? (
            <ul className="revue-ops">
              {apercu.exemples.map((o) => (
                <li key={o.id}>
                  <span className="muted">{formatDate(o.date)}</span>
                  <span className="raw" title={o.libelle}>
                    {o.libelle}
                  </span>
                  <Amount cents={o.montant} />
                </li>
              ))}
            </ul>
          ) : null}
          {apercu.pris.length ? (
            <p className="caption">Quittent un autre tiers : {apercu.pris.map((p) => `${p.nom} (${plur(p.operations, 'opération')})`).join(', ')}.</p>
          ) : null}
          {apercu.gardees.length ? (
            <p className="caption">Restent à un tiers dont la règle est plus précise : {apercu.gardees.map((p) => `${p.nom} (${plur(p.operations, 'opération')})`).join(', ')}.</p>
          ) : null}
        </div>
      ) : null}
    </fieldset>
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
