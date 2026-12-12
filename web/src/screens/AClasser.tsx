/**
 * À classer : les opérations sans catégorie, regroupées par libellé. Choisir une catégorie pour un libellé classe
 * toutes ses opérations et crée la règle qui classera les suivantes. On peut cocher plusieurs libellés (ou des
 * opérations une à une) pour leur donner la même catégorie, ou les faire ignorer.
 */
import { Fragment, useRef, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { api, qs, type Tx } from '../api';
import type { ScreenProps } from '../App';
import { categoryLabel, txRow } from '../categories';
import { CategoryPicker } from '../CategoryPicker';
import { Alert, Amount, Button, CategoryTag, Segmented, TransactionTable } from '../ds';
import { formatDate } from '../format';
import { useApi } from '../hooks';
import { useUrlState } from '../history';
import { useLectureSeule } from '../lecture';
import { ComptesFilter, nOps, PageHead, SelectionBar, useDebounced } from '../parts';

interface Groupe {
  cle: string;
  nom: string;
  nb: number;
  total: number;
  du: string;
  au: string;
  /** Libellé brut de l'opération la plus récente. */
  exemple: string;
  comptes: string[];
  proposition: { category_id: number; origine: string; nb: number } | null;
}
interface Groupes {
  groupes: Groupe[];
  nb: number;
  total: number;
}
interface Page {
  lignes: Tx[];
  nb: number;
}
type Mode = 'libelles' | 'operations';
type Sens = 'tous' | 'debit' | 'credit';
interface Choix {
  cles?: string[];
  ids?: number[];
  category_id?: number;
  ignorer?: boolean;
  regle?: boolean;
}

const PAS = 50;

export function AClasser({ meta, refreshMeta, params }: ScreenProps) {
  const lecture = useLectureSeule();
  const [mode, setMode] = useState<Mode>(() => (params.get('mode') === 'operations' ? 'operations' : 'libelles'));
  const [q, setQ] = useState(() => params.get('q') ?? '');
  const [sens, setSens] = useState<Sens>(() => (['debit', 'credit'].includes(params.get('sens') ?? '') ? (params.get('sens') as Sens) : 'tous'));
  const [comptes, setComptes] = useState<number[]>(() => (params.get('comptes') ?? '').split(',').filter(Boolean).map(Number));
  const [cles, setCles] = useState<Set<string>>(new Set());
  const [ids, setIds] = useState<Set<number>>(new Set());
  const [ouvert, setOuvert] = useState<string | null>(null);
  const [avecRegle, setAvecRegle] = useState(true);
  const [limite, setLimite] = useState(PAS);
  const [busy, setBusy] = useState(false);
  const [fait, setFait] = useState<string | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const dernier = useRef<number | null>(null);
  useUrlState('a-classer', { mode: mode === 'operations' ? mode : undefined, q: q.trim() || undefined, sens: sens !== 'tous' ? sens : undefined, comptes: comptes.join(',') }, ['q']);

  const recherche = useDebounced(q.trim());
  const filtres = { q: recherche, comptes, sens: sens === 'tous' ? undefined : sens };
  const groupes = useApi<Groupes>(mode === 'libelles' ? `/api/a-classer?${qs(filtres)}&_v=${version}` : null);
  const ops = useApi<Page>(mode === 'operations' ? `/api/transactions?${qs({ ...filtres, etat: 'a_classer', parPage: limite })}&_v=${version}` : null);
  const liste = groupes.data?.groupes ?? [];
  const montres = liste.slice(0, limite);
  const propositions = liste.filter((g) => g.proposition);

  const vider = () => (setCles(new Set()), setIds(new Set()), (dernier.current = null));
  const changer = (f: () => void) => (f(), vider(), setLimite(PAS), setOuvert(null));

  const classer = async (choix: Choix, quoi: string) => {
    setBusy(true);
    setErreur(null);
    try {
      const r = await api<{ operations: number; regles: number }>('/api/a-classer', { body: choix });
      const regles = r.regles ? (r.regles > 1 ? `, ${r.regles} règles créées` : ', règle créée') : '';
      setFait(`${nOps(r.operations)} ${choix.ignorer ? (r.operations > 1 ? 'ignorées' : 'ignorée') : `${r.operations > 1 ? 'classées' : 'classée'} dans ${quoi}`}${regles}.`);
      vider();
      setVersion((v) => v + 1);
      refreshMeta();
    } catch (e) {
      setErreur((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const nomCat = (id: number) => {
    const l = categoryLabel(meta, id);
    return l.parent ? `${l.parent} › ${l.name}` : (l.name ?? 'la catégorie');
  };
  const accepter = async (clesVoulues?: string[]) => {
    setBusy(true);
    setErreur(null);
    try {
      const r = await api<{ operations: number; regles: number }>('/api/a-classer/propositions', { body: clesVoulues ? { cles: clesVoulues } : {} });
      setFait(`${nOps(r.operations)} ${r.operations > 1 ? 'classées' : 'classée'} d’après les propositions, ${r.regles} règle${r.regles > 1 ? 's' : ''} créée${r.regles > 1 ? 's' : ''}.`);
      vider();
      setVersion((v) => v + 1);
      refreshMeta();
    } catch (e) {
      setErreur((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  /** Coche un libellé ; avec Maj, toute la plage depuis le dernier libellé coché. */
  const cocher = (i: number, shift: boolean) => {
    const next = new Set(cles);
    const on = !next.has(montres[i].cle);
    const [a, b] = shift && dernier.current !== null ? [Math.min(dernier.current, i), Math.max(dernier.current, i)] : [i, i];
    for (let k = a; k <= b; k++) (on ? next.add(montres[k].cle) : next.delete(montres[k].cle));
    dernier.current = i;
    setCles(next);
  };
  const cocherOp = (id: number, shift: boolean, rows: Tx[]) => {
    const next = new Set(ids);
    const i = rows.findIndex((t) => t.id === id);
    const on = !next.has(id);
    const [a, b] = shift && dernier.current !== null && mode === 'operations' ? [Math.min(dernier.current, i), Math.max(dernier.current, i)] : [i, i];
    for (let k = a; k <= b; k++) (on ? next.add(rows[k].id) : next.delete(rows[k].id));
    if (mode === 'operations') dernier.current = i;
    setIds(next);
  };

  const choisis = liste.filter((g) => cles.has(g.cle));
  const nbSel = choisis.reduce((s, g) => s + g.nb, 0) + ids.size;
  const selection: Choix = { cles: [...cles], ids: [...ids], regle: avecRegle };
  const total = mode === 'libelles' ? groupes.data?.nb : ops.data?.nb;

  return (
    <main className="main">
      <PageHead
        title="À classer"
        sub={
          total === undefined
            ? 'Opérations sans catégorie'
            : total === 0
              ? 'Aucune opération à classer'
              : mode === 'libelles'
                ? `${nOps(total)} sans catégorie, en ${liste.length.toLocaleString('fr-FR')} libellé${liste.length > 1 ? 's' : ''}`
                : `${nOps(total)} sans catégorie`
        }
        actions={
          propositions.length && !lecture ? (
            <Button icon="sparkles" disabled={busy} onClick={() => accepter()} title="Chaque proposition devient une règle ; vous pourrez la modifier dans Règles">
              Accepter les {propositions.length} proposition{propositions.length > 1 ? 's' : ''}
            </Button>
          ) : null
        }
      />

      <div className="filters">
        <input type="search" className="bd-input" placeholder="Filtrer les libellés" aria-label="Filtrer les libellés" value={q} onChange={(e) => changer(() => setQ(e.target.value))} />
        <Segmented
          label="Regroupement"
          options={[
            { value: 'libelles', label: 'Par libellé' },
            { value: 'operations', label: 'Opération par opération' },
          ]}
          value={mode}
          onChange={(m) => changer(() => setMode(m))}
        />
        <Segmented
          label="Sens"
          options={[
            { value: 'tous', label: 'Tout' },
            { value: 'debit', label: 'Sorties' },
            { value: 'credit', label: 'Entrées' },
          ]}
          value={sens}
          onChange={(s) => changer(() => setSens(s))}
        />
        <ComptesFilter meta={meta} value={comptes} onChange={(c) => changer(() => setComptes(c))} />
      </div>

      {erreur ? <Alert tone="danger" title="Classement impossible">{erreur}</Alert> : null}
      {groupes.error || ops.error ? <Alert tone="danger" title="Opérations indisponibles">{groupes.error || ops.error}</Alert> : null}
      {fait ? (
        <Alert tone="success" title={fait} action={<Button size="sm" variant="quiet" icon="x" aria-label="Fermer" onClick={() => setFait(null)} />}>
          {fait.includes('règle') ? <a href="#/regles">Voir les règles</a> : null}
        </Alert>
      ) : null}

      <section className="bd-panel ac-panel">
        {nbSel && !lecture ? (
          <SelectionBar
            meta={meta}
            busy={busy}
            resume={
              <>
                <b>{cles.size ? `${cles.size} libellé${cles.size > 1 ? 's' : ''}` : nOps(ids.size)}</b>
                {cles.size ? <span className="muted"> · {nOps(nbSel)}</span> : null}
              </>
            }
            onCategorie={(id) => classer({ ...selection, category_id: id }, nomCat(id))}
            onIgnorer={() => classer({ ...selection, ignorer: true }, '')}
            onClear={vider}
          >
            {cles.size ? (
              <label className="sel-bar-option" title="Les prochaines opérations de ces libellés seront classées toutes seules">
                <input type="checkbox" checked={avecRegle} onChange={(e) => setAvecRegle(e.target.checked)} />
                Créer une règle par libellé
              </label>
            ) : null}
          </SelectionBar>
        ) : null}

        {mode === 'libelles' ? (
          !groupes.data ? (
            <p className="caption ac-vide">{groupes.loading ? 'Chargement…' : ''}</p>
          ) : !liste.length ? (
            <Vide filtre={!!recherche || sens !== 'tous' || comptes.length > 0} />
          ) : (
            <>
              <div className="bd-table-wrap">
                <table className="bd-table ac-table">
                  <thead>
                    <tr>
                      {lecture ? null : (
                        <th className="bd-tx-check">
                          <input
                            type="checkbox"
                            aria-label="Cocher tous les libellés affichés"
                            checked={montres.length > 0 && montres.every((g) => cles.has(g.cle))}
                            onChange={(e) => setCles(e.target.checked ? new Set(montres.map((g) => g.cle)) : new Set())}
                          />
                        </th>
                      )}
                      <th>Libellé</th>
                      <th>Compte</th>
                      <th className="bd-num">Op.</th>
                      <th className="bd-num">Total</th>
                      {lecture ? null : <th>Catégorie</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {montres.map((g, i) => {
                      const open = ouvert === g.cle;
                      const prop = g.proposition ? categoryLabel(meta, g.proposition.category_id) : null;
                      return (
                        <Fragment key={g.cle}>
                          <tr className={cles.has(g.cle) ? 'bd-tx-checked' : undefined}>
                            {lecture ? null : (
                              <td className="bd-tx-check">
                                <input type="checkbox" aria-label={`Cocher ${g.nom}`} checked={cles.has(g.cle)} onChange={() => undefined} onClick={(e) => cocher(i, e.shiftKey)} />
                              </td>
                            )}
                            <td>
                              <button type="button" className="ac-groupe" aria-expanded={open} onClick={() => setOuvert(open ? null : g.cle)} title="Voir les opérations de ce libellé">
                                {open ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
                                <span className="ac-groupe-text">
                                  <b>{g.nom}</b>
                                  <span className="bd-tx-raw" title={g.exemple}>{g.exemple}</span>
                                  <span className="bd-tx-sub">{g.du === g.au ? `le ${formatDate(g.du)}` : `du ${formatDate(g.du)} au ${formatDate(g.au)}`}</span>
                                </span>
                              </button>
                            </td>
                            <td className="muted ac-compte">{g.comptes.length > 1 ? `${g.comptes.length} comptes` : g.comptes[0]}</td>
                            <td className="bd-num">{g.nb}</td>
                            <td className="bd-num">
                              <Amount cents={g.total} />
                            </td>
                            {lecture ? null : (
                              <td>
                                <div className="ac-choix">
                                {prop?.name ? (
                                  <button type="button" className="ac-prop" disabled={busy} onClick={() => accepter([g.cle])} title="Accepter cette proposition : le libellé est classé et la règle créée">
                                    <CategoryTag {...prop} proposed={g.proposition!.origine} />
                                    <span className="ac-prop-ok">Accepter</span>
                                  </button>
                                ) : null}
                                <CategoryPicker
                                  meta={meta}
                                  value=""
                                  onChange={(v) => v && classer({ cles: [g.cle], category_id: Number(v), regle: true }, nomCat(Number(v)))}
                                  emptyLabel={null}
                                  placeholder={prop?.name ? 'Autre…' : 'Choisir…'}
                                  aria-label={`Catégorie de ${g.nom}`}
                                  className="ac-picker"
                                />
                                <Button size="sm" variant="quiet" icon="eyeOff" disabled={busy} aria-label={`Ignorer ${g.nom}`} title="Ignorer ce libellé : ses opérations ne comptent ni en revenu ni en dépense" onClick={() => classer({ cles: [g.cle], ignorer: true, regle: true }, '')} />
                                </div>
                              </td>
                            )}
                          </tr>
                          {open ? (
                            <tr className="ac-detail">
                              <td colSpan={lecture ? 4 : 6}>
                                <OperationsDuGroupe
                                  cle={g.cle}
                                  filtres={filtres}
                                  version={version}
                                  meta={meta}
                                  coches={ids}
                                  toutCoche={cles.has(g.cle)}
                                  onCheck={lecture ? undefined : cocherOp}
                                />
                              </td>
                            </tr>
                          ) : null}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <Suite montres={montres.length} total={liste.length} quoi="libellés" onPlus={() => setLimite(limite + PAS)} />
            </>
          )
        ) : !ops.data ? (
          <p className="caption ac-vide">{ops.loading ? 'Chargement…' : ''}</p>
        ) : !ops.data.lignes.length ? (
          <Vide filtre={!!recherche || sens !== 'tous' || comptes.length > 0} />
        ) : (
          <>
            <TransactionTable
              rows={ops.data.lignes.map((t) => txRow(meta, t))}
              checked={lecture ? undefined : ids}
              onCheck={lecture ? undefined : (id, shift) => cocherOp(id, shift, ops.data!.lignes)}
              onCheckAll={(all, on) => setIds(on ? new Set(all) : new Set())}
              categoryCell={
                lecture
                  ? undefined
                  : (r) => (
                      <CategoryPicker
                        meta={meta}
                        value=""
                        onChange={(v) => v && classer({ ids: [r.id], category_id: Number(v) }, nomCat(Number(v)))}
                        emptyLabel={null}
                        placeholder={r.proposal?.name ? `${r.proposal.name} ?` : 'Choisir…'}
                        aria-label={`Catégorie de ${r.label}`}
                        className="ac-picker"
                      />
                    )
              }
            />
            <Suite montres={ops.data.lignes.length} total={ops.data.nb} quoi="opérations" onPlus={() => setLimite(limite + PAS)} />
          </>
        )}
      </section>

      {lecture ? null : (
        <p className="caption">
          Choisir une catégorie pour un libellé classe toutes ses opérations et crée la règle qui classera les suivantes. « Ignorer » sert aux mouvements qui ne sont
          ni un revenu ni une dépense : virement entre vos comptes, relevé de carte à débit différé. Maj + clic coche une plage.
        </p>
      )}
    </main>
  );
}

function Vide({ filtre }: { filtre: boolean }) {
  return (
    <div className="empty">
      <p>{filtre ? 'Aucune opération à classer ne correspond à ces filtres.' : 'Tout est classé.'}</p>
      {filtre ? null : <a href="#/analyse">Ouvrir l’analyse</a>}
    </div>
  );
}

function Suite({ montres, total, quoi, onPlus }: { montres: number; total: number; quoi: string; onPlus: () => void }) {
  if (montres >= total) return null;
  return (
    <div className="pager">
      <span>
        {montres.toLocaleString('fr-FR')} {quoi} sur {total.toLocaleString('fr-FR')}, {quoi === 'opérations' ? 'les plus récentes' : 'les plus gros montants'} d’abord
      </span>
      <Button size="sm" variant="quiet" onClick={onPlus}>
        Afficher la suite
      </Button>
    </div>
  );
}

/** Les opérations à classer d'un libellé : on peut n'en cocher que certaines. */
function OperationsDuGroupe({ cle, filtres, version, meta, coches, toutCoche, onCheck }: {
  cle: string;
  filtres: Record<string, unknown>;
  version: number;
  meta: ScreenProps['meta'];
  coches: Set<number>;
  toutCoche: boolean;
  onCheck?: (id: number, shift: boolean, rows: Tx[]) => void;
}) {
  const { data, error } = useApi<Page>(`/api/transactions?${qs({ ...filtres, etat: 'a_classer', cle, parPage: 200 })}&_v=${version}`);
  if (error) return <p className="caption error-text">{error}</p>;
  if (!data) return <p className="caption">Chargement…</p>;
  return (
    <TransactionTable
      rows={data.lignes.map((t) => ({ ...txRow(meta, t), raw: t.libelle_brut }))}
      columns={['date', 'libelle', 'brut', 'compte', 'montant']}
      checked={onCheck ? (toutCoche ? new Set(data.lignes.map((t) => t.id)) : coches) : undefined}
      onCheck={onCheck && !toutCoche ? (id, shift) => onCheck(id, shift, data.lignes) : undefined}
    />
  );
}
