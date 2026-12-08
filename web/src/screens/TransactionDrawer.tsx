import { useEffect, useState } from 'react';
import { api, estProposee, type Meta, type Tx } from '../api';
import { Alert, Amount, Button, Field, Icon, SelectField, TypeBadge } from '../ds';
import { formatCents, formatDate, parseCents } from '../format';
import { CategoryField, CategoryPicker } from '../CategoryPicker';
import { foyerOf } from '../personnes';
import { useLectureSeule } from '../lecture';

const SOURCES: Record<string, string> = {
  manual: 'choisie à la main',
  marchand: 'celle du marchand, dans le carnet',
  compte: 'celle du compte de passage',
  import: 'proposée d’après la catégorie de la banque, à valider',
  annuaire: 'proposée par l’annuaire d’enseignes, à valider',
  mot: 'proposée d’après un mot du libellé, à valider',
};
interface Part {
  montant: string; // saisie en euros, sans signe
  category: string;
  note: string;
}
const euros = (cents: number) => (Math.abs(cents) / 100).toLocaleString('fr-FR', { minimumFractionDigits: 2, useGrouping: false });

const TYPE_OPTIONS = [
  { value: 'auto', label: 'Automatique' },
  { value: 'normal', label: 'Normal' },
  { value: 'transfert_interne', label: 'Transfert interne' },
  { value: 'reglement_carte', label: 'Règlement carte' },
];

/** Panneau d'édition : libellé perso, note, catégorie, type, personne, charge fixe. */
export function TransactionDrawer({
  tx,
  meta,
  onClose,
  onSaved,
  onChanged,
}: {
  tx: Tx;
  meta: Meta | null;
  onClose: () => void;
  onSaved: () => void;
  /** Modification enregistrée sans fermer le panneau (drapeau « à vérifier »). */
  onChanged?: () => void;
}) {
  // Consultation : le détail se lit, rien ne se modifie.
  const lecture = useLectureSeule();
  // Drapeau « à vérifier » : enregistré aussitôt, sans attendre « Enregistrer ».
  const [flagged, setFlagged] = useState(!!tx.a_verifier);
  const toggleFlag = async () => {
    const next = !flagged;
    setFlagged(next);
    try {
      await api(`/api/transactions/${tx.id}`, { method: 'PATCH', body: { a_verifier: next } });
      onChanged?.();
    } catch (e) {
      setFlagged(!next);
      setError((e as Error).message);
    }
  };
  const [libelle, setLibelle] = useState(tx.libelle_perso ?? '');
  const [note, setNote] = useState(tx.note ?? '');
  const [category, setCategory] = useState(tx.category_id ? String(tx.category_id) : '');
  const [type, setType] = useState(tx.type_manuel ? tx.type : 'auto');
  // Personne : « auto » suit la carte et les titulaires ; sinon choisie à la main (« aucune » = partagée).
  const initialPersonne = tx.personne_manuelle ? (tx.personne_id != null ? String(tx.personne_id) : 'aucune') : 'auto';
  const [personne, setPersonne] = useState(initialPersonne);
  const foyer = foyerOf(meta);
  // Charge fixe : « auto » suit le motif de la charge ; sinon rattachement à la main (ou « none »).
  const initialCharge = tx.recurring_manuel ? (tx.recurring_id ? String(tx.recurring_id) : 'none') : 'auto';
  const [charge, setCharge] = useState(initialCharge);
  // Autre compte : « auto » suit le rapprochement ; sinon un compte choisi à la main, ou « aucun » (opération avec l'extérieur).
  const initialAutre = tx.contrepartie_manuelle == null ? 'auto' : tx.contrepartie_manuelle === 0 ? 'aucun' : String(tx.contrepartie_manuelle);
  const [autre, setAutre] = useState(initialAutre);
  const [autreMotif, setAutreMotif] = useState(true);
  const [motifValue, setMotifValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Corriger ou valider une catégorie : « toujours » l'apprend au marchand, pour ses autres opérations et les suivantes.
  const [toujours, setToujours] = useState(true);
  // Découpage
  const [parts, setParts] = useState<Part[] | null>(null);
  const [partsLoaded, setPartsLoaded] = useState<Part[] | null>(null);

  useEffect(() => {
    api<{ valeur: string }>(`/api/rules/pattern?libelle=${encodeURIComponent(tx.libelle_brut)}`).then((r) => setMotifValue(r.valeur), () => undefined);
    if (tx.nb_parts)
      api<{ montant: number; category_id: number | null; note: string | null }[]>(`/api/transactions/${tx.id}/splits`).then((rows) => {
        const p = rows.map((r) => ({ montant: euros(r.montant), category: r.category_id ? String(r.category_id) : '', note: r.note ?? '' }));
        setParts(p);
        setPartsLoaded(p);
      });
  }, [tx.id, tx.libelle_brut, tx.nb_parts]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const categoryChanged = category !== (tx.category_id ? String(tx.category_id) : '');
  const sign = tx.montant < 0 ? -1 : 1;
  const partCents = (parts ?? []).map((p) => parseCents(p.montant));
  const partsSum = partCents.reduce<number>((s, c) => s + Math.abs(c ?? 0), 0);
  const partsLeft = Math.abs(tx.montant) - partsSum;
  // La première part absorbe le reste : saisir le montant des autres suffit.
  const setPart = (i: number, patch: Partial<Part>) =>
    setParts((ps) => {
      const next = ps!.map((p, j) => (j === i ? { ...p, ...patch } : p));
      if (i > 0 && patch.montant !== undefined) {
        const others = next.slice(1).reduce((s, p) => s + Math.abs(parseCents(p.montant) ?? 0), 0);
        const rest = Math.abs(tx.montant) - others;
        if (rest > 0) next[0] = { ...next[0], montant: euros(rest) };
      }
      return next;
    });
  const missing = (parts ?? []).some((p) => !parseCents(p.montant));
  const startSplit = () =>
    setParts([
      { montant: euros(tx.montant), category, note: '' },
      { montant: '', category: '', note: '' },
    ]);

  // Comptes proposés comme autre compte : tous les comptes visibles sauf celui de l'opération.
  const autresComptes = (meta?.accounts ?? []).filter((a) => a.actif && a.id !== tx.account_id);
  const compteChoisi = autresComptes.find((a) => String(a.id) === autre);
  const autreExterne = !!compteChoisi && compteChoisi.nature === 'external' && autre !== initialAutre;
  const nomAutre = tx.contrepartie_nom ?? (tx.contrepartie_masquee ? 'compte non partagé' : 'aucun');

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const body: Record<string, unknown> = {
        libelle_perso: libelle.trim() || null,
        note: note.trim() || null,
      };
      if (categoryChanged) {
        body.category_id = category ? Number(category) : null;
        if (category && toujours) body.apprendre = true;
      }
      const partsChanged = JSON.stringify(parts) !== JSON.stringify(partsLoaded);
      if (parts && parts.length && partsChanged) {
        if (partCents.some((c) => c === null || c === 0)) throw new Error('Chaque part a un montant.');
        if (partsLeft !== 0) throw new Error(`Les parts doivent totaliser ${formatCents(Math.abs(tx.montant))}.`);
      }
      const typeChanged = type !== (tx.type_manuel ? tx.type : 'auto');
      if (typeChanged) body.type = type;
      if (personne !== initialPersonne) body.personne_id = personne === 'auto' ? 'auto' : personne === 'aucune' ? null : Number(personne);
      if (autre !== initialAutre) {
        body.contrepartie_id = autre === 'auto' ? 'auto' : autre === 'aucun' ? null : Number(autre);
        if (autreExterne && autreMotif && motifValue.trim()) body.motif = motifValue.trim();
      }
      if (charge !== initialCharge) body.recurring_id = charge === 'auto' ? 'auto' : charge === 'none' ? null : Number(charge);
      await api(`/api/transactions/${tx.id}`, { method: 'PATCH', body });
      if (partsChanged)
        await api(`/api/transactions/${tx.id}/splits`, {
          method: 'PUT',
          body: { parts: (parts ?? []).map((p, i) => ({ montant: sign * Math.abs(partCents[i]!), category_id: p.category ? Number(p.category) : null, note: p.note })) },
        });
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="drawer-scrim" onClick={onClose} />
      <aside className="drawer" role="dialog" aria-label="Modifier la transaction">
        <header className="drawer-head">
          <div className="stack" style={{ gap: 4, minWidth: 0 }}>
            <h2 className="section-title">{tx.libelle_perso || tx.libelle_suggere || tx.libelle_brut}</h2>
            <span className="raw">{tx.libelle_brut}</span>
          </div>
          <div className="row" style={{ gap: 4, flexShrink: 0 }}>
            <button
              type="button"
              data-ecriture
              className="tx-flag-toggle"
              aria-pressed={flagged}
              onClick={toggleFlag}
              title={flagged ? 'Retirer le marquage « à vérifier »' : 'Marquer l’opération à vérifier, pour y revenir plus tard'}
            >
              <Icon name="flag" />
              {flagged ? 'À vérifier' : 'Marquer à vérifier'}
            </button>
            <Button variant="quiet" size="sm" icon="x" aria-label="Fermer" onClick={onClose} />
          </div>
        </header>
        <div className="drawer-body">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <Amount cents={tx.montant} size="lg" variant={tx.type === 'transfert_interne' || tx.type === 'reglement_carte' ? 'neutral' : 'transaction'} />
            <TypeBadge type={tx.type} counted={!!tx.comptee} cents={tx.montant} />
          </div>
          <dl className="dl">
            <dt>Date budgétaire</dt>
            <dd>{formatDate(tx.date_budget)}</dd>
            <dt>Date opération</dt>
            <dd>{formatDate(tx.date_op)}</dd>
            <dt>Date valeur</dt>
            <dd>{formatDate(tx.date_valeur)}</dd>
            <dt>Compte</dt>
            <dd>{tx.compte_nom}{tx.carte_last4 ? ` · carte … ${tx.carte_last4}` : ''}</dd>
            {tx.carte_last4 ? (
              <>
                <dt>Règlement</dt>
                <dd>{tx.settlement_id ? 'Rapproché' : 'En-cours ou non rapproché'}</dd>
              </>
            ) : null}
          </dl>

          <fieldset className="drawer-fieldset" disabled={lecture}>
          <Field label="Libellé" placeholder={tx.libelle_suggere || tx.libelle_brut} value={libelle} onChange={(e) => setLibelle(e.target.value)} hint="Remplace le libellé affiché." />
          {parts ? null : (
            <div className="stack" style={{ gap: 'var(--space-2)' }}>
              <CategoryField
                label="Catégorie"
                meta={meta}
                value={category}
                onChange={setCategory}
                hint={tx.category_source ? `Actuellement ${SOURCES[tx.category_source]}.` : undefined}
              />
              {tx.categorie_code ? (
                <p className="corr-note">
                  Catégorie de la banque : <span className="raw raw-ink">{tx.categorie_code}</span> ·{' '}
                  <a href="#/categories?voir=correspondances" className="link-btn">Modifier la correspondance</a>
                </p>
              ) : null}
              {categoryChanged && category ? (
                <div className="rule-box" role="radiogroup" aria-label="Portée de la catégorie">
                  <label className="row">
                    <input type="radio" name="portee" checked={toujours} onChange={() => setToujours(true)} />
                    <span>
                      Toujours pour <strong>{tx.marchand_propose ?? 'ce marchand'}</strong> : ses autres opérations et les suivantes
                    </span>
                  </label>
                  <label className="row">
                    <input type="radio" name="portee" checked={!toujours} onChange={() => setToujours(false)} />
                    Seulement cette opération
                  </label>
                </div>
              ) : null}
              {!categoryChanged && estProposee(tx.category_source) && tx.category_id ? (
                <div className="row">
                  <Button
                    size="sm"
                    variant="secondary"
                    icon="check"
                    onClick={async () => {
                      await api(`/api/transactions/${tx.id}`, { method: 'PATCH', body: { category_id: tx.category_id, apprendre: true } });
                      onSaved();
                    }}
                  >
                    Valider pour {tx.marchand_propose ?? 'ce marchand'}
                  </Button>
                </div>
              ) : null}
              <div className="row">
                {tx.category_source === 'manual' && !categoryChanged ? (
                  <Button
                    size="sm"
                    variant="quiet"
                    onClick={async () => {
                      await api(`/api/transactions/${tx.id}`, { method: 'PATCH', body: { category_id: 'auto' } });
                      onSaved();
                    }}
                  >
                    Revenir à la catégorie automatique
                  </Button>
                ) : null}
                {tx.type === 'normal' ? (
                  <Button size="sm" variant="quiet" icon="split" onClick={startSplit}>
                    Découper la transaction
                  </Button>
                ) : null}
              </div>
            </div>
          )}
          {parts ? (
            <fieldset className="stack" style={{ border: 0, padding: 0, margin: 0, gap: 'var(--space-2)' }}>
              <legend className="bd-field-label" style={{ marginBottom: 'var(--space-2)' }}>
                <Icon name="split" /> Parts de la transaction
              </legend>
              {parts.map((p, i) => (
                <div key={i} className="split-part">
                  <CategoryPicker meta={meta} aria-label={`Catégorie de la part ${i + 1}`} value={p.category} onChange={(v) => setPart(i, { category: v })} />
                  <input className="bd-input bd-input-amount" inputMode="decimal" aria-label={`Montant de la part ${i + 1}`} value={p.montant} onChange={(e) => setPart(i, { montant: e.target.value })} />
                  <Button size="sm" variant="quiet" icon="x" aria-label={`Retirer la part ${i + 1}`} disabled={parts.length <= 2} onClick={() => setParts(parts.filter((_, j) => j !== i))} />
                </div>
              ))}
              {parts.length ? <div className="split-sum">
                <Button
                  size="sm"
                  variant="quiet"
                  icon="plus"
                  onClick={() => setParts([...parts, { montant: partsLeft > 0 ? euros(partsLeft) : '', category: '', note: '' }])}
                >
                  Ajouter une part
                </Button>
                <span className={partsLeft === 0 && !missing ? 'muted' : 'error-text'}>
                  {missing ? 'Chaque part a un montant' : partsLeft === 0 ? 'Total juste' : partsLeft > 0 ? `Reste ${formatCents(partsLeft)} à répartir` : `Dépasse de ${formatCents(-partsLeft)}`}
                </span>
              </div> : null}
              <Button size="sm" variant="quiet" onClick={() => setParts(partsLoaded && partsLoaded.length ? [] : null)}>
                {partsLoaded && partsLoaded.length ? 'Supprimer le découpage' : 'Annuler le découpage'}
              </Button>
              {parts.length === 0 ? <p className="caption">Le découpage sera supprimé à l’enregistrement.</p> : null}
            </fieldset>
          ) : null}
          <SelectField label="Type" options={TYPE_OPTIONS} value={type} onChange={(e) => setType(e.target.value as Tx['type'] | 'auto')} hint="« Automatique » laisse les rapprochements décider." />
          {!tx.card_id && tx.type !== 'reglement_carte' ? (
            <>
              <SelectField
                label="Autre compte"
                value={autre}
                onChange={(e) => setAutre(e.target.value)}
                options={[
                  { value: 'auto', label: `Automatique${tx.contrepartie_manuelle == null ? ` (${nomAutre})` : ''}` },
                  ...autresComptes.map((a) => ({
                    value: String(a.id),
                    label: a.nature === 'external' ? `${a.nom} (${a.passage ? 'compte de passage' : 'placement'})` : a.nom,
                  })),
                  ...(tx.contrepartie_manuelle === -1 ? [{ value: '-1', label: 'Compte non partagé' }] : []),
                  { value: 'aucun', label: 'Aucun : opération avec l’extérieur' },
                ]}
                hint={
                  autre === 'aucun'
                    ? 'Jamais un virement interne : compté comme dépense ou revenu partout.'
                    : compteChoisi?.nature === 'imported'
                      ? 'Virement interne : apparié à l’opération inverse de ce compte, à 10 jours près.'
                      : compteChoisi?.passage
                        ? 'Compte de passage : compté comme dépense (ou revenu), avec la catégorie du compte.'
                        : compteChoisi
                          ? 'Placement : compté comme de l’épargne.'
                          : '« Automatique » : l’autre côté du virement, ou le compte externe reconnu dans le libellé.'
                }
              />
              {autreExterne ? (
                <div className="rule-box">
                  <label className="row">
                    <input type="checkbox" checked={autreMotif} onChange={(e) => setAutreMotif(e.target.checked)} />
                    Reconnaître aussi les libellés qui contiennent
                  </label>
                  {autreMotif ? (
                    <>
                      <input className="bd-input raw-input" aria-label="Motif du compte" value={motifValue} onChange={(e) => setMotifValue(e.target.value)} />
                      <p className="caption">Devient le motif de libellé du compte {compteChoisi?.nom} (il remplace le motif actuel s’il y en a un).</p>
                    </>
                  ) : null}
                </div>
              ) : null}
            </>
          ) : null}
          {foyer.length > 1 || tx.personne_manuelle ? (
            <SelectField
              label="Personne"
              value={personne}
              onChange={(e) => setPersonne(e.target.value)}
              options={[
                { value: 'auto', label: `Automatique${tx.personne_manuelle ? '' : ` (${tx.personne_nom ?? 'partagée'})`}` },
                ...foyer.map((p) => ({ value: String(p.id), label: p.nom })),
                { value: 'aucune', label: 'Partagée (aucune personne)' },
              ]}
              hint="« Automatique » : le porteur de la carte, sinon le titulaire du compte."
            />
          ) : null}
          {(() => {
            // Un débit se rattache à une charge fixe, un crédit à un revenu fixe.
            const revenu = tx.montant > 0;
            const liste = (meta?.charges ?? []).filter((c) => (c.sens ?? 'debit') === (revenu ? 'credit' : 'debit') || c.id === tx.recurring_id);
            if (!liste.length && !tx.recurring_id) return null;
            return (
              <SelectField
                label={revenu ? 'Revenu fixe' : 'Charge fixe'}
                value={charge}
                onChange={(e) => setCharge(e.target.value)}
                options={[
                  { value: 'auto', label: `Automatique${!tx.recurring_manuel ? ` (${tx.charge_nom ?? 'aucun'})` : ''}` },
                  { value: 'none', label: revenu ? 'Aucun revenu fixe' : 'Aucune charge fixe' },
                  ...liste.map((c) => ({ value: String(c.id), label: c.actif ? c.nom : `${c.nom} (${revenu ? 'arrêté' : 'arrêtée'})` })),
                ]}
                hint={charge === 'auto' ? `Rattachée par le motif de libellé ${revenu ? 'du revenu' : 'de la charge'}.` : 'Rattachement fixé à la main.'}
              />
            );
          })()}
          <div className="bd-field">
            <label className="bd-field-label" htmlFor="tx-note">Note</label>
            <textarea id="tx-note" className="bd-input" value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
          </fieldset>
          {error ? <Alert tone="danger" title="Modification non enregistrée">{error}</Alert> : null}
        </div>
        <footer className="drawer-foot">
          {lecture ? (
            <Button onClick={onClose}>Fermer</Button>
          ) : (
            <>
              <Button variant="quiet" onClick={onClose}>Annuler</Button>
              <Button variant="primary" onClick={save} disabled={busy}>Enregistrer la transaction</Button>
            </>
          )}
        </footer>
      </aside>
    </>
  );
}
