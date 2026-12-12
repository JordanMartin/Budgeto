import { useEffect, useState } from 'react';
import { startAuthentication, startRegistration } from '@simplewebauthn/browser';
import { api } from '../api';
import { Alert, Button, Field, Logo, Panel } from '../ds';
import { RecoveryCodes } from './RecoveryCodes';
import { ChoixCategories, type JeuCategories } from './Espaces';

/**
 * Connexion par passkey. Au tout premier lancement : création du premier compte et de son espace.
 * Avec une invitation : la personne invitée crée sa propre passkey.
 */
export function Login({
  setup,
  setupCode,
  onDone,
  invitation,
  onCancel,
  inscription,
  inscriptionLibre,
}: {
  setup: boolean;
  setupCode?: boolean;
  onDone: () => void;
  invitation?: string;
  onCancel?: () => void;
  /** Création d'un compte et de son espace : jeton du lien de l'administrateur, ou « libre ». */
  inscription?: string;
  /** L'instance accepte l'inscription sans lien : lien « Créer un compte » sous la connexion. */
  inscriptionLibre?: boolean;
}) {
  const [inscrire, setInscrire] = useState<string | null>(inscription ?? null);
  const [prenom, setPrenom] = useState('');
  const [nomEspace, setNomEspace] = useState('');
  const [jeu, setJeu] = useState<JeuCategories>('personnel');
  const [lienInvalide, setLienInvalide] = useState<string | null>(null);
  useEffect(() => {
    if (!inscription || inscription === 'libre') return;
    api(`/api/auth/inscription/${encodeURIComponent(inscription)}`).catch((e) => setLienInvalide((e as Error).message));
  }, [inscription]);
  const [installCode, setInstallCode] = useState('');
  const [invite, setInvite] = useState<{ espace: string; role: 'edition' | 'consultation'; expires_at: string } | null>(null);
  const [inviteError, setInviteError] = useState<string | null>(null);
  useEffect(() => {
    if (!invitation) return;
    api<{ espace: string; role: 'edition' | 'consultation'; expires_at: string }>(`/api/auth/invitation/${encodeURIComponent(invitation)}`)
      .then(setInvite)
      .catch((e) => setInviteError((e as Error).message));
  }, [invitation]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [recovery, setRecovery] = useState(false);
  const [code, setCode] = useState('');

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      const err = e as Error;
      setError(err.name === 'NotAllowedError' ? 'Opération annulée ou passkey indisponible.' : err.message);
    } finally {
      setBusy(false);
    }
  };

  const register = () =>
    run(async () => {
      const code = setupCode && !invitation ? { setupCode: installCode.trim() } : {};
      const qui = { prenom: prenom.trim(), espace: nomEspace.trim() || undefined, categories: jeu };
      const compte = inscrire ? { inscription: inscrire, ...qui } : invitation ? { prenom: prenom.trim() } : qui;
      const optionsJSON = await api('/api/auth/register/options', { body: invitation ? { invitation, ...compte } : { ...code, ...compte } });
      const response = await startRegistration({ optionsJSON });
      const r = await api<{ recoveryCodes?: string[] }>('/api/auth/register/verify', { body: { response, nom: 'Première passkey', invitation, ...code, ...compte } });
      if (r.recoveryCodes) setCodes(r.recoveryCodes);
      else onDone();
    });

  const login = () =>
    run(async () => {
      const optionsJSON = await api('/api/auth/login/options', { method: 'POST' });
      const response = await startAuthentication({ optionsJSON });
      await api('/api/auth/login/verify', { body: { response } });
      onDone();
    });

  const useCode = () =>
    run(async () => {
      await api('/api/auth/recovery', { body: { code } });
      onDone();
    });

  return (
    <div className="login">
      <div className="login-card stack-lg">
        <div className="row" style={{ justifyContent: 'center' }}>
          <Logo height={40} />
        </div>
        {codes ? (
          <Panel title="Codes de récupération" subtitle="À conserver hors ligne. Chaque code ne sert qu’une fois.">
            <div className="stack">
              <RecoveryCodes codes={codes} />
              <Button variant="primary" onClick={onDone}>J’ai noté mes codes</Button>
            </div>
          </Panel>
        ) : inscrire ? (
          lienInvalide ? (
            <Panel title="Inscription">
              <div className="stack">
                <Alert tone="danger" title="Lien inutilisable">{lienInvalide} Demandez un nouveau lien à l’administrateur.</Alert>
                <Button onClick={() => (setInscrire(null), onCancel?.())}>Aller à la connexion</Button>
              </div>
            </Panel>
          ) : (
            <Panel title="Créer votre compte" subtitle="Votre espace : vos comptes, vos opérations et vos catégories, à vous seul tant que vous n’invitez personne.">
              <form className="stack" onSubmit={(e) => (e.preventDefault(), register())}>
                <Field label="Votre prénom" value={prenom} onChange={(e) => setPrenom(e.target.value)} maxLength={60} autoComplete="given-name" autoFocus />
                <Field label="Nom de votre espace" hint={`Facultatif. Par défaut : « Espace de ${prenom.trim() || '…'} ».`} value={nomEspace} onChange={(e) => setNomEspace(e.target.value)} maxLength={60} />
                <ChoixCategories value={jeu} onChange={setJeu} />
                <p className="muted" style={{ margin: 0 }}>La passkey protège l’accès à vos données. Des codes de récupération s’afficheront juste après.</p>
                {error ? <Alert tone="danger" title="Compte non créé">{error}</Alert> : null}
                <Button variant="primary" type="submit" disabled={busy || !prenom.trim()}>Créer ma passkey</Button>
                <Button variant="quiet" onClick={() => (setInscrire(null), onCancel?.())}>J’ai déjà un compte</Button>
              </form>
            </Panel>
          )
        ) : invitation ? (
          inviteError ? (
            <Panel title="Invitation">
              <div className="stack">
                <Alert tone="danger" title="Lien inutilisable">{inviteError} Demandez un nouveau lien à la personne qui vous a invité.</Alert>
                <Button onClick={onCancel}>Aller à la connexion</Button>
              </div>
            </Panel>
          ) : invite ? (
            <Panel title="Bienvenue" subtitle={`Vous êtes invité à rejoindre l’espace « ${invite.espace} », en ${invite.role === 'consultation' ? 'consultation' : 'édition'}.`}>
              <form className="stack" onSubmit={(e) => (e.preventDefault(), register())}>
                <Field label="Votre prénom" value={prenom} onChange={(e) => setPrenom(e.target.value)} maxLength={60} autoComplete="given-name" autoFocus />
                <p className="muted" style={{ margin: 0 }}>
                  Créez votre passkey : elle vous connecte avec votre propre accès.{' '}
                  {invite.role === 'consultation' ? 'Vous verrez tout l’espace, sans pouvoir le modifier.' : 'Vous pourrez tout faire dans l’espace.'} Des codes de récupération s’afficheront juste après.
                </p>
                {error ? <Alert tone="danger" title="Passkey non créée">{error}</Alert> : null}
                <Button variant="primary" type="submit" disabled={busy || !prenom.trim()}>Créer ma passkey</Button>
                <Button variant="quiet" onClick={onCancel}>J’ai déjà une connexion : me connecter puis rejoindre</Button>
              </form>
            </Panel>
          ) : null
        ) : setup ? (
          <Panel title="Bienvenue dans Budgeto" subtitle="Premier lancement : créez votre compte et votre espace.">
            <form className="stack" onSubmit={(e) => (e.preventDefault(), register())}>
              <Field label="Votre prénom" value={prenom} onChange={(e) => setPrenom(e.target.value)} maxLength={60} autoComplete="given-name" autoFocus />
              <Field label="Nom de votre espace" hint="Facultatif. Par défaut : « Mon espace »." value={nomEspace} onChange={(e) => setNomEspace(e.target.value)} maxLength={60} />
              <ChoixCategories value={jeu} onChange={setJeu} />
              <p className="muted" style={{ margin: 0 }}>
                La passkey protège l’accès à toutes vos données. Des codes de récupération seront affichés juste après.
              </p>
              {error ? <Alert tone="danger" title="Passkey non créée">{error}</Alert> : null}
              {setupCode ? (
                <Field
                  label="Code d’installation"
                  hint="Affiché dans les logs du serveur au démarrage, ou défini par la variable SETUP_TOKEN."
                  value={installCode}
                  onChange={(e) => setInstallCode(e.target.value)}
                  autoComplete="off"
                />
              ) : null}
              <Button variant="primary" type="submit" disabled={busy || !prenom.trim() || (!!setupCode && !installCode.trim())}>Créer ma passkey</Button>
            </form>
          </Panel>
        ) : (
          <Panel title="Connexion">
            <div className="stack">
              {error ? <Alert tone="danger" title="Connexion refusée">{error}</Alert> : null}
              {recovery ? (
                <form className="stack" onSubmit={(e) => (e.preventDefault(), useCode())}>
                  <Field label="Code de récupération" value={code} onChange={(e) => setCode(e.target.value)} placeholder="abcd-1234-ef56" autoComplete="one-time-code" />
                  <Button variant="primary" type="submit" disabled={busy || !code.trim()}>Se connecter avec ce code</Button>
                  <Button variant="quiet" onClick={() => setRecovery(false)}>Utiliser une passkey</Button>
                </form>
              ) : (
                <>
                  <Button variant="primary" onClick={login} disabled={busy}>Se connecter avec une passkey</Button>
                  <Button variant="quiet" onClick={() => setRecovery(true)}>Utiliser un code de récupération</Button>
                  {inscriptionLibre ? <Button variant="quiet" onClick={() => setInscrire('libre')}>Créer un compte</Button> : null}
                </>
              )}
            </div>
          </Panel>
        )}
      </div>
    </div>
  );
}
