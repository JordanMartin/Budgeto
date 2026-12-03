import { useEffect, useState } from 'react';
import { startRegistration } from '@simplewebauthn/browser';
import { api } from '../api';
import type { ScreenProps } from '../App';
import { Alert, Button, Field, Icon, Panel } from '../ds';
import { ChevronRight } from 'lucide-react';
import { formatDate, todayIso } from '../format';
import { useApi } from '../hooks';
import { Modal } from '../Modal';
import { RecoveryCodes } from './RecoveryCodes';
import { useSave } from './Tables';

/**
 * Configuration : personnes du foyer, rattachement des opérations à une personne, synthèse des catégories
 * (lien vers leur écran) et sécurité. Les comptes et cartes se règlent sur l'écran Comptes.
 */

interface Personne { id: number; nom: string; ordre: number; usage: { comptes: number; cartes: number; charges: number; transactions: number } }

export function Configuration({ meta, refreshMeta, params }: ScreenProps) {
  const personnes = useApi<Personne[]>('/api/personnes');
  const voir = params.get('voir');

  useEffect(() => {
    if (voir) document.getElementById(voir)?.scrollIntoView({ block: 'start' });
  }, [voir]);

  const refresh = () => {
    personnes.reload();
    refreshMeta();
  };

  return (
    <main className="main">
      <header className="page-head">
        <div className="page-head-text">
          <h1 className="page-title">Configuration</h1>
          <p className="page-sub">Foyer, catégories et sécurité. Les comptes et cartes ont leur propre écran.</p>
        </div>
        <div className="page-actions">
          <a className="bd-btn bd-btn-secondary" href="#/comptes" style={{ textDecoration: 'none' }}>Comptes et cartes</a>
        </div>
      </header>

      <section id="foyer" className="stack-lg" aria-labelledby="titre-foyer">
        <header className="config-section-head">
          <div>
            <h2 id="titre-foyer" className="section-title">Foyer</h2>
            <p className="muted" style={{ margin: 0 }}>Les personnes du foyer sont titulaires des comptes, porteuses des cartes et ont leur part des charges fixes. Chaque opération est rattachée à une personne, ce qui permet de filtrer ses dépenses et ses revenus.</p>
          </div>
        </header>
        <Personnes personnes={personnes.data ?? []} onChange={refresh} />
        <Rattachement multi={(personnes.data?.length ?? 0) > 1} />
      </section>

      <section id="categories" className="stack-lg" aria-labelledby="titre-categories">
        <header className="config-section-head">
          <h2 id="titre-categories" className="section-title">Catégories</h2>
        </header>
        <CategoriesCard nbCategories={meta?.categories.length ?? 0} nbParents={meta?.categories.filter((c) => c.parent_id === null).length ?? 0} />
      </section>

      <div id="securite">
        <Security />
      </div>
    </main>
  );
}

/** Carte de synthèse des catégories ; un clic ouvre l'écran Catégories. */
function CategoriesCard({ nbCategories, nbParents }: { nbCategories: number; nbParents: number }) {
  const overview = useApi<{ compteurs: Record<string, number> }>('/api/categorisation');
  const rules = useApi<unknown[]>('/api/rules');
  const c = overview.data?.compteurs ?? {};
  const total = Object.values(c).reduce((s, n) => s + n, 0);
  const n = (k: string) => c[k] ?? 0;
  const pct = (v: number) => (total ? Math.round((v / total) * 100) : 0);
  const classees = total - n('aucune');
  const parts = [
    { k: 'rule', label: 'par règle' },
    { k: 'bourso', label: 'catégorie de la banque' },
    { k: 'manual', label: 'à la main' },
    { k: 'llm', label: 'suggérées' },
  ];
  const plural = (v: number, one: string, many = one + 's') => `${v.toLocaleString('fr-FR')} ${v > 1 ? many : one}`;
  return (
    <a className="bd-panel config-card" href="#/categories">
      <span className="config-card-head">
        <span className="bd-panel-ico" aria-hidden="true"><Icon name="tags" /></span>
        <span className="config-card-title">Catégories et règles</span>
        <ChevronRight size={18} className="config-card-chev" aria-hidden="true" />
      </span>
      {overview.data ? (
        <>
          <span className="config-card-big">
            <b>{pct(classees)} %</b> des opérations ont une catégorie
          </span>
          <span className="config-card-bar" aria-hidden="true">
            {parts.map((p) => (n(p.k) ? <span key={p.k} className={`is-${p.k}`} style={{ width: `${pct(n(p.k))}%` }} title={`${n(p.k)} ${p.label}`} /> : null))}
          </span>
          <span className="config-card-facts">
            {plural(nbParents, 'catégorie')} · {plural(nbCategories - nbParents, 'sous-catégorie')} · {plural(rules.data?.length ?? 0, 'règle')}
          </span>
          {n('llm') || n('aucune') ? (
            <span className="config-card-todo">
              {n('llm') ? <span className="bd-badge bd-badge-warning">{plural(n('llm'), 'suggestion')} à vérifier</span> : null}
              {n('aucune') ? <span className="bd-badge">{plural(n('aucune'), 'opération')} sans catégorie</span> : null}
            </span>
          ) : null}
        </>
      ) : (
        <span className="muted">Chargement…</span>
      )}
    </a>
  );
}

function Personnes({ personnes, onChange }: { personnes: Personne[]; onChange: () => void }) {
  const [editing, setEditing] = useState<Partial<Personne> | null>(null);
  const usage = (u: Personne['usage']) =>
    [
      u.comptes ? `${u.comptes} compte${u.comptes > 1 ? 's' : ''}` : null,
      u.cartes ? `${u.cartes} carte${u.cartes > 1 ? 's' : ''}` : null,
      u.charges ? `${u.charges} charge${u.charges > 1 ? 's' : ''} fixe${u.charges > 1 ? 's' : ''}` : null,
      u.transactions ? `${u.transactions} opération${u.transactions > 1 ? 's' : ''}` : null,
    ].filter(Boolean).join(' · ') || 'Pas encore utilisée';
  return (
    <Panel
      title="Personnes du foyer"
      icon="users"
      subtitle="Prénoms ou libellés libres. Un compte avec plusieurs titulaires est un compte partagé."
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
          Ajoutez les membres du foyer (par exemple vous et la personne avec qui vous partagez un compte commun) pour suivre les dépenses de chacun et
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
      subtitle={personne.id ? 'Le nouveau nom remplace l’ancien partout : comptes, cartes, opérations et charges.' : undefined}
      onClose={onClose}
    >
      <form className="stack" onSubmit={(e) => (e.preventDefault(), save())}>
        <Field label="Prénom ou libellé" value={nom} onChange={(e) => setNom(e.target.value)} autoFocus maxLength={40} />
        {error ? <Alert tone="danger" title="Personne non enregistrée">{error}</Alert> : null}
        <div className="row row-end" style={{ flexWrap: 'wrap' }}>
          {personne.id ? (
            used ? (
              <span className="caption">Utilisée : retirez-la de ses comptes, cartes et charges avant de la supprimer.</span>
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

/** Explique comment une opération reçoit sa personne : pas de réglage ici, tout vient des comptes et des cartes. */
function Rattachement({ multi }: { multi: boolean }) {
  return (
    <Panel title="Rattachement des opérations" icon="handCoins" subtitle="Comment chaque opération reçoit sa personne, dans cet ordre">
      <ol className="stack" style={{ margin: 0, paddingLeft: 20 }}>
        <li><b>Paiement par carte</b> : le porteur de la carte.</li>
        <li><b>Virement reçu d’un autre compte</b> : le titulaire du compte d’où vient l’argent, qu’il soit suivi ou non suivi (le compte d’un proche, par exemple). C’est ce qui montre qui alimente un compte partagé.</li>
        <li><b>Toute autre opération</b> : le titulaire du compte, s’il est seul.</li>
        <li>Sinon l’opération reste <b>partagée</b>.</li>
      </ol>
      <p className="caption" style={{ margin: '12px 0 0' }}>
        {multi
          ? 'Titulaires, porteurs et comptes non suivis se règlent sur l’écran Comptes. Une opération peut aussi être rattachée à la main depuis son détail.'
          : 'Ajoutez une deuxième personne pour voir le filtre Personne dans Transactions et Analyse.'}
      </p>
    </Panel>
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
