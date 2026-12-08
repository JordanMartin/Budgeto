import { useState } from 'react';
import { useApi } from '../hooks';
import { api } from '../api';
import { Modal } from '../Modal';
import { Alert, Amount, Badge, Button, Field, SelectField } from '../ds';
import { formatCents, formatDate, parseCents, todayIso } from '../format';

type InstrumentType = 'action' | 'etf' | 'fonds' | 'crypto' | 'obligation' | 'autre';
export interface Instrument {
  id: number;
  nom: string;
  code: string | null;
  isin: string | null;
  type: InstrumentType;
}
export interface Price {
  id: number;
  cours: number;
  date: string;
}
export interface Ligne {
  id: number;
  instrument: Instrument;
  quantite: number;
  date: string;
  cours: Price | null;
  valeur: number;
  ancien: boolean;
}
export interface Compte {
  accountId: number;
  nom: string;
  type: string;
  institution: string | null;
  lignes: Ligne[];
  liquidites: number;
  liquiditesDate: string | null;
  valeurTitres: number;
  total: number;
  coursAu: string | null;
  ancien: boolean;
  suivi: boolean;
}
export interface InstrumentRow extends Instrument {
  quantite: number;
  nbComptes: number;
  /** Comptes qui détiennent l'actif (quantité > 0). */
  comptes: { id: number; nom: string; quantite: number }[];
  valeur: number;
  cours: Price | null;
  ancien: boolean;
}
export interface PlacementsOverview {
  date: string;
  total: number;
  comptes: Compte[];
  instruments: InstrumentRow[];
}

export const TYPES: { value: InstrumentType; label: string }[] = [
  { value: 'etf', label: 'ETF' },
  { value: 'action', label: 'Action' },
  { value: 'fonds', label: 'Fonds (OPCVM, UC)' },
  { value: 'crypto', label: 'Crypto' },
  { value: 'obligation', label: 'Obligation' },
  { value: 'autre', label: 'Autre actif' },
];

/** Quantité : jusqu'à 8 décimales (crypto), sans zéros inutiles. */
export const formatQty = (q: number) => q.toLocaleString('fr-FR', { maximumFractionDigits: 8 });
/** Cours unitaire : au moins 2 décimales, jusqu'à 6 pour les petits cours. */
export const formatPrice = (c: number) =>
  c.toLocaleString('fr-FR', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2, maximumFractionDigits: c < 1 ? 6 : c < 100 ? 4 : 2 });
/** Saisie « 1 234,56 » → nombre, null si illisible. */
export function parseDecimal(s: string): number | null {
  const t = s.replace(/[\s  €]/g, '').replace(',', '.');
  return /^\d+(\.\d+)?$/.test(t) ? Number(t) : null;
}
const toInput = (n: number) => String(n).replace('.', ',');
const titre = (i: Instrument) => (i.code ? `${i.nom} (${i.code})` : i.nom);
const details = (i: Instrument) => [i.code, i.isin, TYPES.find((t) => t.value === i.type)?.label].filter(Boolean).join(' · ');

/**
 * Suivi par positions d'un compte de placement, ouvert depuis l'écran Comptes : lignes (quantité × dernier
 * cours), liquidités, cours. Un compte passe en suivi par positions dès sa première ligne.
 */
export function PositionsDialog({ compte, onClose, onAdd, onEdit, onCash, onCours, onStop }: {
  compte: Compte;
  onClose: () => void;
  onAdd: () => void;
  onEdit: (l: Ligne) => void;
  onCash: () => void;
  onCours: () => void;
  /** Arrête le suivi par positions (le compte revient au suivi par relevé). */
  onStop: () => void;
}) {
  const nb = compte.lignes.filter((l) => l.quantite > 0).length;
  return (
    <Modal
      title={`Positions du ${compte.nom}`}
      subtitle={[compte.institution, `${nb} ligne${nb > 1 ? 's' : ''}`, compte.coursAu ? `cours au ${formatDate(compte.coursAu)}` : null].filter(Boolean).join(' · ')}
      large
      onClose={onClose}
    >
      <div className="stack">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <div className="stack" style={{ gap: 2 }}>
            <span className="caption">Quantités détenues × derniers cours saisis, plus les liquidités</span>
            <Amount cents={compte.total} variant="balance" size="lg" />
          </div>
          <div className="row">
            <Button data-ecriture size="sm" onClick={onCours} disabled={nb === 0}>Mettre à jour les cours</Button>
            <Button data-ecriture size="sm" variant="primary" icon="plus" onClick={onAdd}>Ajouter une ligne</Button>
          </div>
        </div>
        <div className="bd-table-wrap">
          <table className="bd-table simple-table">
            <thead>
              <tr>
                <th>Actif</th>
                <th className="bd-num">Quantité</th>
                <th className="bd-num">Dernier cours</th>
                <th className="bd-num">Valeur</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {compte.lignes.map((l) => (
                <tr key={l.id}>
                  <td>
                    <div>{l.instrument.nom}</div>
                    <div className="caption">{details(l.instrument)}</div>
                  </td>
                  <td className="bd-num">
                    <div>{formatQty(l.quantite)}</div>
                    <div className="caption">au {formatDate(l.date)}</div>
                  </td>
                  <td className="bd-num">
                    {l.cours ? (
                      <>
                        <div>{formatPrice(l.cours.cours)}</div>
                        <div className="caption">{l.ancien ? <Badge tone="warning">du {formatDate(l.cours.date)}</Badge> : `au ${formatDate(l.cours.date)}`}</div>
                      </>
                    ) : l.quantite > 0 ? (
                      <Badge tone="warning">Aucun cours</Badge>
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                  <td className="bd-num">
                    <Amount cents={l.valeur} variant="balance" />
                  </td>
                  <td className="bd-num">
                    <Button data-ecriture size="sm" variant="quiet" onClick={() => onEdit(l)}>
                      Modifier
                    </Button>
                  </td>
                </tr>
              ))}
              <tr>
                <td>
                  <div>Liquidités</div>
                  <div className="caption">{compte.liquiditesDate ? `Solde espèces au ${formatDate(compte.liquiditesDate)}` : 'Solde espèces non saisi'}</div>
                </td>
                <td />
                <td />
                <td className="bd-num">
                  <Amount cents={compte.liquidites} variant="balance" />
                </td>
                <td className="bd-num">
                  <Button data-ecriture size="sm" variant="quiet" onClick={onCash}>
                    Modifier
                  </Button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <span className="caption">Le compte repasse alors en suivi par relevé ; les actifs et leurs cours sont gardés.</span>
          <Button data-ecriture size="sm" variant="quiet" icon="undo" onClick={onStop}>
            Arrêter le suivi par positions
          </Button>
        </div>
      </div>
    </Modal>
  );
}

const NEW = 'nouveau';

export function LigneDialog({
  comptes, instruments, accountId, edit, onClose, onSaved,
}: {
  comptes: Compte[];
  instruments: InstrumentRow[];
  accountId?: number;
  edit?: Ligne;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [account, setAccount] = useState(String(accountId ?? comptes[0]?.accountId ?? ''));
  const held = new Set(comptes.find((c) => String(c.accountId) === account)?.lignes.map((l) => l.instrument.id));
  const choices = instruments.filter((i) => !held.has(i.id) || i.id === edit?.instrument.id);
  const [instrument, setInstrument] = useState(edit ? String(edit.instrument.id) : choices[0] ? String(choices[0].id) : NEW);
  const base = edit?.instrument;
  const [nouveau, setNouveau] = useState({ nom: base?.nom ?? '', code: base?.code ?? '', isin: base?.isin ?? '', type: base?.type ?? ('etf' as InstrumentType) });
  const [quantite, setQuantite] = useState(edit ? toInput(edit.quantite) : '');
  const [date, setDate] = useState(todayIso());
  const [cours, setCours] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [editTitre, setEditTitre] = useState(false);

  const isNew = !edit && instrument === NEW;
  const current = instruments.find((i) => String(i.id) === instrument);
  const q = parseDecimal(quantite);
  const c = cours ? parseDecimal(cours) : null;
  const valeur = q != null && (c ?? current?.cours?.cours) != null ? Math.round(q * (c ?? current!.cours!.cours) * 100) : null;
  const canSave = !!account && q != null && (!cours || c != null) && (!isNew || nouveau.nom.trim() !== '') && !busy;

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      let id = Number(instrument);
      if (isNew) id = (await api<{ id: number }>('/api/instruments', { body: nouveau })).id;
      else if (edit && editTitre) await api(`/api/instruments/${id}`, { method: 'PATCH', body: nouveau });
      await api('/api/positions', { method: 'PUT', body: { account_id: Number(account), instrument_id: id, quantite, date, cours: cours || undefined } });
      onSaved();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!edit) return;
    await api(`/api/positions/${edit.id}`, { method: 'DELETE' });
    onSaved();
  };

  return (
    <Modal title={edit ? `Modifier ${edit.instrument.nom}` : 'Ajouter une ligne'} subtitle={accountId != null ? `Quantité détenue sur ${comptes.find((c) => c.accountId === accountId)?.nom ?? 'le compte'}` : 'Quantité détenue d’un actif sur un compte'} onClose={onClose}>
      <form className="stack" onSubmit={(e) => (e.preventDefault(), canSave && save())}>
        {edit ? null : (
          <div className="form-grid">
            {accountId == null ? (
              <SelectField label="Compte" value={account} onChange={(e) => setAccount(e.target.value)} options={comptes.map((c) => ({ value: c.accountId, label: c.nom }))} />
            ) : null}
            <SelectField
              label="Actif"
              value={instrument}
              onChange={(e) => setInstrument(e.target.value)}
              options={[...choices.map((i) => ({ value: String(i.id), label: titre(i) })), { value: NEW, label: 'Nouvel actif…' }]}
            />
          </div>
        )}
        {isNew || editTitre ? (
          <div className="form-grid">
            <ActifFields value={nouveau} onChange={setNouveau} />
          </div>
        ) : edit ? (
          <p className="caption">
            {details(edit.instrument)}{' '}
            <button data-ecriture type="button" className="link-btn" onClick={() => setEditTitre(true)}>
              Modifier l’actif
            </button>
          </p>
        ) : null}
        <div className="form-grid">
          <Field
            label="Quantité détenue"
            inputMode="decimal"
            placeholder="12 ou 0,0525"
            value={quantite}
            onChange={(e) => setQuantite(e.target.value)}
            error={quantite && q == null ? 'Quantité illisible.' : undefined}
          />
          <Field label="À la date du" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          <Field
            label="Cours du jour (facultatif)"
            inputMode="decimal"
            placeholder={current?.cours ? toInput(current.cours.cours) : '0,00'}
            value={cours}
            onChange={(e) => setCours(e.target.value)}
            error={cours && c == null ? 'Cours illisible.' : undefined}
            hint={current?.cours ? `Dernier : ${formatPrice(current.cours.cours)} au ${formatDate(current.cours.date)}` : 'En euros, par unité'}
          />
        </div>
        {valeur != null ? <p className="muted">Valeur de la ligne : {formatCents(valeur)}</p> : null}
        {error ? <Alert tone="danger" title="Ligne non enregistrée">{error}</Alert> : null}
        <div className="row row-end">
          {edit ? (
            <Button variant="danger" onClick={remove} style={{ marginRight: 'auto' }}>
              Retirer la ligne
            </Button>
          ) : null}
          <Button variant="quiet" onClick={onClose}>Annuler</Button>
          <Button variant="primary" type="submit" disabled={!canSave}>Enregistrer</Button>
        </div>
      </form>
    </Modal>
  );
}

export function CoursDialog({ instruments, onClose, onSaved }: { instruments: InstrumentRow[]; onClose: () => void; onSaved: () => void }) {
  const [date, setDate] = useState(todayIso());
  const [values, setValues] = useState<Record<number, string>>({});
  const [error, setError] = useState<string | null>(null);
  const filled = Object.entries(values).filter(([, v]) => v.trim() !== '');
  const invalid = filled.some(([, v]) => parseDecimal(v) == null);
  const save = async () => {
    try {
      await api('/api/cours', { body: { date, cours: filled.map(([id, v]) => ({ instrument_id: Number(id), cours: v })) } });
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <Modal title="Mettre à jour les cours" subtitle="Les champs laissés vides gardent leur dernier cours." large onClose={onClose}>
      <form className="stack" onSubmit={(e) => (e.preventDefault(), filled.length && !invalid && save())}>
        <div className="form-grid">
          <Field label="Date des cours" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
        <div className="bd-table-wrap">
          <table className="bd-table simple-table">
            <thead>
              <tr>
                <th>Actif</th>
                <th className="bd-num">Quantité</th>
                <th className="bd-num">Dernier cours</th>
                <th className="bd-num">Nouveau cours (€)</th>
              </tr>
            </thead>
            <tbody>
              {instruments.map((i) => {
                const v = values[i.id] ?? '';
                return (
                  <tr key={i.id}>
                    <td>
                      <div>{i.nom}</div>
                      <div className="caption">{[i.code, i.isin].filter(Boolean).join(' · ')}</div>
                    </td>
                    <td className="bd-num">{formatQty(i.quantite)}</td>
                    <td className="bd-num">
                      {i.cours ? (
                        <>
                          <div>{formatPrice(i.cours.cours)}</div>
                          <div className="caption">{i.ancien ? <Badge tone="warning">du {formatDate(i.cours.date)}</Badge> : `au ${formatDate(i.cours.date)}`}</div>
                        </>
                      ) : (
                        <Badge tone="warning">Aucun cours</Badge>
                      )}
                    </td>
                    <td className="bd-num" style={{ width: 180 }}>
                      <input
                        className="bd-input bd-input-amount"
                        inputMode="decimal"
                        aria-label={`Nouveau cours de ${i.nom}`}
                        placeholder={i.cours ? toInput(i.cours.cours) : ''}
                        value={v}
                        onChange={(e) => setValues({ ...values, [i.id]: e.target.value })}
                        aria-invalid={v !== '' && parseDecimal(v) == null}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {invalid ? <p className="error-text">Un cours est illisible.</p> : null}
        {error ? <Alert tone="danger" title="Cours non enregistrés">{error}</Alert> : null}
        <div className="row row-end">
          <Button variant="quiet" onClick={onClose}>Annuler</Button>
          <Button variant="primary" type="submit" disabled={!filled.length || invalid}>
            Enregistrer {filled.length ? `${filled.length} cours` : 'les cours'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function LiquiditesDialog({ compte, onClose, onSaved }: { compte: Compte; onClose: () => void; onSaved: () => void }) {
  const [montant, setMontant] = useState(compte.liquiditesDate ? (compte.liquidites / 100).toLocaleString('fr-FR', { useGrouping: false }) : '');
  const [date, setDate] = useState(todayIso());
  const [error, setError] = useState<string | null>(null);
  const cents = parseCents(montant);
  const save = async () => {
    try {
      await api(`/api/placements/${compte.accountId}/liquidites`, { method: 'PUT', body: { montant: cents, date } });
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <Modal title={`Liquidités du ${compte.nom}`} subtitle="Espèces disponibles sur le compte, ajoutées à la valeur des titres" onClose={onClose}>
      <form className="stack" onSubmit={(e) => (e.preventDefault(), cents != null && save())}>
        <div className="form-grid">
          <Field label="Montant" amount placeholder="0,00" value={montant} onChange={(e) => setMontant(e.target.value)} error={montant && cents == null ? 'Montant illisible.' : undefined} />
          <Field label="À la date du" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
        {error ? <Alert tone="danger" title="Liquidités non enregistrées">{error}</Alert> : null}
        <div className="row row-end">
          <Button variant="quiet" onClick={onClose}>Annuler</Button>
          <Button variant="primary" type="submit" disabled={cents == null || !date}>Enregistrer</Button>
        </div>
      </form>
    </Modal>
  );
}

type ActifValue = { nom: string; code: string; isin: string; type: InstrumentType };

/** Champs d'un actif : nom, nature, code et ISIN facultatifs. */
function ActifFields({ value, onChange }: { value: ActifValue; onChange: (v: ActifValue) => void }) {
  return (
    <>
      <Field label="Nom de l’actif" placeholder="Amundi MSCI World, Bitcoin…" value={value.nom} onChange={(e) => onChange({ ...value, nom: e.target.value })} />
      <SelectField label="Type" value={value.type} onChange={(e) => onChange({ ...value, type: e.target.value as InstrumentType })} options={TYPES} />
      <Field label="Code (facultatif)" placeholder="CW8, BTC…" value={value.code} onChange={(e) => onChange({ ...value, code: e.target.value })} />
      <Field label="ISIN (facultatif)" placeholder="LU1681043599" value={value.isin} onChange={(e) => onChange({ ...value, isin: e.target.value })} />
    </>
  );
}

/**
 * Tous les actifs (actions, ETF, fonds, crypto…), ouverts depuis la carte Placements : quantité détenue tous
 * comptes confondus, comptes détenteurs, dernier cours et valeur ; un clic ouvre l'actif pour le modifier.
 */
export function ActifsDialog({ instruments, onClose, onAdd, onEdit, onCours }: {
  instruments: InstrumentRow[];
  onClose: () => void;
  onAdd: () => void;
  onEdit: (i: InstrumentRow) => void;
  onCours: () => void;
}) {
  const held = instruments.filter((i) => i.quantite > 0);
  const total = instruments.reduce((s, i) => s + i.valeur, 0);
  const sorted = [...instruments].sort((a, b) => b.valeur - a.valeur || a.nom.localeCompare(b.nom, 'fr'));
  return (
    <Modal title="Actifs" subtitle={`${instruments.length} actif${instruments.length > 1 ? 's' : ''} · ${held.length} détenu${held.length > 1 ? 's' : ''}`} large onClose={onClose}>
      <div className="stack">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <div className="stack" style={{ gap: 2 }}>
            <span className="caption">Quantités détenues × derniers cours, tous comptes confondus</span>
            <Amount cents={total} variant="balance" size="lg" />
          </div>
          <div className="row">
            <Button data-ecriture size="sm" onClick={onCours} disabled={held.length === 0}>Mettre à jour les cours</Button>
            <Button data-ecriture size="sm" variant="primary" icon="plus" onClick={onAdd}>Ajouter un actif</Button>
          </div>
        </div>
        {sorted.length ? (
          <div className="bd-table-wrap">
            <table className="bd-table simple-table">
              <thead>
                <tr>
                  <th>Actif</th>
                  <th className="bd-num">Détenu</th>
                  <th className="bd-num">Dernier cours</th>
                  <th className="bd-num">Valeur</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {sorted.map((i) => (
                  <tr key={i.id} className="row-clickable" onClick={() => onEdit(i)}>
                    <td>
                      <div>{i.nom}</div>
                      <div className="caption">{details(i)}</div>
                    </td>
                    <td className="bd-num">
                      <div>{i.quantite > 0 ? formatQty(i.quantite) : <span className="muted">—</span>}</div>
                      <div className="caption">{i.comptes.length ? i.comptes.map((c) => c.nom).join(', ') : 'Aucun compte'}</div>
                    </td>
                    <td className="bd-num">
                      {i.cours ? (
                        <>
                          <div>{formatPrice(i.cours.cours)}</div>
                          <div className="caption">{i.ancien ? <Badge tone="warning">du {formatDate(i.cours.date)}</Badge> : `au ${formatDate(i.cours.date)}`}</div>
                        </>
                      ) : i.quantite > 0 ? (
                        <Badge tone="warning">Aucun cours</Badge>
                      ) : (
                        <span className="muted">—</span>
                      )}
                    </td>
                    <td className="bd-num">
                      <Amount cents={i.valeur} variant="balance" />
                    </td>
                    <td className="bd-num">
                      <Button data-ecriture size="sm" variant="quiet" onClick={(e) => (e.stopPropagation(), onEdit(i))}>
                        Modifier
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="caption">Aucun actif pour l’instant. Ajoutez-en un, ou ajoutez une ligne à un compte de placement.</p>
        )}
      </div>
    </Modal>
  );
}

/** Créer ou modifier un actif, saisir son cours du jour, voir ses derniers cours ; supprimer un actif sans ligne. */
export function ActifDialog({ actif, onClose, onSaved }: { actif?: InstrumentRow; onClose: () => void; onSaved: () => void }) {
  const [value, setValue] = useState<ActifValue>({ nom: actif?.nom ?? '', code: actif?.code ?? '', isin: actif?.isin ?? '', type: actif?.type ?? 'etf' });
  const [cours, setCours] = useState('');
  const [date, setDate] = useState(todayIso());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const history = useApi<{ id: number; date: string; cours: number }[]>(actif ? `/api/instruments/${actif.id}/cours` : null);
  const c = cours ? parseDecimal(cours) : null;
  const canSave = value.nom.trim() !== '' && (!cours || c != null) && !busy;
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      onSaved();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  const save = () =>
    run(async () => {
      let id = actif?.id;
      if (id == null) id = (await api<{ id: number }>('/api/instruments', { body: value })).id;
      else await api(`/api/instruments/${id}`, { method: 'PATCH', body: value });
      if (cours) await api('/api/cours', { body: { date, cours: [{ instrument_id: id, cours }] } });
    });
  const remove = () => run(() => api(`/api/instruments/${actif!.id}`, { method: 'DELETE' }));
  return (
    <Modal title={actif ? actif.nom : 'Ajouter un actif'} subtitle={actif ? (actif.comptes.length ? `Détenu sur ${actif.comptes.map((x) => `${x.nom} (${formatQty(x.quantite)})`).join(', ')}` : 'Détenu sur aucun compte') : 'Action, ETF, fonds, crypto, obligation…'} onClose={onClose}>
      <form className="stack" onSubmit={(e) => (e.preventDefault(), canSave && save())}>
        <div className="form-grid">
          <ActifFields value={value} onChange={setValue} />
        </div>
        <div className="form-grid">
          <Field
            label="Nouveau cours (facultatif)"
            inputMode="decimal"
            placeholder={actif?.cours ? toInput(actif.cours.cours) : '0,00'}
            value={cours}
            onChange={(e) => setCours(e.target.value)}
            error={cours && c == null ? 'Cours illisible.' : undefined}
            hint="En euros, par unité"
          />
          <Field label="Date du cours" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
        {history.data?.length ? (
          <div className="stack" style={{ gap: 4 }}>
            <span className="caption">Derniers cours</span>
            <ul className="actif-cours">
              {history.data.slice(0, 6).map((h) => (
                <li key={h.id}>
                  <span className="muted">{formatDate(h.date)}</span>
                  <span>{formatPrice(h.cours)}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {error ? <Alert tone="danger" title="Actif non enregistré">{error}</Alert> : null}
        <div className="row row-end">
          {actif && actif.nbComptes === 0 ? (
            <Button variant="danger" onClick={remove} disabled={busy} style={{ marginRight: 'auto' }}>
              Supprimer l’actif
            </Button>
          ) : null}
          <Button variant="quiet" onClick={onClose}>Annuler</Button>
          <Button variant="primary" type="submit" disabled={!canSave}>Enregistrer</Button>
        </div>
      </form>
    </Modal>
  );
}
