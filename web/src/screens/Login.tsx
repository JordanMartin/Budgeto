import { useEffect, useState } from 'react';
import { startAuthentication, startRegistration } from '@simplewebauthn/browser';
import { api } from '../api';
import { Alert, Button, Field, Logo, Panel } from '../ds';
import { RecoveryCodes } from './RecoveryCodes';

/**
 * Connexion par passkey. Au tout premier lancement : création de la première passkey.
 * Avec une invitation : la personne invitée crée sa propre passkey.
 */
export function Login({ setup, setupCode, onDone, invitation, onCancel }: { setup: boolean; setupCode?: boolean; onDone: () => void; invitation?: string; onCancel?: () => void }) {
  const [installCode, setInstallCode] = useState('');
  const [invite, setInvite] = useState<{ personne: string; espace?: string; consultation?: boolean; expires_at: string } | null>(null);
  const [inviteError, setInviteError] = useState<string | null>(null);
  useEffect(() => {
    if (!invitation) return;
    api<{ personne: string; espace?: string; consultation?: boolean; expires_at: string }>(`/api/auth/invitation/${encodeURIComponent(invitation)}`)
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
      const optionsJSON = await api('/api/auth/register/options', { body: invitation ? { invitation } : code });
      const response = await startRegistration({ optionsJSON });
      const r = await api<{ recoveryCodes?: string[] }>('/api/auth/register/verify', { body: { response, nom: 'Première passkey', invitation, ...code } });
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
        ) : invitation ? (
          inviteError ? (
            <Panel title="Invitation">
              <div className="stack">
                <Alert tone="danger" title="Lien inutilisable">{inviteError} Demandez un nouveau lien à la personne qui gère le foyer.</Alert>
                <Button onClick={onCancel}>Aller à la connexion</Button>
              </div>
            </Panel>
          ) : invite ? (
            <Panel title={`Bienvenue, ${invite.personne}`} subtitle={`Vous êtes invité à rejoindre l’espace « ${invite.espace ?? 'Budgeto'} »${invite.consultation ? ', en consultation' : ''}.`}>
              <div className="stack">
                <p className="muted" style={{ margin: 0 }}>
                  Créez votre passkey : elle vous connecte avec votre propre accès.{' '}
                  {invite.consultation ? 'Vous verrez les comptes partagés avec vous et leur budget, sans pouvoir les modifier.' : `Vous verrez vos opérations en vue « ${invite.personne} », et celles partagées en vue « Foyer ».`} Des codes de récupération s’afficheront juste après.
                </p>
                {error ? <Alert tone="danger" title="Passkey non créée">{error}</Alert> : null}
                <Button variant="primary" onClick={register} disabled={busy}>Créer ma passkey</Button>
                <Button variant="quiet" onClick={onCancel}>J’ai déjà une connexion : me connecter puis rejoindre</Button>
              </div>
            </Panel>
          ) : null
        ) : setup ? (
          <Panel title="Créer votre passkey" subtitle="Premier lancement : aucune passkey n’est encore enregistrée.">
            <div className="stack">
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
              <Button variant="primary" onClick={register} disabled={busy || (!!setupCode && !installCode.trim())}>Créer une passkey</Button>
            </div>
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
                </>
              )}
            </div>
          </Panel>
        )}
      </div>
    </div>
  );
}
