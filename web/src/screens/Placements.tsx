import { useState } from 'react';
import { api } from '../api';
import type { ScreenProps } from '../App';
import { navigate } from '../App';
import { Alert, Amount, Badge, Button, Field, Panel, SelectField } from '../ds';
import { formatCents, formatDate, parseCents, todayIso } from '../format';
import { useApi } from '../hooks';

type InstrumentType = 'action' | 'etf' | 'fonds' | 'crypto' | 'obligation' | 'autre';
interface Instrument {
  id: number;
  nom: string;
  code: string | null;
  isin: string | null;
  type: InstrumentType;
}
interface Price {
  id: number;
  cours: number;
  date: string;
}
interface Ligne {
  id: number;
  instrument: Instrument;
  quantite: number;
  date: string;
  cours: Price | null;
  valeur: number;
  ancien: boolean;
}
interface Compte {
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
interface InstrumentRow extends Instrument {
  quantite: number;
  nbComptes: number;
  cours: Price | null;
  ancien: boolean;
}
interface Overview {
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
  { value: 'autre', label: 'Autre' },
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

export function PlacementsScreen({ refreshMeta, params }: ScreenProps) {
  const { data, error, reload } = useApi<Overview>('/api/placements');
  const [ligne, setLigne] = useState<{ accountId?: number; edit?: Ligne } | null>(null);
  const [cours, setCours] = useState(params.get('cours') === '1');
  const [cash, setCash] = useState<Compte | null>(null);

  const saved = () => {
    setLigne(null);
    setCours(false);
    setCash(null);
    reload();
    refreshMeta();
  };

  if (!data) return <main className="main">{error ? <Alert tone="danger" title="Placements indisponibles">{error}</Alert> : null}</main>;
  const suivis = data.comptes.filter((c) => c.suivi);
  const autres = data.comptes.filter((c) => !c.suivi);
  const detenus = data.instruments.filter((i) => i.quantite > 0);
  const aMettreAJour = detenus.filter((i) => i.ancien).length;

  return (
    <main className="main">
      <header className="page-head">
        <div className="page-head-text">
          <h1 className="page-title">Placements</h1>
          <p className="page-sub">Quantités détenues × derniers cours saisis, plus les liquidités. Valeur au {formatDate(data.date)}</p>
          <Amount cents={data.total} variant="balance" size="xl" />
        </div>
        <div className="page-actions">
          <Button icon="plus" onClick={() => setLigne({})} disabled={data.comptes.length === 0}>
            Ajouter une ligne
          </Button>
          <Button variant="primary" onClick={() => setCours(true)} disabled={detenus.length === 0}>
            Mettre à jour les cours
          </Button>
        </div>
      </header>

      {aMettreAJour ? (
        <Alert tone="warning" title={`${aMettreAJour} titre${aMettreAJour > 1 ? 's' : ''} sans cours récent`} action={<Button size="sm" onClick={() => setCours(true)}>Mettre à jour les cours</Button>}>
          Un cours de plus de 31 jours, ou absent, fausse la vue 360. Un titre sans cours compte pour 0 €.
        </Alert>
      ) : null}

      {data.comptes.length === 0 ? (
        <Panel>
          <div className="empty">
            <p>Aucun compte de placement. Ajoutez un compte externe (PEA, compte-titres, crypto, assurance-vie) dans la configuration, puis ses lignes ici.</p>
            <Button variant="primary" onClick={() => navigate('configuration')}>Ouvrir la configuration</Button>
          </div>
        </Panel>
      ) : null}

      {suivis.map((c) => (
        <Panel
          key={c.accountId}
          title={c.nom}
          subtitle={[c.institution, `${c.lignes.filter((l) => l.quantite > 0).length} ligne${c.lignes.length > 1 ? 's' : ''}`].filter(Boolean).join(' · ')}
          actions={
            <>
              <Amount cents={c.total} variant="balance" size="lg" />
              <Button size="sm" icon="plus" onClick={() => setLigne({ accountId: c.accountId })}>
                Ligne
              </Button>
            </>
          }
          flush
        >
          <div className="bd-table-wrap">
            <table className="bd-table simple-table">
              <thead>
                <tr>
                  <th>Titre</th>
                  <th className="bd-num">Quantité</th>
                  <th className="bd-num">Dernier cours</th>
                  <th className="bd-num">Valeur</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {c.lignes.map((l) => (
                  <tr key={l.id}>
                    <td>
                      <div>{l.instrument.nom}</div>
                      <div className="caption">{[l.instrument.code, l.instrument.isin, TYPES.find((t) => t.value === l.instrument.type)?.label].filter(Boolean).join(' · ')}</div>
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
                      <Button size="sm" variant="quiet" onClick={() => setLigne({ accountId: c.accountId, edit: l })}>
                        Modifier
                      </Button>
                    </td>
                  </tr>
                ))}
                <tr>
                  <td>
                    <div>Liquidités</div>
                    <div className="caption">{c.liquiditesDate ? `Solde espèces au ${formatDate(c.liquiditesDate)}` : 'Solde espèces non saisi'}</div>
                  </td>
                  <td />
                  <td />
                  <td className="bd-num">
                    <Amount cents={c.liquidites} variant="balance" />
                  </td>
                  <td className="bd-num">
                    <Button size="sm" variant="quiet" onClick={() => setCash(c)}>
                      Modifier
                    </Button>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </Panel>
      ))}

      {autres.length ? (
        <Panel title="Comptes suivis par relevé" subtitle="Leur solde vient des relevés saisis. Ajoutez une ligne pour les valoriser par quantités et cours : les relevés ne compteront plus.">
          <ul className="plain-list">
            {autres.map((c) => (
              <li key={c.accountId} className="row" style={{ justifyContent: 'space-between' }}>
                <span>
                  {c.nom} <span className="caption">{c.institution}</span>
                </span>
                <Button size="sm" icon="plus" onClick={() => setLigne({ accountId: c.accountId })}>
                  Ajouter une ligne
                </Button>
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}

      {ligne ? (
        <LigneDialog
          comptes={data.comptes}
          instruments={data.instruments}
          accountId={ligne.accountId}
          edit={ligne.edit}
          onClose={() => setLigne(null)}
          onSaved={saved}
        />
      ) : null}
      {cours ? <CoursDialog instruments={detenus} onClose={() => setCours(false)} onSaved={saved} /> : null}
      {cash ? <LiquiditesDialog compte={cash} onClose={() => setCash(null)} onSaved={saved} /> : null}
    </main>
  );
}

function Dialog({ title, subtitle, wide, onClose, children }: { title: string; subtitle?: string; wide?: boolean; onClose: () => void; children: React.ReactNode }) {
  return (
    <>
      <div className="dialog-scrim" onClick={onClose} />
      <div className={wide ? 'dialog dialog-lg' : 'dialog'} role="dialog" aria-label={title}>
        <Panel title={title} subtitle={subtitle}>
          {children}
        </Panel>
      </div>
    </>
  );
}

const NEW = 'nouveau';

function LigneDialog({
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
    <Dialog title={edit ? `Modifier ${edit.instrument.nom}` : 'Ajouter une ligne'} subtitle="Quantité détenue d’un titre sur un compte" onClose={onClose}>
      <form className="stack" onSubmit={(e) => (e.preventDefault(), canSave && save())}>
        {edit ? null : (
          <div className="form-grid">
            <SelectField label="Compte" value={account} onChange={(e) => setAccount(e.target.value)} options={comptes.map((c) => ({ value: c.accountId, label: c.nom }))} />
            <SelectField
              label="Titre"
              value={instrument}
              onChange={(e) => setInstrument(e.target.value)}
              options={[...choices.map((i) => ({ value: String(i.id), label: titre(i) })), { value: NEW, label: 'Nouveau titre…' }]}
            />
          </div>
        )}
        {isNew || editTitre ? (
          <div className="form-grid">
            <Field label="Nom du titre" placeholder="Amundi MSCI World" value={nouveau.nom} onChange={(e) => setNouveau({ ...nouveau, nom: e.target.value })} />
            <SelectField label="Type" value={nouveau.type} onChange={(e) => setNouveau({ ...nouveau, type: e.target.value as InstrumentType })} options={TYPES} />
            <Field label="Code (facultatif)" placeholder="CW8, BTC…" value={nouveau.code} onChange={(e) => setNouveau({ ...nouveau, code: e.target.value })} />
            <Field label="ISIN (facultatif)" placeholder="LU1681043599" value={nouveau.isin} onChange={(e) => setNouveau({ ...nouveau, isin: e.target.value })} />
          </div>
        ) : edit ? (
          <p className="caption">
            {[edit.instrument.code, edit.instrument.isin, TYPES.find((t) => t.value === edit.instrument.type)?.label].filter(Boolean).join(' · ')}{' '}
            <button type="button" className="link-btn" onClick={() => setEditTitre(true)}>
              Modifier le titre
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
            hint={current?.cours ? `Dernier : ${formatPrice(current.cours.cours)} au ${formatDate(current.cours.date)}` : 'En euros, par titre'}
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
    </Dialog>
  );
}

function CoursDialog({ instruments, onClose, onSaved }: { instruments: InstrumentRow[]; onClose: () => void; onSaved: () => void }) {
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
    <Dialog title="Mettre à jour les cours" subtitle="Les champs laissés vides gardent leur dernier cours." wide onClose={onClose}>
      <form className="stack" onSubmit={(e) => (e.preventDefault(), filled.length && !invalid && save())}>
        <div className="form-grid">
          <Field label="Date des cours" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
        <div className="bd-table-wrap">
          <table className="bd-table simple-table">
            <thead>
              <tr>
                <th>Titre</th>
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
    </Dialog>
  );
}

function LiquiditesDialog({ compte, onClose, onSaved }: { compte: Compte; onClose: () => void; onSaved: () => void }) {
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
    <Dialog title={`Liquidités du ${compte.nom}`} subtitle="Espèces disponibles sur le compte, ajoutées à la valeur des titres" onClose={onClose}>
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
    </Dialog>
  );
}
