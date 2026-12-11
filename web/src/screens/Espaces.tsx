import { useEffect, useRef, useState } from 'react';
import { api, type Moi } from '../api';
import { Alert, Button, Field, Floating, Icon, Logo, MenuKeys, Panel, Segmented } from '../ds';
import { Modal } from '../Modal';

/**
 * Espaces : chacun a ses comptes et toute leur organisation. Une seule connexion par personne ; celle qui est membre de
 * plusieurs espaces (le sien, celui d'un proche qui l'a invitée) passe de l'un à l'autre depuis le menu.
 */

export interface EspaceResume {
  id: number;
  nom: string;
  gestion: number;
  membres: number;
  courant: boolean;
}

/** Entrer dans un autre espace : toute l'application est rechargée sur ses données, depuis l'accueil. */
export async function ouvrirEspace(id: number) {
  await api(`/api/espaces/${id}/ouvrir`, { method: 'POST' });
  recharger();
}

function recharger() {
  window.location.hash = '#/accueil';
  window.location.reload();
}

/** Sélecteur d'espace en haut du menu : l'espace ouvert, les autres, et « Nouvel espace ». */
export function EspaceMenu({ moi }: { moi: Moi }) {
  const ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [espaces, setEspaces] = useState<EspaceResume[] | null>(null);
  const [creer, setCreer] = useState(false);
  useEffect(() => {
    api<{ espaces: EspaceResume[] }>('/api/espaces')
      .then((r) => setEspaces(r.espaces))
      .catch(() => setEspaces([]));
  }, [moi.espace?.id]);
  const nom = moi.espace?.nom ?? 'Espace';

  return (
    <div className="espace-menu" ref={ref}>
      <button type="button" className="espace-courant" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} title="Changer d’espace">
        <span className="espace-initiale" aria-hidden>{nom.trim().charAt(0).toUpperCase() || 'E'}</span>
        <span className="espace-nom">
          <span className="caption">Espace</span>
          <b>{nom}</b>
        </span>
        <Icon name="expand" />
      </button>
      <Floating anchor={ref} open={open} onClose={() => setOpen(false)} matchWidth className="add-menu-list espace-liste" role="menu" aria-label="Espaces" focusFirst>
        <MenuKeys>
          {(espaces ?? []).map((e) => (
            <button
              key={e.id}
              type="button"
              role="menuitem"
              aria-current={e.courant || undefined}
              onClick={() => {
                setOpen(false);
                if (!e.courant) ouvrirEspace(e.id);
              }}
            >
              {e.courant ? <Icon name="check" /> : <span />}
              <span>
                <b>{e.nom}</b>
                <span className="caption">
                  {e.gestion ? 'Vous le gérez' : 'Invité'}
                  {e.membres > 1 ? ` · ${e.membres} membres` : ''}
                </span>
              </span>
            </button>
          ))}
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              setCreer(true);
            }}
          >
            <Icon name="plus" />
            <span>
              <b>Nouvel espace</b>
              <span className="caption">Des comptes et un budget séparés de cet espace</span>
            </span>
          </button>
        </MenuKeys>
      </Floating>
      {creer ? (
        <Modal title="Nouvel espace" subtitle="Ses comptes, ses catégories et son budget sont indépendants des autres espaces." onClose={() => setCreer(false)}>
          <NouvelEspaceForm personne={moi.personne} onCancel={() => setCreer(false)} />
        </Modal>
      ) : null}
    </div>
  );
}

export type JeuCategories = 'personnel' | 'pro';

/** Jeu de catégories installé à la création d'un espace. Tout reste ensuite modifiable dans Catégories. */
export function ChoixCategories({ value, onChange }: { value: JeuCategories; onChange: (v: JeuCategories) => void }) {
  return (
    <div className="bd-field">
      <span className="bd-field-label">Catégories de départ</span>
      <Segmented
        label="Catégories de départ"
        options={[
          { value: 'personnel', label: 'Personnel ou foyer' },
          { value: 'pro', label: 'Professionnel' },
        ]}
        value={value}
        onChange={onChange}
      />
      <span className="bd-field-hint">
        {value === 'pro'
          ? 'Chiffre d’affaires, achats, sous-traitance, locaux, personnel, TVA et cotisations…'
          : 'Logement, alimentation, transports, santé, loisirs, revenus…'}{' '}
        Modifiables ensuite.
      </span>
    </div>
  );
}

/** Nom de l'espace et de la personne qui le crée ; à la création, on y entre. */
function NouvelEspaceForm({ personne, onCancel }: { personne?: string | null; onCancel?: () => void }) {
  const [nom, setNom] = useState('');
  const [qui, setQui] = useState(personne ?? '');
  const [jeu, setJeu] = useState<JeuCategories>('personnel');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const creer = async () => {
    setBusy(true);
    setError(null);
    try {
      await api('/api/espaces', { body: { nom: nom.trim(), personne: qui.trim() || undefined, categories: jeu } });
      recharger();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <form className="stack" onSubmit={(e) => (e.preventDefault(), creer())}>
      <Field label="Nom de l’espace" hint="Par exemple « Mes comptes » ou « Maison »." value={nom} onChange={(e) => setNom(e.target.value)} maxLength={60} autoFocus />
      <Field label="Votre prénom" hint="Vous serez la première personne de cet espace." value={qui} onChange={(e) => setQui(e.target.value)} maxLength={60} />
      <ChoixCategories value={jeu} onChange={setJeu} />
      {error ? <Alert tone="danger" title="Espace non créé">{error}</Alert> : null}
      <div className="row" style={{ justifyContent: 'flex-end' }}>
        {onCancel ? <Button variant="quiet" onClick={onCancel}>Annuler</Button> : null}
        <Button variant="primary" type="submit" disabled={busy || !nom.trim()}>Créer l’espace</Button>
      </div>
    </form>
  );
}

/** Connexion sans aucun espace (retiré du dernier espace dont on était membre) : en créer un. */
export function SansEspace({ onLogout }: { onLogout: () => void }) {
  return (
    <div className="login">
      <div className="login-card stack-lg">
        <div className="row" style={{ justifyContent: 'center' }}>
          <Logo height={40} />
        </div>
        <Panel title="Créer votre espace" subtitle="Votre connexion n’est rattachée à aucun espace pour l’instant.">
          <div className="stack">
            <p className="muted" style={{ margin: 0 }}>
              Un espace regroupe vos comptes, vos catégories et votre budget. Si quelqu’un vous a invité, ouvrez plutôt le lien d’invitation reçu.
            </p>
            <NouvelEspaceForm />
            <Button variant="quiet" onClick={onLogout}>Se déconnecter</Button>
          </div>
        </Panel>
      </div>
    </div>
  );
}

/** Connecté avec un lien d'invitation : rejoindre l'espace avec sa connexion existante, sans en créer une seconde. */
export function RejoindreEspace({ invitation, onDone }: { invitation: string; onDone: () => void }) {
  const [info, setInfo] = useState<{ personne: string; espace?: string; consultation?: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api<{ personne: string; espace?: string; consultation?: boolean }>(`/api/auth/invitation/${encodeURIComponent(invitation)}`)
      .then(setInfo)
      .catch((e) => setError((e as Error).message));
  }, [invitation]);
  const rejoindre = async () => {
    setBusy(true);
    setError(null);
    try {
      await api(`/api/auth/invitation/${encodeURIComponent(invitation)}/accepter`, { method: 'POST' });
      recharger();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <div className="login">
      <div className="login-card stack-lg">
        <div className="row" style={{ justifyContent: 'center' }}>
          <Logo height={40} />
        </div>
        <Panel title={info?.espace ? `Rejoindre « ${info.espace} »` : 'Invitation'}>
          <div className="stack">
            {info ? (
              <p className="muted" style={{ margin: 0 }}>
                Vous êtes invité en tant que « {info.personne} »{info.consultation ? ', en consultation : vous verrez ce qui est partagé avec vous, sans pouvoir le modifier' : ''}. L’espace s’ajoutera à ceux que vous voyez déjà, avec la même connexion : vous passerez de l’un à l’autre depuis le menu.
              </p>
            ) : null}
            {error ? <Alert tone="danger" title="Invitation inutilisable">{error}</Alert> : null}
            <Button variant="primary" onClick={rejoindre} disabled={busy || !info}>Rejoindre l’espace</Button>
            <Button variant="quiet" onClick={onDone}>Plus tard</Button>
          </div>
        </Panel>
      </div>
    </div>
  );
}
