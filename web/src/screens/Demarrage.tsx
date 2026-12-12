/**
 * Premier lancement d'un espace sans compte : une seule question, d'où viennent les opérations. La suite se passe
 * dans l'écran Comptes (connexion de la banque ou import), puis la liste « Démarrage rapide » de l'Accueil guide.
 */
import { useState } from 'react';
import { api, type Moi } from '../api';
import { Alert, Button, Icon, Logo, Panel } from '../ds';

export function Demarrage({ moi, refreshMoi, onLogout }: { moi: Moi; refreshMoi: () => void; onLogout: () => void }) {
  const [erreur, setErreur] = useState<string | null>(null);
  /** L'assistant ne se rouvre plus ; `vers` : écran ouvert ensuite. */
  const passer = async (vers: 'comptes' | 'accueil') => {
    try {
      await api('/api/demarrage/passer', { method: 'POST' });
      window.location.hash = `#/${vers}`;
      refreshMoi();
    } catch (e) {
      setErreur((e as Error).message);
    }
  };
  return (
    <div className="login">
      <div className="dem-carte stack-lg">
        <div className="row" style={{ justifyContent: 'center' }}>
          <Logo height={40} />
        </div>
        <Panel title={moi.nom ? `Bienvenue ${moi.nom}` : 'Bienvenue'} subtitle={`L’espace « ${moi.espace?.nom ?? ''} » est prêt, avec ses catégories de départ.`}>
          <div className="stack">
            <p className="dem-intro">Budgeto fait deux choses : il reçoit vos opérations bancaires et vous aide à les classer. Trois étapes pour commencer.</p>
            <ol className="dem-etapes">
              <li>
                <span className="dem-num">1</span>
                <span>
                  <b>Apporter vos opérations</b>
                  <span className="muted">Connectez votre banque et choisissez les comptes à suivre, ou importez un fichier CSV.</span>
                </span>
              </li>
              <li>
                <span className="dem-num">2</span>
                <span>
                  <b>Les classer</b>
                  <span className="muted">Une catégorie par libellé : Budgeto retient la règle et classe les suivantes tout seul.</span>
                </span>
              </li>
              <li>
                <span className="dem-num">3</span>
                <span>
                  <b>Comprendre</b>
                  <span className="muted">L’analyse mois par mois et le budget, des revenus vers les dépenses.</span>
                </span>
              </li>
            </ol>
            {erreur ? <Alert tone="danger" title="Action impossible">{erreur}</Alert> : null}
            <Button variant="primary" onClick={() => passer('comptes')}>
              Ajouter mes comptes <Icon name="arrowRight" />
            </Button>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <Button variant="quiet" onClick={() => passer('accueil')}>
                Plus tard
              </Button>
              <Button variant="quiet" onClick={onLogout}>
                Se déconnecter
              </Button>
            </div>
          </div>
        </Panel>
      </div>
    </div>
  );
}
