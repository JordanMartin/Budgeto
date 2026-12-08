import { useState } from 'react';
import { api } from '../api';
import { navigate, type ScreenProps } from '../App';
import { Alert, Button, Panel, Segmented } from '../ds';
import { formatCents, formatDate, formatMonth } from '../format';
import { useApi } from '../hooks';
import { ReleveDialog } from './Comptes';
import { formatPrice } from './Positions';

interface Anomaly {
  id: string;
  kind: 'ecart_solde' | 'reglement_non_rapproche' | 'transfert_ambigu' | 'releve_ancien' | 'reglement_rapproche' | 'charge_absente' | 'charge_montant' | 'cours_ancien';
  tone: 'danger' | 'warning' | 'success';
  date: string | null;
  data: any;
}
interface Leg { id: number; compte: string; date: string; montant: number; libelle: string }

const addDays = (iso: string, d: number) => {
  const x = new Date(iso + 'T00:00:00Z');
  x.setUTCDate(x.getUTCDate() + d);
  return x.toISOString().slice(0, 10);
};
const de = (nom: string) => (/^[aeiouyéèh]/i.test(nom) ? 'de l’' : 'du ') + nom;

export function Anomalies({ refreshMeta }: ScreenProps) {
  const { data, reload } = useApi<Anomaly[]>('/api/anomalies');
  const [filtre, setFiltre] = useState<'ouvertes' | 'toutes'>('ouvertes');
  const [pair, setPair] = useState<Anomaly | null>(null);
  const [releve, setReleve] = useState<{ id: number; nom: string } | null>(null);
  const [diag, setDiag] = useState(false);
  const [masquer, setMasquer] = useState(false);

  const list = data ?? [];
  const open = list.filter((a) => a.tone !== 'success');
  const danger = list.filter((a) => a.tone === 'danger');
  const warning = list.filter((a) => a.tone === 'warning');
  const success = list.filter((a) => a.tone === 'success');
  const refresh = () => {
    reload();
    refreshMeta();
  };

  const render = (a: Anomaly) =>
    diag ? (
      <div key={a.id} className="stack" style={{ gap: 4 }}>
        {renderAlert(a)}
        <details className="diag-raw">
          <summary>Données de l’anomalie · {a.id}</summary>
          <pre>{JSON.stringify(a.data, null, 2)}</pre>
        </details>
      </div>
    ) : (
      renderAlert(a)
    );

  const renderAlert = (a: Anomaly) => {
    const d = a.data;
    switch (a.kind) {
      case 'ecart_solde':
        return (
          <Alert
            key={a.id}
            tone="danger"
            title={`Écart de solde sur le ${d.compte.toLowerCase().replace(/^compte /, 'compte ')} au ${formatDate(d.date)}`}
            action={<Button size="sm" onClick={() => navigate('transactions', { accounts: String(d.accountId), from: addDays(d.date, -10), to: d.date, types: 'normal,transfert_interne,reglement_carte' })}>Voir les opérations</Button>}
          >
            Solde recalculé : {formatCents(d.calcule)}. Le relevé indique {formatCents(d.attendu)}, soit {formatCents(Math.abs(d.ecart))} d’écart. Une opération manque peut-être dans l’export.
          </Alert>
        );
      case 'reglement_non_rapproche':
        return (
          <Alert
            key={a.id}
            tone="warning"
            title={`Règlement carte … ${d.last4} non rapproché`}
            action={<Button size="sm" onClick={() => navigate('transactions', { cards: String(d.cardId), to: a.date!, from: addDays(a.date!, -45) })}>Examiner</Button>}
          >
            {formatCents(d.montant)} le {formatDate(a.date)} : aucune combinaison d’opérations carte ne donne ce montant. Normal en début d’historique, si les achats du cycle précèdent le premier import.
          </Alert>
        );
      case 'transfert_ambigu':
        return (
          <Alert key={a.id} tone="warning" title="Paire de transferts ambiguë" action={<Button data-ecriture size="sm" onClick={() => setPair(a)}>Choisir la paire</Button>}>
            {formatCents(d.sortie.montant)} du {d.sortie.compte.toLowerCase()} le {formatDate(d.sortie.date)} peut correspondre à {d.candidats.length} crédits de {formatCents(-d.sortie.montant)} :{' '}
            {d.candidats.map((c: Leg) => `${c.compte} le ${formatDate(c.date, true)}`).join(' et ')}.
          </Alert>
        );
      case 'cours_ancien':
        return (
          <Alert
            key={a.id}
            tone="warning"
            title={d.cours == null ? `Aucun cours pour ${d.nom}` : `Cours de ${d.nom} daté de plus de ${d.jours} jours`}
            action={<Button data-ecriture size="sm" onClick={() => navigate('comptes', { cours: '1' })}>Mettre à jour les cours</Button>}
          >
            {d.cours == null ? 'Cet actif est détenu mais compte pour 0 € tant qu’aucun cours n’est saisi.' : `Dernier cours le ${formatDate(a.date)} : ${formatPrice(d.cours)}.`}
          </Alert>
        );
      case 'releve_ancien':
        return (
          <Alert
            key={a.id}
            tone="warning"
            title={d.montant == null ? `Aucun relevé pour ${d.compte}` : `Relevé ${de(d.compte)} daté de plus de 3 mois`}
            action={<Button data-ecriture size="sm" onClick={() => setReleve({ id: d.accountId, nom: d.compte })}>Saisir un relevé</Button>}
          >
            {d.montant == null ? 'Saisissez son solde pour qu’il compte dans le patrimoine.' : `Dernier relevé le ${formatDate(a.date)} : ${formatCents(d.montant)}.`}
          </Alert>
        );
      case 'charge_absente':
        return d.sens === 'credit' ? (
          <Alert
            key={a.id}
            tone="warning"
            title={`Revenu fixe « ${d.nom} » absent en ${formatMonth(d.mois)}`}
            action={<Button size="sm" onClick={() => navigate('transactions', { ...(d.accountId ? { accounts: String(d.accountId) } : {}), from: addDays(d.prevue, -20), to: addDays(d.prevue, 20), sens: 'credit' })}>Chercher l’opération</Button>}
          >
            Attendu le {formatDate(d.prevue)}{d.attendu != null ? ` pour ${formatCents(d.attendu, { signed: true })}` : ''} : aucune opération ne correspond à son motif. Versement décalé, changement de libellé ou revenu arrêté ?
          </Alert>
        ) : (
          <Alert
            key={a.id}
            tone="warning"
            title={`Charge fixe « ${d.nom} » absente en ${formatMonth(d.mois)}`}
            action={<Button size="sm" onClick={() => navigate('transactions', { ...(d.accountId ? { accounts: String(d.accountId) } : {}), from: addDays(d.prevue, -20), to: addDays(d.prevue, 20), sens: 'debit' })}>Chercher l’opération</Button>}
          >
            Attendue le {formatDate(d.prevue)}{d.attendu != null ? ` pour ${formatCents(-d.attendu)}` : ''} : aucune opération ne correspond à son motif. Prélèvement rejeté, changement de libellé ou charge résiliée ?
          </Alert>
        );
      case 'charge_montant':
        return (
          <Alert
            key={a.id}
            tone="warning"
            title={`Montant changé pour « ${d.nom} »`}
            action={
              <Button size="sm" onClick={() => navigate('budget', { mois: d.mois, voir: d.sens === 'credit' ? 'revenus-fixes' : 'charges-fixes' })}>
                {d.sens === 'credit' ? 'Voir le revenu' : 'Voir la charge'}
              </Button>
            }
          >
            {d.sens === 'credit' ? formatCents(d.paye, { signed: true }) : formatCents(-d.paye)} le {formatDate(d.transaction.date)} au lieu de{' '}
            {d.sens === 'credit' ? formatCents(d.attendu, { signed: true }) : formatCents(-d.attendu)} attendus ({d.ecart > 0 ? '+' : '−'}{formatCents(Math.abs(d.ecart))}).
          </Alert>
        );
      case 'reglement_rapproche':
        return (
          <Alert key={a.id} tone="success" title={`Règlement carte … ${d.last4} du ${formatDate(a.date)} rapproché`}>
            {formatCents(d.montant)} = {d.nb} opération{d.nb > 1 ? 's' : ''}
            {d.du ? (d.du === d.au ? ` du ${formatDate(d.du, true)}` : ` du ${formatDate(d.du, true)} au ${formatDate(d.au, true)}`) : ''}.
          </Alert>
        );
    }
  };

  return (
    <main className="main main-narrow">
      <header className="page-head">
        <div className="page-head-text">
          <h1 className="page-title">Anomalies</h1>
          <p className="page-sub">{data ? (open.length ? `${open.length} point${open.length > 1 ? 's' : ''} ouvert${open.length > 1 ? 's' : ''}` : 'Aucun point ouvert') : 'Contrôle en cours…'} · contrôle recalculé à chaque import</p>
        </div>
        <div className="page-actions">
          <Segmented label="Afficher" value={filtre} onChange={setFiltre} options={[{ value: 'ouvertes', label: 'Ouvertes' }, { value: 'toutes', label: 'Toutes' }]} />
          <Button variant={diag ? 'primary' : 'secondary'} aria-pressed={diag} onClick={() => setDiag(!diag)}>
            Mode diagnostic
          </Button>
        </div>
      </header>

      {diag ? (
        <Panel icon="releve" title="Diagnostic" subtitle="Un fichier avec chaque anomalie et les données qui l’expliquent">
          <div className="stack">
            <p className="muted" style={{ margin: 0 }}>
              Pour chaque anomalie ouverte : les opérations voisines avec le solde de leur ligne dans le fichier, le solde recalculé à chaque date,
              les opérations carte autour d’un règlement et les candidats d’un transfert. Les numéros de compte, de carte et les IBAN sont toujours réduits à leurs 4 derniers chiffres.
            </p>
            <label className="row" style={{ gap: 8 }}>
              <input type="checkbox" checked={masquer} onChange={(e) => setMasquer(e.target.checked)} />
              Masquer les libellés (garde les mots bancaires comme CARTE, VIR, PRLV, les dates et les montants)
            </label>
            <div className="row">
              <a className="bd-btn bd-btn-primary" href={`/api/anomalies/diagnostic${masquer ? '?masquer=1' : ''}`} download style={{ textDecoration: 'none' }}>
                Exporter le diagnostic (JSON)
              </a>
              <span className="caption">Les opérations importées avant cette version n’ont pas le solde de leur ligne : annulez puis réimportez le fichier pour l’avoir.</span>
            </div>
          </div>
        </Panel>
      ) : null}

      {data && open.length === 0 && filtre === 'ouvertes' ? (
        <Panel>
          <div className="empty">
            <p>Tout est cohérent : soldes, règlements carte, transferts et charges fixes.</p>
            {success.length ? <Button onClick={() => setFiltre('toutes')}>Voir les rapprochements récents</Button> : null}
          </div>
        </Panel>
      ) : null}
      {danger.length ? (
        <section className="stack">
          <h2 className="section-title">Données incohérentes</h2>
          {danger.map(render)}
        </section>
      ) : null}
      {warning.length ? (
        <section className="stack">
          <h2 className="section-title">À vérifier</h2>
          {warning.map(render)}
        </section>
      ) : null}
      {filtre === 'toutes' && success.length ? (
        <section className="stack">
          <h2 className="section-title">Réglé récemment</h2>
          {success.map(render)}
        </section>
      ) : null}

      {pair ? (
        <>
          <div className="dialog-scrim" onClick={() => setPair(null)} />
          <div className="dialog" role="dialog" aria-label="Choisir la paire">
            <Panel title="Choisir la paire" subtitle={`${formatCents(pair.data.sortie.montant)} · ${pair.data.sortie.compte} · ${formatDate(pair.data.sortie.date)}`}>
              <div className="stack">
                <span className="raw">{pair.data.sortie.libelle}</span>
                {pair.data.candidats.map((c: Leg) => (
                  <div key={c.id} className="row" style={{ justifyContent: 'space-between', padding: '8px 0', borderTop: '1px solid var(--line)' }}>
                    <div className="stack" style={{ gap: 2 }}>
                      <span><b>{c.compte}</b> · {formatDate(c.date)}</span>
                      <span className="raw">{c.libelle}</span>
                    </div>
                    <Button
                      size="sm"
                      variant="primary"
                      onClick={async () => {
                        await api('/api/transfers', { body: { outId: pair.data.sortie.id, inId: c.id } });
                        setPair(null);
                        refresh();
                      }}
                    >
                      Apparier avec ce crédit
                    </Button>
                  </div>
                ))}
                <div className="row row-end">
                  <Button variant="quiet" onClick={() => setPair(null)}>Annuler</Button>
                </div>
              </div>
            </Panel>
          </div>
        </>
      ) : null}
      {releve ? (
        <ReleveDialog
          accounts={[releve]}
          initial={releve.id}
          onClose={() => setReleve(null)}
          onSaved={() => {
            setReleve(null);
            refresh();
          }}
        />
      ) : null}
    </main>
  );
}
