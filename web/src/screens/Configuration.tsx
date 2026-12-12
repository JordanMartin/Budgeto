/** Configuration : l'espace ouvert (nom, membres et invitations, export, suppression), sa propre connexion, et l'instance pour son administrateur. */
import { useState } from 'react';
import { startRegistration } from '@simplewebauthn/browser';
import { api, type Moi, type Role } from '../api';
import type { ScreenProps } from '../App';
import { Alert, Badge, Button, Field, Panel, Segmented } from '../ds';
import { formatDate, todayIso } from '../format';
import { useApi } from '../hooks';
import { useLectureSeule } from '../lecture';
import { Modal } from '../Modal';
import { PageHead } from '../parts';
import { RecoveryCodes } from './RecoveryCodes';

type Onglet = 'espace' | 'connexion' | 'instance';
const ROLES: { value: Role; label: string }[] = [
  { value: 'edition', label: 'Édition' },
  { value: 'consultation', label: 'Consultation' },
];
const recharger = () => {
  window.location.hash = '#/accueil';
  window.location.reload();
};

export function Configuration({ moi, refreshMoi, params }: ScreenProps) {
  const [onglet, setOnglet] = useState<Onglet>(() => (['connexion', 'instance'].includes(params.get('voir') ?? '') ? (params.get('voir') as Onglet) : 'espace'));
  if (!moi) return <main className="main main-narrow" />;
  return (
    <main className="main main-narrow">
      <PageHead title="Configuration" />
      <Segmented
        label="Rubrique"
        options={[
          { value: 'espace' as Onglet, label: 'Cet espace' },
          { value: 'connexion' as Onglet, label: 'Ma connexion' },
          ...(moi.admin ? [{ value: 'instance' as Onglet, label: 'Instance' }] : []),
        ]}
        value={onglet}
        onChange={setOnglet}
      />
      {onglet === 'espace' ? <Espace moi={moi} refreshMoi={refreshMoi} /> : onglet === 'connexion' ? <Connexion moi={moi} refreshMoi={refreshMoi} /> : <Instance />}
    </main>
  );
}

// ---------------------------------------------------------------- Cet espace

interface Membres {
  membres: { id: number; nom: string | null; role: Role; created_at: string; moi: boolean }[];
  invitations: { id: number; role: Role; note: string | null; expires_at: string }[];
}

function Espace({ moi, refreshMoi }: { moi: Moi; refreshMoi: () => void }) {
  const lecture = useLectureSeule();
  const { data, reload } = useApi<Membres>('/api/membres');
  const [nom, setNom] = useState(moi.espace?.nom ?? '');
  const [role, setRole] = useState<Role>('edition');
  const [note, setNote] = useState('');
  const [lien, setLien] = useState<string | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [suppression, setSuppression] = useState(false);
  const agir = async (f: () => Promise<unknown>) => {
    setErreur(null);
    try {
      await f();
      reload();
    } catch (e) {
      setErreur((e as Error).message);
    }
  };
  const inviter = () =>
    agir(async () => {
      const r = await api<{ lien: string }>('/api/membres/invitations', { body: { role, note } });
      setLien(r.lien);
      setNote('');
    });
  const seul = (data?.membres.length ?? 1) <= 1;

  return (
    <>
      {erreur ? <Alert tone="danger" title="Action impossible">{erreur}</Alert> : null}
      <Panel title="Espace" subtitle={moi.espace?.jeu === 'pro' ? 'Catégories de départ : professionnel' : 'Catégories de départ : personnel ou foyer'}>
        <form className="row cf-ligne" onSubmit={(e) => (e.preventDefault(), agir(async () => (await api('/api/espaces/courant', { method: 'PATCH', body: { nom } }), refreshMoi())))}>
          <Field label="Nom de l’espace" value={nom} maxLength={60} readOnly={lecture} onChange={(e) => setNom(e.target.value)} className="cf-champ" />
          <Button type="submit" data-ecriture="" disabled={!nom.trim() || nom.trim() === moi.espace?.nom}>
            Renommer
          </Button>
        </form>
      </Panel>

      <Panel title="Membres" subtitle="Édition : tout faire dans l’espace. Consultation : tout voir, sans rien modifier." flush>
        <ul className="cf-liste">
          {data?.membres.map((m) => (
            <li key={m.id}>
              <span className="cf-avatar" aria-hidden="true">{(m.nom ?? '?').trim().charAt(0).toUpperCase()}</span>
              <span className="cf-nom">
                <b>{m.nom ?? 'Sans nom'}</b>
                {m.moi ? <span className="caption"> vous</span> : null}
                <span className="caption cf-sous">depuis le {formatDate(m.created_at)}</span>
              </span>
              {lecture ? (
                <Badge>{m.role === 'edition' ? 'Édition' : 'Consultation'}</Badge>
              ) : (
                <>
                  <Segmented label={`Rôle de ${m.nom ?? 'ce membre'}`} options={ROLES} value={m.role} onChange={(r) => r !== m.role && agir(async () => (await api(`/api/membres/${m.id}`, { method: 'PATCH', body: { role: r } }), m.moi && recharger()))} />
                  {m.moi ? null : (
                    <Button size="sm" variant="quiet" icon="x" aria-label={`Retirer ${m.nom ?? 'ce membre'} de l’espace`} title="Retirer de l’espace" onClick={() => agir(() => api(`/api/membres/${m.id}`, { method: 'DELETE' }))} />
                  )}
                </>
              )}
            </li>
          ))}
          {data?.invitations.map((i) => (
            <li key={`i${i.id}`} className="cf-invitation">
              <span className="cf-avatar cf-avatar-vide" aria-hidden="true">?</span>
              <span className="cf-nom">
                <b>Invitation en attente</b>
                {i.note ? <span className="caption"> {i.note}</span> : null}
                <span className="caption cf-sous">
                  {i.role === 'edition' ? 'édition' : 'consultation'} · lien valable jusqu’au {formatDate(i.expires_at)}
                </span>
              </span>
              <Button size="sm" variant="quiet" onClick={() => agir(() => api(`/api/membres/invitations/${i.id}`, { method: 'DELETE' }))}>
                Annuler
              </Button>
            </li>
          ))}
        </ul>
        {lecture ? null : (
          <form className="cf-inviter" onSubmit={(e) => (e.preventDefault(), inviter())}>
            <span className="label">Inviter quelqu’un</span>
            <div className="row">
              <Segmented label="Rôle de la personne invitée" options={ROLES} value={role} onChange={setRole} />
              <input className="bd-input cf-note" placeholder="Pour qui ? (facultatif)" aria-label="Note de l’invitation" value={note} maxLength={80} onChange={(e) => setNote(e.target.value)} />
              <Button type="submit" icon="link">
                Créer le lien
              </Button>
            </div>
            {lien ? <LienACopier lien={lien} texte="Envoyez ce lien à la personne invitée. Il sert une seule fois, pendant 48 heures, et n’est montré qu’ici." /> : null}
          </form>
        )}
      </Panel>

      <Panel title="Données de l’espace">
        <div className="stack">
          {lecture ? null : (
            <div className="row cf-ligne">
              <span className="cf-texte">
                <b>Exporter</b>
                <span className="caption">Comptes, opérations, catégories et règles dans un fichier JSON, sans les accès aux banques.</span>
              </span>
              <a className="bd-btn bd-btn-secondary" style={{ textDecoration: 'none' }} href="/api/espaces/courant/export" download>
                Télécharger
              </a>
            </div>
          )}
          {seul ? null : (
            <div className="row cf-ligne">
              <span className="cf-texte">
                <b>Quitter l’espace</b>
                <span className="caption">Ses données restent aux autres membres.</span>
              </span>
              <Button onClick={() => agir(async () => (await api('/api/espaces/courant/moi', { method: 'DELETE' }), recharger()))}>Quitter</Button>
            </div>
          )}
          {lecture ? null : (
            <div className="row cf-ligne">
              <span className="cf-texte">
                <b>Supprimer l’espace</b>
                <span className="caption">Comptes, opérations, catégories et règles sont effacés pour tous ses membres.</span>
              </span>
              <Button variant="danger" onClick={() => setSuppression(true)}>
                Supprimer…
              </Button>
            </div>
          )}
        </div>
      </Panel>
      {suppression && moi.espace ? <SupprimerEspace nom={moi.espace.nom} url="/api/espaces/courant" onClose={() => setSuppression(false)} onDone={recharger} /> : null}
    </>
  );
}

function LienACopier({ lien, texte }: { lien: string; texte: string }) {
  const [copie, setCopie] = useState(false);
  return (
    <Alert tone="success" title="Lien créé" action={<Button size="sm" icon="copy" onClick={() => navigator.clipboard?.writeText(lien).then(() => setCopie(true))}>{copie ? 'Copié' : 'Copier'}</Button>}>
      <span className="raw cf-lien">{lien}</span>
      <br />
      {texte}
    </Alert>
  );
}

/** Suppression d'un espace : son nom est redemandé. */
function SupprimerEspace({ nom, url, onClose, onDone }: { nom: string; url: string; onClose: () => void; onDone: () => void }) {
  const [saisie, setSaisie] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const supprimer = async () => {
    setBusy(true);
    try {
      await api(url, { method: 'DELETE', body: { confirmation: saisie } });
      onDone();
    } catch (e) {
      setErreur((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Modal title={`Supprimer « ${nom} »`} onClose={onClose}>
      <form className="stack" onSubmit={(e) => (e.preventDefault(), supprimer())}>
        <p>Toutes les données de l’espace sont effacées, pour tous ses membres. C’est définitif.</p>
        <Field label={`Pour confirmer, saisissez le nom de l’espace : ${nom}`} value={saisie} onChange={(e) => setSaisie(e.target.value)} autoFocus autoComplete="off" />
        {erreur ? <Alert tone="danger" title="Suppression impossible">{erreur}</Alert> : null}
        <div className="row row-end">
          <Button variant="quiet" onClick={onClose}>
            Annuler
          </Button>
          <Button variant="danger" type="submit" disabled={busy || saisie.trim() !== nom}>
            Supprimer définitivement
          </Button>
        </div>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------- Ma connexion

function Connexion({ moi, refreshMoi }: { moi: Moi; refreshMoi: () => void }) {
  const { data, reload } = useApi<{ credentials: { id: string; nom: string; created_at: string }[]; recoveryCodesLeft: number }>('/api/auth/credentials');
  const [prenom, setPrenom] = useState(moi.nom ?? '');
  const [codes, setCodes] = useState<string[] | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const agir = async (f: () => Promise<unknown>) => {
    setErreur(null);
    try {
      await f();
      reload();
    } catch (e) {
      const err = e as Error;
      setErreur(err.name === 'NotAllowedError' ? 'Opération annulée ou passkey indisponible.' : err.message);
    }
  };
  const ajouter = () =>
    agir(async () => {
      const optionsJSON = await api('/api/auth/register/options', { method: 'POST' });
      const response = await startRegistration({ optionsJSON });
      await api('/api/auth/register/verify', { body: { response, nom: `Passkey du ${formatDate(todayIso())}` } });
    });
  return (
    <>
      {erreur ? <Alert tone="danger" title="Action impossible">{erreur}</Alert> : null}
      <Panel title="Vous">
        <form className="row cf-ligne" onSubmit={(e) => (e.preventDefault(), agir(async () => (await api('/api/moi', { method: 'PATCH', body: { nom: prenom } }), refreshMoi())))}>
          <Field label="Prénom" value={prenom} maxLength={60} onChange={(e) => setPrenom(e.target.value)} className="cf-champ" hint="Vu par les autres membres de vos espaces." />
          <Button type="submit" disabled={!prenom.trim() || prenom.trim() === moi.nom}>
            Enregistrer
          </Button>
        </form>
      </Panel>
      <Panel title="Passkeys" subtitle="Une par appareil : téléphone, ordinateur, clé de sécurité." flush actions={<Button size="sm" icon="plus" onClick={ajouter}>Ajouter une passkey</Button>}>
        <ul className="cf-liste">
          {data?.credentials.map((c) => (
            <li key={c.id}>
              <span className="cf-nom">
                <b>{c.nom}</b>
                <span className="caption cf-sous">créée le {formatDate(c.created_at)}</span>
              </span>
              {data.credentials.length > 1 ? (
                <Button size="sm" variant="quiet" onClick={() => agir(() => api(`/api/auth/credentials/${encodeURIComponent(c.id)}`, { method: 'DELETE' }))}>
                  Retirer
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      </Panel>
      <Panel title="Codes de récupération" subtitle="Pour vous connecter si vous perdez vos passkeys. Chaque code sert une fois.">
        <div className="stack">
          <div className="row cf-ligne">
            <span className="cf-texte">{data ? `${data.recoveryCodesLeft} code${data.recoveryCodesLeft > 1 ? 's' : ''} inutilisé${data.recoveryCodesLeft > 1 ? 's' : ''}` : ''}</span>
            <Button onClick={() => agir(async () => setCodes((await api<{ recoveryCodes: string[] }>('/api/auth/recovery-codes', { method: 'POST' })).recoveryCodes))} title="Les anciens codes ne fonctionneront plus">
              Générer de nouveaux codes
            </Button>
          </div>
          {codes ? (
            <Alert tone="warning" title="Notez ces codes maintenant : ils ne seront plus affichés">
              <RecoveryCodes codes={codes} />
            </Alert>
          ) : null}
        </div>
      </Panel>
    </>
  );
}

// ---------------------------------------------------------------- Instance (administrateur)

interface EspaceAdmin {
  id: number;
  nom: string;
  created_at: string;
  membres: number;
  editeurs: string | null;
  operations: number;
}
interface Inscription {
  id: number;
  note: string | null;
  expires_at: string;
  inscrit: string | null;
  etat: 'utilise' | 'expire' | 'actif';
}

function Instance() {
  const espaces = useApi<{ inscriptionLibre: boolean; espaces: EspaceAdmin[] }>('/api/admin/espaces');
  const inscriptions = useApi<Inscription[]>('/api/admin/inscriptions');
  const [note, setNote] = useState('');
  const [lien, setLien] = useState<string | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [suppression, setSuppression] = useState<EspaceAdmin | null>(null);
  const agir = async (f: () => Promise<unknown>) => {
    setErreur(null);
    try {
      await f();
      inscriptions.reload();
      espaces.reload();
    } catch (e) {
      setErreur((e as Error).message);
    }
  };
  return (
    <>
      {erreur || espaces.error ? <Alert tone="danger" title="Action impossible">{erreur || espaces.error}</Alert> : null}
      <Panel
        title="Inscriptions"
        subtitle={espaces.data?.inscriptionLibre ? 'Inscription libre : toute personne qui ouvre l’application peut créer son compte et son espace.' : 'Sur invitation : chaque lien permet à une personne de créer son compte et son propre espace.'}
        flush
      >
        <form className="cf-inviter" onSubmit={(e) => (e.preventDefault(), agir(async () => (setLien((await api<{ lien: string }>('/api/admin/inscriptions', { body: { note } })).lien), setNote(''))))}>
          <div className="row">
            <input className="bd-input cf-note" placeholder="Pour qui ? (facultatif)" aria-label="Note du lien d’inscription" value={note} maxLength={80} onChange={(e) => setNote(e.target.value)} />
            <Button type="submit" icon="link">
              Créer un lien d’inscription
            </Button>
          </div>
          {lien ? <LienACopier lien={lien} texte="Ce lien sert une seule fois et n’est montré qu’ici." /> : null}
        </form>
        <ul className="cf-liste">
          {inscriptions.data?.map((i) => (
            <li key={i.id}>
              <span className="cf-nom">
                <b>{i.inscrit ?? i.note ?? 'Lien d’inscription'}</b>
                <span className="caption cf-sous">
                  {i.etat === 'utilise' ? `utilisé${i.note && i.inscrit ? ` · ${i.note}` : ''}` : i.etat === 'expire' ? 'expiré' : `valable jusqu’au ${formatDate(i.expires_at)}`}
                </span>
              </span>
              {i.etat === 'actif' ? (
                <Button size="sm" variant="quiet" onClick={() => agir(() => api(`/api/admin/inscriptions/${i.id}`, { method: 'DELETE' }))}>
                  Annuler
                </Button>
              ) : (
                <Badge>{i.etat === 'utilise' ? 'Utilisé' : 'Expiré'}</Badge>
              )}
            </li>
          ))}
        </ul>
      </Panel>
      <Panel title="Espaces de l’instance" subtitle="Vous ne voyez que leur nom, leurs membres et leur volume, pas leurs données." flush>
        <ul className="cf-liste">
          {espaces.data?.espaces.map((e) => (
            <li key={e.id}>
              <span className="cf-nom">
                <b>{e.nom}</b>
                <span className="caption cf-sous">
                  {e.membres} membre{e.membres > 1 ? 's' : ''}
                  {e.editeurs ? ` (${e.editeurs})` : ''} · {e.operations.toLocaleString('fr-FR')} opération{e.operations > 1 ? 's' : ''} · créé le {formatDate(e.created_at)}
                </span>
              </span>
              <Button size="sm" variant="quiet" className="danger-text" onClick={() => setSuppression(e)}>
                Supprimer…
              </Button>
            </li>
          ))}
        </ul>
      </Panel>
      {suppression ? <SupprimerEspace nom={suppression.nom} url={`/api/admin/espaces/${suppression.id}`} onClose={() => setSuppression(null)} onDone={() => (setSuppression(null), espaces.reload())} /> : null}
    </>
  );
}
