import { useEffect, useRef, useState } from 'react';
import { api, type Meta, type Moi } from '../api';
import { navigate } from '../App';
import { Alert, Badge, Button, Dropzone, Field, Icon, Logo, type IconName } from '../ds';
import { formatCents } from '../format';
import { useApi } from '../hooks';
import { BankPicker, EbAppForm, QontoForm, RETOUR_BANQUE, type BilanCategories, type Connexion, type EbStatus, type QontoStatus } from './Import';

/**
 * Premier lancement : deux étapes avant d'utiliser l'application.
 *  1. Qui utilise Budgeto : seul ou en foyer (et comment l'argent est partagé). Une personne invitée la saute.
 *  2. D'où viennent les opérations : banque, Qonto ou fichier. Les comptes sont créés d'office, sans question.
 * Puis le résumé de ce qui est arrivé ; la suite est guidée depuis l'accueil (« Pour bien démarrer »).
 */

interface Configuration {
  comptes: { id: number; nom: string; type: string; numero: string }[];
  cartes: { id: number; nom: string; last4: string; compte: string; existante: boolean }[];
  restants: number;
}
interface Arrivee {
  source: string;
  conf: Configuration;
  nouvelles: number;
  bilan: BilanCategories | null;
  charges: number;
}
type Choix = 'banque' | 'qonto' | 'fichier';

const n = (x: number) => x.toLocaleString('fr-FR');

export function Demarrage({ moi, meta, refreshMoi, refreshMeta }: { moi: Moi; meta: Meta | null; refreshMoi: () => void; refreshMeta: () => void }) {
  const [arrivee, setArrivee] = useState<Arrivee | null>(null);
  const finir = async (vers: 'accueil' | 'import' = 'accueil') => {
    await api('/api/demarrage/fin', { method: 'POST' });
    navigate(vers);
    refreshMeta();
    refreshMoi();
  };
  const foyer = (meta?.personnes.length ?? 0) > 1;
  const etapes = moi.demarrage === 'foyer' || moi.gestion ? ['Qui utilise Budgeto', 'Connecter vos comptes'] : ['Connecter vos comptes'];
  const courante = moi.demarrage === 'foyer' ? 0 : etapes.length - 1;

  return (
    <div className="onb">
      <div className="onb-col">
        <div className="onb-head">
          <Logo height={30} />
          {!arrivee ? (
            <ol className="onb-steps">
              {etapes.map((e, i) => (
                <li key={e} className={i === courante ? 'onb-step-on' : i < courante ? 'onb-step-done' : undefined} aria-current={i === courante ? 'step' : undefined}>
                  <span className="onb-step-dot">{i < courante ? <Icon name="check" /> : i + 1}</span>
                  {i < courante && moi.personne ? (foyer ? `Foyer : ${meta!.personnes.map((p) => p.nom).join(' et ')}` : moi.personne) : e}
                </li>
              ))}
            </ol>
          ) : null}
        </div>
        {arrivee ? (
          <EtapeArrivee arrivee={arrivee} foyer={foyer} moi={moi} onFini={() => finir()} />
        ) : moi.demarrage === 'foyer' ? (
          <EtapeFoyer initial={moi.personne ?? ''} onDone={() => (refreshMeta(), refreshMoi())} />
        ) : (
          <EtapeSource moi={moi} onArrivee={(a) => (setArrivee(a), refreshMeta())} onPasser={() => finir()} />
        )}
        {moi.demarrage === 'foyer' ? (
          <p className="caption onb-foot">Une personne invitée dans un foyer existant ne voit pas cette étape : elle arrive directement sur « Connecter vos comptes ».</p>
        ) : null}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 1. Qui utilise Budgeto

function EtapeFoyer({ initial, onDone }: { initial: string; onDone: () => void }) {
  // Prénom déjà donné à l'inscription : repris.
  const [prenom, setPrenom] = useState(initial);
  const [mode, setMode] = useState<'seul' | 'foyer'>('seul');
  const [autres, setAutres] = useState<string[]>([]);
  const [nouveau, setNouveau] = useState('');
  const [organisation, setOrganisation] = useState<'commun' | 'separe'>('separe');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ajouter = () => {
    const x = nouveau.trim().replace(/\s+/g, ' ');
    if (x && !autres.some((a) => a.toLowerCase() === x.toLowerCase())) setAutres([...autres, x]);
    setNouveau('');
  };
  const liste = mode === 'foyer' ? [...autres, ...(nouveau.trim() ? [nouveau.trim()] : [])] : [];
  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await api('/api/demarrage/foyer', { body: { prenom: prenom.trim(), autres: liste, organisation } });
      onDone();
    } catch (e) {
      setError((e as Error).message);
      setSaving(false);
    }
  };
  const resume = !prenom.trim()
    ? ''
    : mode === 'foyer' && liste.length
      ? `Foyer de ${liste.length + 1} personnes : ${[prenom.trim(), ...liste].join(', ').replace(/, ([^,]*)$/, ' et $1')}`
      : `Budgeto pour ${prenom.trim()} uniquement : aucune notion de foyer à l’écran`;

  return (
    <form className="onb-card" onSubmit={(e) => (e.preventDefault(), save())}>
      <div>
        <h1 className="onb-title">Bienvenue sur Budgeto</h1>
        <p className="muted onb-sub">Deux questions, puis vos comptes. Vous verrez vos premiers chiffres juste après. Tout se change ensuite dans Configuration.</p>
      </div>
      <Field label="Votre prénom" value={prenom} onChange={(e) => setPrenom(e.target.value)} autoFocus maxLength={40} className="onb-prenom" />
      <fieldset className="onb-fieldset">
        <legend className="bd-field-label">Qui suit ses finances ici ?</legend>
        <div className="onb-choices onb-choices-2">
          <ChoiceCard icon="user" title="Juste moi" text="Vos comptes et votre budget. Vous pourrez ajouter un foyer plus tard." on={mode === 'seul'} onClick={() => setMode('seul')} />
          <ChoiceCard icon="users" title="Mon foyer" text="Plusieurs personnes, des comptes à chacun, souvent un compte commun." on={mode === 'foyer'} onClick={() => setMode('foyer')} />
        </div>
      </fieldset>
      {mode === 'foyer' ? (
        <div className="onb-section">
          <div className="stack" style={{ gap: 8 }}>
            <span className="bd-field-label">Les autres personnes du foyer</span>
            <div className="onb-people">
              {autres.map((a) => (
                <span key={a} className="onb-person">
                  {a}
                  <button type="button" aria-label={`Retirer ${a}`} onClick={() => setAutres(autres.filter((x) => x !== a))}>
                    <Icon name="x" />
                  </button>
                </span>
              ))}
              <input
                className="bd-input onb-person-input"
                value={nouveau}
                placeholder={autres.length ? 'Une autre personne' : 'Prénom'}
                aria-label="Prénom d’une autre personne du foyer"
                maxLength={40}
                onChange={(e) => setNouveau(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ',') {
                    e.preventDefault();
                    ajouter();
                  }
                }}
              />
              <Button size="sm" variant="quiet" icon="plus" onClick={ajouter} disabled={!nouveau.trim()}>Ajouter</Button>
            </div>
            <span className="caption">Un prénom suffit. Chacun pourra avoir son propre accès : vous l’inviterez quand vous voudrez, depuis l’accueil.</span>
          </div>
          <fieldset className="onb-fieldset">
            <legend className="bd-field-label">Comment partagez-vous l’argent ?</legend>
            <div className="stack" style={{ gap: 8 }}>
              <RadioCard on={organisation === 'commun'} onClick={() => setOrganisation('commun')} title="Tout en commun" text="Chacun voit tous les comptes du foyer." />
              <RadioCard
                on={organisation === 'separe'}
                onClick={() => setOrganisation('separe')}
                title="Chacun ses comptes, plus un commun"
                text="Un compte personnel ne montre aux autres que ses totaux. Le compte commun est vu par tous."
              />
            </div>
          </fieldset>
        </div>
      ) : null}
      {error ? <Alert tone="danger" title="Impossible de continuer">{error}</Alert> : null}
      <div className="onb-actions">
        <span className="caption">{resume}</span>
        <Button variant="primary" type="submit" disabled={saving || !prenom.trim() || (mode === 'foyer' && !liste.length)}>
          {saving ? 'Enregistrement…' : 'Continuer'} <Icon name="arrowRight" />
        </Button>
      </div>
    </form>
  );
}

function ChoiceCard({ icon, title, text, on, onClick, disabled, note }: { icon: IconName; title: string; text: string; on: boolean; onClick: () => void; disabled?: boolean; note?: string }) {
  return (
    <button type="button" className="onb-choice" aria-pressed={on} onClick={onClick} disabled={disabled}>
      <Icon name={icon} />
      <span className="onb-choice-title">{title}</span>
      <span className="caption">{text}</span>
      {note ? <Badge>{note}</Badge> : null}
    </button>
  );
}

function RadioCard({ on, onClick, title, text }: { on: boolean; onClick: () => void; title: string; text: string }) {
  return (
    <button type="button" role="radio" aria-checked={on} className="onb-radio" onClick={onClick}>
      <span className="onb-radio-dot" aria-hidden="true" />
      <span className="onb-radio-text">
        <span className="onb-choice-title">{title}</span>
        <span className="caption">{text}</span>
      </span>
    </button>
  );
}

// ---------------------------------------------------------------------------
// 2. D'où viennent les opérations

type Source = { kind: 'csv'; files: { name: string; content: string }[] } | { kind: 'qonto' } | { kind: 'eb'; id: number; banque: string };

function EtapeSource({ moi, onArrivee, onPasser }: { moi: Moi; onArrivee: (a: Arrivee) => void; onPasser: () => void }) {
  const gestion = !!moi.gestion;
  const eb = useApi<EbStatus>('/api/enablebanking');
  const qonto = useApi<QontoStatus>('/api/qonto');
  const [choix, setChoix] = useState<Choix>(gestion ? 'banque' : 'fichier');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [appEb, setAppEb] = useState(false);

  /** Crée les comptes inconnus avec les valeurs par défaut, importe, puis résume. */
  const importer = async (s: Source) => {
    setError(null);
    const nom = s.kind === 'csv' ? 'vos fichiers' : s.kind === 'qonto' ? 'Qonto' : s.banque;
    setBusy(`Lecture des opérations de ${nom}…`);
    try {
      const conf = await api<Configuration>('/api/demarrage/configurer', {
        body: s.kind === 'csv' ? { source: 'csv', files: s.files } : s.kind === 'qonto' ? { source: 'qonto' } : { source: 'eb', id: s.id },
      });
      setBusy('Rangement des opérations…');
      const r =
        s.kind === 'csv'
          ? await api<{ preview: { total: { nouvelles: number } }; categorisation?: BilanCategories }>('/api/import', { body: { files: s.files } }).then((x) => ({
              nouvelles: x.preview.total.nouvelles,
              categorisation: x.categorisation,
            }))
          : await api<{ nouvelles: number; categorisation?: BilanCategories }>(s.kind === 'qonto' ? '/api/qonto/sync' : `/api/enablebanking/connexions/${s.id}/sync`, { method: 'POST' });
      const charges = await api<unknown[]>('/api/recurring/detect').then((d) => d.length, () => 0);
      onArrivee({ source: s.kind === 'csv' ? 'Fichiers' : s.kind === 'qonto' ? 'Qonto' : s.banque, conf, nouvelles: r.nouvelles, bilan: r.categorisation ?? null, charges });
    } catch (e) {
      setError((e as Error).message);
      setBusy(null);
    }
  };

  // Retour de la banque après identification : la connexion est finalisée, ses comptes créés, ses opérations importées.
  const retourTraite = useRef(false);
  useEffect(() => {
    const search = sessionStorage.getItem(RETOUR_BANQUE);
    if (search == null || retourTraite.current) return;
    retourTraite.current = true;
    sessionStorage.removeItem(RETOUR_BANQUE);
    const q = new URLSearchParams(search);
    (async () => {
      setBusy('Connexion à votre banque…');
      try {
        const c = await api<Connexion>('/api/enablebanking/retour', {
          body: { code: q.get('code'), state: q.get('state'), error: q.get('error'), error_description: q.get('error_description') },
        });
        await importer({ kind: 'eb', id: c.id, banque: c.banque });
      } catch (e) {
        setError((e as Error).message);
        setBusy(null);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onFiles = async (list: File[]) => {
    const csv = list.filter((f) => /\.csv$/i.test(f.name) || f.type === 'text/csv');
    if (!csv.length) return setError('Aucun fichier CSV dans la sélection.');
    importer({ kind: 'csv', files: await Promise.all(csv.map(async (f) => ({ name: f.name, content: await f.text() }))) });
  };

  if (busy)
    return (
      <div className="onb-card onb-busy" aria-live="polite">
        <span className="onb-spinner" aria-hidden="true" />
        <p style={{ margin: 0 }}>{busy}</p>
        <p className="caption" style={{ margin: 0 }}>Les comptes sont créés avec des réglages simples, que vous pourrez préciser ensuite.</p>
      </div>
    );

  const reserve = gestion ? undefined : 'Par la gestion';
  return (
    <div className="onb-card">
      <div>
        <h1 className="onb-title">D’où viennent vos opérations ?</h1>
        <p className="muted onb-sub">Budgeto lit vos opérations, il ne peut faire aucun paiement. Commencez par une source, vous en ajouterez d’autres ensuite.</p>
      </div>
      <div className="onb-choices onb-choices-3">
        <ChoiceCard icon="landmark" title="Ma banque" text="Connexion sécurisée, chez votre banque. Comptes courants et cartes, mis à jour d’un clic." on={choix === 'banque'} onClick={() => setChoix('banque')} note={reserve} />
        <ChoiceCard icon="plug" title="Qonto" text="Avec l’identifiant et la clé secrète de votre compte Qonto." on={choix === 'qonto'} onClick={() => setChoix('qonto')} note={reserve} />
        <ChoiceCard icon="sheet" title="Un fichier" text="Export CSV de votre banque. Utile pour les livrets et l’historique ancien." on={choix === 'fichier'} onClick={() => setChoix('fichier')} />
      </div>
      <div className="onb-section">
        {choix === 'fichier' ? (
          <div className="stack">
            <Dropzone onFiles={onFiles} title="Glissez vos exports CSV" hint="ou cliquez pour choisir · plusieurs fichiers acceptés · export des opérations Boursorama" />
          </div>
        ) : !gestion ? (
          <Alert tone="info" title="Réservé aux membres qui gèrent le foyer">
            Connecter une banque ou Qonto règle l’accès de tout le foyer. Demandez-le à la personne qui gère le foyer, ou commencez par un fichier.
          </Alert>
        ) : choix === 'qonto' ? (
          qonto.data?.connecte ? (
            <div className="row">
              <span className="muted">Qonto est déjà connecté.</span>
              <Button variant="primary" icon="refresh" onClick={() => importer({ kind: 'qonto' })}>Importer depuis Qonto</Button>
            </div>
          ) : (
            <QontoForm onDone={() => importer({ kind: 'qonto' })} />
          )
        ) : !eb.data ? (
          <p className="muted">Chargement…</p>
        ) : eb.data.configure && !appEb ? (
          <BankPicker onManageApp={() => setAppEb(true)} />
        ) : (
          <div className="stack">
            {!eb.data.configure ? (
              <p style={{ margin: 0 }}>
                <b>Une seule fois pour cette installation :</b> la connexion aux banques passe par Enable Banking, qui demande une application à votre nom.
              </p>
            ) : null}
            <EbAppForm status={eb.data} onDone={() => (setAppEb(false), eb.reload())} onCancel={eb.data.configure ? () => setAppEb(false) : undefined} />
          </div>
        )}
      </div>
      {error ? <Alert tone="danger" title="Import impossible">{error}</Alert> : null}
      <div className="onb-actions">
        <button type="button" className="link-btn muted" onClick={onPasser}>Passer, je le ferai depuis l’accueil</button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 3. Les comptes sont arrivés

function EtapeArrivee({ arrivee: a, foyer, moi, onFini }: { arrivee: Arrivee; foyer: boolean; moi: Moi; onFini: () => void }) {
  const comptes = useApi<{ id: number; nom: string; type: string; numero: string | null; iban: string | null; titulaires: number[] }[]>('/api/accounts');
  const vue360 = useApi<{ groupes: { comptes: { id: number; solde: number; date: string | null }[] }[] }>('/api/overview');
  const fin = (x: string | null) => (x ? `… ${x.replace(/\s/g, '').slice(-4)}` : '');
  const nouveaux = new Set(a.conf.comptes.map((c) => c.id));
  const liste = (comptes.data ?? []).filter((c) => nouveaux.has(c.id));
  const soldeDe = (id: number) => {
    const c = vue360.data?.groupes.flatMap((g) => g.comptes).find((x) => x.id === id);
    return c && c.date ? c.solde : null;
  };
  const classees = a.bilan && a.bilan.operations ? Math.round(((a.bilan.carnet + a.bilan.proposees) / a.bilan.operations) * 100) : null;
  return (
    <div className="onb-card">
      <div className="onb-arrivee-head">
        <span className="onb-ok" aria-hidden="true"><Icon name="check" /></span>
        <div>
          <h1 className="onb-title">{a.conf.comptes.length || a.nouvelles ? 'Vos comptes sont arrivés' : 'Tout est déjà là'}</h1>
          <p className="muted onb-sub">Budgeto a tout rangé avec des réglages simples. Vous pouvez déjà consulter vos dépenses : l’accueil vous dira ce qui reste à préciser.</p>
        </div>
      </div>
      <div className="onb-stats">
        <div><span className="caption">Comptes</span><b>{n(a.conf.comptes.length)}</b><span className="caption">{a.conf.cartes.length ? `et ${a.conf.cartes.length > 1 ? `${a.conf.cartes.length} cartes` : '1 carte'}` : a.source}</span></div>
        <div><span className="caption">Opérations</span><b>{n(a.nouvelles)}</b><span className="caption">importées</span></div>
        <div><span className="caption">Déjà classées</span><b>{classees != null ? `${classees} %` : '—'}</b><span className="caption">à valider en quelques minutes</span></div>
        <div><span className="caption">Charges fixes repérées</span><b>{n(a.charges)}</b><span className="caption">{a.charges ? 'à confirmer' : 'pas encore assez de recul'}</span></div>
      </div>
      {liste.length || a.conf.cartes.length ? (
        <div>
          <h2 className="onb-h2">Ce que Budgeto a réglé pour vous</h2>
          <ul className="onb-reglages">
            {liste.map((c) => {
              const solde = soldeDe(c.id);
              return (
                <li key={c.id}>
                  <span className="onb-reglage-nom"><b>{c.nom}</b><span className="raw caption">{fin(c.iban ?? c.numero)}</span></span>
                  <span className="onb-reglage-tags">
                    <Badge>{c.type === 'livret' ? 'Épargne' : 'Compte courant'}</Badge>
                    {foyer ? <Badge tone="brand">À {moi.personne}</Badge> : null}
                    {solde != null ? <span className="caption">solde {formatCents(solde)}</span> : null}
                  </span>
                </li>
              );
            })}
            {a.conf.cartes.map((c) => (
              <li key={`c${c.id}`}>
                <span className="onb-reglage-nom"><b>{c.nom}</b><span className="raw caption">… {c.last4}</span></span>
                <span className="onb-reglage-tags">
                  {c.existante ? <Badge tone="credit">Déjà connue</Badge> : <Badge>Débit différé</Badge>}
                  <span className="caption">débitée sur {c.compte}</span>
                </span>
              </li>
            ))}
          </ul>
          <p className="caption" style={{ margin: '10px 0 0' }}>
            {foyer ? `Tous les comptes sont à ${moi.personne} pour l’instant. Si l’un est partagé, ou si vous ne voulez pas le suivre, vous le direz en un clic depuis l’accueil. ` : 'Un compte que vous ne voulez pas suivre s’écarte en un clic depuis l’accueil. '}
            {a.conf.restants ? `${a.conf.restants > 1 ? `${a.conf.restants} cartes restent` : 'Une carte reste'} à rattacher à son compte : l’accueil vous le rappellera. ` : ''}
            Les livrets n’arrivent généralement pas par la connexion bancaire : vous les ajouterez plus tard par fichier.
          </p>
        </div>
      ) : null}
      <div className="onb-actions onb-actions-end">
        <Button variant="primary" onClick={onFini}>Voir mon accueil <Icon name="arrowRight" /></Button>
      </div>
    </div>
  );
}
