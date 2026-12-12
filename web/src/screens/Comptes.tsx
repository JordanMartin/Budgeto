/**
 * Comptes : les sources d'opérations (banques connectées, Qonto, fichiers CSV), les comptes qu'on suit, leur
 * synchronisation et leurs soldes. C'est ici qu'on connecte une banque et qu'on importe un fichier.
 */
import { useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import type { ScreenProps } from '../App';
import { fold } from '../CategoryPicker';
import { Alert, Amount, Badge, Button, Dropzone, Field, Icon, Panel, RowMenu, Segmented, type RowMenuItem } from '../ds';
import { formatCents, formatDate, parseCents, todayIso } from '../format';
import { useApi } from '../hooks';
import { useLectureSeule } from '../lecture';
import { Modal } from '../Modal';
import { nOps, PageHead } from '../parts';
import { ilYA, useSynchro } from '../sync';

interface Compte {
  id: number;
  nom: string;
  numero: string;
  institution: string | null;
  source: 'eb' | 'qonto' | 'csv';
  connexion_id: number | null;
  carte: number;
  suivi: number;
  solde: number | null;
  solde_date: string | null;
  solde_manuel: number;
  operations: number;
  derniere_operation: string | null;
}
interface Connexion {
  id: number;
  banque: string;
  etat: 'en_attente' | 'active' | 'expiree' | 'revoquee';
  valide_jusqu_au: string | null;
  derniere_synchro: string | null;
  derniere_erreur: string | null;
}
interface Lot {
  id: number;
  source: string;
  nom: string;
  importe_le: string;
  periode_min: string | null;
  periode_max: string | null;
  nb_nouvelles: number;
  nb_doublons: number;
}
interface ComptesData {
  comptes: Compte[];
  connexions: Connexion[];
  eb: { configure: boolean; source: 'env' | 'base' | null; appId: string | null; redirectUrl: string };
  qonto: { configure: boolean; source: 'env' | 'base' | null; login: string | null };
  imports: Lot[];
}
type Fenetre =
  | { kind: 'catalogue' }
  | { kind: 'banque' }
  | { kind: 'application' }
  | { kind: 'qonto' }
  | { kind: 'choisir'; titre: string; ids: number[] }
  | { kind: 'compte'; compte: Compte }
  | { kind: 'retirer'; titre: string; url: string; nb: number };

/** Les derniers caractères d'un numéro de compte, pour le reconnaître sans l'afficher en entier. */
const fin = (numero: string) => (numero.length > 6 ? `… ${numero.slice(-4)}` : numero);

export function Comptes({ refreshMeta, refreshMoi }: ScreenProps) {
  const lecture = useLectureSeule();
  const { data, error, reload } = useApi<ComptesData>('/api/comptes');
  const [fenetre, setFenetre] = useState<Fenetre | null>(null);
  const [message, setMessage] = useState<{ tone: 'success' | 'danger' | 'warning'; titre: string; texte?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const recharger = () => (reload(), refreshMeta(), refreshMoi());
  const synchro = useSynchro(recharger);

  // Retour de la banque après identification : on finit la connexion, puis on propose de choisir les comptes à suivre.
  useEffect(() => {
    const retour = sessionStorage.getItem('budgeto-retour-banque');
    if (retour === null) return;
    sessionStorage.removeItem('budgeto-retour-banque');
    const p = new URLSearchParams(retour);
    api<Connexion & { aChoisir: number }>('/api/enablebanking/retour', { body: { code: p.get('code'), state: p.get('state'), error: p.get('error'), error_description: p.get('error_description') } })
      .then(async (c) => {
        const frais = await api<ComptesData>('/api/comptes');
        recharger();
        const ids = frais.comptes.filter((x) => x.connexion_id === c.id && !x.suivi).map((x) => x.id);
        if (ids.length) setFenetre({ kind: 'choisir', titre: c.banque, ids });
        else setMessage({ tone: 'success', titre: `Accès à ${c.banque} renouvelé` });
      })
      .catch((e) => (setMessage({ tone: 'danger', titre: 'La connexion à la banque n’a pas abouti', texte: (e as Error).message }), recharger()));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const agir = async (f: () => Promise<unknown>, ok?: string) => {
    setBusy(true);
    setMessage(null);
    try {
      await f();
      if (ok) setMessage({ tone: 'success', titre: ok });
      setFenetre(null);
      recharger();
    } catch (e) {
      setMessage({ tone: 'danger', titre: 'Action impossible', texte: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  const suivre = (ids: number[]) =>
    agir(async () => {
      await api('/api/comptes/suivi', { body: { suivre: ids } });
      await synchro.lancer();
    });
  const renouveler = async (c: Connexion) => {
    setBusy(true);
    try {
      const r = await api<{ url: string }>(`/api/enablebanking/connexions/${c.id}/renouveler`, { method: 'POST' });
      window.location.href = r.url;
    } catch (e) {
      setMessage({ tone: 'danger', titre: 'Renouvellement impossible', texte: (e as Error).message });
      setBusy(false);
    }
  };
  const importer = async (files: File[]) => {
    setBusy(true);
    setMessage(null);
    try {
      const fichiers = await Promise.all(files.map(async (f) => ({ nom: f.name, contenu: await f.text() })));
      const r = await api<{ fichiers: { nom: string; resultat?: { nouvelles: number; doublons: number; classees: number; comptesCrees: string[] }; erreur?: string }[]; nouvelles: number }>('/api/import/csv', { body: { fichiers } });
      const erreurs = r.fichiers.filter((f) => f.erreur);
      const doublons = r.fichiers.reduce((n, f) => n + (f.resultat?.doublons ?? 0), 0);
      const crees = r.fichiers.flatMap((f) => f.resultat?.comptesCrees ?? []);
      setMessage({
        tone: erreurs.length ? (r.nouvelles ? 'warning' : 'danger') : 'success',
        titre: r.nouvelles ? `${nOps(r.nouvelles)} importée${r.nouvelles > 1 ? 's' : ''}` : erreurs.length ? 'Import impossible' : 'Aucune nouvelle opération',
        texte: [
          crees.length ? `Compte${crees.length > 1 ? 's' : ''} ajouté${crees.length > 1 ? 's' : ''} : ${crees.join(', ')}.` : '',
          doublons ? `${doublons} déjà connue${doublons > 1 ? 's' : ''}, laissée${doublons > 1 ? 's' : ''} de côté.` : '',
          ...erreurs.map((f) => `${f.nom} : ${f.erreur}`),
        ].filter(Boolean).join(' '),
      });
      recharger();
    } catch (e) {
      setMessage({ tone: 'danger', titre: 'Import impossible', texte: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const comptes = data?.comptes ?? [];
  const deLaSource = (f: (c: Compte) => boolean) => comptes.filter(f);
  const csv = deLaSource((c) => c.source === 'csv');
  const qonto = deLaSource((c) => c.source === 'qonto');
  // Comptes d'une banque retirée dont on a gardé les opérations.
  const orphelins = deLaSource((c) => c.source === 'eb' && c.connexion_id === null);
  const suivis = comptes.filter((c) => c.suivi);
  const total = suivis.filter((c) => !c.carte && c.solde !== null).reduce((s, c) => s + c.solde!, 0);
  const lignes = (liste: Compte[]) => <ListeComptes comptes={liste} lecture={lecture} busy={busy} onOuvrir={(c) => setFenetre({ kind: 'compte', compte: c })} onSuivre={(c) => suivre([c.id])} />;

  return (
    <main className="main main-narrow">
      <PageHead
        title="Comptes"
        sub={data ? (suivis.length ? `${suivis.length} compte${suivis.length > 1 ? 's' : ''} suivi${suivis.length > 1 ? 's' : ''}${suivis.some((c) => !c.carte && c.solde !== null) ? ` · ${formatCents(total)} au total` : ''}` : 'Aucun compte suivi pour l’instant') : undefined}
        actions={
          <>
            <Button icon="refresh" disabled={synchro.busy || busy} data-ecriture="" onClick={synchro.lancer}>
              {synchro.busy ? 'Synchronisation…' : 'Synchroniser'}
            </Button>
            <Button variant="primary" icon="plus" data-ecriture="" onClick={() => setFenetre({ kind: 'catalogue' })}>
              Ajouter une source
            </Button>
          </>
        }
      />
      {error ? <Alert tone="danger" title="Comptes indisponibles">{error}</Alert> : null}
      {message ? (
        <Alert tone={message.tone} title={message.titre} action={<Button size="sm" variant="quiet" icon="x" aria-label="Fermer" onClick={() => setMessage(null)} />}>
          {message.texte}
        </Alert>
      ) : null}
      {synchro.compteRendu}

      {data && !comptes.length && !data.connexions.length ? (
        <Panel>
          <div className="empty">
            <p>Connectez votre banque pour recevoir vos opérations automatiquement, ou importez un fichier CSV exporté depuis son site.</p>
            <Button variant="primary" icon="plus" data-ecriture="" onClick={() => setFenetre({ kind: 'catalogue' })}>
              Ajouter une source
            </Button>
          </div>
        </Panel>
      ) : null}

      {data?.connexions.map((c) => {
        const liste = deLaSource((x) => x.connexion_id === c.id);
        const jours = c.valide_jusqu_au ? Math.ceil((Date.parse(c.valide_jusqu_au) - Date.now()) / 86400000) : null;
        const menu: RowMenuItem[] = [
          { label: 'Renouveler l’accès', icon: 'refresh', onClick: () => renouveler(c) },
          { label: 'Retirer cette banque…', icon: 'trash', onClick: () => setFenetre({ kind: 'retirer', titre: c.banque, url: `/api/enablebanking/connexions/${c.id}`, nb: liste.reduce((s, x) => s + x.operations, 0) }) },
        ];
        return (
          <Panel
            key={c.id}
            title={c.banque}
            icon="bank"
            flush
            subtitle={
              <>
                {c.etat === 'active' ? `Synchronisée ${ilYA(c.derniere_synchro)}` : c.etat === 'en_attente' ? 'Identification à la banque non terminée' : 'Accès expiré'}
                {c.etat === 'active' && jours !== null ? ` · accès valable encore ${jours} jour${jours > 1 ? 's' : ''}` : ''}
              </>
            }
            actions={
              <>
                {c.etat !== 'active' ? <Badge tone="warning">{c.etat === 'en_attente' ? 'À terminer' : 'À renouveler'}</Badge> : jours !== null && jours <= 7 ? <Badge tone="warning">Expire bientôt</Badge> : null}
                {c.etat !== 'active' || (jours !== null && jours <= 7) ? (
                  <Button size="sm" disabled={busy} data-ecriture="" onClick={() => renouveler(c)}>
                    {c.etat === 'en_attente' ? 'Reprendre' : 'Renouveler'}
                  </Button>
                ) : null}
                <RowMenu label={`Actions pour ${c.banque}`} items={menu} />
              </>
            }
          >
            {c.derniere_erreur ? <div className="cp-erreur"><Alert tone="warning" title="Dernière synchronisation incomplète">{c.derniere_erreur}</Alert></div> : null}
            {liste.length ? lignes(liste) : <p className="muted cp-vide">{c.etat === 'en_attente' ? 'Les comptes paraîtront ici après l’identification à la banque.' : 'La banque n’a donné aucun compte.'}</p>}
          </Panel>
        );
      })}

      {data && (data.qonto.configure || qonto.length) ? (
        <Panel
          title="Qonto"
          icon="bank"
          flush
          subtitle={data.qonto.configure ? (data.qonto.source === 'env' ? 'Identifiants fournis par la configuration du serveur' : `Organisation ${data.qonto.login ?? 'connectée'}`) : 'Source retirée, opérations gardées'}
          actions={
            data.qonto.configure ? (
              <RowMenu
                label="Actions pour Qonto"
                items={[
                  { label: 'Relire la liste des comptes', icon: 'refresh', onClick: () => agir(() => api('/api/qonto/comptes', { method: 'POST' }), 'Comptes Qonto relus') },
                  ...(data.qonto.source === 'env' ? [] : [{ label: 'Retirer Qonto…', icon: 'trash' as const, onClick: () => setFenetre({ kind: 'retirer', titre: 'Qonto', url: '/api/qonto/identifiants', nb: qonto.reduce((s, x) => s + x.operations, 0) }) }]),
                ]}
              />
            ) : null
          }
        >
          {qonto.length ? lignes(qonto) : <p className="muted cp-vide">Aucun compte Qonto.</p>}
        </Panel>
      ) : null}

      {orphelins.length ? (
        <Panel title="Banques retirées" icon="bank" flush subtitle="Leurs opérations sont gardées ; elles ne se synchronisent plus.">
          {lignes(orphelins)}
        </Panel>
      ) : null}

      {data && (csv.length || data.imports.some((l) => l.source === 'csv')) ? (
        <Panel title="Fichiers CSV" icon="sheet" flush subtitle="Relevés exportés depuis le site de la banque">
          {csv.length ? lignes(csv) : null}
          {lecture ? null : (
            <div className="cp-drop">
              <Dropzone onFiles={importer} />
            </div>
          )}
        </Panel>
      ) : null}

      {data?.imports.length ? (
        <Panel title="Derniers arrivages" icon="history" flush subtitle="Chaque synchronisation ou fichier qui a apporté des opérations">
          <div className="bd-table-wrap">
            <table className="bd-table">
              <thead>
                <tr>
                  <th>Arrivé</th>
                  <th>Source</th>
                  <th>Période</th>
                  <th className="bd-num">Opérations</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {data.imports.map((l) => (
                  <tr key={l.id}>
                    <td>{ilYA(l.importe_le)}</td>
                    <td>{l.nom}</td>
                    <td className="muted">{l.periode_min ? `${formatDate(l.periode_min)} – ${formatDate(l.periode_max)}` : ''}</td>
                    <td className="bd-num">
                      <a href={`#/transactions?lot=${l.id}`}>{l.nb_nouvelles.toLocaleString('fr-FR')}</a>
                    </td>
                    <td className="bd-num">
                      <RowMenu
                        label={`Actions pour ${l.nom}`}
                        items={[{ label: 'Annuler cet arrivage', icon: 'undo', hint: 'Supprime les opérations qu’il a apportées', onClick: () => agir(() => api(`/api/imports/${l.id}`, { method: 'DELETE' }), 'Arrivage annulé : ses opérations sont supprimées') }]}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      ) : null}

      {fenetre?.kind === 'catalogue' && data ? (
        <Catalogue
          data={data}
          onClose={() => setFenetre(null)}
          onBanque={() => setFenetre(data.eb.configure ? { kind: 'banque' } : { kind: 'application' })}
          onQonto={() => setFenetre({ kind: 'qonto' })}
          onFichiers={(f) => (setFenetre(null), importer(f))}
        />
      ) : null}
      {fenetre?.kind === 'application' && data ? <ApplicationDialog redirectUrl={data.eb.redirectUrl} onClose={() => setFenetre(null)} onDone={() => (recharger(), setFenetre({ kind: 'banque' }))} /> : null}
      {fenetre?.kind === 'banque' && data ? <BanqueDialog eb={data.eb} onClose={() => setFenetre(null)} onApplication={() => setFenetre({ kind: 'application' })} onOubli={() => agir(() => api('/api/enablebanking/application', { method: 'DELETE' }), 'Application Enable Banking retirée')} /> : null}
      {fenetre?.kind === 'qonto' ? (
        <QontoDialog
          onClose={() => setFenetre(null)}
          onDone={async () => {
            const frais = await api<ComptesData>('/api/comptes');
            recharger();
            const ids = frais.comptes.filter((x) => x.source === 'qonto' && !x.suivi).map((x) => x.id);
            setFenetre(ids.length ? { kind: 'choisir', titre: 'Qonto', ids } : null);
          }}
        />
      ) : null}
      {fenetre?.kind === 'choisir' ? <ChoisirDialog titre={fenetre.titre} comptes={comptes.filter((c) => fenetre.ids.includes(c.id))} busy={busy || synchro.busy} onClose={() => setFenetre(null)} onSuivre={suivre} /> : null}
      {fenetre?.kind === 'compte' ? <CompteDialog compte={fenetre.compte} connecte={fenetre.compte.connexion_id !== null || (fenetre.compte.source === 'qonto' && !!data?.qonto.configure)} busy={busy} agir={agir} onClose={() => setFenetre(null)} /> : null}
      {fenetre?.kind === 'retirer' ? <RetirerDialog {...fenetre} busy={busy} agir={agir} onClose={() => setFenetre(null)} /> : null}
    </main>
  );
}

function ListeComptes({ comptes, lecture, busy, onOuvrir, onSuivre }: { comptes: Compte[]; lecture: boolean; busy: boolean; onOuvrir: (c: Compte) => void; onSuivre: (c: Compte) => void }) {
  return (
    <ul className="cp-liste">
      {comptes.map((c) => (
        <li key={c.id} className={c.suivi ? 'cp-compte' : 'cp-compte is-off'}>
          <span className="cp-ico" aria-hidden="true">
            <Icon name={c.carte ? 'card' : 'landmark'} />
          </span>
          <button type="button" className="cp-nom" onClick={() => onOuvrir(c)} title={lecture ? undefined : 'Renommer, corriger le solde, ne plus suivre'}>
            <b>{c.nom}</b>
            <span className="caption">
              {c.carte ? 'Carte à débit différé' : 'Compte'} {fin(c.numero)}
              {c.suivi ? ` · ${c.operations ? `${nOps(c.operations)}, la dernière le ${formatDate(c.derniere_operation)}` : 'aucune opération'}` : ' · non suivi'}
            </span>
          </button>
          {c.suivi ? (
            c.solde !== null && !c.carte ? (
              <span className="cp-solde">
                <Amount cents={c.solde} variant="balance" />
                {c.solde_date ? <span className="caption">au {formatDate(c.solde_date)}</span> : null}
              </span>
            ) : null
          ) : lecture ? null : (
            <Button size="sm" disabled={busy} onClick={() => onSuivre(c)}>
              Suivre
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
}

function Catalogue({ data, onClose, onBanque, onQonto, onFichiers }: { data: ComptesData; onClose: () => void; onBanque: () => void; onQonto: () => void; onFichiers: (f: File[]) => void }) {
  return (
    <Modal title="Ajouter une source" subtitle="D’où viennent vos opérations ?" onClose={onClose}>
      <div className="stack">
        <button type="button" className="cp-source" onClick={onBanque}>
          <Icon name="bank" />
          <span>
            <b>Ma banque</b>
            <span className="caption">Connexion sécurisée par Enable Banking (DSP2) : comptes courants et cartes de la plupart des banques européennes. Les livrets ne sont en général pas transmis.</span>
          </span>
          <Icon name="arrowRight" />
        </button>
        {data.qonto.configure ? null : (
          <button type="button" className="cp-source" onClick={onQonto}>
            <Icon name="plug" />
            <span>
              <b>Qonto</b>
              <span className="caption">Compte professionnel, avec l’identifiant et la clé secrète de l’API.</span>
            </span>
            <Icon name="arrowRight" />
          </button>
        )}
        <div className="cp-source cp-source-drop">
          <Icon name="sheet" />
          <span>
            <b>Fichier CSV</b>
            <span className="caption">Relevé exporté depuis le site de la banque (format Boursorama pour l’instant). Utile pour les livrets et l’historique ancien.</span>
          </span>
        </div>
        <Dropzone onFiles={onFichiers} />
      </div>
    </Modal>
  );
}

/** Application Enable Banking de cette installation : identifiant et clé privée, vérifiés avant d'être enregistrés. */
function ApplicationDialog({ redirectUrl, onClose, onDone }: { redirectUrl: string; onClose: () => void; onDone: () => void }) {
  const [appId, setAppId] = useState('');
  const [cle, setCle] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);
  const [avis, setAvis] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const enregistrer = async () => {
    setBusy(true);
    setErreur(null);
    try {
      const r = await api<{ retourDeclare: boolean }>('/api/enablebanking/application', { method: 'PUT', body: { appId, privateKey: cle } });
      if (r.retourDeclare) onDone();
      else setAvis('Application enregistrée, mais l’adresse de retour ci-dessous n’y est pas déclarée : ajoutez-la dans le tableau de bord Enable Banking avant de connecter une banque.');
    } catch (e) {
      setErreur((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title="Application Enable Banking" subtitle="La connexion aux banques passe par une application Enable Banking propre à cette installation." onClose={onClose}>
      <div className="stack">
        <ol className="cp-etapes">
          <li>
            Créez une application sur{' '}
            <a href="https://enablebanking.com/cp/applications" target="_blank" rel="noreferrer">
              enablebanking.com
            </a>{' '}
            (environnement Production, vos comptes liés).
          </li>
          <li>
            Déclarez-y cette adresse de retour : <code className="raw cp-url">{redirectUrl}</code>
          </li>
          <li>Recopiez ici son identifiant et la clé privée téléchargée à sa création.</li>
        </ol>
        <Field label="Identifiant de l’application" value={appId} onChange={(e) => setAppId(e.target.value)} placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" autoComplete="off" />
        <div className="bd-field">
          <label className="bd-field-label" htmlFor="eb-cle">Clé privée (fichier .pem)</label>
          <textarea id="eb-cle" className="bd-input raw" rows={5} value={cle} onChange={(e) => setCle(e.target.value)} placeholder="-----BEGIN PRIVATE KEY-----" autoComplete="off" spellCheck={false} />
          <span className="bd-field-hint">Elle est chiffrée avant d’être enregistrée et n’est plus jamais affichée.</span>
        </div>
        {avis ? <Alert tone="warning" title="Adresse de retour à déclarer">{avis}</Alert> : null}
        {erreur ? <Alert tone="danger" title="Application refusée">{erreur}</Alert> : null}
        <div className="row row-end">
          <Button variant="quiet" onClick={onClose}>
            Annuler
          </Button>
          {avis ? (
            <Button variant="primary" onClick={onDone}>
              Continuer
            </Button>
          ) : (
            <Button variant="primary" disabled={busy || !appId.trim() || !cle.trim()} onClick={enregistrer}>
              Vérifier et enregistrer
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
}

interface Banque {
  name: string;
  country: string;
  psu_types?: string[];
}

/** Choix de la banque, puis départ vers son site pour s'identifier. */
function BanqueDialog({ eb, onClose, onApplication, onOubli }: { eb: ComptesData['eb']; onClose: () => void; onApplication: () => void; onOubli: () => void }) {
  const { data, error } = useApi<Banque[]>('/api/enablebanking/banques?pays=FR');
  const [q, setQ] = useState('');
  const [type, setType] = useState<'personal' | 'business'>('personal');
  const [erreur, setErreur] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const liste = useMemo(() => {
    const mots = fold(q).split(/\s+/).filter(Boolean);
    return (data ?? []).filter((b) => (!b.psu_types?.length || b.psu_types.includes(type)) && mots.every((m) => fold(b.name).includes(m)));
  }, [data, q, type]);
  const connecter = async (b: Banque) => {
    setBusy(b.name);
    setErreur(null);
    try {
      const r = await api<{ url: string }>('/api/enablebanking/connexions', { body: { banque: b.name, pays: b.country, psuType: type } });
      window.location.href = r.url;
    } catch (e) {
      setErreur((e as Error).message);
      setBusy(null);
    }
  };
  return (
    <Modal title="Connecter ma banque" subtitle="Vous vous identifiez sur le site de votre banque ; Budgeto ne voit jamais vos codes." onClose={onClose}>
      <div className="stack">
        <div className="row">
          <input type="search" className="bd-input cp-recherche" placeholder="Nom de la banque" aria-label="Chercher une banque" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
          <Segmented
            label="Type de compte"
            options={[
              { value: 'personal', label: 'Particulier' },
              { value: 'business', label: 'Professionnel' },
            ]}
            value={type}
            onChange={setType}
          />
        </div>
        {error || erreur ? <Alert tone="danger" title="Connexion impossible">{error || erreur}</Alert> : null}
        {data ? (
          <ul className="cp-banques">
            {liste.slice(0, 60).map((b) => (
              <li key={b.name}>
                <button type="button" disabled={busy !== null} onClick={() => connecter(b)}>
                  <Icon name="bank" />
                  <span>{b.name}</span>
                  <span className="caption">{busy === b.name ? 'Ouverture…' : ''}</span>
                </button>
              </li>
            ))}
            {!liste.length ? <li className="muted cp-vide">Aucune banque à ce nom.</li> : null}
          </ul>
        ) : error ? null : (
          <p className="caption">Chargement des banques…</p>
        )}
        {eb.source === 'base' ? (
          <p className="caption">
            Application Enable Banking {eb.appId ? <span className="raw">{eb.appId}</span> : null} ·{' '}
            <button type="button" className="link-btn" onClick={onApplication}>
              la remplacer
            </button>{' '}
            ·{' '}
            <button type="button" className="link-btn" onClick={onOubli} title="Retire aussi les banques connectées ; les opérations sont gardées">
              la retirer
            </button>
          </p>
        ) : null}
      </div>
    </Modal>
  );
}

function QontoDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [login, setLogin] = useState('');
  const [secret, setSecret] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const enregistrer = async () => {
    setBusy(true);
    setErreur(null);
    try {
      await api('/api/qonto/identifiants', { method: 'PUT', body: { login, secret } });
      onDone();
    } catch (e) {
      setErreur((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Modal title="Connecter Qonto" subtitle="Dans Qonto : Paramètres, Intégrations, Clé API." onClose={onClose}>
      <form className="stack" onSubmit={(e) => (e.preventDefault(), enregistrer())}>
        <Field label="Identifiant" value={login} onChange={(e) => setLogin(e.target.value)} autoComplete="off" autoFocus />
        <Field label="Clé secrète" type="password" value={secret} onChange={(e) => setSecret(e.target.value)} autoComplete="off" hint="Elle est chiffrée avant d’être enregistrée." />
        {erreur ? <Alert tone="danger" title="Identifiants refusés">{erreur}</Alert> : null}
        <div className="row row-end">
          <Button variant="quiet" onClick={onClose}>
            Annuler
          </Button>
          <Button variant="primary" type="submit" disabled={busy || !login.trim() || !secret.trim()}>
            Vérifier et connecter
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** Après la connexion d'une source : quels comptes suivre. Les autres restent listés, non suivis. */
function ChoisirDialog({ titre, comptes, busy, onClose, onSuivre }: { titre: string; comptes: Compte[]; busy: boolean; onClose: () => void; onSuivre: (ids: number[]) => void }) {
  const [coches, setCoches] = useState<Set<number>>(() => new Set(comptes.map((c) => c.id)));
  const basculer = (id: number) => {
    const next = new Set(coches);
    if (!next.delete(id)) next.add(id);
    setCoches(next);
  };
  return (
    <Modal title={`${titre} : comptes à suivre`} subtitle="Seuls les comptes suivis apportent leurs opérations. Vous pourrez changer d’avis ici même." onClose={onClose}>
      <div className="stack">
        <div className="check-list cp-choix">
          {comptes.map((c) => (
            <label key={c.id}>
              <input type="checkbox" checked={coches.has(c.id)} onChange={() => basculer(c.id)} />
              <span>
                <b>{c.nom}</b>
                <span className="caption">
                  {' '}
                  {c.carte ? 'carte à débit différé' : 'compte'} {fin(c.numero)}
                </span>
              </span>
            </label>
          ))}
        </div>
        <div className="row row-end">
          <Button variant="quiet" onClick={onClose}>
            Plus tard
          </Button>
          <Button variant="primary" disabled={busy || !coches.size} onClick={() => onSuivre([...coches])}>
            {busy ? 'Synchronisation…' : `Suivre ${coches.size > 1 ? `ces ${coches.size} comptes` : 'ce compte'} et synchroniser`}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

type Agir = (f: () => Promise<unknown>, ok?: string) => Promise<void>;

function CompteDialog({ compte, connecte, busy, agir, onClose }: { compte: Compte; connecte: boolean; busy: boolean; agir: Agir; onClose: () => void }) {
  const lecture = useLectureSeule();
  const [nom, setNom] = useState(compte.nom);
  const [solde, setSolde] = useState(compte.solde !== null ? (compte.solde / 100).toFixed(2).replace('.', ',') : '');
  const [date, setDate] = useState(compte.solde_date ?? todayIso());
  const [retrait, setRetrait] = useState(false);
  const cents = solde.trim() ? parseCents(solde) : null;
  const soldeInvalide = solde.trim() !== '' && cents === null;
  const soldeChange = cents !== compte.solde || (cents !== null && date !== compte.solde_date);
  const enregistrer = () =>
    agir(() => api(`/api/comptes/${compte.id}`, { method: 'PATCH', body: { nom, ...(soldeChange && !compte.carte ? { solde: cents, solde_date: date } : {}) } }), 'Compte enregistré');

  if (retrait)
    return (
      <Modal title={connecte ? `Ne plus suivre « ${compte.nom} »` : `Supprimer « ${compte.nom} »`} onClose={onClose}>
        <div className="stack">
          <p>
            {compte.operations ? `Ses ${nOps(compte.operations)} ${compte.operations > 1 ? 'sont supprimées' : 'est supprimée'} de Budgeto.` : 'Il n’a aucune opération.'}{' '}
            {connecte ? 'Le compte reste listé : vous pourrez le suivre de nouveau, ses opérations reviendront à la synchronisation.' : 'Pour le retrouver, il faudra importer de nouveau ses fichiers.'}
          </p>
          <div className="row row-end">
            <Button variant="quiet" onClick={() => setRetrait(false)}>
              Annuler
            </Button>
            <Button
              variant="danger"
              disabled={busy}
              onClick={() =>
                connecte
                  ? agir(() => api('/api/comptes/suivi', { body: { nePlusSuivre: [compte.id] } }), `« ${compte.nom} » n’est plus suivi`)
                  : agir(() => api(`/api/comptes/${compte.id}`, { method: 'DELETE' }), `« ${compte.nom} » supprimé`)
              }
            >
              {connecte ? 'Ne plus suivre' : 'Supprimer le compte'}
            </Button>
          </div>
        </div>
      </Modal>
    );

  return (
    <Modal title={compte.carte ? 'Carte' : 'Compte'} subtitle={`${compte.institution ?? ''} ${fin(compte.numero)}`.trim()} onClose={onClose}>
      <fieldset className="stack cat-form" disabled={lecture}>
        <Field label="Nom" value={nom} maxLength={60} onChange={(e) => setNom(e.target.value)} />
        {compte.carte || !compte.suivi ? null : (
          <div className="form-grid">
            <Field label="Solde" amount value={solde} onChange={(e) => setSolde(e.target.value)} error={soldeInvalide ? 'Montant illisible' : undefined} hint={connecte ? 'Mis à jour par la banque à chaque synchronisation.' : 'À recopier depuis votre relevé.'} />
            <Field label="À la date du" type="date" value={date} max={todayIso()} onChange={(e) => setDate(e.target.value)} />
          </div>
        )}
      </fieldset>
      <div className="row row-end dialog-foot" data-ecriture="">
        {compte.suivi || !connecte ? (
          <Button variant="quiet" className="danger-text dialog-foot-start" icon={connecte ? 'eyeOff' : 'trash'} onClick={() => setRetrait(true)}>
            {connecte ? 'Ne plus suivre…' : 'Supprimer…'}
          </Button>
        ) : null}
        <Button variant="quiet" onClick={onClose}>
          Annuler
        </Button>
        <Button variant="primary" disabled={busy || !nom.trim() || soldeInvalide} onClick={enregistrer}>
          Enregistrer
        </Button>
      </div>
    </Modal>
  );
}

/** Retrait d'une source connectée : garder ses opérations (les comptes restent, sans synchronisation) ou tout supprimer. */
function RetirerDialog({ titre, url, nb, busy, agir, onClose }: { titre: string; url: string; nb: number; busy: boolean; agir: Agir; onClose: () => void }) {
  const [tout, setTout] = useState(false);
  return (
    <Modal title={`Retirer ${titre}`} onClose={onClose}>
      <div className="stack">
        <p>Budgeto n’aura plus accès à {titre} : ses comptes ne se synchroniseront plus.</p>
        {nb ? (
          <div className="check-list">
            <label>
              <input type="radio" name="retrait" checked={!tout} onChange={() => setTout(false)} />
              Garder ses {nOps(nb)}
            </label>
            <label>
              <input type="radio" name="retrait" checked={tout} onChange={() => setTout(true)} />
              Supprimer aussi ses comptes et ses {nOps(nb)}
            </label>
          </div>
        ) : null}
        <div className="row row-end">
          <Button variant="quiet" onClick={onClose}>
            Annuler
          </Button>
          <Button variant="danger" disabled={busy} onClick={() => agir(() => api(`${url}${tout || !nb ? '?supprimer_comptes=1' : ''}`, { method: 'DELETE' }), `${titre} retiré`)}>
            Retirer
          </Button>
        </div>
      </div>
    </Modal>
  );
}
