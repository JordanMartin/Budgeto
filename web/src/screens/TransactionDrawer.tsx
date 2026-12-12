/** Fiche d'une opération : catégorie, ignorer, libellé et note ; d'où vient son classement, et la règle à en tirer. */
import { useEffect, useState } from 'react';
import { api, type Meta, type Tx } from '../api';
import { txLabel } from '../categories';
import { CategoryField } from '../CategoryPicker';
import { Alert, Amount, Button, Field } from '../ds';
import { formatDate } from '../format';
import { useLectureSeule } from '../lecture';
import { RegleDialog } from './Regles';

export function TransactionDrawer({ tx, meta, onClose, onChanged }: { tx: Tx; meta: Meta | null; onClose: () => void; /** Une modification a été enregistrée : les listes se rechargent. */ onChanged: () => void }) {
  const lecture = useLectureSeule();
  const [t, setT] = useState(tx);
  const [libelle, setLibelle] = useState(tx.libelle_perso ?? '');
  const [note, setNote] = useState(tx.note ?? '');
  const [erreur, setErreur] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [regle, setRegle] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('.dialog, .catpick-pop')) onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const relire = async () => {
    const frais = await api<Tx>(`/api/transactions/${t.id}`);
    setT(frais);
    setLibelle(frais.libelle_perso ?? '');
    setNote(frais.note ?? '');
    onChanged();
  };
  const modifier = async (m: Record<string, unknown>) => {
    setBusy(true);
    setErreur(null);
    try {
      await api('/api/transactions/modifier', { body: { ids: [t.id], ...m } });
      await relire();
    } catch (e) {
      setErreur((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const texteChange = libelle.trim() !== (t.libelle_perso ?? '') || note.trim() !== (t.note ?? '');

  return (
    <>
      <div className="drawer-scrim" onClick={onClose} />
      <aside className="drawer" role="dialog" aria-label="Opération">
        <header className="drawer-head">
          <div className="stack">
            <h2 className="section-title">{txLabel(t)}</h2>
            <span className="muted">
              {formatDate(t.date)} · {t.compte_nom}
            </span>
          </div>
          <Button variant="quiet" size="sm" icon="x" aria-label="Fermer" onClick={onClose} />
        </header>
        <div className="drawer-body">
          <Amount cents={t.montant} size="xl" variant={t.ignoree ? 'neutral' : 'transaction'} />
          {erreur ? <Alert tone="danger" title="Modification impossible">{erreur}</Alert> : null}

          {t.ignoree ? (
            <Alert title="Opération ignorée" action={lecture ? null : <Button size="sm" disabled={busy} onClick={() => modifier({ ignoree: false })}>Ne plus ignorer</Button>}>
              Elle ne compte ni en revenu, ni en dépense, ni en épargne.
            </Alert>
          ) : lecture ? (
            <dl className="dl">
              <dt>Catégorie</dt>
              <dd>{t.categorie_nom ? (t.categorie_parent_nom ? `${t.categorie_parent_nom} › ${t.categorie_nom}` : t.categorie_nom) : 'Sans catégorie'}</dd>
            </dl>
          ) : (
            <CategoryField label="Catégorie" meta={meta} value={t.category_id ? String(t.category_id) : ''} onChange={(v) => modifier({ category_id: v ? Number(v) : null })} emptyLabel="Sans catégorie" />
          )}

          <p className="caption tx-origine">
            {t.origine === 'regle' ? (
              <>
                {t.ignoree ? 'Ignorée' : 'Classée'} par <a href={`#/regles?modifier=${t.regle_id}`}>une règle</a>.
              </>
            ) : t.origine === 'manuel' ? (
              <>
                {t.ignoree ? 'Ignorée' : 'Classée'} à la main : aucune règle ne la modifiera.{' '}
                {lecture ? null : (
                  <button type="button" className="link-btn" disabled={busy} onClick={() => modifier({ auto: true })}>
                    Revenir au classement automatique
                  </button>
                )}
              </>
            ) : (
              'Aucune règle ne correspond à cette opération.'
            )}
          </p>

          {lecture ? null : (
            <div className="row">
              {t.ignoree ? null : (
                <Button size="sm" icon="eyeOff" disabled={busy} onClick={() => modifier({ ignoree: true })} title="Virement entre vos comptes, relevé de carte à débit différé…">
                  Ignorer cette opération
                </Button>
              )}
              <Button size="sm" icon="wand" onClick={() => setRegle(true)}>
                Créer une règle pour ce libellé
              </Button>
            </div>
          )}

          <Field label="Libellé affiché" placeholder={t.libelle_suggere || t.libelle_brut} value={libelle} onChange={(e) => setLibelle(e.target.value)} maxLength={200} readOnly={lecture} hint="Vide : le libellé de la banque." />
          <div className="bd-field">
            <label className="bd-field-label" htmlFor="tx-note">Note</label>
            <textarea id="tx-note" className="bd-input" value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} readOnly={lecture} />
          </div>

          <dl className="dl">
            <dt>Libellé de la banque</dt>
            <dd className="raw">{t.libelle_brut}</dd>
            {t.date_op !== t.date ? (
              <>
                <dt>Débitée le</dt>
                <dd>{formatDate(t.date_op)}</dd>
              </>
            ) : null}
            {t.categorie_source ? (
              <>
                <dt>Catégorie de la banque</dt>
                <dd>{t.categorie_source}</dd>
              </>
            ) : null}
          </dl>
        </div>
        {texteChange && !lecture ? (
          <footer className="drawer-foot">
            <Button variant="primary" disabled={busy} onClick={() => modifier({ libelle_perso: libelle, note })}>
              Enregistrer
            </Button>
          </footer>
        ) : null}
      </aside>
      {regle ? (
        <RegleDialog
          meta={meta}
          regle={{ conditions: [[{ op: 'contient', valeur: t.cle }]], action: t.ignoree ? 'ignorer' : 'categorie', category_id: t.category_id }}
          onClose={() => setRegle(false)}
          onSaved={() => (setRegle(false), relire())}
        />
      ) : null}
    </>
  );
}
