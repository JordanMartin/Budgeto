import { useState } from 'react';
import { api } from '../api';
import type { ScreenProps } from '../App';
import { Alert, Badge, Button, Dropzone, Field, Panel, SelectField, Stat } from '../ds';
import { formatDate } from '../format';
import { useApi } from '../hooks';
import { foyerOf } from '../personnes';
import { TitulairesField } from './ComptesReglages';

interface Preview {
  fichiers: {
    name: string; format: string; banque: string; periodeMin: string | null; periodeMax: string | null; nouvelles: number; ignorees: number;
    /** Le fichier ne dit pas à quel compte il appartient : accountId est le choix (ou la suggestion). */
    compteAChoisir: boolean; accountId: number | null; ecartees: number;
    comptes: { numero: string; libelleCompte: string; accountId: number | null; nom: string | null }[];
    cartes: { numero: string; last4: string; cardId: number | null; nom: string | null }[];
    erreurs: { line: number; message: string }[];
  }[];
  total: { nouvelles: number; ignorees: number; periodeMin: string | null; periodeMax: string | null };
  comptesInconnus: { numero: string; libelleCompte: string; fichier: string; institution: string }[];
  cartesInconnues: { numero: string; last4: string; libelleCompte: string; fichier: string; parentNumero: string | null; parentAccountId: number | null }[];
  pret: boolean;
}
interface Batch {
  id: number; nom_fichier: string; importe_le: string; periode_min: string | null; periode_max: string | null; nb_nouvelles: number; nb_ignorees: number; statut: 'imported' | 'cancelled';
}

const FORMATS: Record<string, string> = { brut: 'Export brut', livret: 'Export brut (livret)', mixte: 'Mixte', vide: 'Vide', qonto: 'Export CSV' };
const NEW_ACCOUNT = 'nouveau';

type Upload = { name: string; content: string; accountId?: number | null };
const n = (x: number) => x.toLocaleString('fr-FR');

async function readFiles(files: File[]) {
  return Promise.all(files.map(async (f) => ({ name: f.name, content: await f.text() })));
}

export function ImportScreen({ meta, refreshMeta }: ScreenProps) {
  const history = useApi<Batch[]>('/api/imports');
  const [files, setFiles] = useState<Upload[]>([]);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [configuring, setConfiguring] = useState<
    { kind: 'account'; item: Preview['comptesInconnus'][number]; forFile?: number } | { kind: 'card'; item: Preview['cartesInconnues'][number] } | null
  >(null);
  const importedAccounts = meta?.accounts.filter((a) => a.nature === 'imported' && a.actif) ?? [];

  const chooseAccount = (index: number, value: string) => {
    const f = preview!.fichiers[index];
    if (value === NEW_ACCOUNT)
      return setConfiguring({ kind: 'account', item: { numero: '', libelleCompte: f.banque, fichier: f.name, institution: f.banque }, forFile: index });
    const fs = files.map((x, i) => (i === index ? { ...x, accountId: value ? Number(value) : null } : x));
    setFiles(fs);
    analyse(fs);
  };
  const [confirmCancel, setConfirmCancel] = useState<Batch | null>(null);

  const analyse = async (fs: Upload[]) => {
    setError(null);
    setDone(null);
    setBusy(true);
    try {
      const p = await api<Preview>('/api/import/preview', { body: { files: fs } });
      // Le compte proposé pour un fichier sans compte devient le choix envoyé à l'import.
      setFiles(fs.map((f, i) => (p.fichiers[i]?.compteAChoisir && f.accountId == null ? { ...f, accountId: p.fichiers[i].accountId } : f)));
      setPreview(p);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const onFiles = async (list: File[]) => {
    const csv = list.filter((f) => /\.csv$/i.test(f.name) || f.type === 'text/csv');
    if (!csv.length) return setError('Aucun fichier CSV dans la sélection.');
    const fs = await readFiles(csv);
    setFiles(fs);
    analyse(fs);
  };

  const commit = async () => {
    setBusy(true);
    setError(null);
    try {
      await api('/api/import', { body: { files } });
      setDone(`${n(preview!.total.nouvelles)} transactions importées depuis ${files.length} fichier${files.length > 1 ? 's' : ''}.`);
      setPreview(null);
      setFiles([]);
      history.reload();
      refreshMeta();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const nextUnknown = preview
    ? preview.comptesInconnus[0]
      ? ({ kind: 'account', item: preview.comptesInconnus[0] } as const)
      : preview.cartesInconnues[0]
        ? ({ kind: 'card', item: preview.cartesInconnues[0] } as const)
        : null
    : null;
  const unknownCount = preview ? preview.comptesInconnus.length + preview.cartesInconnues.length : 0;
  const detected = preview
    ? [...new Set(preview.fichiers.flatMap((f) => f.comptes.filter((c) => !f.compteAChoisir || c.nom).map((c) => c.nom ?? c.libelleCompte)))]
    : [];

  return (
    <main className="main">
      <header className="page-head">
        <div className="page-head-text">
          <h1 className="page-title">Import</h1>
          <p className="page-sub">Déposez les exports CSV de votre banque (Boursorama, Qonto). Rien n’est enregistré avant validation.</p>
        </div>
      </header>

      <Dropzone onFiles={onFiles} title="Glissez vos exports CSV" hint="ou cliquez pour choisir · plusieurs fichiers acceptés · la banque est reconnue d’après le contenu" />
      {done ? <Alert tone="success" title="Import terminé">{done} Les règlements carte et transferts ont été rapprochés.</Alert> : null}
      {error ? <Alert tone="danger" title="Import impossible">{error}</Alert> : null}

      {preview ? (
        <Panel
          title="Aperçu avant import"
          subtitle={`${files.length} fichier${files.length > 1 ? 's' : ''} analysé${files.length > 1 ? 's' : ''}${preview.total.periodeMin ? ` · du ${formatDate(preview.total.periodeMin)} au ${formatDate(preview.total.periodeMax)}` : ''}`}
        >
          <div className="stack-lg">
            <div className="stats stats-plain">
              <Stat label="Nouvelles" value={n(preview.total.nouvelles)} hint="transactions" />
              <Stat label="Ignorées" value={n(preview.total.ignorees)} hint="déjà importées" />
              <Stat label="Comptes détectés" value={detected.length} hint={detected.join(', ').toLowerCase() || '—'} />
              <Stat label="Inconnus" value={unknownCount} hint={unknownCount ? 'à configurer' : 'tout est configuré'} />
            </div>
            <div className="bd-table-wrap">
              <table className="bd-table simple-table">
                <thead>
                  <tr><th>Fichier</th><th>Compte</th><th>Banque</th><th>Période</th><th className="bd-num">Nouvelles</th><th className="bd-num">Ignorées</th></tr>
                </thead>
                <tbody>
                  {preview.fichiers.map((f, index) => (
                    <tr key={f.name + index}>
                      <td>
                        <span className="bd-tx-raw">{f.name}</span>
                        {f.erreurs.length ? <span className="bd-tx-sub error-text">{f.erreurs.length} ligne{f.erreurs.length > 1 ? 's' : ''} illisible{f.erreurs.length > 1 ? 's' : ''}</span> : null}
                        {f.ecartees ? <span className="bd-tx-sub">{n(f.ecartees)} en cours ou refusée{f.ecartees > 1 ? 's' : ''}, non importée{f.ecartees > 1 ? 's' : ''}</span> : null}
                      </td>
                      <td>
                        {f.compteAChoisir ? (
                          <select
                            className="bd-input"
                            aria-label={`Compte du fichier ${f.name}`}
                            value={f.accountId ?? ''}
                            onChange={(e) => chooseAccount(index, e.target.value)}
                          >
                            <option value="">Choisir le compte…</option>
                            {importedAccounts.map((a) => <option key={a.id} value={a.id}>{a.nom}</option>)}
                            <option value={NEW_ACCOUNT}>Nouveau compte…</option>
                          </select>
                        ) : (
                          f.comptes.map((c) => c.nom ?? `${c.libelleCompte} (inconnu)`).join(', ') || '—'
                        )}
                        {f.cartes.length ? <span className="bd-tx-sub">+ cartes {f.cartes.map((c) => '… ' + c.last4).join(', ')}</span> : null}
                      </td>
                      <td>
                        <Badge>{f.format === 'vide' ? 'Vide' : f.banque}</Badge>
                        {f.format !== 'vide' && FORMATS[f.format] ? <span className="bd-tx-sub">{FORMATS[f.format]}</span> : null}
                      </td>
                      <td className="bd-tx-date">{f.periodeMin ? `${formatDate(f.periodeMin)} → ${formatDate(f.periodeMax)}` : '—'}</td>
                      <td className="bd-num"><span className="bd-amount">{n(f.nouvelles)}</span></td>
                      <td className="bd-num"><span className="bd-amount bd-amount-neutral">{n(f.ignorees)}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {preview.fichiers.flatMap((f) => f.erreurs.slice(0, 3).map((e) => ({ f: f.name, ...e }))).map((e) => (
              <Alert key={e.f + e.line} tone="danger" title={`${e.f}, ligne ${e.line} ignorée`}>{e.message}</Alert>
            ))}
            {preview.fichiers.map((f) =>
              f.compteAChoisir && f.accountId === null && f.nouvelles > 0 ? (
                <Alert key={'choix' + f.name} tone="info" title={`À quel compte appartient ${f.name} ?`}>
                  Cet export {f.banque} ne précise pas le compte. Choisissez-le dans le tableau ; il sera proposé par défaut aux prochains imports.
                </Alert>
              ) : null,
            )}
            {preview.comptesInconnus.map((c) => (
              <Alert key={c.numero} tone="info" title={`Nouveau compte détecté : ${c.libelleCompte}`}>
                N° <span className="raw">{c.numero}</span> dans {c.fichier} ({c.institution}). Configurez-le avant d’importer.
              </Alert>
            ))}
            {preview.cartesInconnues.map((c) => (
              <Alert key={c.numero} tone="info" title={`Nouvelle carte détectée : … ${c.last4}`}>
                Elle apparaît dans {c.fichier}. Configurez-la (compte, mode de débit) avant d’importer ses opérations.
              </Alert>
            ))}
            <div className="row row-end">
              <Button variant="quiet" onClick={() => (setPreview(null), setFiles([]))}>Annuler</Button>
              {nextUnknown ? (
                <Button onClick={() => setConfiguring(nextUnknown)}>
                  {nextUnknown.kind === 'account' ? `Configurer le compte ${nextUnknown.item.libelleCompte}` : `Configurer la carte … ${nextUnknown.item.last4}`}
                </Button>
              ) : null}
              <Button variant="primary" icon="upload" onClick={commit} disabled={busy || !preview.pret || preview.total.nouvelles === 0}>
                {preview.total.nouvelles === 0 ? 'Rien de nouveau à importer' : `Importer ${n(preview.total.nouvelles)} transaction${preview.total.nouvelles > 1 ? 's' : ''}`}
              </Button>
            </div>
          </div>
        </Panel>
      ) : null}

      <Panel icon="history" title="Historique des imports" flush>
        {history.data?.length ? (
          <div className="bd-table-wrap">
            <table className="bd-table simple-table">
              <thead>
                <tr><th>Date</th><th>Fichier</th><th>Période couverte</th><th className="bd-num">Nouvelles</th><th>Statut</th><th className="bd-num">Action</th></tr>
              </thead>
              <tbody>
                {history.data.map((b) => (
                  <tr key={b.id}>
                    <td className="bd-tx-date">{formatDate(b.importe_le.slice(0, 10))}</td>
                    <td><span className="bd-tx-raw">{b.nom_fichier}</span></td>
                    <td className="bd-tx-date">{b.periode_min ? `${formatDate(b.periode_min)} → ${formatDate(b.periode_max)}` : '—'}</td>
                    <td className="bd-num"><span className={'bd-amount' + (b.nb_nouvelles ? '' : ' bd-amount-neutral')}>{n(b.nb_nouvelles)}</span></td>
                    <td>{b.statut === 'imported' ? <Badge tone="credit">Importé</Badge> : <Badge>Annulé</Badge>}</td>
                    <td className="bd-num">
                      {b.statut === 'imported' ? <Button size="sm" variant="quiet" onClick={() => setConfirmCancel(b)}>Annuler cet import</Button> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="empty"><p>Aucun import pour l’instant.</p></div>
        )}
      </Panel>

      {configuring ? (
        <ConfigureDialog
          target={configuring}
          meta={meta}
          onClose={() => setConfiguring(null)}
          onSaved={async (id) => {
            const forFile = configuring.kind === 'account' ? configuring.forFile : undefined;
            setConfiguring(null);
            refreshMeta();
            await analyse(forFile === undefined ? files : files.map((x, i) => (i === forFile ? { ...x, accountId: id } : x)));
          }}
        />
      ) : null}
      {confirmCancel ? (
        <>
          <div className="dialog-scrim" onClick={() => setConfirmCancel(null)} />
          <div className="dialog" role="alertdialog" aria-label="Annuler cet import">
            <Panel title="Annuler cet import ?" subtitle={confirmCancel.nom_fichier}>
              <div className="stack">
                <p style={{ margin: 0 }}>
                  Ses {n(confirmCancel.nb_nouvelles)} transactions seront supprimées, avec leurs libellés, notes et catégories modifiés. Les rapprochements seront recalculés.
                </p>
                <div className="row row-end">
                  <Button variant="quiet" onClick={() => setConfirmCancel(null)}>Garder l’import</Button>
                  <Button
                    variant="danger"
                    onClick={async () => {
                      await api(`/api/imports/${confirmCancel.id}/cancel`, { method: 'POST' });
                      setConfirmCancel(null);
                      history.reload();
                      refreshMeta();
                      if (files.length) analyse(files);
                    }}
                  >
                    Annuler cet import
                  </Button>
                </div>
              </div>
            </Panel>
          </div>
        </>
      ) : null}
    </main>
  );
}

const ACCOUNT_TYPES = [
  { value: 'courant', label: 'Compte courant' },
  { value: 'livret', label: 'Livret' },
];

function ConfigureDialog({
  target,
  meta,
  onClose,
  onSaved,
}: {
  target: { kind: 'account'; item: Preview['comptesInconnus'][number] } | { kind: 'card'; item: Preview['cartesInconnues'][number] };
  meta: ScreenProps['meta'];
  onClose: () => void;
  onSaved: (id: number) => void;
}) {
  const isAccount = target.kind === 'account';
  const guessLivret = isAccount && /livret|ldd|lep|cel|pel/i.test(target.item.libelleCompte);
  const joint = isAccount && /joint/i.test(target.item.libelleCompte);
  const [nom, setNom] = useState(
    isAccount
      ? joint ? 'Compte joint' : guessLivret ? titleCase(target.item.libelleCompte) : target.item.numero ? 'Compte perso' : `Compte ${target.item.institution}`
      : `Carte … ${target.item.last4}`,
  );
  const [type, setType] = useState(guessLivret ? 'livret' : 'courant');
  const foyer = foyerOf(meta);
  // Un compte joint a pour titulaires tout le foyer ; un autre compte revient à la seule personne du foyer s'il n'y en a qu'une.
  const [titulaires, setTitulaires] = useState<number[]>(joint || foyer.length === 1 ? foyer.map((p) => p.id) : []);
  const [accountId, setAccountId] = useState(target.kind === 'card' ? String(target.item.parentAccountId ?? '') : '');
  const [mode, setMode] = useState('deferred');
  const [dateEffet, setDateEffet] = useState('');
  const [error, setError] = useState<string | null>(null);
  const imported = meta?.accounts.filter((a) => a.nature === 'imported') ?? [];

  const save = async () => {
    setError(null);
    try {
      if (target.kind === 'account') {
        const iban = /^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(target.item.numero) ? target.item.numero : null;
        const r = await api<{ id: number }>('/api/accounts', {
          body: {
            nature: 'imported', nom, type, numero: target.item.numero || null, iban, libelle_compte: target.item.libelleCompte, institution: target.item.institution,
            groupe_360: type === 'livret' ? 'epargne' : 'courant', titulaires,
          },
        });
        onSaved(r.id);
      } else {
        const r = await api<{ id: number }>('/api/cards', {
          body: { numero_masque: target.item.numero, nom, account_id: Number(accountId), mode, date_effet: dateEffet || '1900-01-01', libelle_compte: target.item.libelleCompte },
        });
        onSaved(r.id);
      }
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <>
      <div className="dialog-scrim" onClick={onClose} />
      <div className="dialog" role="dialog" aria-label="Configurer">
        <Panel
          title={isAccount ? `Configurer le compte ${target.item.libelleCompte}` : `Configurer la carte … ${target.item.last4}`}
          subtitle={target.item.numero ? <span className="raw">{target.item.numero}</span> : target.kind === 'account' ? `Pour ${target.item.fichier}` : null}
        >
          <form className="stack" onSubmit={(e) => (e.preventDefault(), save())}>
            <Field label="Nom" value={nom} onChange={(e) => setNom(e.target.value)} />
            {target.kind === 'account' ? (
              <div className="form-grid">
                <SelectField label="Type" value={type} onChange={(e) => setType(e.target.value)} options={ACCOUNT_TYPES} />
              </div>
            ) : null}
            {target.kind === 'account' ? (
              <TitulairesField foyer={foyer} value={titulaires} onChange={setTitulaires} />
            ) : (
              <div className="form-grid">
                <SelectField
                  label="Compte de rattachement"
                  value={accountId}
                  onChange={(e) => setAccountId(e.target.value)}
                  options={[{ value: '', label: 'Choisir un compte' }, ...imported.map((a) => ({ value: a.id, label: a.nom }))]}
                  hint={target.item.parentAccountId ? 'Déduit du fichier' : 'Configurez d’abord le compte du fichier'}
                />
                <SelectField label="Mode de débit" value={mode} onChange={(e) => setMode(e.target.value)} options={[{ value: 'deferred', label: 'Différé' }, { value: 'immediate', label: 'Immédiat' }]} />
                <Field label="Date d’effet" type="date" value={dateEffet} onChange={(e) => setDateEffet(e.target.value)} hint="Vide : depuis toujours" />
              </div>
            )}
            {error ? <Alert tone="danger" title="Configuration non enregistrée">{error}</Alert> : null}
            <div className="row row-end">
              <Button variant="quiet" onClick={onClose}>Annuler</Button>
              <Button variant="primary" type="submit" disabled={!nom.trim() || (target.kind === 'card' && !accountId)}>
                {isAccount ? 'Enregistrer le compte' : 'Enregistrer la carte'}
              </Button>
            </div>
          </form>
        </Panel>
      </div>
    </>
  );
}

function titleCase(s: string) {
  const l = s.toLowerCase();
  return l.charAt(0).toUpperCase() + l.slice(1).replace(/\b(a|b)\b/g, (m) => m.toUpperCase());
}
