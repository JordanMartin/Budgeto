import { useEffect, useState } from 'react';
import { startRegistration } from '@simplewebauthn/browser';
import { api } from '../api';
import type { ScreenProps } from '../App';
import { Alert, Badge, Button, Field, Panel, SelectField } from '../ds';
import { formatCents, formatDate, parseCents, todayIso } from '../format';
import { useApi } from '../hooks';
import { Modal, OptionalLinks } from '../Modal';
import { COMMUN, personnesOf } from '../personnes';
import type { Account } from './ComptesReglages';
import { RecoveryCodes } from './RecoveryCodes';
import { useSave } from './Tables';

/**
 * Configuration : personnes du foyer, contributions (règle automatique et règles par libellé),
 * et sécurité. Les comptes et cartes se règlent sur l'écran Comptes, les catégories sur l'écran Catégories.
 */

interface Rule { id: number; account_id: number | null; compte_nom: string | null; motif: string; montant: number | null; contributeur: string }
interface Personne { id: number; nom: string; ordre: number; usage: { comptes: number; regles: number; charges: number; transactions: number } }
interface ContributionConfig { auto: boolean; liens: { depuis: { id: number; nom: string }; vers: { id: number; nom: string }; personne: string }[] }

export function Configuration({ meta, refreshMeta, params }: ScreenProps) {
  const personnes = useApi<Personne[]>('/api/personnes');
  const accounts = useApi<Account[]>('/api/accounts');
  const rules = useApi<Rule[]>('/api/contribution-rules');
  const contrib = useApi<ContributionConfig>('/api/contributions/config');
  const voir = params.get('voir');

  useEffect(() => {
    if (voir) document.getElementById(voir)?.scrollIntoView({ block: 'start' });
  }, [voir]);

  const refresh = () => {
    personnes.reload();
    accounts.reload();
    rules.reload();
    contrib.reload();
    refreshMeta();
  };
  const imported = accounts.data?.filter((a) => a.nature === 'imported') ?? [];
  const noms = personnes.data?.map((p) => p.nom) ?? personnesOf(meta);

  return (
    <main className="main">
      <header className="page-head">
        <div className="page-head-text">
          <h1 className="page-title">Configuration</h1>
          <p className="page-sub">Foyer, contributions et sécurité. Les comptes, cartes et catégories ont leur propre écran.</p>
        </div>
        <div className="page-actions">
          <a className="bd-btn bd-btn-secondary" href="#/comptes" style={{ textDecoration: 'none' }}>Comptes et cartes</a>
          <a className="bd-btn bd-btn-secondary" href="#/categories" style={{ textDecoration: 'none' }}>Catégories et règles</a>
        </div>
      </header>

      <section id="foyer" className="stack-lg" aria-labelledby="titre-foyer">
        <header className="config-section-head">
          <div>
            <h2 id="titre-foyer" className="section-title">Foyer et contributions</h2>
            <p className="muted" style={{ margin: 0 }}>Les personnes du foyer servent de propriétaires de comptes, de contributeurs et de parts dans les charges fixes.</p>
          </div>
        </header>
        <Personnes personnes={personnes.data ?? []} onChange={refresh} />
        <Contributions config={contrib.data} rules={rules.data ?? []} accounts={imported} personnes={noms} onChange={refresh} />
      </section>

      <div id="securite">
        <Security />
      </div>
    </main>
  );
}

function Personnes({ personnes, onChange }: { personnes: Personne[]; onChange: () => void }) {
  const [editing, setEditing] = useState<Partial<Personne> | null>(null);
  const usage = (u: Personne['usage']) =>
    [
      u.comptes ? `${u.comptes} compte${u.comptes > 1 ? 's' : ''}` : null,
      u.regles ? `${u.regles} règle${u.regles > 1 ? 's' : ''}` : null,
      u.charges ? `${u.charges} charge${u.charges > 1 ? 's' : ''} fixe${u.charges > 1 ? 's' : ''}` : null,
      u.transactions ? `${u.transactions} contribution${u.transactions > 1 ? 's' : ''}` : null,
    ].filter(Boolean).join(' · ') || 'Pas encore utilisée';
  return (
    <Panel
      title="Personnes du foyer"
      icon="users"
      subtitle={`Prénoms ou libellés libres. « ${COMMUN} » est réservé aux comptes partagés.`}
      actions={<Button size="sm" icon="plus" onClick={() => setEditing({})}>Ajouter une personne</Button>}
    >
      {personnes.length ? (
        <div className="stack">
          {personnes.map((p) => (
            <div key={p.id} className="row config-line">
              <div className="stack" style={{ gap: 2, minWidth: 0 }}>
                <b>{p.nom}</b>
                <span className="caption">{usage(p.usage)}</span>
              </div>
              <Button size="sm" variant="quiet" onClick={() => setEditing(p)}>Modifier</Button>
            </div>
          ))}
        </div>
      ) : (
        <Alert tone="info" title="Aucune personne configurée">
          Ajoutez les membres du foyer (par exemple vous et la personne avec qui vous partagez un compte commun) pour attribuer les comptes, les contributions et
          la répartition des charges.
        </Alert>
      )}
      {editing ? <PersonneDialog personne={editing} onClose={() => setEditing(null)} onSaved={() => (setEditing(null), onChange())} /> : null}
    </Panel>
  );
}

function PersonneDialog({ personne, onClose, onSaved }: { personne: Partial<Personne>; onClose: () => void; onSaved: () => void }) {
  const [nom, setNom] = useState(personne.nom ?? '');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const { error, run } = useSave(onSaved);
  const used = personne.usage ? Object.values(personne.usage).some((n) => n > 0) : false;
  const save = () => run(() => (personne.id ? api(`/api/personnes/${personne.id}`, { method: 'PATCH', body: { nom } }) : api('/api/personnes', { body: { nom } })));
  return (
    <Modal
      title={personne.id ? `Modifier ${personne.nom}` : 'Ajouter une personne'}
      subtitle={personne.id ? 'Le nouveau nom remplace l’ancien partout : comptes, règles, contributions et charges.' : undefined}
      onClose={onClose}
    >
      <form className="stack" onSubmit={(e) => (e.preventDefault(), save())}>
        <Field label="Prénom ou libellé" value={nom} onChange={(e) => setNom(e.target.value)} autoFocus maxLength={40} />
        {error ? <Alert tone="danger" title="Personne non enregistrée">{error}</Alert> : null}
        <div className="row row-end" style={{ flexWrap: 'wrap' }}>
          {personne.id ? (
            used ? (
              <span className="caption">Utilisée : réattribuez ses comptes, règles et charges avant de la supprimer.</span>
            ) : confirmDelete ? (
              <Button variant="danger" onClick={() => run(() => api(`/api/personnes/${personne.id}`, { method: 'DELETE' }))}>Supprimer définitivement</Button>
            ) : (
              <Button variant="quiet" onClick={() => setConfirmDelete(true)}>Supprimer</Button>
            )
          ) : null}
          <span style={{ flex: 1 }} />
          <Button variant="quiet" onClick={onClose}>Annuler</Button>
          <Button type="submit" variant="primary" disabled={!nom.trim()}>{personne.id ? 'Enregistrer' : 'Ajouter'}</Button>
        </div>
      </form>
    </Modal>
  );
}

function Contributions({ config, rules, accounts, personnes, onChange }: { config: ContributionConfig | null; rules: Rule[]; accounts: Account[]; personnes: string[]; onChange: () => void }) {
  const [editing, setEditing] = useState<Partial<Rule> | null>(null);
  const commun = accounts.find((a) => a.proprietaire === COMMUN) ?? accounts[0];
  const toggleAuto = async (auto: boolean) => {
    await api('/api/contributions/config', { method: 'PATCH', body: { auto } });
    onChange();
  };
  return (
    <Panel
      title="Règles de contribution"
      icon="handCoins"
      subtitle="Comment un virement reçu sur un compte commun devient la contribution d’une personne"
      actions={<Button size="sm" icon="plus" disabled={!personnes.length} onClick={() => setEditing({ contributeur: personnes[0] ?? '', account_id: commun?.id ?? null })}>Ajouter une règle</Button>}
    >
      <div className="stack">
        <div className="config-line config-rule">
          <div className="stack" style={{ gap: 4, minWidth: 0 }}>
            <b>Entre comptes suivis (automatique)</b>
            <span className="muted">
              Un virement d’un compte appartenant à une personne vers un compte « {COMMUN} » compte comme sa contribution. Le virement inverse reste un simple transfert.
            </span>
            {config?.liens.length ? (
              <ul className="config-links">
                {config.liens.map((l) => (
                  <li key={`${l.depuis.id}-${l.vers.id}`}>
                    {l.depuis.nom} → {l.vers.nom} <span className="caption">contribution de {l.personne}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <span className="caption">Aucun lien pour l’instant : indiquez le propriétaire de chaque compte sur l’écran Comptes (une personne, ou « {COMMUN} »).</span>
            )}
          </div>
          <label className="row" style={{ whiteSpace: 'nowrap' }}>
            <input type="checkbox" checked={config?.auto ?? true} onChange={(e) => toggleAuto(e.target.checked)} /> Active
          </label>
        </div>
        {rules.map((r) => (
          <div key={r.id} className="row config-line">
            <div className="stack" style={{ gap: 2, minWidth: 0 }}>
              <span>
                <span className="muted">Libellé commençant par </span>
                <span className="raw raw-ink">{r.motif}</span>
              </span>
              <span className="caption">
                {r.compte_nom ?? 'Tous les comptes'}{r.montant != null ? ` · montant ${formatCents(r.montant)}` : ''}
              </span>
            </div>
            <div className="row">
              <Badge tone="brand">Contribution · {r.contributeur}</Badge>
              <Button size="sm" variant="quiet" onClick={() => setEditing(r)}>Modifier</Button>
            </div>
          </div>
        ))}
        <p className="caption" style={{ margin: 0 }}>
          {personnes.length
            ? 'Ajoutez une règle par libellé pour un virement venant d’un compte non suivi (par exemple celui d’une autre personne du foyer).'
            : 'Ajoutez d’abord les personnes du foyer pour créer une règle par libellé.'}
        </p>
      </div>
      {editing ? (
        <ContributionRuleDialog rule={editing} accounts={accounts} personnes={personnes} onClose={() => setEditing(null)} onSaved={() => (setEditing(null), onChange())} />
      ) : null}
    </Panel>
  );
}

function ContributionRuleDialog({ rule, accounts, personnes, onClose, onSaved }: { rule: Partial<Rule>; accounts: Account[]; personnes: string[]; onClose: () => void; onSaved: () => void }) {
  const [motif, setMotif] = useState(rule.motif ?? '');
  const [contributeur, setContributeur] = useState(rule.contributeur ?? '');
  const [accountId, setAccountId] = useState(rule.account_id != null ? String(rule.account_id) : '');
  const [montant, setMontant] = useState(rule.montant != null ? String(rule.montant / 100).replace('.', ',') : '');
  const [showMontant, setShowMontant] = useState(rule.montant != null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const { error, run } = useSave(onSaved);
  const bad = montant !== '' && parseCents(montant) == null;
  const body = { motif, contributeur, account_id: accountId ? Number(accountId) : null, montant: montant || null };
  const save = () =>
    run(() => (rule.id ? api(`/api/contribution-rules/${rule.id}`, { method: 'PATCH', body }) : api('/api/contribution-rules', { body })));
  return (
    <Modal title={rule.id ? 'Modifier la règle de contribution' : 'Nouvelle règle de contribution'} subtitle={rule.id ? undefined : 'Reconnaît un virement reçu d’un compte non suivi par le début de son libellé.'} onClose={onClose}>
      <form className="stack" onSubmit={(e) => (e.preventDefault(), save())}>
        <Field label="Le libellé brut commence par" value={motif} onChange={(e) => setMotif(e.target.value)} placeholder="VIR Virement depuis …" hint="Copiez le début du libellé brut tel qu’il apparaît dans les transactions." />
        <div className="form-grid">
          <SelectField
            label="Contributeur"
            value={contributeur}
            onChange={(e) => setContributeur(e.target.value)}
            options={[{ value: '', label: 'Choisir…' }, ...personnes.map((p) => ({ value: p, label: p })), ...(contributeur && !personnes.includes(contributeur) ? [{ value: contributeur, label: `${contributeur} (inconnu)` }] : [])]}
          />
          <SelectField label="Sur le compte" value={accountId} onChange={(e) => setAccountId(e.target.value)} options={[{ value: '', label: 'Tous les comptes' }, ...accounts.map((a) => ({ value: a.id, label: a.nom }))]} />
          {showMontant ? <Field label="Montant exact" amount value={montant} onChange={(e) => setMontant(e.target.value)} hint="Vide : tous les montants." error={bad ? 'Montant illisible.' : undefined} /> : null}
        </div>
        {showMontant ? null : <OptionalLinks options={[{ key: 'montant', label: 'Montant exact' }]} onReveal={() => setShowMontant(true)} />}
        {error ? <Alert tone="danger" title="Règle non enregistrée">{error}</Alert> : null}
        <div className="row row-end" style={{ flexWrap: 'wrap' }}>
          {rule.id ? (
            confirmDelete ? (
              <Button variant="danger" onClick={() => run(() => api(`/api/contribution-rules/${rule.id}`, { method: 'DELETE' }))}>Supprimer définitivement</Button>
            ) : (
              <Button variant="quiet" onClick={() => setConfirmDelete(true)}>Supprimer la règle</Button>
            )
          ) : null}
          <span style={{ flex: 1 }} />
          <Button variant="quiet" onClick={onClose}>Annuler</Button>
          <Button type="submit" variant="primary" disabled={!motif.trim() || !contributeur.trim() || bad}>
            {rule.id ? 'Enregistrer la règle' : 'Ajouter la règle'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function Security() {
  const { data, reload } = useApi<{ credentials: { id: string; nom: string; created_at: string }[]; recoveryCodesLeft: number }>('/api/auth/credentials');
  const [codes, setCodes] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const addPasskey = async () => {
    setError(null);
    try {
      const optionsJSON = await api('/api/auth/register/options', { method: 'POST' });
      const response = await startRegistration({ optionsJSON });
      await api('/api/auth/register/verify', { body: { response, nom: `Passkey du ${formatDate(todayIso())}` } });
      reload();
    } catch (e) {
      const err = e as Error;
      setError(err.name === 'NotAllowedError' ? 'Opération annulée.' : err.message);
    }
  };
  return (
    <Panel title="Sécurité" subtitle="Passkeys autorisées et codes de récupération" actions={<Button size="sm" icon="plus" onClick={addPasskey}>Ajouter une passkey</Button>}>
      <div className="stack">
        {data?.credentials.map((c) => (
          <div key={c.id} className="row" style={{ justifyContent: 'space-between' }}>
            <span>{c.nom} <span className="caption">ajoutée le {formatDate(c.created_at.slice(0, 10))}</span></span>
            {data.credentials.length > 1 ? (
              <Button size="sm" variant="quiet" onClick={async () => (await api(`/api/auth/credentials/${encodeURIComponent(c.id)}`, { method: 'DELETE' }), reload())}>Retirer</Button>
            ) : null}
          </div>
        ))}
        <div className="row" style={{ justifyContent: 'space-between', borderTop: '1px solid var(--line)', paddingTop: 12 }}>
          <span>{data ? `${data.recoveryCodesLeft} code${data.recoveryCodesLeft > 1 ? 's' : ''} de récupération inutilisé${data.recoveryCodesLeft > 1 ? 's' : ''}` : ''}</span>
          <Button size="sm" onClick={async () => (setCodes((await api<{ recoveryCodes: string[] }>('/api/auth/recovery-codes', { method: 'POST' })).recoveryCodes), reload())}>
            Générer de nouveaux codes
          </Button>
        </div>
        {codes ? (
          <Alert tone="warning" title="Nouveaux codes de récupération" action={<Button size="sm" variant="quiet" onClick={() => setCodes(null)}>Masquer</Button>}>
            Les anciens codes ne fonctionnent plus. Notez ceux-ci hors ligne.
            <div style={{ marginTop: 8 }}><RecoveryCodes codes={codes} /></div>
          </Alert>
        ) : null}
        {error ? <Alert tone="danger" title="Passkey non ajoutée">{error}</Alert> : null}
      </div>
    </Panel>
  );
}
