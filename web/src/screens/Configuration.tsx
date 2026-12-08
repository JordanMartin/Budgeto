import { useEffect, useState } from 'react';
import { startRegistration } from '@simplewebauthn/browser';
import { api, type Moi } from '../api';
import type { ScreenProps } from '../App';
import { Alert, Badge, Button, Field, Icon, Panel, PersonTag, Segmented, SelectField } from '../ds';
import { ChevronRight } from 'lucide-react';
import { formatCents, formatDate, parseCents, todayIso } from '../format';
import { useApi } from '../hooks';
import { Modal } from '../Modal';
import { RecoveryCodes } from './RecoveryCodes';
import { useSave } from './Tables';

/**
 * Configuration : personnes du foyer, rattachement des opérations à une personne, synthèse des catégories
 * (lien vers leur écran) et sécurité. Les comptes et cartes se règlent sur l'écran Comptes.
 */

interface Personne { id: number; nom: string; ordre: number; usage: { comptes: number; cartes: number; charges: number; transactions: number } }

export function Configuration({ meta, refreshMeta, params, moi, refreshMoi }: ScreenProps) {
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
        {moi?.espace ? <EspaceCard moi={moi} onChange={refreshMoi} /> : null}
        <Personnes personnes={personnes.data ?? []} onChange={refresh} gestion={!!moi?.gestion} />
        <Rattachement multi={(personnes.data?.length ?? 0) > 1} />
      </section>

      <section id="membres" className="stack-lg" aria-labelledby="titre-membres">
        <header className="config-section-head">
          <div>
            <h2 id="titre-membres" className="section-title">Membres et connexions</h2>
            <p className="muted" style={{ margin: 0 }}>Chaque personne du foyer peut avoir sa propre connexion. Elle voit ses opérations en vue Moi, et tout le foyer en vue Foyer.</p>
          </div>
        </header>
        <Membres moi={moi} personnes={personnes.data ?? []} organisation={meta?.organisation ?? 'commun'} onChange={() => (refresh(), refreshMoi())} />
      </section>

      <section id="budget" className="stack-lg" aria-labelledby="titre-budget">
        <header className="config-section-head">
          <div>
            <h2 id="titre-budget" className="section-title">Budget</h2>
            <p className="muted" style={{ margin: 0 }}>Une dépense hors enveloppe et hors charge fixe au-delà de ce seuil est un achat ponctuel : l’écran Budget propose de la financer par un projet, de l’étaler, de la prendre sur l’épargne ou de la garder dans le mois.</p>
          </div>
        </header>
        <SeuilAchatPonctuel gestion={!!moi?.gestion} />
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

      {moi?.admin ? (
        <section id="instance" className="stack-lg" aria-labelledby="titre-instance">
          <header className="config-section-head">
            <div>
              <h2 id="titre-instance" className="section-title">Instance</h2>
              <p className="muted" style={{ margin: 0 }}>Vous administrez cette installation de Budgeto : qui peut s’inscrire, et les espaces qu’elle héberge.</p>
            </div>
          </header>
          <Instance moi={moi} />
        </section>
      ) : null}
    </main>
  );
}

/** Espace ouvert : son nom (modifiable par qui le gère) et la possibilité de le quitter. */
function EspaceCard({ moi, onChange }: { moi: Moi; onChange: () => void }) {
  const [nom, setNom] = useState(moi.espace?.nom ?? '');
  const [error, setError] = useState<string | null>(null);
  const [quitter, setQuitter] = useState(false);
  const modifie = nom.trim() !== '' && nom.trim() !== moi.espace?.nom;
  const run = async (fn: () => Promise<void>) => {
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const renommer = () =>
    run(async () => {
      await api('/api/espaces/courant', { method: 'PATCH', body: { nom: nom.trim() } });
      onChange();
    });
  const partir = () =>
    run(async () => {
      await api('/api/espaces/courant/moi', { method: 'DELETE' });
      window.location.hash = '#/accueil';
      window.location.reload();
    });
  return (
    <Panel title="Espace" icon="layers" subtitle="Comptes, catégories et budget de cet espace. Vous passez d’un espace à l’autre depuis le haut du menu.">
      <div className="stack">
        {moi.gestion ? (
          <form className="row" style={{ alignItems: 'flex-end' }} onSubmit={(e) => (e.preventDefault(), renommer())}>
            <Field label="Nom de l’espace" value={nom} onChange={(e) => setNom(e.target.value)} maxLength={60} />
            <Button type="submit" disabled={!modifie}>Renommer</Button>
          </form>
        ) : (
          <p style={{ margin: 0 }}><b>{moi.espace?.nom}</b></p>
        )}
        {moi.gestion ? (
          <div className="row" style={{ alignItems: 'center', flexWrap: 'wrap' }}>
            <a className="bd-btn bd-btn-secondary bd-btn-sm" href="/api/espaces/courant/export" download style={{ textDecoration: 'none' }}>
              <Icon name="download" /> Exporter l’espace
            </a>
            <span className="caption">Toutes ses données en JSON, sans les clés bancaires.</span>
          </div>
        ) : null}
        {error ? <Alert tone="danger" title="Action refusée">{error}</Alert> : null}
        {quitter ? (
          <Alert
            tone="warning"
            title="Quitter cet espace ?"
            action={
              <div className="row">
                <Button variant="quiet" onClick={() => setQuitter(false)}>Annuler</Button>
                <Button onClick={partir}>Quitter</Button>
              </div>
            }
          >
            Vous ne le verrez plus ; il faudra une nouvelle invitation pour y revenir. Votre connexion et vos autres espaces sont conservés.
          </Alert>
        ) : (
          <div>
            <Button variant="quiet" size="sm" icon="logout" onClick={() => setQuitter(true)}>Quitter cet espace</Button>
          </div>
        )}
      </div>
    </Panel>
  );
}

interface Membre {
  id: number;
  nom: string;
  utilisateur: { id: number; gestion: number; consultation: number; passkeys: number; derniere_connexion: string | null } | null;
  invitation: { id: number; expires_at: string; consultation: number } | null;
}

/** Durée restante d'une invitation (« 47 h », « 20 min »). */
function restant(utc: string) {
  const ms = Date.parse(utc.replace(' ', 'T') + 'Z') - Date.now();
  if (ms <= 0) return 'expirée';
  const h = Math.floor(ms / 3600000);
  return h >= 1 ? `${h} h` : `${Math.max(1, Math.round(ms / 60000))} min`;
}

type RoleInvite = 'consultation' | 'membre';
const ROLES_INVITE: { value: RoleInvite; label: string; aide: string }[] = [
  { value: 'consultation', label: 'Consultation', aide: 'Voit les comptes partagés avec lui et leur budget, sans rien pouvoir modifier.' },
  { value: 'membre', label: 'Membre', aide: 'Voit les comptes partagés et modifie ce qu’il voit (catégories, budget, imports de ses comptes).' },
];
const ROLES = [
  { value: 'consultation', label: 'Consultation' },
  { value: 'membre', label: 'Membre' },
  { value: 'gestion', label: 'Gère l’espace' },
];
const roleDe = (u: { gestion: number; consultation: number }) => (u.gestion ? 'gestion' : u.consultation ? 'consultation' : 'membre');

function Membres({ moi, personnes, organisation, onChange }: { moi: Moi | null; personnes: Personne[]; organisation: 'commun' | 'separe'; onChange: () => void }) {
  const membres = useApi<{ moi: number; gestion: number; membres: Membre[] }>(`/api/foyer/membres?n=${personnes.length}`);
  const [lien, setLien] = useState<{ nom: string; lien: string; expires_at: string } | null>(null);
  const [copie, setCopie] = useState(false);
  const [retirer, setRetirer] = useState<Membre | null>(null);
  const [choix, setChoix] = useState('');
  // Invitation en préparation : la personne et le rôle qu'elle aura.
  const [aInviter, setAInviter] = useState<{ membre: Membre; role: RoleInvite } | null>(null);
  const { error, run } = useSave(() => (membres.reload(), onChange()));
  const gestion = !!membres.data?.gestion;
  const nbGestion = membres.data?.membres.filter((m) => m.utilisateur?.gestion).length ?? 0;

  const inviter = (m: Membre, role: RoleInvite) =>
    run(async () => {
      const r = await api<{ lien: string; expires_at: string }>('/api/foyer/invitations', { body: { personne_id: m.id, role } });
      setCopie(false);
      setAInviter(null);
      setLien({ nom: m.nom, ...r });
    });
  const changerRole = (u: NonNullable<Membre['utilisateur']>, role: string) => run(() => api(`/api/foyer/membres/${u.id}`, { method: 'PATCH', body: { role } }));
  const copier = async () => {
    try {
      await navigator.clipboard.writeText(lien!.lien);
      setCopie(true);
    } catch {
      /* copie refusée : le lien reste affiché, à sélectionner */
    }
  };

  return (
    <Panel title="Membres" icon="users" subtitle={gestion ? 'Vous gérez le foyer : vous invitez et retirez les membres.' : 'Seuls les membres qui gèrent le foyer invitent ou retirent quelqu’un.'}>
      <div className="stack">
        {moi && moi.personne_id == null ? (
          <Alert tone="info" title="Qui êtes-vous dans le foyer ?">
            <div className="stack" style={{ marginTop: 8 }}>
              <span>Choisissez votre personne pour activer la vue Moi.</span>
              {moi.libres.length ? (
                <div className="row" style={{ flexWrap: 'wrap' }}>
                  <SelectField
                    label="Je suis"
                    value={choix}
                    onChange={(e) => setChoix(e.target.value)}
                    options={[{ value: '', label: 'Choisir…' }, ...moi.libres.map((p) => ({ value: String(p.id), label: p.nom }))]}
                  />
                  <Button variant="primary" disabled={!choix} onClick={() => run(() => api('/api/moi', { method: 'PATCH', body: { personne_id: Number(choix) } }))}>
                    Valider
                  </Button>
                </div>
              ) : (
                <span className="caption">Ajoutez d’abord votre prénom dans « Personnes du foyer ».</span>
              )}
            </div>
          </Alert>
        ) : null}
        {(membres.data?.membres ?? []).map((m, i) => {
          const u = m.utilisateur;
          const vous = u?.id === membres.data?.moi;
          return (
            <div key={m.id} className="row config-line membre-line">
              <div className="row" style={{ gap: 10, minWidth: 0, flex: 1 }}>
                <PersonTag name={m.nom} index={i} label={vous ? `${m.nom} (vous)` : m.nom} />
                {u ? (
                  <span className="caption">
                    {u.passkeys} passkey{u.passkeys > 1 ? 's' : ''}
                    {u.derniere_connexion ? ` · connecté le ${formatDate(u.derniere_connexion.slice(0, 10))}` : ''}
                  </span>
                ) : m.invitation ? (
                  <span className="caption">
                    Invitation {m.invitation.consultation ? 'en consultation ' : ''}envoyée, valable encore {restant(m.invitation.expires_at)}
                  </span>
                ) : (
                  <span className="caption">Pas de connexion</span>
                )}
              </div>
              <div className="row" style={{ gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                {gestion && u && !vous ? (
                  <>
                    <select
                      className="bd-input membre-role"
                      aria-label={`Rôle de ${m.nom}`}
                      value={roleDe(u)}
                      onChange={(e) => changerRole(u, e.target.value)}
                    >
                      {ROLES.map((r) => (
                        <option key={r.value} value={r.value}>{r.label}</option>
                      ))}
                    </select>
                    <Button size="sm" variant="quiet" onClick={() => setRetirer(m)}>Retirer l’accès</Button>
                  </>
                ) : u ? (
                  <Badge tone={u.gestion ? 'brand' : u.consultation ? 'neutral' : 'credit'}>{ROLES.find((r) => r.value === roleDe(u))!.label}</Badge>
                ) : m.invitation ? (
                  <Badge tone="warning">Invité</Badge>
                ) : null}
                {gestion && vous && u?.gestion && nbGestion > 1 ? (
                  <Button size="sm" variant="quiet" onClick={() => run(() => api(`/api/foyer/membres/${u.id}`, { method: 'PATCH', body: { gestion: false } }))}>
                    Ne plus gérer
                  </Button>
                ) : null}
                {gestion && !u ? (
                  <>
                    {m.invitation ? (
                      <Button size="sm" variant="quiet" onClick={() => run(() => api(`/api/foyer/invitations/${m.invitation!.id}`, { method: 'DELETE' }))}>Annuler</Button>
                    ) : null}
                    <Button size="sm" icon="send" onClick={() => setAInviter({ membre: m, role: 'consultation' })}>{m.invitation ? 'Nouveau lien' : 'Inviter'}</Button>
                  </>
                ) : null}
              </div>
            </div>
          );
        })}
        {!membres.data?.membres.length ? <span className="muted">Ajoutez d’abord les personnes du foyer ci-dessus.</span> : null}
        {(membres.data?.membres.length ?? 0) > 1 ? (
          <div className="foyer-orga" style={{ borderTop: '1px solid var(--line)', paddingTop: 12 }}>
            <div className="stack" style={{ gap: 2, minWidth: 0, flex: '1 1 260px' }}>
              <b>Organisation du foyer</b>
              <span className="caption">
                {organisation === 'separe'
                  ? 'Un nouveau compte personnel ne partage que ses totaux (solde et montants par catégorie). Chaque titulaire peut le changer compte par compte.'
                  : 'Un nouveau compte est visible en entier par tout le foyer. Chaque titulaire peut le changer compte par compte.'}
              </span>
            </div>
            {gestion ? (
              <Segmented
                label="Organisation du foyer"
                value={organisation}
                onChange={(o) => run(() => api('/api/foyer/organisation', { method: 'PUT', body: { organisation: o } }))}
                options={[
                  { value: 'commun', label: 'Tout en commun' },
                  { value: 'separe', label: 'Chacun ses comptes' },
                ]}
              />
            ) : (
              <Badge>{organisation === 'separe' ? 'Chacun ses comptes' : 'Tout en commun'}</Badge>
            )}
          </div>
        ) : null}
        {error ? <Alert tone="danger" title="Action impossible">{error}</Alert> : null}
      </div>
      {aInviter ? (
        <Modal title={`Inviter ${aInviter.membre.nom}`} subtitle="Un lien à usage unique, à lui envoyer. Ce rôle se change ensuite à tout moment." onClose={() => setAInviter(null)}>
          <div className="stack">
            <div className="stack" role="radiogroup" aria-label="Rôle">
              {ROLES_INVITE.map((r) => (
                <label key={r.value} className="role-choix">
                  <input type="radio" name="role" checked={aInviter.role === r.value} onChange={() => setAInviter({ ...aInviter, role: r.value })} />
                  <span>
                    <b>{r.label}</b>
                    <span className="caption">{r.aide}</span>
                  </span>
                </label>
              ))}
            </div>
            <div className="row row-end">
              <Button variant="quiet" onClick={() => setAInviter(null)}>Annuler</Button>
              <Button variant="primary" icon="send" onClick={() => inviter(aInviter.membre, aInviter.role)}>Créer le lien</Button>
            </div>
          </div>
        </Modal>
      ) : null}
      {lien ? (
        <Modal title={`Inviter ${lien.nom}`} subtitle={`Lien à usage unique, valable ${restant(lien.expires_at)}. Envoyez-le à ${lien.nom} par le moyen de votre choix.`} onClose={() => setLien(null)}>
          <div className="stack">
            <Field label="Lien d’invitation" value={lien.lien} readOnly onFocus={(e) => e.target.select()} />
            <p className="caption" style={{ margin: 0 }}>
              En l’ouvrant, {lien.nom} crée sa passkey, ou se connecte avec la sienne s’il utilise déjà Budgeto, et rejoint cet espace. Un nouveau lien remplace celui-ci.
            </p>
            <div className="row row-end">
              <Button variant="quiet" onClick={() => setLien(null)}>Fermer</Button>
              <Button variant="primary" icon={copie ? 'check' : 'copy'} onClick={copier}>{copie ? 'Lien copié' : 'Copier le lien'}</Button>
            </div>
          </div>
        </Modal>
      ) : null}
      {retirer ? (
        <Modal title={`Retirer l’accès de ${retirer.nom} ?`} subtitle="Il ne voit plus cet espace ; sa connexion et ses autres espaces restent. La personne, ses comptes et ses opérations restent ici." onClose={() => setRetirer(null)}>
          <div className="row row-end">
            <Button variant="quiet" onClick={() => setRetirer(null)}>Annuler</Button>
            <Button variant="danger" onClick={() => run(async () => (await api(`/api/foyer/membres/${retirer.utilisateur!.id}`, { method: 'DELETE' }), setRetirer(null)))}>
              Retirer l’accès
            </Button>
          </div>
        </Modal>
      ) : null}
    </Panel>
  );
}

/** Carte de synthèse des catégories ; un clic ouvre l'écran Catégories. */
function CategoriesCard({ nbCategories, nbParents }: { nbCategories: number; nbParents: number }) {
  const overview = useApi<{ compteurs: Record<string, number>; marchands: number; aValider: { operations: number; proposees: number } }>('/api/categorisation');
  const c = overview.data?.compteurs ?? {};
  const total = Object.values(c).reduce((s, n) => s + n, 0);
  const n = (k: string) => c[k] ?? 0;
  const pct = (v: number) => (total ? Math.round((v / total) * 100) : 0);
  const classees = total - n('aucune');
  const parts = [
    { k: 'marchand', label: 'validées par le carnet' },
    { k: 'compte', label: 'compte de passage' },
    { k: 'manual', label: 'à la main' },
    { k: 'import', label: 'proposées par la banque' },
    { k: 'annuaire', label: 'proposées par l’annuaire' },
    { k: 'mot', label: 'proposées d’après un mot' },
  ];
  const plural = (v: number, one: string, many = one + 's') => `${v.toLocaleString('fr-FR')} ${v > 1 ? many : one}`;
  return (
    <a className="bd-panel config-card" href="#/categories">
      <span className="config-card-head">
        <span className="bd-panel-ico" aria-hidden="true"><Icon name="tags" /></span>
        <span className="config-card-title">Catégories et marchands</span>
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
            {plural(nbParents, 'catégorie')} · {plural(nbCategories - nbParents, 'sous-catégorie')} · {plural(overview.data.marchands, 'marchand')} au carnet
          </span>
          {overview.data.aValider.operations ? (
            <span className="config-card-todo">
              <span className="bd-badge">{plural(overview.data.aValider.operations, 'opération')} à valider</span>
              {n('aucune') ? <span className="bd-badge">dont {n('aucune').toLocaleString('fr-FR')} sans catégorie</span> : null}
            </span>
          ) : null}
        </>
      ) : (
        <span className="muted">Chargement…</span>
      )}
    </a>
  );
}

/** Personnes du foyer : ajoutées, renommées et supprimées par les membres qui gèrent le foyer. */
function Personnes({ personnes, onChange, gestion }: { personnes: Personne[]; onChange: () => void; gestion: boolean }) {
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
      subtitle={
        gestion
          ? 'Prénoms ou libellés libres. Un compte avec plusieurs titulaires est un compte partagé.'
          : 'Un compte avec plusieurs titulaires est un compte partagé. Seuls les membres qui gèrent le foyer ajoutent ou modifient les personnes.'
      }
      actions={gestion ? <Button size="sm" icon="plus" onClick={() => setEditing({})}>Ajouter une personne</Button> : undefined}
    >
      {personnes.length ? (
        <div className="stack">
          {personnes.map((p) => (
            <div key={p.id} className="row config-line">
              <div className="stack" style={{ gap: 2, minWidth: 0 }}>
                <b>{p.nom}</b>
                <span className="caption">{usage(p.usage)}</span>
              </div>
              {gestion ? <Button size="sm" variant="quiet" onClick={() => setEditing(p)}>Modifier</Button> : null}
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
        <li><b>Virement reçu d’un autre compte</b> : le titulaire du compte d’où vient l’argent, qu’il soit importé ou non (un compte de passage, comme celui d’un proche). C’est ce qui montre qui alimente un compte partagé.</li>
        <li><b>Toute autre opération</b> : le titulaire du compte, s’il est seul.</li>
        <li>Sinon l’opération reste <b>partagée</b>.</li>
      </ol>
      <p className="caption" style={{ margin: '12px 0 0' }}>
        {multi
          ? 'Titulaires, porteurs et comptes de passage se règlent sur l’écran Comptes. Une opération peut aussi être rattachée à la main depuis son détail.'
          : 'Ajoutez une deuxième personne pour voir le filtre Personne dans Transactions et Analyse.'}
      </p>
    </Panel>
  );
}

interface EspaceInstance { id: number; nom: string; created_at: string; membres: number; gestionnaires: string | null; operations: number }
interface LienInscription { id: number; note: string | null; expires_at: string; used_at: string | null; inscrit: string | null; etat: 'actif' | 'utilise' | 'expire' }

/** Administration de l'instance : liens d'inscription et espaces hébergés. */
function Instance({ moi }: { moi: Moi }) {
  const espaces = useApi<{ inscriptionLibre: boolean; espaces: EspaceInstance[] }>('/api/admin/espaces');
  const liens = useApi<LienInscription[]>('/api/admin/inscriptions');
  const [note, setNote] = useState('');
  const [lien, setLien] = useState<{ lien: string; expires_at: string } | null>(null);
  const [copie, setCopie] = useState(false);
  const [supprimer, setSupprimer] = useState<EspaceInstance | null>(null);
  const [confirmation, setConfirmation] = useState('');
  const { error, run } = useSave(() => (espaces.reload(), liens.reload()));
  const creer = () =>
    run(async () => {
      setLien(await api<{ lien: string; expires_at: string }>('/api/admin/inscriptions', { body: { note: note.trim() || undefined } }));
      setCopie(false);
      setNote('');
    });
  const ETATS = { actif: 'Valable', utilise: 'Utilisé', expire: 'Expiré' } as const;

  return (
    <>
      <Panel
        title="Inscription"
        icon="key"
        subtitle={
          espaces.data?.inscriptionLibre
            ? 'Inscription libre ouverte (INSCRIPTION_LIBRE) : chacun peut créer son compte depuis la page de connexion. Les liens restent utilisables.'
            : 'Sur lien seulement : chaque lien crée un compte et son espace, une seule fois, pendant 7 jours. L’inscription libre s’active par INSCRIPTION_LIBRE=1.'
        }
      >
        <div className="stack">
          <form className="row" style={{ alignItems: 'flex-end', flexWrap: 'wrap' }} onSubmit={(e) => (e.preventDefault(), creer())}>
            <Field label="Pour qui (note pour vous)" value={note} onChange={(e) => setNote(e.target.value)} maxLength={80} placeholder="Camille" />
            <Button type="submit" icon="plus">Créer un lien d’inscription</Button>
          </form>
          {lien ? (
            <Alert tone="success" title="Lien créé, à envoyer">
              <div className="stack" style={{ marginTop: 8 }}>
                <Field label="Lien d’inscription" value={lien.lien} readOnly onFocus={(e) => e.target.select()} />
                <div>
                  <Button
                    size="sm"
                    icon={copie ? 'check' : 'copy'}
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(lien.lien);
                        setCopie(true);
                      } catch {
                        /* le lien reste affiché */
                      }
                    }}
                  >
                    {copie ? 'Lien copié' : 'Copier le lien'}
                  </Button>
                </div>
              </div>
            </Alert>
          ) : null}
          {(liens.data ?? []).map((l) => (
            <div key={l.id} className="row config-line">
              <div className="stack" style={{ gap: 2, flex: 1, minWidth: 0 }}>
                <b>{l.note || 'Lien sans note'}</b>
                <span className="caption">
                  {l.etat === 'utilise' ? `Utilisé par ${l.inscrit ?? 'un compte supprimé'}` : l.etat === 'actif' ? `Valable encore ${restant(l.expires_at)}` : 'Expiré'}
                </span>
              </div>
              <Badge tone={l.etat === 'actif' ? 'brand' : l.etat === 'utilise' ? 'credit' : 'neutral'}>{ETATS[l.etat]}</Badge>
              {l.etat === 'actif' ? (
                <Button size="sm" variant="quiet" onClick={() => run(() => api(`/api/admin/inscriptions/${l.id}`, { method: 'DELETE' }))}>Annuler</Button>
              ) : null}
            </div>
          ))}
        </div>
      </Panel>
      <Panel title="Espaces" icon="layers" subtitle="Les espaces de l’instance. Vous ne voyez pas leurs données, seulement leur volume.">
        <div className="stack">
          {(espaces.data?.espaces ?? []).map((e) => (
            <div key={e.id} className="row config-line">
              <div className="stack" style={{ gap: 2, flex: 1, minWidth: 0 }}>
                <b>
                  {e.nom}
                  {e.id === moi.espace?.id ? ' (ouvert)' : ''}
                </b>
                <span className="caption">
                  {e.gestionnaires ? `Géré par ${e.gestionnaires}` : 'Sans gestionnaire'} · {e.membres} membre{e.membres > 1 ? 's' : ''} ·{' '}
                  {e.operations.toLocaleString('fr-FR')} opération{e.operations > 1 ? 's' : ''} · créé le {formatDate(e.created_at.slice(0, 10))}
                </span>
              </div>
              <Button size="sm" variant="quiet" icon="trash" onClick={() => (setSupprimer(e), setConfirmation(''))}>Supprimer</Button>
            </div>
          ))}
          {error ? <Alert tone="danger" title="Action impossible">{error}</Alert> : null}
        </div>
      </Panel>
      {supprimer ? (
        <Modal
          title={`Supprimer « ${supprimer.nom} » ?`}
          subtitle="Ses comptes, opérations, catégories et budget sont effacés définitivement. Ses membres gardent leur connexion et leurs autres espaces."
          onClose={() => setSupprimer(null)}
        >
          <form
            className="stack"
            onSubmit={(ev) => (
              ev.preventDefault(),
              run(async () => {
                await api(`/api/admin/espaces/${supprimer.id}`, { method: 'DELETE', body: { confirmation } });
                setSupprimer(null);
                if (supprimer.id === moi.espace?.id) window.location.reload();
              })
            )}
          >
            <Field label={`Saisissez « ${supprimer.nom} » pour confirmer`} value={confirmation} onChange={(ev) => setConfirmation(ev.target.value)} autoComplete="off" />
            <div className="row row-end">
              <Button variant="quiet" onClick={() => setSupprimer(null)}>Annuler</Button>
              <Button variant="danger" type="submit" disabled={confirmation.trim() !== supprimer.nom}>Supprimer l’espace</Button>
            </div>
          </form>
        </Modal>
      ) : null}
    </>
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

/** Seuil d'un achat ponctuel (écran Budget, « À traiter »). */
function SeuilAchatPonctuel({ gestion }: { gestion: boolean }) {
  const r = useApi<{ seuil: number }>('/api/budget/reglages');
  const [valeur, setValeur] = useState<string | null>(null);
  const [etat, setEtat] = useState<string | null>(null);
  const courant = valeur ?? (r.data ? String(r.data.seuil / 100) : '');
  const save = async () => {
    const c = parseCents(courant);
    if (c == null || c < 100) return setEtat('Montant illisible (1 € au moins).');
    try {
      await api('/api/budget/reglages', { method: 'PUT', body: { seuil: c } });
      setValeur(null);
      setEtat('Enregistré.');
      r.reload();
    } catch (e) {
      setEtat((e as Error).message);
    }
  };
  return (
    <Panel title="Achats ponctuels" icon="layers">
      {!gestion ? (
        <p className="muted" style={{ margin: 0 }}>
          Une dépense de {r.data ? formatCents(r.data.seuil) : '…'} ou plus est proposée comme achat ponctuel. Seuls les membres qui gèrent le foyer changent ce seuil.
        </p>
      ) : (
      <div className="row" style={{ alignItems: 'flex-end' }}>
        <Field label="Seuil (par défaut 200 €)" amount inputMode="decimal" value={courant} onChange={(e) => (setValeur(e.target.value), setEtat(null))} />
        <Button onClick={save} disabled={valeur == null}>
          Enregistrer
        </Button>
        {etat ? <span className="caption">{etat}</span> : null}
      </div>
      )}
    </Panel>
  );
}
