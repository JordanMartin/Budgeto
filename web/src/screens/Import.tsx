import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api';
import { navigate, type ScreenProps } from '../App';
import { Alert, Badge, Button, Dropzone, Field, Icon, Panel, RowMenu, Segmented, SelectField, Stat, type IconName, type RowMenuItem } from '../ds';
import { formatDate } from '../format';
import { useApi } from '../hooks';
import { AAssocierBanner, type Correspondances } from './Correspondances';
import { useUrlState } from '../history';
import { Modal } from '../Modal';
import { foyerOf } from '../personnes';
import { PorteurField, TitulairesField } from './ComptesReglages';
import { useLectureSeule } from '../lecture';

interface Preview {
  fichiers: {
    name: string; format: string; banque: string; periodeMin: string | null; periodeMax: string | null; nouvelles: number; ignorees: number;
    comptes: { numero: string; libelleCompte: string; accountId: number | null; nom: string | null }[];
    cartes: { numero: string; last4: string; cardId: number | null; nom: string | null }[];
    erreurs: { line: number; message: string }[];
  }[];
  total: { nouvelles: number; ignorees: number; periodeMin: string | null; periodeMax: string | null };
  comptesInconnus: { numero: string; libelleCompte: string; fichier: string; institution: string }[];
  cartesInconnues: { numero: string; last4: string; libelleCompte: string; fichier: string; parentNumero: string | null; parentAccountId: number | null }[];
  pret: boolean;
  /** Synchronisation : comptes que la banque n'a pas servis cette fois. */
  avertissement?: string | null;
}
interface Batch {
  id: number; nom_fichier: string; importe_le: string; periode_min: string | null; periode_max: string | null; nb_nouvelles: number; nb_ignorees: number; statut: 'imported' | 'cancelled'; importe_par?: string | null;
  /** L'utilisateur peut l'annuler : il l'a fait, est titulaire des comptes concernés ou gère le foyer. */
  annulable?: boolean;
}

const FORMATS: Record<string, string> = {
  brut: 'Export brut', livret: 'Export brut (livret)', mixte: 'Mixte', vide: 'Vide', 'qonto-api': 'Synchronisation', 'enablebanking-api': 'Synchronisation',
};

export interface QontoStatus {
  connecte: boolean;
  source: 'env' | 'config' | null;
  login: string | null;
  derniereSynchro: string | null;
  /** IBAN des comptes Qonto laissés de côté par la synchronisation. */
  ignores?: string[];
}
export interface Connexion {
  id: number;
  banque: string;
  pays: string;
  psu_type: string;
  etat: 'en_attente' | 'active' | 'expiree' | 'revoquee';
  valide_jusqu_au: string | null;
  derniere_synchro: string | null;
  derniere_erreur: string | null;
  nbComptes: number;
  /** Comptes ni rattachés à un compte de Budgeto, ni ignorés. */
  nbAConfigurer: number;
  /** Détail réservé aux membres qui gèrent le foyer. */
  comptes?: {
    numero: string; nom: string; accountId: number | null; compteNom: string | null; ignore: boolean;
    /** Carte que la banque présente comme un compte : ses opérations vont sur une carte de Budgeto. */
    carte: boolean; last4: string | null; cardId: number | null; carteNom: string | null;
  }[];
  comptes_ignores?: string[];
}
export interface EbStatus {
  configure: boolean;
  source: 'env' | 'config' | null;
  appId: string | null;
  redirectUrl: string;
  connexions: Connexion[];
}
interface Aspsp {
  name: string;
  country: string;
  logo?: string;
  beta?: boolean;
  psu_types?: string[];
}

/** Ce que montre l'aperçu : des fichiers déposés, ou une source synchronisée. */
type Origine = { kind: 'csv' } | { kind: 'qonto' } | { kind: 'eb'; id: number; banque: string };

export const RETOUR_BANQUE = 'budgeto-retour-banque';
const n = (x: number) => x.toLocaleString('fr-FR');
const DAY = 86_400_000;

async function readFiles(files: File[]) {
  return Promise.all(files.map(async (f) => ({ name: f.name, content: await f.text() })));
}

function joursRestants(iso: string | null): number | null {
  return iso ? Math.floor((Date.parse(iso) - Date.now()) / DAY) : null;
}

/** Catégories des opérations importées : classées par le carnet, proposées, sans catégorie. */
export interface BilanCategories {
  operations: number;
  carnet: number;
  proposees: number;
  aClasser: number;
}

/** Consultation : importer modifie l'espace, c'est le rôle de qui le gère. */
export function ImportScreen(props: ScreenProps) {
  if (useLectureSeule())
    return (
      <main className="main">
        <header className="page-head">
          <div className="page-head-text">
            <h1 className="page-title">Importer des relevés</h1>
          </div>
        </header>
        <Alert tone="info" title="Vous consultez cet espace">Les relevés sont importés par les personnes qui le gèrent ; vous voyez les opérations dès qu’elles le sont.</Alert>
      </main>
    );
  return <ImportContenu {...props} />;
}

function ImportContenu({ meta, refreshMeta, moi, params }: ScreenProps) {
  /** Ajouter, renouveler ou retirer une source : réglages du foyer, réservés à la gestion. Tout membre synchronise. */
  const gestion = !!moi?.gestion;
  const history = useApi<Batch[]>('/api/imports');
  const qonto = useApi<QontoStatus>('/api/qonto');
  const eb = useApi<EbStatus>('/api/enablebanking');
  const correspondances = useApi<Correspondances>('/api/correspondances');
  const [files, setFiles] = useState<{ name: string; content: string }[]>([]);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [avertissement, setAvertissement] = useState<string | null>(null);
  const [bilan, setBilan] = useState<BilanCategories | null>(null);
  const [busy, setBusy] = useState(false);
  const [configuring, setConfiguring] = useState<{ kind: 'account'; item: Preview['comptesInconnus'][number] } | { kind: 'card'; item: Preview['cartesInconnues'][number] } | null>(null);
  const [confirmCancel, setConfirmCancel] = useState<Batch | null>(null);
  const [origine, setOrigine] = useState<Origine>({ kind: 'csv' });
  const [adding, setAdding] = useState(false);
  /** Connexion dont on configure les comptes (après l'accord donné à la banque, ou depuis sa carte). */
  const [configComptes, setConfigComptes] = useState<number | null>(null);
  const [managing, setManaging] = useState<{ kind: 'qonto' } | { kind: 'eb'; id: number } | { kind: 'eb-app' } | null>(null);
  const dropRef = useRef<HTMLDivElement>(null);

  const analyse = async (fs: { name: string; content: string }[], o: Origine = origine, { cache = false } = {}) => {
    setError(null);
    setDone(null);
    setAvertissement(null);
    setBusy(true);
    setOrigine(o);
    try {
      if (o.kind === 'qonto') setPreview(await api<Preview>('/api/qonto/preview', { method: 'POST' }));
      else if (o.kind === 'eb') setPreview(await api<Preview>(`/api/enablebanking/connexions/${o.id}/preview${cache ? '?cache=1' : ''}`, { method: 'POST' }));
      else setPreview(await api<Preview>('/api/import/preview', { body: { files: fs } }));
    } catch (e) {
      setPreview(null);
      setError((e as Error).message);
      if (o.kind === 'eb') eb.reload();
    } finally {
      setBusy(false);
    }
  };

  // Retour de la banque après identification : la connexion est finalisée, puis synchronisée.
  const retourTraite = useRef(false);
  useEffect(() => {
    const search = sessionStorage.getItem(RETOUR_BANQUE);
    if (search == null || retourTraite.current) return;
    retourTraite.current = true;
    sessionStorage.removeItem(RETOUR_BANQUE);
    const q = new URLSearchParams(search);
    (async () => {
      setBusy(true);
      try {
        const c = await api<Connexion>('/api/enablebanking/retour', {
          body: { code: q.get('code'), state: q.get('state'), error: q.get('error'), error_description: q.get('error_description') },
        });
        // Comptes autorisés créés d'office (titulaire : vous ; modifiable), puis l'aperçu des opérations. Une carte au
        // compte débité ambigu reste à régler depuis la carte de la source, sans bloquer le reste.
        if (c.nbAConfigurer > 0) await api('/api/demarrage/configurer', { body: { source: 'eb', id: c.id } });
        eb.reload();
        refreshMeta();
        setBusy(false);
        await analyse([], { kind: 'eb', id: c.id, banque: c.banque });
      } catch (e) {
        setError((e as Error).message);
        setBusy(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // L'aperçu d'une synchronisation est gardé dans l'adresse : un rechargement le retrouve (sans relire la banque).
  const sourceUrl = preview && origine.kind === 'eb' ? `eb-${origine.id}` : preview && origine.kind === 'qonto' ? 'qonto' : null;
  useUrlState('import', { source: sourceUrl });
  const aRestaurer = useRef(params.get('source'));
  useEffect(() => {
    const s = aRestaurer.current;
    if (!s || sessionStorage.getItem(RETOUR_BANQUE) != null) return;
    if (s === 'qonto' && qonto.data?.connecte) {
      aRestaurer.current = null;
      analyse([], { kind: 'qonto' });
    }
    const m = /^eb-(\d+)$/.exec(s);
    const c = m && eb.data?.connexions.find((x) => x.id === Number(m[1]));
    if (c) {
      aRestaurer.current = null;
      if (c.nbAConfigurer > 0 && gestion) setConfigComptes(c.id);
      else analyse([], { kind: 'eb', id: c.id, banque: c.banque }, { cache: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qonto.data, eb.data]);

  const onFiles = async (list: File[]) => {
    const csv = list.filter((f) => /\.csv$/i.test(f.name) || f.type === 'text/csv');
    if (!csv.length) return setError('Aucun fichier CSV dans la sélection.');
    const fs = await readFiles(csv);
    setFiles(fs);
    analyse(fs, { kind: 'csv' });
  };

  const sourceLabel = origine.kind === 'qonto' ? 'Qonto' : origine.kind === 'eb' ? origine.banque : null;

  const commit = async () => {
    setBusy(true);
    setError(null);
    try {
      // Comptes et cartes inconnus : créés avec les valeurs par défaut, sans fenêtre de configuration.
      if (!preview!.pret)
        await api('/api/demarrage/configurer', {
          body: origine.kind === 'csv' ? { source: 'csv', files } : origine.kind === 'qonto' ? { source: 'qonto' } : { source: 'eb', id: origine.id },
        });
      if (origine.kind === 'csv') {
        const r = await api<{ categorisation?: BilanCategories }>('/api/import', { body: { files } });
        setBilan(r.categorisation ?? null);
        setDone(`${n(preview!.total.nouvelles)} transactions importées depuis ${files.length} fichier${files.length > 1 ? 's' : ''}.`);
      } else {
        const url = origine.kind === 'qonto' ? '/api/qonto/sync' : `/api/enablebanking/connexions/${origine.id}/sync`;
        const r = await api<{ nouvelles: number; categorisation?: BilanCategories; avertissement?: string | null }>(url, { method: 'POST' });
        setBilan(r.categorisation ?? null);
        setDone(`${n(r.nouvelles)} transaction${r.nouvelles > 1 ? 's' : ''} synchronisée${r.nouvelles > 1 ? 's' : ''} depuis ${sourceLabel}.`);
        setAvertissement(r.avertissement ?? null);
        qonto.reload();
        eb.reload();
      }
      setPreview(null);
      setFiles([]);
      history.reload();
      correspondances.reload();
      refreshMeta();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const ignorerCompte = async (numero: string) => {
    if (origine.kind === 'qonto') {
      await api('/api/qonto/ignores', { body: { iban: numero } });
      qonto.reload();
    } else if (origine.kind === 'eb') {
      await api(`/api/enablebanking/connexions/${origine.id}/ignores`, { body: { numero } });
      eb.reload();
    }
    analyse([], origine);
  };

  const nextUnknown = preview
    ? preview.comptesInconnus[0]
      ? ({ kind: 'account', item: preview.comptesInconnus[0] } as const)
      : preview.cartesInconnues[0]
        ? ({ kind: 'card', item: preview.cartesInconnues[0] } as const)
        : null
    : null;
  const unknownCount = preview ? preview.comptesInconnus.length + preview.cartesInconnues.length : 0;
  // Inconnus créés d'office à l'import, sauf une carte de fichier dont le compte n'est pas déductible ; les sources
  // synchronisées se règlent par un membre qui gère le foyer (une carte ambiguë est laissée de côté).
  const carteSansCompte = (c: Preview['cartesInconnues'][number]) => origine.kind === 'csv' && c.parentAccountId == null && c.parentNumero == null;
  const autoConfig = !!preview && (origine.kind === 'csv' || gestion) && !preview.cartesInconnues.some(carteSansCompte);
  const detected = preview ? [...new Set(preview.fichiers.flatMap((f) => f.comptes.map((c) => c.nom ?? c.libelleCompte)))] : [];
  const synchro = origine.kind !== 'csv';
  const managed = managing?.kind === 'eb' ? eb.data?.connexions.find((c) => c.id === managing.id) : null;

  return (
    <main className="main">
      <header className="page-head">
        <div className="page-head-text">
          <h1 className="page-title">Import</h1>
          <p className="page-sub">Synchronisez vos banques ou déposez un fichier. Rien n’est enregistré avant validation.</p>
        </div>
      </header>

      <section className="sources" aria-label="Sources d’import">
        {qonto.data?.connecte ? (
          <SourceCard
            icon="plug"
            title="Qonto"
            via="Clé API Qonto"
            etat={{ tone: 'credit', label: 'Connectée' }}
            detail={qonto.data.derniereSynchro ? `Synchronisée le ${formatDate(qonto.data.derniereSynchro.slice(0, 10))}` : 'Jamais synchronisée'}
            menu={gestion ? [{ label: 'Gérer la connexion', icon: 'settings', onClick: () => setManaging({ kind: 'qonto' }) }] : undefined}
            action={<Button variant="primary" icon="refresh" disabled={busy} onClick={() => analyse([], { kind: 'qonto' })}>Synchroniser</Button>}
          />
        ) : null}
        {eb.data?.connexions.map((c) => {
          const jours = joursRestants(c.valide_jusqu_au);
          const expiree = c.etat === 'expiree' || (jours != null && jours < 0);
          const renouveler = async () => {
            try {
              const r = await api<{ url: string }>(`/api/enablebanking/connexions/${c.id}/renouveler`, { method: 'POST' });
              window.location.href = r.url;
            } catch (e) {
              setError((e as Error).message);
            }
          };
          return (
            <SourceCard
              key={c.id}
              icon="landmark"
              title={c.banque}
              via={`Enable Banking · ${c.nbComptes} compte${c.nbComptes > 1 ? 's' : ''}`}
              etat={
                expiree
                  ? { tone: 'danger', label: 'Accès expiré' }
                  : c.nbAConfigurer > 0
                    ? { tone: 'warning', label: `${c.nbAConfigurer} compte${c.nbAConfigurer > 1 ? 's' : ''} à configurer` }
                  : jours != null && jours <= 14
                    ? { tone: 'warning', label: `Expire dans ${Math.max(jours, 0)} j` }
                    : { tone: 'credit', label: 'Connectée' }
              }
              detail={
                c.derniere_erreur
                  ? c.derniere_erreur
                  : `${c.derniere_synchro ? `Synchronisée le ${formatDate(c.derniere_synchro.slice(0, 10))}` : 'Jamais synchronisée'}${c.valide_jusqu_au && !expiree ? ` · accès jusqu’au ${formatDate(c.valide_jusqu_au.slice(0, 10))}` : ''}`
              }
              menu={
                gestion
                  ? [
                      { label: 'Renouveler l’accès', icon: 'refresh', onClick: renouveler },
                      { label: 'Configurer les comptes', icon: 'wallet', onClick: () => setConfigComptes(c.id) },
                      { label: 'Gérer la connexion', icon: 'settings', onClick: () => setManaging({ kind: 'eb', id: c.id }) },
                      { label: 'Application Enable Banking', icon: 'key', onClick: () => setManaging({ kind: 'eb-app' }) },
                    ]
                  : undefined
              }
              action={
                expiree ? (
                  gestion ? <Button variant="primary" icon="key" onClick={renouveler}>Renouveler l’accès</Button> : <span className="muted">À renouveler par un membre qui gère le foyer</span>
                ) : c.nbAConfigurer > 0 ? (
                  gestion ? (
                    <Button variant="primary" icon="settings" onClick={() => setConfigComptes(c.id)}>Configurer les comptes</Button>
                  ) : (
                    <span className="muted">À configurer par un membre qui gère le foyer</span>
                  )
                ) : (
                  <Button variant="primary" icon="refresh" disabled={busy} onClick={() => analyse([], { kind: 'eb', id: c.id, banque: c.banque })}>Synchroniser</Button>
                )
              }
            />
          );
        })}
        <div className="source-card source-card-file" ref={dropRef}>
          <div className="source-head">
            <span className="source-icon"><Icon name="sheet" /></span>
            <div className="source-text">
              <span className="source-title">Fichier CSV</span>
              <span className="source-via">Export des opérations Boursorama</span>
            </div>
          </div>
          <Dropzone onFiles={onFiles} title="Glissez vos exports CSV" hint="ou cliquez pour choisir · plusieurs fichiers acceptés" />
        </div>
        {gestion ? (
          <button type="button" className="source-card source-add" onClick={() => setAdding(true)}>
            <Icon name="plus" />
            <span className="source-title">Ajouter une source</span>
            <span className="source-via">Banque, Qonto, fichier…</span>
          </button>
        ) : null}
      </section>

      {done ? (
        <Alert
          tone="success"
          title="Import terminé"
          action={bilan && bilan.proposees + bilan.aClasser > 0 ? <Button size="sm" variant="primary" icon="todo" onClick={() => navigate('categories', { voir: 'revue' })}>Revoir les catégories</Button> : undefined}
        >
          {done} Les règlements carte et transferts ont été rapprochés.
          {bilan && bilan.operations ? (
            <span className="import-bilan">
              <Badge tone="credit">{n(bilan.carnet)} classée{bilan.carnet > 1 ? 's' : ''} par le carnet</Badge>
              {bilan.proposees ? <Badge tone="warning">{n(bilan.proposees)} proposée{bilan.proposees > 1 ? 's' : ''}, à valider</Badge> : null}
              {bilan.aClasser ? <Badge>{n(bilan.aClasser)} à classer</Badge> : null}
            </span>
          ) : null}
        </Alert>
      ) : null}
      <AAssocierBanner data={correspondances.data} meta={meta} gestion={!!moi?.gestion} onChanged={() => (correspondances.reload(), refreshMeta())} />
      {error ? <Alert tone="danger" title="Import impossible">{error}</Alert> : null}
      {avertissement || preview?.avertissement ? <Alert tone="warning" title="Synchronisation partielle">{avertissement ?? preview?.avertissement}</Alert> : null}
      {busy && !preview ? <p className="muted">{synchro ? `Lecture des opérations ${sourceLabel ? `de ${sourceLabel}` : ''}…` : 'Analyse…'}</p> : null}

      {preview ? (
        <Panel
          title="Aperçu avant import"
          subtitle={`${sourceLabel ?? `${files.length} fichier${files.length > 1 ? 's' : ''} analysé${files.length > 1 ? 's' : ''}`}${preview.total.periodeMin ? ` · du ${formatDate(preview.total.periodeMin)} au ${formatDate(preview.total.periodeMax)}` : ''}`}
        >
          <div className="stack-lg">
            <div className="stats stats-plain">
              <Stat label="Nouvelles" value={n(preview.total.nouvelles)} hint="transactions" />
              <Stat label="Ignorées" value={n(preview.total.ignorees)} hint="déjà importées" />
              <Stat label="Comptes détectés" value={detected.length} hint={detected.join(', ').toLowerCase() || '—'} />
              <Stat label="Nouveaux" value={unknownCount} hint={unknownCount ? (autoConfig ? 'créés à l’import' : 'à configurer') : 'tout est déjà suivi'} />
            </div>
            <div className="bd-table-wrap">
              <table className="bd-table simple-table">
                <thead>
                  <tr><th>{synchro ? 'Source' : 'Fichier'}</th><th>Compte</th><th>Banque</th><th>Période</th><th className="bd-num">Nouvelles</th><th className="bd-num">Ignorées</th></tr>
                </thead>
                <tbody>
                  {preview.fichiers.map((f) => (
                    <tr key={f.name}>
                      <td>
                        <span className="bd-tx-raw">{f.name}</span>
                        {f.erreurs.length ? <span className="bd-tx-sub error-text">{f.erreurs.length} ligne{f.erreurs.length > 1 ? 's' : ''} illisible{f.erreurs.length > 1 ? 's' : ''}</span> : null}
                      </td>
                      <td>
                        {f.comptes.map((c) => c.nom ?? `${c.libelleCompte} (inconnu)`).join(', ') || '—'}
                        {f.cartes.length ? <span className="bd-tx-sub">+ cartes {f.cartes.map((c) => '… ' + c.last4).join(', ')}</span> : null}
                      </td>
                      <td>
                        <Badge>{f.banque}</Badge>
                        <span className="bd-tx-sub">{FORMATS[f.format] ?? f.format}</span>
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
            {preview.comptesInconnus.map((c) => (
              <Alert
                key={c.numero}
                tone="info"
                title={`Nouveau compte : ${c.libelleCompte}`}
                action={synchro && gestion ? <Button size="sm" variant="quiet" onClick={() => ignorerCompte(c.numero)}>Ne pas synchroniser ce compte</Button> : undefined}
              >
                N° <span className="raw">{c.numero}</span> ({c.fichier.startsWith(c.institution) ? c.fichier : `${c.institution}, ${c.fichier}`}).{' '}
                {autoConfig
                  ? `Il sera créé à l’import${(meta?.personnes.length ?? 0) > 1 ? ', à votre nom : vous direz depuis l’accueil s’il est partagé' : ''}.`
                  : 'À configurer par un membre qui gère le foyer.'}
              </Alert>
            ))}
            {preview.cartesInconnues.map((c) => (
              <Alert key={c.numero} tone={carteSansCompte(c) ? 'warning' : 'info'} title={`Nouvelle carte : … ${c.last4}`}>
                Elle apparaît dans {c.fichier}.{' '}
                {carteSansCompte(c)
                  ? 'Le fichier contient plusieurs comptes : choisissez celui qu’elle débite avant d’importer.'
                  : origine.kind === 'eb'
                    ? 'Elle sera rattachée à son compte si Budgeto le reconnaît ; sinon, elle restera à régler sans bloquer le reste.'
                    : 'Elle sera rattachée à son compte, en débit différé (modifiable dans Comptes).'}
              </Alert>
            ))}
            <div className="row row-end">
              <Button variant="quiet" onClick={() => (setPreview(null), setFiles([]))}>Annuler</Button>
              {synchro && preview.pret && preview.total.nouvelles === 0 ? <span className="muted">Tout est déjà à jour.</span> : null}
              {nextUnknown && origine.kind === 'eb' && gestion ? (
                <Button variant="quiet" onClick={() => setConfigComptes(origine.id)}>Régler les comptes moi-même</Button>
              ) : nextUnknown ? (
                <Button variant={autoConfig ? 'quiet' : 'secondary'} onClick={() => setConfiguring(nextUnknown)}>
                  {nextUnknown.kind === 'account' ? `Configurer le compte ${nextUnknown.item.libelleCompte}` : `Configurer la carte … ${nextUnknown.item.last4}`}
                </Button>
              ) : null}
              <Button variant="primary" icon="upload" onClick={commit} disabled={busy || (!preview.pret && !autoConfig) || preview.total.nouvelles === 0}>
                {preview.total.nouvelles === 0
                  ? 'Rien de nouveau à importer'
                  : `${synchro ? 'Synchroniser' : 'Importer'} ${n(preview.total.nouvelles)} transaction${preview.total.nouvelles > 1 ? 's' : ''}`}
              </Button>
            </div>
          </div>
        </Panel>
      ) : null}

      {gestion ? <ComptesExclus /> : null}

      <Panel icon="history" title="Historique des imports" flush>
        {history.data?.length ? (
          <div className="bd-table-wrap">
            <table className="bd-table simple-table">
              <thead>
                <tr><th>Date</th><th>Source</th><th>Période couverte</th><th className="bd-num">Nouvelles</th><th>Statut</th><th className="bd-num">Action</th></tr>
              </thead>
              <tbody>
                {history.data.map((b) => (
                  <tr key={b.id}>
                    <td className="bd-tx-date">{formatDate(b.importe_le.slice(0, 10))}</td>
                    <td>
                      <span className="bd-tx-raw">{b.nom_fichier}</span>
                      {b.importe_par && (meta?.personnes.length ?? 0) > 1 ? <span className="caption"> · par {b.importe_par}</span> : null}
                    </td>
                    <td className="bd-tx-date">{b.periode_min ? `${formatDate(b.periode_min)} → ${formatDate(b.periode_max)}` : '—'}</td>
                    <td className="bd-num"><span className={'bd-amount' + (b.nb_nouvelles ? '' : ' bd-amount-neutral')}>{n(b.nb_nouvelles)}</span></td>
                    <td>{b.statut === 'imported' ? <Badge tone="credit">Importé</Badge> : <Badge>Annulé</Badge>}</td>
                    <td className="bd-num">
                      {b.statut === 'imported' && b.annulable ? <Button size="sm" variant="quiet" onClick={() => setConfirmCancel(b)}>Annuler cet import</Button> : null}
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

      {adding ? (
        <AddSourceDialog
          qonto={qonto.data}
          eb={eb.data}
          onClose={() => setAdding(false)}
          onQontoConnected={() => (setAdding(false), qonto.reload(), analyse([], { kind: 'qonto' }))}
          onEbConfigured={() => eb.reload()}
          onManageEbApp={() => (setAdding(false), setManaging({ kind: 'eb-app' }))}
          onFile={() => {
            setAdding(false);
            dropRef.current?.querySelector<HTMLElement>('.bd-drop')?.focus();
            dropRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
          }}
        />
      ) : null}
      {managing?.kind === 'qonto' && qonto.data ? (
        <QontoManageDialog status={qonto.data} reload={qonto.reload} onClose={() => setManaging(null)} />
      ) : null}
      {managing?.kind === 'eb' && managed ? (
        <EbManageDialog connexion={managed} reload={() => (eb.reload(), history.reload(), refreshMeta())} onClose={() => setManaging(null)} />
      ) : null}
      {configComptes != null && eb.data?.connexions.find((c) => c.id === configComptes) ? (
        <ComptesConnexionDialog
          connexion={eb.data.connexions.find((c) => c.id === configComptes)!}
          meta={meta}
          onClose={() => setConfigComptes(null)}
          onSaved={async (c) => {
            setConfigComptes(null);
            refreshMeta();
            eb.reload();
            await analyse([], { kind: 'eb', id: c.id, banque: c.banque }, { cache: true });
          }}
        />
      ) : null}
      {managing?.kind === 'eb-app' && eb.data ? (
        <EbAppDialog status={eb.data} reload={() => (eb.reload(), history.reload(), refreshMeta())} onClose={() => setManaging(null)} />
      ) : null}

      {configuring ? (
        <ConfigureDialog
          target={configuring}
          meta={meta}
          onClose={() => setConfiguring(null)}
          onSaved={async () => {
            setConfiguring(null);
            refreshMeta();
            await analyse(files);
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
                      if (preview) analyse(files);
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

// ---------------------------------------------------------------------------
// Sources
// ---------------------------------------------------------------------------

function SourceCard({
  icon, title, via, etat, detail, action, menu,
}: { icon: IconName; title: string; via: string; etat: { tone: 'credit' | 'warning' | 'danger'; label: string }; detail: string; action: React.ReactNode; menu?: RowMenuItem[] }) {
  return (
    <div className="source-card">
      <div className="source-head">
        <span className="source-icon"><Icon name={icon} /></span>
        <div className="source-text">
          <span className="source-title">{title}</span>
          <span className="source-via">{via}</span>
        </div>
        {menu ? <RowMenu items={menu} label={`Actions ${title}`} /> : null}
      </div>
      <div className="source-state">
        <Badge tone={etat.tone}>{etat.label}</Badge>
        <span className={etat.tone === 'danger' ? 'caption error-text' : 'caption'}>{detail}</span>
      </div>
      <div className="source-action">{action}</div>
    </div>
  );
}

type Integration = 'banque' | 'qonto' | 'fichier';

const INTEGRATIONS: { id: Integration | 'csv-autre'; icon: IconName; title: string; text: string; mode: string; bientot?: boolean }[] = [
  {
    id: 'banque', icon: 'landmark', title: 'Ma banque', mode: 'Automatique',
    text: 'Connexion sécurisée à plus de 2 500 banques européennes (Enable Banking). Vous vous identifiez chez votre banque ; Budgeto lit vos comptes et opérations pendant 90 à 180 jours.',
  },
  { id: 'qonto', icon: 'plug', title: 'Qonto', mode: 'Automatique', text: 'Synchronisation par la clé API de votre compte Qonto.' },
  { id: 'fichier', icon: 'sheet', title: 'Fichier CSV Boursorama', mode: 'Fichier', text: 'Export des opérations depuis l’espace client. Aucune connexion à configurer.' },
  { id: 'csv-autre', icon: 'sheet', title: 'Fichier CSV d’une autre banque', mode: 'Fichier', text: 'Colonnes à faire correspondre une fois, puis reconnues à chaque dépôt.', bientot: true },
];

function AddSourceDialog({
  qonto, eb, onClose, onQontoConnected, onEbConfigured, onManageEbApp, onFile,
}: {
  qonto: QontoStatus | null | undefined;
  eb: EbStatus | null | undefined;
  onClose: () => void;
  onQontoConnected: () => void;
  onEbConfigured: () => void;
  onManageEbApp: () => void;
  onFile: () => void;
}) {
  const [step, setStep] = useState<Integration | null>(null);
  const title = step === 'banque' ? (eb?.configure ? 'Connecter ma banque' : 'Configurer Enable Banking') : step === 'qonto' ? 'Connecter Qonto' : 'Ajouter une source';
  return (
    <Modal title={title} large onClose={onClose} subtitle={step ? <button type="button" className="link-btn" onClick={() => setStep(null)}>← Toutes les sources</button> : 'Choisissez d’où viennent vos opérations.'}>
      {step === null ? (
        <div className="integrations">
          {INTEGRATIONS.map((it) => {
            const deja = it.id === 'qonto' && qonto?.connecte;
            return (
              <button
                key={it.id}
                type="button"
                className="integration"
                disabled={it.bientot || !!deja}
                onClick={() => (it.id === 'fichier' ? onFile() : setStep(it.id as Integration))}
              >
                <span className="source-icon"><Icon name={it.icon} /></span>
                <span className="integration-text">
                  <span className="source-title">{it.title}</span>
                  <span className="caption">{it.text}</span>
                </span>
                <span className="integration-mode">
                  {it.bientot ? <Badge>Bientôt</Badge> : deja ? <Badge tone="credit">Déjà connecté</Badge> : <Badge tone={it.mode === 'Automatique' ? 'brand' : undefined}>{it.mode}</Badge>}
                </span>
              </button>
            );
          })}
        </div>
      ) : step === 'qonto' ? (
        <QontoForm onDone={onQontoConnected} onCancel={() => setStep(null)} />
      ) : step === 'banque' && eb ? (
        eb.configure ? <BankPicker onManageApp={onManageEbApp} /> : <EbAppForm status={eb} onDone={onEbConfigured} />
      ) : null}
    </Modal>
  );
}

/** Identifiant + clé secrète Qonto, vérifiés avant d'être enregistrés. */
export function QontoForm({ initialLogin = '', onDone, onCancel }: { initialLogin?: string; onDone: () => void; onCancel?: () => void }) {
  const [login, setLogin] = useState(initialLogin);
  const [secret, setSecret] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const connect = async () => {
    setSaving(true);
    setError(null);
    try {
      await api('/api/qonto', { method: 'PUT', body: { login, secret } });
      onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <form className="stack" onSubmit={(e) => (e.preventDefault(), connect())}>
      <p className="muted" style={{ margin: 0 }}>
        Dans Qonto : Paramètres › Intégrations et partenariats › Clé API. La clé reste sur ce serveur et sert seulement à lire vos comptes et opérations.
      </p>
      <div className="form-grid">
        <Field label="Identifiant" value={login} onChange={(e) => setLogin(e.target.value)} autoComplete="off" placeholder="organisation-1234" />
        <Field label="Clé secrète" type="password" value={secret} onChange={(e) => setSecret(e.target.value)} autoComplete="new-password" />
      </div>
      {error ? <Alert tone="danger" title="Connexion refusée">{error}</Alert> : null}
      <div className="row row-end">
        {onCancel ? <Button variant="quiet" onClick={onCancel}>Annuler</Button> : null}
        <Button variant="primary" type="submit" disabled={saving || !login.trim() || !secret.trim()}>{saving ? 'Vérification…' : 'Connecter Qonto'}</Button>
      </div>
    </form>
  );
}

/**
 * Application Enable Banking du foyer : chaque installation de Budgeto a la sienne (gratuite pour
 * ses propres comptes), qui signe les accès aux banques.
 */
export function EbAppForm({ status, onDone, onCancel }: { status: EbStatus; onDone: () => void; onCancel?: () => void }) {
  const [appId, setAppId] = useState(status.appId ?? '');
  const [privateKey, setPrivateKey] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const r = await api<{ environnement: string; retourDeclare: boolean; nom: string }>('/api/enablebanking/application', { method: 'PUT', body: { appId: appId.trim(), privateKey } });
      if (!r.retourDeclare) setWarning(`L’application « ${r.nom} » ne déclare pas l’adresse de retour ${status.redirectUrl} : ajoutez-la dans Enable Banking, sinon la banque ne pourra pas vous renvoyer ici.`);
      onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };
  const readPem = async (f: File | undefined) => f && setPrivateKey(await f.text());
  return (
    <form className="stack" onSubmit={(e) => (e.preventDefault(), save())}>
      <p className="muted" style={{ margin: 0 }}>
        Budgeto accède à votre banque par Enable Banking, prestataire agréé pour l’accès aux comptes (DSP2). Une seule fois, créez votre application :
      </p>
      <ol className="steps">
        <li>Créez un compte sur <a href="https://enablebanking.com/sign-in/" target="_blank" rel="noreferrer">enablebanking.com</a>.</li>
        <li>Dans le panneau de contrôle, ajoutez une application en environnement <strong>Production</strong> ; activez-la en liant vos propres comptes (« linked accounts », gratuit).</li>
        <li>
          Déclarez cette adresse de retour :{' '}
          <span className="copy-line">
            <span className="raw">{status.redirectUrl}</span>
            <Button size="sm" variant="quiet" icon={copied ? 'check' : 'copy'} onClick={async () => (await navigator.clipboard?.writeText(status.redirectUrl), setCopied(true))}>
              {copied ? 'Copiée' : 'Copier'}
            </Button>
          </span>
        </li>
        <li>Renseignez ci-dessous l’identifiant de l’application et la clé privée (fichier .pem téléchargé à sa création).</li>
      </ol>
      <Field label="Identifiant de l’application" value={appId} onChange={(e) => setAppId(e.target.value)} autoComplete="off" placeholder="aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee" />
      <label className="bd-field">
        <span className="bd-field-label">Clé privée</span>
        <textarea className="bd-input pem-input" value={privateKey} onChange={(e) => setPrivateKey(e.target.value)} placeholder="-----BEGIN PRIVATE KEY-----" rows={4} spellCheck={false} />
        <span className="bd-field-hint">
          Collez le contenu du fichier, ou <label className="link-btn">choisissez-le<input type="file" accept=".pem,.key,text/plain" hidden onChange={(e) => readPem(e.target.files?.[0])} /></label>. Elle reste sur ce serveur.
        </span>
      </label>
      {onCancel && status.connexions.length && appId.trim() !== (status.appId ?? '') ? (
        <Alert tone="warning" title="Changement d’application">
          Les banques connectées le sont par l’application actuelle : elles seront retirées et seront à reconnecter. Les opérations déjà importées restent.
        </Alert>
      ) : null}
      {warning ? <Alert tone="warning" title="Adresse de retour à déclarer">{warning}</Alert> : null}
      {error ? <Alert tone="danger" title="Application refusée">{error}</Alert> : null}
      <div className="row row-end">
        {onCancel ? <Button variant="quiet" onClick={onCancel}>Annuler</Button> : null}
        <Button variant="primary" type="submit" disabled={saving || !appId.trim() || !privateKey.trim()}>
          {saving ? 'Vérification…' : onCancel ? 'Enregistrer l’application' : 'Enregistrer et choisir ma banque'}
        </Button>
      </div>
    </form>
  );
}

const PAYS = [
  ['FR', 'France'], ['BE', 'Belgique'], ['LU', 'Luxembourg'], ['DE', 'Allemagne'], ['ES', 'Espagne'], ['IT', 'Italie'], ['NL', 'Pays-Bas'], ['PT', 'Portugal'],
  ['AT', 'Autriche'], ['IE', 'Irlande'], ['FI', 'Finlande'], ['SE', 'Suède'], ['DK', 'Danemark'], ['NO', 'Norvège'], ['PL', 'Pologne'],
].map(([value, label]) => ({ value, label }));

/** Choix de la banque, puis départ vers son écran d'identification. */
export function BankPicker({ onManageApp }: { onManageApp: () => void }) {
  const [pays, setPays] = useState('FR');
  const [psu, setPsu] = useState<'personal' | 'business'>('personal');
  const [q, setQ] = useState('');
  const [banques, setBanques] = useState<Aspsp[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [going, setGoing] = useState<string | null>(null);
  useEffect(() => {
    setBanques(null);
    setError(null);
    api<Aspsp[]>(`/api/enablebanking/banques?pays=${pays}`).then(setBanques, (e) => setError((e as Error).message));
  }, [pays]);
  const norm = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const list = useMemo(
    () => (banques ?? []).filter((b) => (!b.psu_types || b.psu_types.includes(psu)) && norm(b.name).includes(norm(q.trim()))),
    [banques, q, psu],
  );
  const go = async (b: Aspsp) => {
    setGoing(b.name);
    setError(null);
    try {
      const r = await api<{ url: string }>('/api/enablebanking/connexions', { body: { banque: b.name, pays, psuType: psu } });
      window.location.href = r.url;
    } catch (e) {
      setError((e as Error).message);
      setGoing(null);
    }
  };
  return (
    <div className="stack">
      <div className="bank-filters">
        <SelectField label="Pays" value={pays} onChange={(e) => setPays(e.target.value)} options={PAYS} />
        <Field label="Banque" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Rechercher…" autoFocus />
        <div className="bd-field">
          <span className="bd-field-label">Comptes</span>
          <Segmented value={psu} onChange={setPsu} options={[{ value: 'personal', label: 'Particulier' }, { value: 'business', label: 'Professionnel' }]} />
        </div>
      </div>
      {error ? <Alert tone="danger" title="Banques indisponibles">{error}</Alert> : null}
      {!banques && !error ? <p className="muted">Chargement des banques…</p> : null}
      {banques ? (
        <div className="bank-list" role="list">
          {list.map((b) => (
            <button key={b.name} type="button" role="listitem" className="bank-item" disabled={!!going} onClick={() => go(b)}>
              {b.logo ? <img src={b.logo} alt="" className="bank-logo" loading="lazy" /> : <span className="source-icon"><Icon name="landmark" /></span>}
              <span className="bank-name">{b.name}</span>
              {b.beta ? <Badge>Bêta</Badge> : null}
              <span className="caption">{going === b.name ? 'Redirection…' : 'Se connecter'}</span>
              <Icon name="external" />
            </button>
          ))}
          {!list.length ? <p className="muted">Aucune banque ne correspond.</p> : null}
        </div>
      ) : null}
      <p className="caption" style={{ margin: 0 }}>
        Vous allez vous identifier sur le site de votre banque, qui vous renverra ici. Budgeto n’a accès qu’en lecture, et l’accès expire de lui-même (90 à 180 jours selon la banque). Les livrets et l’épargne ne sont généralement pas transmis : importez-les par fichier.
      </p>
      <p className="caption" style={{ margin: 0 }}>
        <button type="button" className="link-btn" onClick={onManageApp}>Modifier ou déconnecter l’application Enable Banking</button>
      </p>
    </div>
  );
}

function QontoManageDialog({ status, reload, onClose }: { status: QontoStatus; reload: () => void; onClose: () => void }) {
  const [editing, setEditing] = useState(false);
  return (
    <Modal title="Qonto" subtitle={`Connecté (${status.login})`} onClose={onClose}>
      {editing ? (
        <QontoForm initialLogin={status.login ?? ''} onDone={() => (setEditing(false), reload())} onCancel={() => setEditing(false)} />
      ) : (
        <div className="stack">
          {status.ignores?.length ? (
            <div className="stack" style={{ gap: 6 }}>
              <span className="bd-field-label">Comptes non synchronisés</span>
              {status.ignores.map((iban) => (
                <div key={iban} className="source-compte">
                  <span className="source-compte-text raw">{iban}</span>
                  <Button size="sm" variant="quiet" onClick={async () => (await api(`/api/qonto/ignores/${encodeURIComponent(iban)}`, { method: 'DELETE' }), reload())}>
                    Synchroniser à nouveau
                  </Button>
                </div>
              ))}
            </div>
          ) : <p className="muted" style={{ margin: 0 }}>Tous les comptes Qonto sont synchronisés.</p>}
          <div className="row row-end">
            {status.source === 'config' ? (
              <>
                <Button variant="danger" onClick={async () => (await api('/api/qonto', { method: 'DELETE' }), reload(), onClose())}>Déconnecter</Button>
                <Button onClick={() => setEditing(true)}>Changer de clé</Button>
              </>
            ) : (
              <span className="muted">Clé fournie par la configuration du serveur</span>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}

function EbManageDialog({ connexion: c, reload, onClose }: { connexion: Connexion; reload: () => void; onClose: () => void }) {
  const [confirm, setConfirm] = useState(false);
  const [supprimer, setSupprimer] = useState(false);
  const ignores = new Set(c.comptes_ignores ?? []);
  return (
    <Modal title={c.banque} subtitle={c.valide_jusqu_au ? `Accès jusqu’au ${formatDate(c.valide_jusqu_au.slice(0, 10))}` : undefined} onClose={onClose}>
      <div className="stack">
        <span className="bd-field-label">Comptes autorisés</span>
        {(c.comptes ?? []).map((a) => (
          <div key={a.numero} className="source-compte">
            <span className="source-compte-text">
              <span className={ignores.has(a.numero) ? 'muted' : undefined}>{a.nom}</span>
              <span className="raw caption">{a.numero}</span>
            </span>
            <Button
              size="sm"
              variant="quiet"
              onClick={async () => {
                if (ignores.has(a.numero)) await api(`/api/enablebanking/connexions/${c.id}/ignores/${encodeURIComponent(a.numero)}`, { method: 'DELETE' });
                else await api(`/api/enablebanking/connexions/${c.id}/ignores`, { body: { numero: a.numero } });
                reload();
              }}
            >
              {ignores.has(a.numero) ? 'Synchroniser à nouveau' : 'Ne plus synchroniser'}
            </Button>
          </div>
        ))}
        {confirm ? (
          <Alert
            tone="warning"
            title="Retirer cette connexion ?"
            action={
              <Button size="sm" variant="danger" onClick={async () => (await api(`/api/enablebanking/connexions/${c.id}${supprimer ? '?supprimer_operations=1' : ''}`, { method: 'DELETE' }), reload(), onClose())}>
                Retirer
              </Button>
            }
          >
            <span className="stack" style={{ gap: 8 }}>
              <span>L’accès donné à la banque est révoqué.</span>
              <SupprimerOperations checked={supprimer} onChange={setSupprimer} />
            </span>
          </Alert>
        ) : (
          <div className="row row-end">
            <Button variant="danger" icon="trash" onClick={() => setConfirm(true)}>Retirer la connexion</Button>
          </div>
        )}
      </div>
    </Modal>
  );
}

type Choix =
  | { mode: 'nouveau'; nom: string; type: string; titulaires: number[] }
  | { mode: 'existant'; accountId: string }
  | { mode: 'carte'; cardId: string }
  | { mode: 'nouvelleCarte'; accountId: string; nom: string; porteur: number | null; differe: boolean }
  | { mode: 'ignorer' };

/** Nom proposé pour un compte d'après son libellé à la banque. */
function nomPropose(libelle: string): { nom: string; type: string; joint: boolean } {
  const livret = /livret|ldd|lep|cel|pel|epargne|épargne/i.test(libelle);
  const joint = /joint|\bou\b|\bet\b/i.test(libelle);
  return { nom: joint && !livret ? 'Compte joint' : titleCase(libelle.length > 40 ? libelle.slice(0, 40).trim() : libelle), type: livret ? 'livret' : 'courant', joint };
}

/**
 * Comptes autorisés par la banque, tous configurés d'un coup : nouveau compte de Budgeto, rattachement à un
 * compte existant (déjà importé par fichier, par exemple : ses opérations ne seront pas doublées), ou ignoré.
 */
function ComptesConnexionDialog({
  connexion: c, meta, onClose, onSaved,
}: { connexion: Connexion; meta: ScreenProps['meta']; onClose: () => void; onSaved: (c: Connexion) => void }) {
  const foyer = foyerOf(meta);
  const comptes = c.comptes ?? [];
  const lies = new Set(comptes.map((a) => a.accountId).filter(Boolean));
  const existants = (meta?.accounts ?? []).filter((a) => a.nature === 'imported' && !lies.has(a.id));
  const cartesLiees = new Set(comptes.map((a) => a.cardId).filter(Boolean));
  const cartes = (meta?.cards ?? []).filter((x) => !x.date_fin && !cartesLiees.has(x.id));
  const comptesImportes = (meta?.accounts ?? []).filter((a) => a.nature === 'imported');
  const nomCompte = (id: number) => comptesImportes.find((x) => x.id === id)?.nom ?? '';
  const nouvelleCarte = (a: (typeof comptes)[number]): Choix => ({
    mode: 'nouvelleCarte', accountId: '', nom: a.nom, porteur: foyer.length === 1 ? foyer[0].id : null, differe: true,
  });
  const [choix, setChoix] = useState<Record<string, Choix>>(() =>
    Object.fromEntries(
      comptes.filter((a) => !a.accountId && !a.cardId).map((a) => {
        if (a.ignore) return [a.numero, { mode: 'ignorer' }];
        if (a.carte) {
          const meme = cartes.filter((x) => a.last4 && x.last4 === a.last4);
          return [a.numero, meme.length === 1 ? { mode: 'carte', cardId: String(meme[0].id) } : cartes.length ? { mode: 'carte', cardId: '' } : nouvelleCarte(a)];
        }
        const p = nomPropose(a.nom);
        return [a.numero, { mode: 'nouveau', nom: p.nom, type: p.type, titulaires: p.joint || foyer.length === 1 ? foyer.map((x) => x.id) : [] }];
      }),
    ),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (numero: string, v: Choix) => setChoix((x) => ({ ...x, [numero]: v }));
  // Compte débité d'une nouvelle carte : un compte de Budgeto, ou un compte créé dans cette même fenêtre (« nouveau:<numéro> »).
  const debitables = [
    ...comptesImportes.map((x) => ({ value: String(x.id), label: x.nom })),
    ...comptes.flatMap((a) => {
      const v = choix[a.numero];
      return v?.mode === 'nouveau' ? [{ value: `nouveau:${a.numero}`, label: `${v.nom.trim() || a.nom} (nouveau)` }] : [];
    }),
  ];
  const debitDe = (v: Extract<Choix, { mode: 'nouvelleCarte' }>) =>
    debitables.some((d) => d.value === v.accountId) ? v.accountId : debitables.length === 1 ? debitables[0].value : '';
  const incomplet = Object.values(choix).some(
    (v) => (v.mode === 'nouveau' && !v.nom.trim()) || (v.mode === 'existant' && !v.accountId) || (v.mode === 'carte' && !v.cardId) || (v.mode === 'nouvelleCarte' && !debitDe(v)),
  );

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      // Comptes d'abord, cartes ensuite : une nouvelle carte peut être débitée sur un compte créé ici.
      const crees = new Map<string, number>();
      const ordre = [...comptes.filter((a) => !a.carte), ...comptes.filter((a) => a.carte)];
      for (const a of ordre) {
        const v = choix[a.numero];
        if (!v) continue;
        if (v.mode === 'ignorer') {
          if (!a.ignore) await api(`/api/enablebanking/connexions/${c.id}/ignores`, { body: { numero: a.numero } });
          continue;
        }
        if (a.ignore) await api(`/api/enablebanking/connexions/${c.id}/ignores/${encodeURIComponent(a.numero)}`, { method: 'DELETE' });
        if (v.mode === 'carte' || v.mode === 'nouvelleCarte') {
          await api(`/api/enablebanking/connexions/${c.id}/cartes`, {
            method: 'PUT',
            body: v.mode === 'carte'
              ? { numero: a.numero, cardId: Number(v.cardId) }
              : {
                  numero: a.numero,
                  nouvelle: {
                    account_id: debitDe(v).startsWith('nouveau:') ? crees.get(debitDe(v).slice(8)) : Number(debitDe(v)),
                    nom: v.nom.trim(), porteur_id: v.porteur, mode: v.differe ? 'deferred' : 'immediate',
                  },
                },
          });
          continue;
        }
        const iban = /^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(a.numero) ? a.numero : null;
        if (v.mode === 'existant') {
          // Le compte existant est reconnu par son IBAN (ou l'identifiant donné par la banque).
          await api(`/api/accounts/${v.accountId}`, { method: 'PATCH', body: iban ? { iban } : { numero: a.numero } });
        } else {
          const r = await api<{ id: number }>('/api/accounts', {
            body: {
              nature: 'imported', nom: v.nom.trim(), type: v.type, numero: a.numero, iban, libelle_compte: a.nom, institution: c.banque,
              groupe_360: v.type === 'livret' ? 'epargne' : 'courant', titulaires: v.titulaires,
            },
          });
          crees.set(a.numero, r.id);
        }
      }
      onSaved(c);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title={`Comptes de ${c.banque}`} subtitle="Choisissez pour chaque compte comment Budgeto le suit." large onClose={onClose}>
      <form className="stack" onSubmit={(e) => (e.preventDefault(), save())}>
        {comptes.map((a) => {
          const v = choix[a.numero];
          return (
            <div key={a.numero} className="compte-config">
              <div className="source-compte-text">
                <span className="source-title">{a.nom}</span>
                <span className="raw caption">{a.numero}</span>
              </div>
              {!v ? (
                <span className="caption">
                  {a.carte
                    ? `Opérations sur la carte « ${a.carteNom ?? 'de Budgeto'} »${a.compteNom ? ` du compte « ${a.compteNom} »` : ''}`
                    : `Suivi par « ${a.compteNom ?? 'un compte de Budgeto'} »`}
                </span>
              ) : a.carte ? (
                <>
                  <Segmented
                    label={`Suivi de ${a.nom}`}
                    value={v.mode}
                    onChange={(m) => set(a.numero, m === 'ignorer' ? { mode: 'ignorer' } : m === 'carte' ? { mode: 'carte', cardId: '' } : nouvelleCarte(a))}
                    options={[
                      ...(cartes.length ? [{ value: 'carte' as const, label: 'Carte existante' }] : []),
                      { value: 'nouvelleCarte', label: 'Nouvelle carte' },
                      { value: 'ignorer', label: 'Ne pas suivre' },
                    ]}
                  />
                  {v.mode === 'carte' ? (
                    <SelectField
                      label="Carte de Budgeto"
                      value={v.cardId}
                      onChange={(e) => set(a.numero, { mode: 'carte', cardId: e.target.value })}
                      options={[
                        { value: '', label: 'Choisir une carte' },
                        ...cartes.map((x) => ({ value: String(x.id), label: `${x.nom} · … ${x.last4}${nomCompte(x.account_id) ? ` · ${nomCompte(x.account_id)}` : ''}` })),
                      ]}
                      hint="La banque présente cette carte comme un compte : ses achats iront sur la carte choisie, avec son mode (débit différé ou immédiat). Les achats déjà importés par fichier ne seront pas doublés."
                    />
                  ) : v.mode === 'nouvelleCarte' ? (
                    <div className="stack">
                      <div className="form-grid">
                        <Field label="Nom de la carte" value={v.nom} onChange={(e) => set(a.numero, { ...v, nom: e.target.value })} />
                        <SelectField
                          label="Compte débité"
                          value={debitDe(v)}
                          onChange={(e) => set(a.numero, { ...v, accountId: e.target.value })}
                          options={[{ value: '', label: debitables.length ? 'Choisir un compte' : 'Créez d’abord le compte ci-dessus' }, ...debitables]}
                        />
                        <SelectField
                          label="Débit"
                          value={v.differe ? 'deferred' : 'immediate'}
                          onChange={(e) => set(a.numero, { ...v, differe: e.target.value === 'deferred' })}
                          options={[{ value: 'deferred', label: 'Différé (une fois par mois)' }, { value: 'immediate', label: 'Immédiat' }]}
                        />
                      </div>
                      <PorteurField foyer={foyer} value={v.porteur} onChange={(p) => set(a.numero, { ...v, porteur: p })} />
                    </div>
                  ) : (
                    <span className="caption">Ses achats ne seront pas récupérés. Vous pourrez changer d’avis ici.</span>
                  )}
                </>
              ) : (
                <>
                  <Segmented
                    label={`Suivi de ${a.nom}`}
                    value={v.mode}
                    onChange={(m) => {
                      if (m === 'ignorer') set(a.numero, { mode: 'ignorer' });
                      else if (m === 'existant') set(a.numero, { mode: 'existant', accountId: '' });
                      else {
                        const p = nomPropose(a.nom);
                        set(a.numero, { mode: 'nouveau', nom: p.nom, type: p.type, titulaires: p.joint || foyer.length === 1 ? foyer.map((x) => x.id) : [] });
                      }
                    }}
                    options={[
                      { value: 'nouveau', label: 'Nouveau compte' },
                      ...(existants.length ? [{ value: 'existant' as const, label: 'Compte existant' }] : []),
                      { value: 'ignorer', label: 'Ne pas suivre' },
                    ]}
                  />
                  {v.mode === 'nouveau' ? (
                    <div className="stack">
                      <div className="form-grid">
                        <Field label="Nom dans Budgeto" value={v.nom} onChange={(e) => set(a.numero, { ...v, nom: e.target.value })} />
                        <SelectField label="Type" value={v.type} onChange={(e) => set(a.numero, { ...v, type: e.target.value })} options={ACCOUNT_TYPES} />
                      </div>
                      <TitulairesField foyer={foyer} value={v.titulaires} onChange={(t) => set(a.numero, { ...v, titulaires: t })} />
                    </div>
                  ) : v.mode === 'existant' ? (
                    <SelectField
                      label="Compte de Budgeto"
                      value={v.accountId}
                      onChange={(e) => set(a.numero, { mode: 'existant', accountId: e.target.value })}
                      options={[{ value: '', label: 'Choisir un compte' }, ...existants.map((x) => ({ value: String(x.id), label: x.nom }))]}
                      hint="Par exemple un compte déjà importé par fichier : les opérations déjà présentes ne seront pas doublées."
                    />
                  ) : (
                    <span className="caption">Ses opérations ne seront pas récupérées. Vous pourrez changer d’avis ici.</span>
                  )}
                </>
              )}
            </div>
          );
        })}
        {error ? <Alert tone="danger" title="Configuration non enregistrée">{error}</Alert> : null}
        <div className="row row-end">
          <Button variant="quiet" onClick={onClose}>Plus tard</Button>
          <Button variant="primary" type="submit" disabled={saving || incomplet}>{saving ? 'Enregistrement…' : 'Enregistrer et voir les opérations'}</Button>
        </div>
      </form>
    </Modal>
  );
}

/** Garder ou non les opérations importées par une source qu'on retire. */
function SupprimerOperations({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', cursor: 'pointer' }}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} style={{ marginTop: 3 }} />
      <span>Supprimer aussi les opérations importées (leurs imports sont annulés)</span>
    </label>
  );
}

/** Application Enable Banking du foyer : la modifier, ou déconnecter Enable Banking (toutes les banques). */
function EbAppDialog({ status, reload, onClose }: { status: EbStatus; reload: () => void; onClose: () => void }) {
  const [editing, setEditing] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [supprimer, setSupprimer] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nb = status.connexions.length;
  const deconnecter = async () => {
    setError(null);
    try {
      await api(`/api/enablebanking/application${supprimer ? '?supprimer_operations=1' : ''}`, { method: 'DELETE' });
      reload();
      onClose();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <Modal title="Application Enable Banking" subtitle={status.appId ? <span className="raw">{status.appId}</span> : undefined} large={editing} onClose={onClose}>
      {editing ? (
        <EbAppForm status={status} onDone={() => (setEditing(false), reload())} onCancel={() => setEditing(false)} />
      ) : status.source === 'env' ? (
        <p className="muted" style={{ margin: 0 }}>
          L’application est fournie par la configuration du serveur (ENABLE_BANKING_APP_ID, ENABLE_BANKING_PRIVATE_KEY) : elle se modifie là.
        </p>
      ) : (
        <div className="stack">
          <p className="muted" style={{ margin: 0 }}>
            {nb ? `${nb} banque${nb > 1 ? 's' : ''} connectée${nb > 1 ? 's' : ''} par cette application.` : 'Aucune banque connectée pour l’instant.'}
          </p>
          {confirm ? (
            <Alert tone="warning" title="Déconnecter Enable Banking ?" action={<Button size="sm" variant="danger" onClick={deconnecter}>Déconnecter</Button>}>
              <span className="stack" style={{ gap: 8 }}>
                <span>
                  {nb ? 'Les accès donnés aux banques sont révoqués et les connexions retirées. ' : ''}L’identifiant et la clé privée sont oubliés.
                </span>
                {nb ? <SupprimerOperations checked={supprimer} onChange={setSupprimer} /> : null}
              </span>
            </Alert>
          ) : (
            <div className="row row-end">
              <Button variant="danger" icon="trash" onClick={() => setConfirm(true)}>Déconnecter Enable Banking</Button>
              <Button icon="pencil" onClick={() => setEditing(true)}>Modifier l’application</Button>
            </div>
          )}
          {error ? <Alert tone="danger" title="Déconnexion impossible">{error}</Alert> : null}
        </div>
      )}
    </Modal>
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
  onSaved: () => void;
}) {
  const isAccount = target.kind === 'account';
  const guessLivret = isAccount && /livret|ldd|lep|cel|pel/i.test(target.item.libelleCompte);
  const joint = isAccount && /joint/i.test(target.item.libelleCompte);
  const isIban = isAccount && /^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(target.item.numero);
  const [nom, setNom] = useState(
    isAccount
      ? joint ? 'Compte joint' : guessLivret ? titleCase(target.item.libelleCompte) : isIban ? `${target.item.institution} · ${target.item.libelleCompte}` : 'Compte perso'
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
        await api('/api/accounts', {
          body: {
            nature: 'imported', nom, type, numero: target.item.numero, iban: isIban ? target.item.numero : null, libelle_compte: target.item.libelleCompte,
            institution: target.item.institution,
            groupe_360: type === 'livret' ? 'epargne' : 'courant', titulaires,
          },
        });
      } else {
        await api('/api/cards', {
          body: { numero_masque: target.item.numero, nom, account_id: Number(accountId), mode, date_effet: dateEffet || '1900-01-01', libelle_compte: target.item.libelleCompte },
        });
      }
      onSaved();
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
          subtitle={<span className="raw">{target.item.numero}</span>}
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

/** Comptes et cartes que l'espace ne suit pas (« ne pas suivre ») : aucune source ne les importe. */
function ComptesExclus() {
  const { data, reload } = useApi<{ numero: string; nom: string; carte?: boolean }[]>('/api/comptes-exclus');
  if (!data?.length) return null;
  const fin = (x: string) => `… ${x.replace(/\s/g, '').slice(-4)}`;
  return (
    <Panel icon="eye" title="Comptes non suivis" subtitle="Aucun import ne les reprend. Suivi de nouveau, un compte revient au prochain import, avec son historique.">
      <div className="stack" style={{ gap: 6 }}>
        {data.map((c) => (
          <div key={c.numero} className="source-compte">
            <span className="source-compte-text">
              {c.carte ? 'Carte ' : ''}{c.nom} <span className="raw caption">{fin(c.numero)}</span>
            </span>
            <Button size="sm" variant="quiet" onClick={async () => (await api(`/api/comptes-exclus?numero=${encodeURIComponent(c.numero)}`, { method: 'DELETE' }), reload())}>
              Suivre de nouveau
            </Button>
          </div>
        ))}
      </div>
    </Panel>
  );
}
