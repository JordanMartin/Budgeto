import { useEffect, useState } from 'react';
import { api, type Meta, type Tx } from '../api';
import { Alert, Amount, Button, Field, SelectField, TypeBadge } from '../ds';
import { formatDate } from '../format';

const TYPE_OPTIONS = [
  { value: 'auto', label: 'Automatique' },
  { value: 'normal', label: 'Normal' },
  { value: 'contribution', label: 'Contribution' },
  { value: 'transfert_interne', label: 'Transfert interne' },
  { value: 'reglement_carte', label: 'Règlement carte' },
];

/** Panneau d'édition : libellé perso, note, catégorie, type, contributeur, quote-part. */
export function TransactionDrawer({ tx, meta, onClose, onSaved }: { tx: Tx; meta: Meta | null; onClose: () => void; onSaved: () => void }) {
  const [libelle, setLibelle] = useState(tx.libelle_perso ?? '');
  const [note, setNote] = useState(tx.note ?? '');
  const [category, setCategory] = useState(tx.category_id ? String(tx.category_id) : '');
  const [type, setType] = useState(tx.type_manuel ? tx.type : 'auto');
  const [contributeur, setContributeur] = useState(tx.contributeur ?? '');
  const [quotePart, setQuotePart] = useState(tx.quote_part != null ? String(tx.quote_part) : '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const cats = meta?.categories ?? [];
  const categoryOptions = [
    { value: '', label: 'Sans catégorie' },
    ...cats
      .filter((c) => c.parent_id === null)
      .flatMap((p) => [{ value: String(p.id), label: p.nom }, ...cats.filter((c) => c.parent_id === p.id).map((c) => ({ value: String(c.id), label: `${p.nom} › ${c.nom}` }))]),
  ];
  const qpBad = quotePart !== '' && !(/^\d+$/.test(quotePart) && Number(quotePart) <= 100);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const body: Record<string, unknown> = {
        libelle_perso: libelle.trim() || null,
        note: note.trim() || null,
        category_id: category ? Number(category) : null,
        quote_part: quotePart === '' ? null : Number(quotePart),
      };
      const typeChanged = type !== (tx.type_manuel ? tx.type : 'auto');
      if (typeChanged) body.type = type;
      if ((contributeur || null) !== (tx.contributeur || null) && type !== 'auto') body.contributeur = contributeur || null;
      await api(`/api/transactions/${tx.id}`, { method: 'PATCH', body });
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
          <Button variant="quiet" size="sm" icon="x" aria-label="Fermer" onClick={onClose} />
        </header>
        <div className="drawer-body">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <Amount cents={tx.montant} size="lg" variant={tx.type === 'transfert_interne' || tx.type === 'reglement_carte' ? 'neutral' : 'transaction'} />
            <TypeBadge type={tx.type} contributor={tx.contributeur} />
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
            <dt>Catégorie Bourso</dt>
            <dd>{tx.categorie_bourso ?? '—'}</dd>
            <dt>Quote-part</dt>
            <dd>{tx.quote_part_effective} % pour Jordan</dd>
          </dl>

          <Field label="Libellé" placeholder={tx.libelle_suggere || tx.libelle_brut} value={libelle} onChange={(e) => setLibelle(e.target.value)} hint="Remplace le libellé affiché." />
          <SelectField label="Catégorie" options={categoryOptions} value={category} onChange={(e) => setCategory(e.target.value)} />
          <SelectField label="Type" options={TYPE_OPTIONS} value={type} onChange={(e) => setType(e.target.value as Tx['type'] | 'auto')} hint="« Automatique » laisse les rapprochements décider." />
          {type === 'contribution' ? (
            <Field label="Contributeur" list="contributeurs" value={contributeur} onChange={(e) => setContributeur(e.target.value)} />
          ) : null}
          <datalist id="contributeurs">
            {(meta?.contributeurs ?? []).map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
          <Field
            label="Quote-part de Jordan (%)"
            amount
            placeholder={String(tx.quote_part_effective)}
            value={quotePart}
            onChange={(e) => setQuotePart(e.target.value)}
            error={qpBad ? 'Un nombre entier entre 0 et 100.' : undefined}
            hint="Vide : part commune sur un compte commun (ou celle de la catégorie), sinon 100 %."
          />
          <div className="bd-field">
            <label className="bd-field-label" htmlFor="tx-note">Note</label>
            <textarea id="tx-note" className="bd-input" value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
          {error ? <Alert tone="danger" title="Modification non enregistrée">{error}</Alert> : null}
        </div>
        <footer className="drawer-foot">
          <Button variant="quiet" onClick={onClose}>Annuler</Button>
          <Button variant="primary" onClick={save} disabled={busy || qpBad}>Enregistrer la transaction</Button>
        </footer>
      </aside>
    </>
  );
}
