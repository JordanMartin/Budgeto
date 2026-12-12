/** Accueil : la liste de démarrage rapide tant qu'elle n'est pas finie, les dernières opérations et les comptes. */
import { useState } from 'react';
import { api, type Tx } from '../api';
import { navigate, type Screen, type ScreenProps } from '../App';
import { txRow } from '../categories';
import { Alert, Amount, Button, Icon, Panel, TransactionTable } from '../ds';
import { formatDate } from '../format';
import { useApi } from '../hooks';
import { useLectureSeule } from '../lecture';
import { nOps, PageHead } from '../parts';
import { ilYA, useSynchro } from '../sync';
import { TransactionDrawer } from './TransactionDrawer';

type Etape = 'source' | 'classer' | 'internes' | 'analyse';
interface AccueilData {
  demarrage: { etapes: { cle: Etape; fait: boolean }[]; termine: boolean; masque: boolean; operations: number; aClasser: number };
  dernieres: Tx[];
  comptes: { id: number; nom: string; carte: number; solde: number | null; solde_date: string | null }[];
  derniereSynchro: string | null;
}

const ETAPES: Record<Etape, { titre: string; texte: string; ecran: Screen; action: string; manuel?: boolean }> = {
  source: { titre: 'Connecter une banque ou importer un fichier', texte: 'Vos opérations arrivent dans Budgeto, compte par compte.', ecran: 'comptes', action: 'Ouvrir les comptes' },
  classer: { titre: 'Classer vos opérations', texte: 'Une catégorie par libellé : la règle créée classera les suivantes toutes seules.', ecran: 'a-classer', action: 'Classer' },
  internes: {
    titre: 'Ignorer les mouvements internes',
    texte: 'Virements entre vos comptes, relevés de carte à débit différé : faites-les ignorer pour qu’ils ne comptent ni en revenu ni en dépense.',
    ecran: 'a-classer',
    action: 'Les repérer',
    manuel: true,
  },
  analyse: { titre: 'Lire l’analyse et le budget', texte: 'Où part l’argent mois par mois, et le flux des revenus vers les dépenses.', ecran: 'analyse', action: 'Ouvrir l’analyse', manuel: true },
};

export function Accueil({ meta, refreshMeta, moi, refreshMoi }: ScreenProps) {
  const lecture = useLectureSeule();
  const { data, error, reload } = useApi<AccueilData>('/api/accueil');
  const [ouverte, setOuverte] = useState<Tx | null>(null);
  const recharger = () => (reload(), refreshMeta());
  const synchro = useSynchro(recharger);
  const d = data?.demarrage;
  const faites = d?.etapes.filter((e) => e.fait).length ?? 0;

  const cocher = async (cle: Etape, fait = true) => {
    await api('/api/demarrage/etape', { body: { cle, fait } });
    reload();
  };
  const masquer = async () => {
    await api('/api/moi', { method: 'PATCH', body: { demarrage_masque: true } });
    reload();
    refreshMoi();
  };

  return (
    <main className="main">
      <PageHead
        title={moi?.nom ? `Bonjour ${moi.nom}` : 'Accueil'}
        sub={data ? (data.demarrage.operations ? `Dernière arrivée d’opérations : ${ilYA(data.derniereSynchro)}` : 'Aucune opération pour l’instant') : undefined}
        actions={
          <Button icon="refresh" disabled={synchro.busy} data-ecriture="" onClick={synchro.lancer}>
            {synchro.busy ? 'Synchronisation…' : 'Synchroniser'}
          </Button>
        }
      />
      {error ? <Alert tone="danger" title="Accueil indisponible">{error}</Alert> : null}
      {synchro.compteRendu}

      {d && !d.termine && !d.masque && !lecture ? (
        <Panel
          title="Démarrage rapide"
          subtitle={`${faites} étape${faites > 1 ? 's' : ''} sur ${d.etapes.length}`}
          actions={
            <Button variant="quiet" size="sm" onClick={masquer}>
              Masquer
            </Button>
          }
        >
          <div className="dem-barre" aria-hidden="true">
            <span style={{ width: `${(faites / d.etapes.length) * 100}%` }} />
          </div>
          <ol className="dem-liste">
            {d.etapes.map((e) => {
              const def = ETAPES[e.cle];
              const prochaine = !e.fait && d.etapes.find((x) => !x.fait)?.cle === e.cle;
              return (
                <li key={e.cle} className={e.fait ? 'dem-etape is-faite' : prochaine ? 'dem-etape is-prochaine' : 'dem-etape'}>
                  <span className="dem-coche" aria-hidden="true">{e.fait ? <Icon name="check" /> : null}</span>
                  <div className="dem-texte">
                    <b>{def.titre}</b>
                    <span className="muted">
                      {e.cle === 'classer' && d.operations ? (d.aClasser ? `${nOps(d.aClasser)} à classer. ` : 'Tout est classé. ') : ''}
                      {def.texte}
                    </span>
                  </div>
                  <div className="dem-actions">
                    {e.fait ? (
                      <span className="caption">Fait</span>
                    ) : (
                      <>
                        {def.manuel && d.operations ? (
                          <Button size="sm" variant="quiet" onClick={() => cocher(e.cle)}>
                            C’est fait
                          </Button>
                        ) : null}
                        <Button
                          size="sm"
                          variant={prochaine ? 'primary' : 'secondary'}
                          onClick={async () => {
                            if (e.cle === 'analyse' && d.operations) await cocher('analyse');
                            navigate(def.ecran);
                          }}
                        >
                          {def.action}
                        </Button>
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        </Panel>
      ) : null}

      {data ? (
        <div className="acc-cols">
          <Panel
            title="Dernières opérations"
            flush
            className="acc-ops"
            actions={
              data.dernieres.length ? (
                <a className="bd-btn bd-btn-quiet bd-btn-sm" href="#/transactions">
                  Toutes les transactions
                </a>
              ) : null
            }
          >
            {data.dernieres.length ? (
              <TransactionTable rows={data.dernieres.map((t) => txRow(meta, t))} columns={['date', 'libelle', 'categorie', 'montant']} onRowClick={(r) => setOuverte(data.dernieres.find((t) => t.id === r.id) ?? null)} selectedId={ouverte?.id} />
            ) : (
              <div className="empty">
                <p>Les opérations paraîtront ici dès qu’une banque sera connectée ou un fichier importé.</p>
                {lecture ? null : <a href="#/comptes">Ouvrir les comptes</a>}
              </div>
            )}
          </Panel>
          <div className="stack-lg acc-cote">
            {meta?.aClasser ? (
              <a className="acc-carte" href="#/a-classer">
                <span className="acc-carte-nb">{meta.aClasser.toLocaleString('fr-FR')}</span>
                <span>
                  <b>opération{meta.aClasser > 1 ? 's' : ''} à classer</b>
                  <span className="caption">Elles comptent sous « Sans catégorie » en attendant.</span>
                </span>
                <Icon name="arrowRight" />
              </a>
            ) : null}
            <Panel title="Comptes" actions={<a className="bd-btn bd-btn-quiet bd-btn-sm" href="#/comptes">Gérer</a>}>
              {data.comptes.length ? (
                <ul className="acc-comptes">
                  {data.comptes.map((c) => (
                    <li key={c.id}>
                      <Icon name={c.carte ? 'card' : 'landmark'} />
                      <span className="acc-compte-nom">
                        {c.nom}
                        {c.solde_date ? <span className="caption">au {formatDate(c.solde_date)}</span> : null}
                      </span>
                      {c.solde !== null ? <Amount cents={c.solde} variant="balance" /> : <span className="muted">—</span>}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted">Aucun compte suivi.</p>
              )}
            </Panel>
          </div>
        </div>
      ) : null}
      {ouverte ? <TransactionDrawer key={ouverte.id} tx={ouverte} meta={meta} onClose={() => setOuverte(null)} onChanged={recharger} /> : null}
    </main>
  );
}
