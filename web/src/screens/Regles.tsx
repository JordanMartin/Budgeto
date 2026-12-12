/**
 * Règles : chaque règle donne une catégorie aux opérations dont le libellé correspond, ou les fait ignorer.
 * Les conditions se combinent par « et » dans un groupe, les groupes par « ou ».
 */
import { useEffect, useMemo, useState } from 'react';
import { api, OPS_REGLE, type Condition, type Meta, type OpRegle, type Regle } from '../api';
import type { ScreenProps } from '../App';
import { categoryLabel } from '../categories';
import { CategoryPicker, fold } from '../CategoryPicker';
import { Alert, Amount, Badge, Button, CategoryTag, Icon, Segmented, SelectField } from '../ds';
import { formatCents, formatDate } from '../format';
import { useApi } from '../hooks';
import { useLectureSeule } from '../lecture';
import { Modal } from '../Modal';
import { nOps, PageHead, useDebounced } from '../parts';

const SENS: { value: Regle['sens']; label: string }[] = [
  { value: 'tous', label: 'Entrées et sorties' },
  { value: 'debit', label: 'Sorties seulement' },
  { value: 'credit', label: 'Entrées seulement' },
];
const opLabel = (op: OpRegle) => OPS_REGLE.find((o) => o.value === op)!.label;

/** « contient « CARREFOUR » et ne contient pas « DRIVE » », les groupes séparés par « ou ». */
export function ConditionsTexte({ conditions }: { conditions: Condition[][] }) {
  return (
    <span className="rg-conditions">
      {conditions.map((g, i) => (
        <span key={i} className="rg-groupe">
          {i ? <span className="rg-ou">ou</span> : null}
          {g.map((c, j) => (
            <span key={j}>
              {j ? <span className="muted"> et </span> : null}
              <span className="muted">{opLabel(c.op)}</span> <b className="rg-valeur">{c.valeur}</b>
            </span>
          ))}
        </span>
      ))}
    </span>
  );
}

type Filtre = 'toutes' | 'categorie' | 'ignorer';

export function Regles({ meta, refreshMeta, params }: ScreenProps) {
  const lecture = useLectureSeule();
  const { data, error, reload } = useApi<{ regles: Regle[] }>('/api/regles');
  const [q, setQ] = useState('');
  const [filtre, setFiltre] = useState<Filtre>('toutes');
  const [edition, setEdition] = useState<Partial<Regle> | null>(() => {
    const cle = params.get('nouvelle');
    return cle !== null && !lecture ? { conditions: [[{ op: 'contient', valeur: cle }]] } : null;
  });
  const modifier = params.get('modifier');
  useEffect(() => {
    const r = modifier && data?.regles.find((x) => x.id === Number(modifier));
    if (r) setEdition(r);
  }, [modifier, data]);

  const regles = useMemo(() => {
    const mots = fold(q).split(/\s+/).filter(Boolean);
    return (data?.regles ?? []).filter((r) => {
      if (filtre !== 'toutes' && r.action !== filtre) return false;
      if (!mots.length) return true;
      const l = categoryLabel(meta, r.category_id);
      const texte = fold([...r.conditions.flat().map((c) => c.valeur), l.name, l.parent].filter(Boolean).join(' '));
      return mots.every((m) => texte.includes(m));
    });
  }, [data, q, filtre, meta]);
  const fini = () => {
    setEdition(null);
    reload();
    refreshMeta();
  };
  const nb = data?.regles.length ?? 0;

  return (
    <main className="main">
      <PageHead
        title="Règles"
        sub={data ? (nb ? `${nb} règle${nb > 1 ? 's' : ''} classe${nb > 1 ? 'nt' : ''} vos opérations d’après leur libellé` : 'Aucune règle pour l’instant') : undefined}
        actions={
          <Button variant="primary" icon="plus" data-ecriture="" onClick={() => setEdition({})}>
            Nouvelle règle
          </Button>
        }
      />
      {error ? <Alert tone="danger" title="Règles indisponibles">{error}</Alert> : null}
      <div className="filters">
        <input type="search" className="bd-input" placeholder="Chercher un texte ou une catégorie" aria-label="Chercher une règle" value={q} onChange={(e) => setQ(e.target.value)} />
        <Segmented
          label="Effet"
          options={[
            { value: 'toutes', label: 'Toutes' },
            { value: 'categorie', label: 'Catégorie' },
            { value: 'ignorer', label: 'Ignorer' },
          ]}
          value={filtre}
          onChange={setFiltre}
        />
      </div>

      <section className="bd-panel">
        {!data ? null : !regles.length ? (
          <div className="empty">
            <p>{nb ? 'Aucune règle ne correspond.' : 'Les règles se créent toutes seules quand vous classez un libellé dans « À classer ». Vous pouvez aussi en écrire une ici.'}</p>
            {nb ? null : <a href="#/a-classer">Ouvrir « À classer »</a>}
          </div>
        ) : (
          <div className="bd-table-wrap">
            <table className="bd-table rg-table">
              <thead>
                <tr>
                  <th>Quand le libellé</th>
                  <th>Alors</th>
                  <th className="bd-num">Opérations</th>
                  <th className="bd-num">Total</th>
                </tr>
              </thead>
              <tbody>
                {regles.map((r) => {
                  const compte = r.compte_id ? meta?.comptes.find((c) => c.id === r.compte_id)?.nom : null;
                  return (
                    <tr key={r.id} className="bd-tx-clickable" tabIndex={0} onClick={() => setEdition(r)} onKeyDown={(e) => e.key === 'Enter' && e.target === e.currentTarget && setEdition(r)}>
                      <td>
                        <ConditionsTexte conditions={r.conditions} />
                        {r.sens !== 'tous' || compte ? (
                          <span className="bd-tx-sub">
                            {[r.sens === 'debit' ? 'sorties seulement' : r.sens === 'credit' ? 'entrées seulement' : null, compte ? `compte ${compte}` : null].filter(Boolean).join(' · ')}
                          </span>
                        ) : null}
                      </td>
                      <td>{r.action === 'ignorer' ? <Badge><Icon name="eyeOff" /> Ignorer</Badge> : <CategoryTag {...categoryLabel(meta, r.category_id)} />}</td>
                      <td className="bd-num">
                        {r.nb ? (
                          <a href={`#/transactions?regle=${r.id}`} onClick={(e) => e.stopPropagation()} title="Voir les opérations classées par cette règle">
                            {r.nb.toLocaleString('fr-FR')}
                          </a>
                        ) : (
                          <span className="muted">0</span>
                        )}
                      </td>
                      <td className="bd-num">{r.nb ? <Amount cents={r.total} variant={r.action === 'ignorer' ? 'neutral' : 'transaction'} /> : null}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <p className="caption">
        Quand plusieurs règles valent pour une opération, la plus précise l’emporte : « est exactement », puis un compte précisé, puis le plus de conditions, puis le texte
        le plus long. Une catégorie choisie à la main n’est jamais remplacée par une règle.
      </p>
      {edition ? <RegleDialog meta={meta} regle={edition} onClose={() => setEdition(null)} onSaved={fini} /> : null}
    </main>
  );
}

interface Apercu {
  nb: number;
  total: number;
  manuelles: number;
  exemples: { id: number; date: string; libelle: string; montant: number; compte: string }[];
}

/** Création ou modification d'une règle, avec l'aperçu des opérations qu'elle prend. */
export function RegleDialog({ meta, regle, onClose, onSaved }: { meta: Meta | null; regle: Partial<Regle>; onClose: () => void; onSaved: () => void }) {
  const lecture = useLectureSeule();
  const [groupes, setGroupes] = useState<Condition[][]>(() => (regle.conditions?.length ? regle.conditions.map((g) => g.map((c) => ({ ...c }))) : [[{ op: 'contient', valeur: '' }]]));
  const [sens, setSens] = useState<Regle['sens']>(regle.sens ?? 'tous');
  const [compte, setCompte] = useState(regle.compte_id ? String(regle.compte_id) : '');
  const [action, setAction] = useState<Regle['action']>(regle.action ?? 'categorie');
  const [categorie, setCategorie] = useState(regle.category_id ? String(regle.category_id) : '');
  const [apercu, setApercu] = useState<Apercu | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const saisie = { conditions: groupes, sens, compte_id: compte ? Number(compte) : null };
  const cle = useDebounced(JSON.stringify(saisie), 350);
  const rempli = groupes.some((g) => g.some((c) => c.valeur.trim() && c.op !== 'ne_contient_pas'));
  useEffect(() => {
    if (!rempli || lecture) return setApercu(null);
    let vivant = true;
    api<Apercu>('/api/regles/apercu', { body: JSON.parse(cle) })
      .then((a) => vivant && (setApercu(a), setErreur(null)))
      .catch((e) => vivant && (setApercu(null), setErreur((e as Error).message)));
    return () => {
      vivant = false;
    };
  }, [cle, rempli, lecture]);

  const maj = (gi: number, ci: number, c: Partial<Condition>) => setGroupes(groupes.map((g, i) => (i === gi ? g.map((x, j) => (j === ci ? { ...x, ...c } : x)) : g)));
  const retirer = (gi: number, ci: number) => {
    const next = groupes.map((g, i) => (i === gi ? g.filter((_, j) => j !== ci) : g)).filter((g) => g.length);
    setGroupes(next.length ? next : [[{ op: 'contient', valeur: '' }]]);
  };
  const enregistrer = async () => {
    setBusy(true);
    setErreur(null);
    try {
      const body = { ...saisie, action, category_id: action === 'categorie' ? Number(categorie) || null : null };
      await api(regle.id ? `/api/regles/${regle.id}` : '/api/regles', { method: regle.id ? 'PUT' : 'POST', body });
      onSaved();
    } catch (e) {
      setErreur((e as Error).message);
      setBusy(false);
    }
  };
  const supprimer = async () => {
    setBusy(true);
    try {
      await api(`/api/regles/${regle.id}`, { method: 'DELETE' });
      onSaved();
    } catch (e) {
      setErreur((e as Error).message);
      setBusy(false);
    }
  };
  const pret = rempli && (action === 'ignorer' || !!categorie);

  return (
    <Modal title={regle.id ? 'Règle' : 'Nouvelle règle'} large onClose={onClose}>
      <fieldset className="rg-form" disabled={lecture}>
        <div className="rg-bloc">
          <span className="label">Quand le libellé de l’opération</span>
          {groupes.map((g, gi) => (
            <div key={gi} className="rg-edit-groupe">
              {gi ? <span className="rg-ou">ou</span> : null}
              {g.map((c, ci) => (
                <div key={ci} className="rg-ligne">
                  <span className="rg-et muted">{ci ? 'et' : ''}</span>
                  <select className="bd-input" aria-label="Condition" value={c.op} onChange={(e) => maj(gi, ci, { op: e.target.value as OpRegle })}>
                    {OPS_REGLE.map((o) => (
                      <option key={o.value} value={o.value}>{o.label}</option>
                    ))}
                  </select>
                  <input className="bd-input rg-texte" aria-label="Texte cherché" placeholder="Texte du libellé" value={c.valeur} autoFocus={!regle.id && gi === 0 && ci === 0 && !c.valeur} onChange={(e) => maj(gi, ci, { valeur: e.target.value })} />
                  <Button size="sm" variant="quiet" icon="x" aria-label="Retirer cette condition" disabled={groupes.length === 1 && g.length === 1} onClick={() => retirer(gi, ci)} />
                </div>
              ))}
              <button type="button" className="link-btn rg-plus" onClick={() => setGroupes(groupes.map((x, i) => (i === gi ? [...x, { op: 'contient', valeur: '' }] : x)))}>
                + et…
              </button>
            </div>
          ))}
          <button type="button" className="link-btn rg-plus" onClick={() => setGroupes([...groupes, [{ op: 'contient', valeur: '' }]])}>
            + ou un autre libellé…
          </button>
          <span className="caption">Sans tenir compte des majuscules ni des accents.</span>
        </div>

        <div className="form-grid">
          <SelectField label="Sens" value={sens} onChange={(e) => setSens(e.target.value as Regle['sens'])} options={SENS} hint="« Entrées et sorties » : un remboursement suit la dépense, un retrait suit l’épargne." />
          <SelectField label="Compte" value={compte} onChange={(e) => setCompte(e.target.value)} options={[{ value: '', label: 'Tous les comptes' }, ...(meta?.comptes ?? []).map((c) => ({ value: c.id, label: c.nom }))]} />
        </div>

        <div className="rg-bloc">
          <span className="label">Alors</span>
          <Segmented
            label="Effet de la règle"
            options={[
              { value: 'categorie', label: 'Classer dans une catégorie' },
              { value: 'ignorer', label: 'Ignorer l’opération' },
            ]}
            value={action}
            onChange={setAction}
          />
          {action === 'categorie' ? (
            <CategoryPicker meta={meta} value={categorie} onChange={setCategorie} emptyLabel={null} placeholder="Choisir une catégorie…" aria-label="Catégorie" />
          ) : (
            <span className="caption">L’opération reste visible dans Transactions mais ne compte ni en revenu, ni en dépense, ni en épargne : virement entre vos comptes, relevé de carte à débit différé…</span>
          )}
        </div>
      </fieldset>

      <div className="rg-apercu" aria-live="polite">
        {lecture ? null : !rempli ? (
          <span className="caption">Saisissez un texte pour voir les opérations que la règle prendra.</span>
        ) : !apercu ? (
          <span className="caption">{erreur ? '' : 'Recherche…'}</span>
        ) : (
          <>
            <span>
              <b>{nOps(apercu.nb)}</b> {apercu.nb > 1 ? 'correspondent' : 'correspond'} aujourd’hui{apercu.nb ? ` · ${formatCents(apercu.total, { signed: true })}` : ''}
              {apercu.manuelles ? <span className="muted"> · dont {apercu.manuelles} classée{apercu.manuelles > 1 ? 's' : ''} à la main, laissée{apercu.manuelles > 1 ? 's' : ''} telle{apercu.manuelles > 1 ? 's' : ''} quelle{apercu.manuelles > 1 ? 's' : ''}</span> : null}
            </span>
            {apercu.exemples.length ? (
              <ul className="rg-exemples">
                {apercu.exemples.map((t) => (
                  <li key={t.id}>
                    <span className="muted">{formatDate(t.date, true)}</span>
                    <span className="raw" title={t.libelle}>{t.libelle}</span>
                    <Amount cents={t.montant} />
                  </li>
                ))}
              </ul>
            ) : null}
            {apercu.nb > apercu.exemples.length ? <span className="caption">et {apercu.nb - apercu.exemples.length} autres</span> : null}
          </>
        )}
      </div>
      {erreur ? <Alert tone="danger" title="Règle refusée">{erreur}</Alert> : null}
      <div className="row row-end dialog-foot" data-ecriture="">
        {regle.id ? (
          <Button variant="quiet" className="danger-text dialog-foot-start" icon="trash" disabled={busy} onClick={supprimer} title="Ses opérations redeviennent à classer, sauf si une autre règle les prend">
            Supprimer
          </Button>
        ) : null}
        <Button variant="quiet" onClick={onClose}>
          Annuler
        </Button>
        <Button variant="primary" disabled={!pret || busy} onClick={enregistrer}>
          {regle.id ? 'Enregistrer' : 'Créer la règle'}
        </Button>
      </div>
    </Modal>
  );
}
