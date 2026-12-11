import { useEffect, useState } from 'react';
import { startRegistration } from '@simplewebauthn/browser';
import { api, type Moi } from '../api';
import type { ScreenProps } from '../App';
import { Alert, Badge, Button, Field, Icon, Panel, PersonTag, RowMenu, Segmented, SelectField, type IconName, type RowMenuItem } from '../ds';
import { ChevronRight } from 'lucide-react';
import { formatCents, formatDate, parseCents, todayIso } from '../format';
import { useApi } from '../hooks';
import { Modal } from '../Modal';
import { RecoveryCodes } from './RecoveryCodes';
import type { EspaceResume } from './Espaces';
import { useSave } from './Tables';

/**
 * Configuration, en onglets par portée :
 * - Cet espace : son nom, ses personnes et leur accès (connexion, rôle, invitation), l'organisation des nouveaux comptes ;
 * - Ma connexion : ce qui suit l'utilisateur d'un espace à l'autre (passkeys, codes, ses espaces) ;
 * - Budget et catégories : réglages de l'espace hors personnes ;
 * - Instance (administrateur) : les espaces hébergés et les liens d'inscription, en une liste.
 * Les comptes et cartes se règlent sur l'écran Comptes.
 */

interface Personne { id: number; nom: string; ordre: number; usage: { comptes: number; cartes: number; charges: number; transactions: number } }

type Onglet = 'espace' | 'connexion' | 'reglages' | 'instance';
/** Anciennes ancres (`voir=foyer`, `membres`, `securite`…) : elles ouvrent l'onglet qui les contient désormais. */
const ONGLET_DE: Record<string, Onglet> = {
  espace: 'espace', foyer: 'espace', membres: 'espace', personnes: 'espace',
  connexion: 'connexion', securite: 'connexion',
  reglages: 'reglages', budget: 'reglages', categories: 'reglages',
  instance: 'instance', inscription: 'instance',
};

export function Configuration({ meta, refreshMeta, params, moi, refreshMoi }: ScreenProps) {
  const voir = params.get('voir') ?? '';
  const onglets: { id: Onglet; label: string; icon: IconName }[] = [
    { id: 'espace', label: 'Cet espace', icon: 'layers' },
    { id: 'connexion', label: 'Ma connexion', icon: 'key' },
    { id: 'reglages', label: 'Budget et catégories', icon: 'tags' },
    ...(moi?.admin ? [{ id: 'instance' as const, label: 'Instance', icon: 'server' as IconName }] : []),
  ];
  const demande = ONGLET_DE[voir] ?? 'espace';
  const onglet = onglets.some((o) => o.id === demande) ? demande : 'espace';

  return (
    <main className="main">
      <header className="page-head">
        <div className="page-head-text">
          <h1 className="page-title">Configuration</h1>
          <p className="page-sub">Ce qui vaut pour cet espace, pour vous, et pour l’installation. Les comptes et cartes ont leur propre écran.</p>
        </div>
        <div className="page-actions">
          <a className="bd-btn bd-btn-secondary" href="#/comptes" style={{ textDecoration: 'none' }}>Comptes et cartes</a>
        </div>
      </header>

      <nav className="config-onglets" role="tablist" aria-label="Portée des réglages">
        {onglets.map((o) => (
          <a
            key={o.id}
            role="tab"
            id={`onglet-${o.id}`}
            aria-selected={o.id === onglet}
            aria-controls="config-panneau"
            href={`#/configuration?voir=${o.id}`}
            className="config-onglet"
          >
            <Icon name={o.icon} />
            {o.label}
          </a>
        ))}
      </nav>

      <div id="config-panneau" role="tabpanel" aria-labelledby={`onglet-${onglet}`} className="stack-lg">
        {onglet === 'espace' ? <CetEspace moi={moi} organisation={meta?.organisation ?? 'commun'} onChange={() => (refreshMeta(), refreshMoi())} /> : null}
        {onglet === 'connexion' ? (
          <>
            <Security />
            <MesEspaces />
          </>
        ) : null}
        {onglet === 'reglages' ? (
          <>
            <section className="stack" aria-labelledby="titre-budget">
              <header className="config-section-head">
                <div>
                  <h2 id="titre-budget" className="section-title">Budget</h2>
                  <p className="muted" style={{ margin: 0 }}>Une dépense hors enveloppe et hors charge fixe au-delà de ce seuil est un achat ponctuel : l’écran Budget propose de la financer par un projet, de l’étaler, de la prendre sur l’épargne ou de la garder dans le mois.</p>
                </div>
              </header>
              <SeuilAchatPonctuel gestion={!!moi?.gestion} />
            </section>
            <section className="stack" aria-labelledby="titre-categories">
              <header className="config-section-head">
                <h2 id="titre-categories" className="section-title">Catégories</h2>
              </header>
              <CategoriesCard nbCategories={meta?.categories.length ?? 0} nbParents={meta?.categories.filter((c) => c.parent_id === null).length ?? 0} />
            </section>
          </>
        ) : null}
        {onglet === 'instance' && moi?.admin ? <Instance moi={moi} /> : null}
      </div>
    </main>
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
  if (h >= 48) return `${Math.round(h / 24)} j`;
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


/** Personne de l'espace avec son accès : la liste « Personnes du foyer » et la liste « Membres » réunies. */
type Ligne = Membre & { usage: Personne['usage'] | null };

/**
 * Onglet « Cet espace » : une seule carte, titrée du nom de l'espace (renommer, exporter, quitter), avec une ligne par
 * personne (son usage, sa connexion, son accès) et l'organisation des nouveaux comptes.
 */
function CetEspace({ moi, organisation, onChange }: { moi: Moi | null; organisation: 'commun' | 'separe'; onChange: () => void }) {
  const personnes = useApi<Personne[]>('/api/personnes');
  const membres = useApi<{ moi: number; gestion: number; membres: Membre[] }>(`/api/foyer/membres?n=${personnes.data?.length ?? 0}`);
  const [lien, setLien] = useState<{ nom: string; lien: string; expires_at: string } | null>(null);
  const [copie, setCopie] = useState(false);
  const [retirer, setRetirer] = useState<Membre | null>(null);
  const [choix, setChoix] = useState('');
  const [aInviter, setAInviter] = useState<{ membre: Membre; role: RoleInvite } | null>(null);
  const [editing, setEditing] = useState<Partial<Personne> | null>(null);
  const [renommer, setRenommer] = useState(false);
  const [quitter, setQuitter] = useState(false);
  const recharger = () => (personnes.reload(), membres.reload(), onChange());
  const { error, run } = useSave(recharger);
  const gestion = !!moi?.gestion;
  const nbGestion = membres.data?.membres.filter((m) => m.utilisateur?.gestion).length ?? 0;

  const usages = new Map((personnes.data ?? []).map((p) => [p.id, p]));
  const lignes: Ligne[] = (membres.data?.membres ?? []).map((m) => ({ ...m, usage: usages.get(m.id)?.usage ?? null }));
  const nbConnexions = lignes.filter((l) => l.utilisateur).length;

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
  const partir = () =>
    run(async () => {
      await api('/api/espaces/courant/moi', { method: 'DELETE' });
      window.location.hash = '#/accueil';
      window.location.reload();
    });

  const nomEspace = moi?.espace?.nom ?? 'Espace';
  const sousTitre = `${pluriel(lignes.length, 'personne')}${lignes.length ? `, dont ${nbConnexions} avec une connexion` : ''}. Vous changez d’espace depuis le haut du menu.`;

  return (
    <>
      <Panel
        title={nomEspace}
        icon="layers"
        subtitle={sousTitre}
        actions={
          <>
            {gestion ? <Button size="sm" variant="quiet" icon="pencil" onClick={() => setRenommer(true)} aria-label="Renommer l’espace">Renommer</Button> : null}
            {gestion ? (
              <a className="bd-btn bd-btn-quiet bd-btn-sm" href="/api/espaces/courant/export" download title="Toutes ses données en JSON, sans les clés bancaires" style={{ textDecoration: 'none' }}>
                <Icon name="download" /> Exporter
              </a>
            ) : null}
            <Button size="sm" variant="quiet" icon="logout" onClick={() => setQuitter(true)}>Quitter l’espace</Button>
            {gestion ? <Button size="sm" icon="plus" onClick={() => setEditing({})}>Ajouter une personne</Button> : null}
          </>
        }
      >
        <div className="stack">
          {moi && moi.personne_id == null ? (
            <Alert tone="info" title="Qui êtes-vous dans l’espace ?">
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
                  <span className="caption">Ajoutez d’abord votre prénom avec « Ajouter une personne ».</span>
                )}
              </div>
            </Alert>
          ) : null}

          {lignes.length ? (
            <div className="acces-liste" role="table" aria-label="Personnes et accès">
              <div className="acces-ligne acces-entete caption" role="row">
                <span role="columnheader">Personne</span>
                <span role="columnheader">Connexion</span>
                <span role="columnheader">Accès à l’espace</span>
              </div>
              {lignes.map((m, i) => {
                const u = m.utilisateur;
                const vous = !!u && u.id === membres.data?.moi;
                const menu: RowMenuItem[] = [];
                if (gestion) menu.push({ label: 'Renommer', icon: 'pencil', onClick: () => setEditing(usages.get(m.id) ?? { id: m.id, nom: m.nom }) });
                if (gestion && !u && m.invitation) {
                  menu.push({ label: 'Nouveau lien', icon: 'send', onClick: () => setAInviter({ membre: m, role: m.invitation!.consultation ? 'consultation' : 'membre' }) });
                  menu.push({ label: 'Annuler l’invitation', icon: 'x', onClick: () => run(() => api(`/api/foyer/invitations/${m.invitation!.id}`, { method: 'DELETE' })) });
                }
                if (gestion && u && !vous) menu.push({ label: 'Retirer l’accès', icon: 'logout', onClick: () => setRetirer(m) });
                if (gestion && vous && u?.gestion && nbGestion > 1)
                  menu.push({ label: 'Ne plus gérer l’espace', icon: 'user', onClick: () => run(() => api(`/api/foyer/membres/${u.id}`, { method: 'PATCH', body: { gestion: false } })) });
                return (
                  <div key={m.id} className="acces-ligne" role="row">
                    <div className="acces-qui" role="cell">
                      <PersonTag name={m.nom} index={i} label={vous ? `${m.nom} (vous)` : m.nom} />
                      <span className="caption">{m.usage ? usageTexte(m.usage) : ''}</span>
                    </div>
                    <div className="acces-cnx caption" role="cell">
                      {u ? (
                        <>
                          {pluriel(u.passkeys, 'passkey')}
                          {u.derniere_connexion ? ` · connecté le ${formatDate(u.derniere_connexion.slice(0, 10))}` : ''}
                        </>
                      ) : m.invitation ? (
                        `Lien envoyé, valable encore ${restant(m.invitation.expires_at)}`
                      ) : (
                        'Pas de connexion'
                      )}
                    </div>
                    <div className="acces-role" role="cell">
                      {gestion && u && !vous ? (
                        <select className="bd-input membre-role" aria-label={`Rôle de ${m.nom}`} value={roleDe(u)} onChange={(e) => changerRole(u, e.target.value)}>
                          {ROLES.map((r) => (
                            <option key={r.value} value={r.value}>{r.label}</option>
                          ))}
                        </select>
                      ) : u ? (
                        <Badge tone={u.gestion ? 'brand' : u.consultation ? 'neutral' : 'credit'}>{ROLES.find((r) => r.value === roleDe(u))!.label}</Badge>
                      ) : m.invitation ? (
                        <Badge tone="warning">Invité{m.invitation.consultation ? ' en consultation' : ''}</Badge>
                      ) : gestion ? (
                        <Button size="sm" icon="send" onClick={() => setAInviter({ membre: m, role: 'consultation' })}>Inviter</Button>
                      ) : null}
                      {menu.length ? <RowMenu label={`Actions pour ${m.nom}`} items={menu} /> : <span className="acces-menu-vide" aria-hidden="true" />}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <Alert tone="info" title="Aucune personne dans cet espace">
              Ajoutez les personnes de l’espace (par exemple vous et la personne avec qui vous partagez un compte commun) : elles sont titulaires des comptes,
              porteuses des cartes et ont leur part des charges fixes.
            </Alert>
          )}

          {lignes.length > 1 ? (
            <div className="foyer-orga acces-orga">
              <div className="stack" style={{ gap: 2, minWidth: 0, flex: '1 1 260px' }}>
                <b>Nouveaux comptes</b>
                <span className="caption">
                  {organisation === 'separe'
                    ? 'Un nouveau compte personnel ne partage que ses totaux (solde et montants par catégorie). Chaque titulaire peut le changer compte par compte.'
                    : 'Un nouveau compte est visible en entier par tout l’espace. Chaque titulaire peut le changer compte par compte.'}
                </span>
              </div>
              {gestion ? (
                <Segmented
                  label="Organisation de l’espace"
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

          <details className="acces-rattachement">
            <summary>
              <Icon name="info" /> Comment une opération reçoit sa personne
            </summary>
            <ol>
              <li><b>Paiement par carte</b> : le porteur de la carte.</li>
              <li><b>Virement reçu d’un autre compte</b> : le titulaire du compte d’où vient l’argent, qu’il soit importé ou non (un compte de passage, comme celui d’un proche). C’est ce qui montre qui alimente un compte partagé.</li>
              <li><b>Toute autre opération</b> : le titulaire du compte, s’il est seul.</li>
              <li>Sinon l’opération reste <b>partagée</b>.</li>
            </ol>
            <p className="caption" style={{ margin: 0 }}>
              {lignes.length > 1
                ? 'Titulaires, porteurs et comptes de passage se règlent sur l’écran Comptes. Une opération peut aussi être rattachée à la main depuis son détail.'
                : 'Ajoutez une deuxième personne pour voir le filtre Personne dans Transactions et Analyse.'}
            </p>
          </details>
          {error ? <Alert tone="danger" title="Action impossible">{error}</Alert> : null}
        </div>
      </Panel>

      {editing ? <PersonneDialog personne={editing} onClose={() => setEditing(null)} onSaved={() => (setEditing(null), recharger())} /> : null}
      {renommer && moi?.espace ? <RenommerEspace nom={moi.espace.nom} onClose={() => setRenommer(false)} onSaved={() => (setRenommer(false), onChange())} /> : null}
      {quitter ? (
        <Modal title={`Quitter « ${nomEspace} » ?`} subtitle="Vous ne le verrez plus ; il faudra une nouvelle invitation pour y revenir. Votre connexion et vos autres espaces sont conservés." onClose={() => setQuitter(false)}>
          <div className="row row-end">
            <Button variant="quiet" onClick={() => setQuitter(false)}>Annuler</Button>
            <Button variant="danger" icon="logout" onClick={partir}>Quitter l’espace</Button>
          </div>
        </Modal>
      ) : null}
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
    </>
  );
}

const pluriel = (v: number, un: string, plusieurs = un + 's') => `${v.toLocaleString('fr-FR')} ${v > 1 ? plusieurs : un}`;

function usageTexte(u: Personne['usage']) {
  return (
    [
      u.comptes ? pluriel(u.comptes, 'compte') : null,
      u.cartes ? pluriel(u.cartes, 'carte') : null,
      u.charges ? pluriel(u.charges, 'charge fixe', 'charges fixes') : null,
      u.transactions ? pluriel(u.transactions, 'opération') : null,
    ]
      .filter(Boolean)
      .join(' · ') || 'Pas encore utilisée'
  );
}

function RenommerEspace({ nom, onClose, onSaved }: { nom: string; onClose: () => void; onSaved: () => void }) {
  const [valeur, setValeur] = useState(nom);
  const { error, run } = useSave(onSaved);
  const ok = valeur.trim() !== '' && valeur.trim() !== nom;
  return (
    <Modal title="Renommer l’espace" onClose={onClose}>
      <form className="stack" onSubmit={(e) => (e.preventDefault(), ok && run(() => api('/api/espaces/courant', { method: 'PATCH', body: { nom: valeur.trim() } })))}>
        <Field label="Nom de l’espace" value={valeur} onChange={(e) => setValeur(e.target.value)} maxLength={60} autoFocus />
        {error ? <Alert tone="danger" title="Nom refusé">{error}</Alert> : null}
        <div className="row row-end">
          <Button variant="quiet" onClick={onClose}>Annuler</Button>
          <Button type="submit" variant="primary" disabled={!ok}>Renommer</Button>
        </div>
      </form>
    </Modal>
  );
}

/** Onglet « Ma connexion » : les espaces où l'utilisateur entre avec cette connexion. */
function MesEspaces() {
  const r = useApi<{ espaces: EspaceResume[] }>('/api/espaces');
  const espaces = r.data?.espaces ?? [];
  return (
    <Panel title="Mes espaces" icon="layers" subtitle="Votre connexion vous ouvre ces espaces. Vous passez de l’un à l’autre, ou en créez un, depuis le haut du menu.">
      <div className="stack">
        {espaces.map((e) => (
          <div key={e.id} className="row config-line">
            <div className="stack" style={{ gap: 2, minWidth: 0 }}>
              <b>{e.nom}{e.courant ? ' (ouvert)' : ''}</b>
              <span className="caption">{pluriel(e.membres, 'membre')}</span>
            </div>
            {e.gestion ? <Badge tone="brand">Vous le gérez</Badge> : null}
          </div>
        ))}
        {r.data && !espaces.length ? <span className="muted">Aucun espace.</span> : null}
      </div>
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
        <span className="config-card-title">Catégories et tiers</span>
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
            {plural(nbParents, 'catégorie')} · {plural(nbCategories - nbParents, 'sous-catégorie')} · {plural(overview.data.marchands, 'tiers', 'tiers')} au carnet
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

interface EspaceInstance { id: number; nom: string; created_at: string; membres: number; gestionnaires: string | null; operations: number }
interface LienInscription { id: number; note: string | null; expires_at: string; used_at: string | null; inscrit: string | null; etat: 'actif' | 'utilise' | 'expire' }


/**
 * Onglet « Instance » (administrateur) : une seule liste, les espaces hébergés puis les liens d'inscription. Un lien
 * d'inscription crée une connexion et son espace : c'est un espace à venir.
 */
function Instance({ moi }: { moi: Moi }) {
  const espaces = useApi<{ inscriptionLibre: boolean; espaces: EspaceInstance[] }>('/api/admin/espaces');
  const liens = useApi<LienInscription[]>('/api/admin/inscriptions');
  const [creer, setCreer] = useState(false);
  const [note, setNote] = useState('');
  const [lien, setLien] = useState<{ lien: string; expires_at: string } | null>(null);
  const [copie, setCopie] = useState(false);
  const [supprimer, setSupprimer] = useState<EspaceInstance | null>(null);
  const [confirmation, setConfirmation] = useState('');
  const { error, run } = useSave(() => (espaces.reload(), liens.reload()));
  const creerLien = () =>
    run(async () => {
      setLien(await api<{ lien: string; expires_at: string }>('/api/admin/inscriptions', { body: { note: note.trim() || undefined } }));
      setCopie(false);
      setNote('');
    });
  const ETATS = { actif: 'En attente', utilise: 'Utilisé', expire: 'Expiré' } as const;
  // Les liens utilisés ou expirés restent visibles, après les liens en attente.
  const ordre = { actif: 0, utilise: 1, expire: 2 } as const;
  const tousLiens = [...(liens.data ?? [])].sort((a, b) => ordre[a.etat] - ordre[b.etat]);

  return (
    <>
      <Panel
        title="Espaces de l’instance"
        icon="server"
        subtitle="Vous administrez cette installation de Budgeto. Vous voyez le volume des espaces, jamais leurs données."
        actions={<Button size="sm" icon="plus" onClick={() => (setCreer(true), setLien(null), setNote(''))}>Créer un lien d’inscription</Button>}
      >
        <div className="stack">
          <div className="inscription-mode caption">
            {espaces.data?.inscriptionLibre ? (
              <><b>Inscription libre ouverte</b> (INSCRIPTION_LIBRE) : chacun peut créer sa connexion et son espace depuis la page de connexion. Les liens restent utilisables.</>
            ) : (
              <><b>Inscription sur lien seulement.</b> Chaque lien crée une connexion et son espace, une seule fois, pendant 7 jours. L’inscription libre s’active par INSCRIPTION_LIBRE=1.</>
            )}
          </div>
          {(espaces.data?.espaces ?? []).map((e) => (
            <div key={`e${e.id}`} className="row config-line">
              <div className="stack" style={{ gap: 2, flex: 1, minWidth: 0 }}>
                <b className="row" style={{ gap: 6 }}>
                  <Icon name="layers" /> {e.nom}
                  {e.id === moi.espace?.id ? ' (ouvert)' : ''}
                </b>
                <span className="caption">
                  {e.gestionnaires ? `Géré par ${e.gestionnaires}` : 'Sans gestionnaire'} · {pluriel(e.membres, 'membre')} · {pluriel(e.operations, 'opération')} · créé le{' '}
                  {formatDate(e.created_at.slice(0, 10))}
                </span>
              </div>
              <Badge tone="credit">Espace</Badge>
              <RowMenu label={`Actions pour ${e.nom}`} items={[{ label: 'Supprimer l’espace', icon: 'trash', onClick: () => (setSupprimer(e), setConfirmation('')) }]} />
            </div>
          ))}
          {tousLiens.map((l) => (
            <div key={`l${l.id}`} className="row config-line">
              <div className="stack" style={{ gap: 2, flex: 1, minWidth: 0 }}>
                <b className="row" style={{ gap: 6 }}>
                  <Icon name="link" /> {l.note || 'Lien sans note'}
                </b>
                <span className="caption">
                  Lien d’inscription ·{' '}
                  {l.etat === 'utilise' ? `utilisé par ${l.inscrit ?? 'un compte supprimé'}` : l.etat === 'actif' ? `valable encore ${restant(l.expires_at)}` : 'expiré'}
                </span>
              </div>
              <Badge tone={l.etat === 'actif' ? 'brand' : 'neutral'}>{ETATS[l.etat]}</Badge>
              {l.etat === 'actif' ? (
                <RowMenu label={`Actions pour ${l.note || 'ce lien'}`} items={[{ label: 'Annuler le lien', icon: 'x', onClick: () => run(() => api(`/api/admin/inscriptions/${l.id}`, { method: 'DELETE' })) }]} />
              ) : (
                <span className="acces-menu-vide" aria-hidden="true" />
              )}
            </div>
          ))}
          {error ? <Alert tone="danger" title="Action impossible">{error}</Alert> : null}
        </div>
      </Panel>
      {creer ? (
        <Modal title="Créer un lien d’inscription" subtitle="Il crée une connexion et son espace, une seule fois, pendant 7 jours." onClose={() => setCreer(false)}>
          {lien ? (
            <div className="stack">
              <Field label="Lien d’inscription" value={lien.lien} readOnly onFocus={(e) => e.target.select()} />
              <div className="row row-end">
                <Button variant="quiet" onClick={() => setCreer(false)}>Fermer</Button>
                <Button
                  variant="primary"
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
          ) : (
            <form className="stack" onSubmit={(e) => (e.preventDefault(), creerLien())}>
              <Field label="Pour qui (note pour vous)" value={note} onChange={(e) => setNote(e.target.value)} maxLength={80} autoFocus />
              {error ? <Alert tone="danger" title="Lien non créé">{error}</Alert> : null}
              <div className="row row-end">
                <Button variant="quiet" onClick={() => setCreer(false)}>Annuler</Button>
                <Button type="submit" variant="primary" icon="plus">Créer le lien</Button>
              </div>
            </form>
          )}
        </Modal>
      ) : null}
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
    <Panel title="Passkeys et récupération" icon="shield" subtitle="Votre connexion vous suit dans tous vos espaces : ces passkeys et ces codes valent pour chacun." actions={<Button size="sm" icon="plus" onClick={addPasskey}>Ajouter une passkey</Button>}>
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
