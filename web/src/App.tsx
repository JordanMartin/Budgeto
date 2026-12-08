import { CommandPalette } from './CommandPalette';
import { takeNavigation } from './history';
import { setIconRegistry } from './icons';
import { useCallback, useEffect, useState } from 'react';
import { api, setUnauthorizedHandler, type Meta, type Moi } from './api';
import { AppNav, Button, Icon, Segmented, type AppNavItem } from './ds';
import { currentTheme, toggleTheme } from './theme';
import { Login } from './screens/Login';
import { LectureSeule } from './lecture';
import { EspaceMenu, RejoindreEspace, SansEspace } from './screens/Espaces';
import { Transactions } from './screens/Transactions';
import { Accueil } from './screens/Accueil';
import { Comptes } from './screens/Comptes';
import { ImportScreen } from './screens/Import';
import { Anomalies } from './screens/Anomalies';
import { Configuration } from './screens/Configuration';
import { Categories } from './screens/Categorisation';
import { Analyse } from './screens/Analyse';
import { BudgetScreen } from './screens/Budget';
import { Demarrage } from './screens/Demarrage';

const SCREENS = ['accueil', 'import', 'transactions', 'analyse', 'budget', 'comptes', 'anomalies', 'configuration', 'categories'] as const;
export type Screen = (typeof SCREENS)[number];

/**
 * Anciens écrans fusionnés ailleurs (budgets et charges dans Budget, placements dans Comptes,
 * catégorisation dans Configuration) : leurs liens restent valides.
 */
const ALIASES: Record<string, Screen> = { budgets: 'budget', charges: 'budget', placements: 'comptes', categorisation: 'categories' };

function readRoute(): { screen: Screen; params: URLSearchParams; n: number } {
  const [raw, query = ''] = window.location.hash.replace(/^#\/?/, '').split('?');
  const path = ALIASES[raw] ?? raw;
  const screen = (SCREENS as readonly string[]).includes(path) ? (path as Screen) : 'accueil';
  const params = new URLSearchParams(query);
  return { screen, params, n: 0 };
}

export function navigate(screen: Screen, params?: Record<string, string>) {
  const q = params ? '?' + new URLSearchParams(params).toString() : '';
  window.location.hash = `#/${screen}${q}`;
}

/** Raccourcis « G » puis une lettre. */
export const GOTO: Record<string, Screen> = { h: 'accueil', t: 'transactions', a: 'analyse', b: 'budget', c: 'comptes', i: 'import', n: 'anomalies', p: 'configuration', k: 'categories' };
export const MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

function isTyping(t: EventTarget | null) {
  const el = t as HTMLElement | null;
  return !!el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName));
}

/** « dernier import aujourd'hui / hier / il y a 3 j / le 12/10 » ; la date de la base est en UTC. */
function lastImportLabel(utc: string | null | undefined) {
  if (!utc) return 'aucun import pour l’instant';
  const d = new Date(utc.replace(' ', 'T') + 'Z');
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const n = Math.round((day(new Date()) - day(d)) / 86400000);
  if (n <= 0) return 'dernier import aujourd’hui';
  if (n === 1) return 'dernier import hier';
  if (n < 31) return `dernier import il y a ${n} j`;
  return `dernier import le ${d.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' })}`;
}

type AuthState = 'loading' | 'setup' | 'login' | 'ok';

/** Lien d'invitation : #/invitation/<jeton>. */
const invitationToken = () => window.location.hash.match(/^#\/?invitation\/([\w-]+)/)?.[1] ?? null;
/** Lien d'inscription de l'administrateur : #/inscription/<jeton>. */
const inscriptionToken = () => window.location.hash.match(/^#\/?inscription\/([\w-]+)/)?.[1] ?? null;

export function App() {
  const [auth, setAuth] = useState<AuthState>('loading');
  const [setupCode, setSetupCode] = useState(false);
  const [route, setRoute] = useState(readRoute);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [theme, setTheme] = useState(currentTheme);
  const [palette, setPalette] = useState(false);
  const [moi, setMoi] = useState<Moi | null>(null);
  const [invitation, setInvitation] = useState(invitationToken);
  const [inscription, setInscription] = useState(inscriptionToken);
  const [inscriptionLibre, setInscriptionLibre] = useState(false);
  // Lien d'invitation ouvert par quelqu'un qui a déjà une connexion : il se connecte, puis rejoint l'espace.
  const [dejaInscrit, setDejaInscrit] = useState(false);

  // Ctrl K / ⌘ K : recherche rapide. « G » puis une lettre : aller à un écran (hors champs de saisie).
  useEffect(() => {
    let g = 0;
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPalette((o) => !o);
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return;
      const key = e.key.toLowerCase();
      if (g && Date.now() - g < 1200 && GOTO[key]) {
        e.preventDefault();
        g = 0;
        navigate(GOTO[key]);
      } else g = key === 'g' ? Date.now() : 0;
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const checkAuth = useCallback(async () => {
    const s = await api<{ authenticated: boolean; setupRequired: boolean; setupCodeRequired?: boolean; inscriptionLibre?: boolean }>('/api/auth/status');
    setSetupCode(!!s.setupCodeRequired);
    setInscriptionLibre(!!s.inscriptionLibre);
    setAuth(s.authenticated ? 'ok' : s.setupRequired ? 'setup' : 'login');
  }, []);

  const refreshMeta = useCallback(async () => {
    try {
      setMeta(await api<Meta>('/api/meta'));
    } catch {
      /* 401 géré par le handler */
    }
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => setAuth('login'));
    checkAuth();
    // Retour, avant ou lien : l'écran est remonté depuis l'URL. Ses propres écritures d'état ne comptent pas.
    const onNav = () => {
      if (takeNavigation()) setRoute((r) => ({ ...readRoute(), n: r.n + 1 }));
    };
    window.addEventListener('hashchange', onNav);
    window.addEventListener('popstate', onNav);
    return () => {
      window.removeEventListener('hashchange', onNav);
      window.removeEventListener('popstate', onNav);
    };
  }, [checkAuth]);

  useEffect(() => {
    if (auth === 'ok') refreshMeta();
  }, [auth, refreshMeta, route.screen]);

  const refreshMoi = useCallback(async () => {
    try {
      setMoi(await api<Moi>('/api/moi'));
    } catch {
      /* 401 géré par le handler */
    }
  }, []);
  useEffect(() => {
    if (auth === 'ok') refreshMoi();
    else setMoi(null);
  }, [auth, refreshMoi]);

  // Lien d'inscription ouvert déjà connecté : il ne sert pas.
  useEffect(() => {
    if (auth === 'ok' && inscription) {
      setInscription(null);
      navigate('accueil');
    }
  }, [auth, inscription]);

  /** Bascule Moi / Foyer : mémorisée pour l'utilisateur, l'écran est rechargé avec la nouvelle vue. */
  const setVue = async (vue: 'moi' | 'foyer') => {
    if (!moi || moi.vue === vue) return;
    setMoi({ ...moi, vue });
    await api('/api/moi', { method: 'PATCH', body: { vue } });
    setRoute((r) => ({ ...readRoute(), n: r.n + 1 }));
  };

  // Consultation : la classe est posée sur <body>, pour couvrir aussi les menus et fenêtres affichés hors de l'application.
  useEffect(() => {
    document.body.classList.toggle('lecture-seule', !!moi?.consultation);
  }, [moi?.consultation]);

  setIconRegistry(meta);
  if (auth === 'loading') return null;
  const finInvitation = () => {
    setInvitation(null);
    navigate('accueil');
  };
  if (invitation && auth === 'ok') return <RejoindreEspace invitation={invitation} onDone={finInvitation} />;
  if (invitation && auth !== 'ok' && !dejaInscrit)
    return (
      <Login
        setup={false}
        invitation={invitation}
        onDone={() => {
          setInvitation(null);
          navigate('accueil');
          setAuth('ok');
        }}
        onCancel={() => setDejaInscrit(true)}
      />
    );
  if (inscription && auth === 'login')
    return (
      <Login
        setup={false}
        inscription={inscription}
        onDone={() => {
          setInscription(null);
          navigate('accueil');
          setAuth('ok');
        }}
        onCancel={() => {
          setInscription(null);
          navigate('accueil');
        }}
      />
    );
  if (auth !== 'ok') return <Login setup={auth === 'setup'} setupCode={setupCode} inscriptionLibre={inscriptionLibre} onDone={() => setAuth('ok')} />;
  const logout = async () => {
    await api('/api/auth/logout', { method: 'POST' });
    setAuth('login');
  };
  // Connexion rattachée à aucun espace : en créer un.
  if (moi && !moi.espace) return <SansEspace onLogout={logout} />;
  // Premier lancement : foyer puis première source, avant l'application.
  if (moi?.demarrage) return <Demarrage moi={moi} meta={meta} refreshMoi={refreshMoi} refreshMeta={refreshMeta} />;
  // Bascule proposée dès que le foyer compte au moins deux personnes.
  const multi = (meta?.personnes.length ?? 0) > 1;

  const items: AppNavItem[] = [
    { id: 'accueil', label: 'Accueil', icon: 'home' },
    { id: 'transactions', label: 'Transactions', icon: 'list', section: 'Suivre' },
    { id: 'analyse', label: 'Analyse', icon: 'chart' },
    { id: 'budget', label: 'Budget', icon: 'budget', section: 'Prévoir', subs: [
      { label: 'Mois', href: '#/budget' },
      { label: 'Année', href: '#/budget?periode=annee' },
      { label: 'Projets', href: '#/budget?voir=projets' },
      { label: 'Revenus fixes', href: '#/budget?voir=revenus-fixes' },
      { label: 'Charges fixes', href: '#/budget?voir=charges-fixes' },
      { label: 'Enveloppes', href: '#/budget?voir=enveloppes' },
    ] },
    { id: 'comptes', label: 'Comptes', icon: 'wallet', section: 'Patrimoine' },
    { id: 'anomalies', label: 'Anomalies', icon: 'alert', count: meta?.anomalies || undefined, section: 'Gérer' },
    // Les catégories se règlent depuis Configuration (carte de synthèse).
    // En consultation, la revue des catégories (à valider) appartient à qui gère l'espace.
    { id: 'configuration', label: 'Configuration', icon: 'settings', count: (!moi?.consultation && meta?.aValider) || undefined, subs: [
      ...(meta?.aValider && !moi?.consultation ? [{ label: `À valider (${meta.aValider.toLocaleString('fr-FR')})`, href: '#/categories?voir=revue' }] : []),
      { label: 'Foyer', href: '#/configuration?voir=foyer' },
      { label: 'Membres', href: '#/configuration?voir=membres' },
      { label: 'Catégories', href: '#/categories' },
      { label: 'Sécurité', href: '#/configuration?voir=securite' },
      ...(moi?.admin ? [{ label: 'Instance', href: '#/configuration?voir=instance' }] : []),
    ] },
  ];

  const props = { meta, refreshMeta, params: route.params, moi, refreshMoi, setVue };
  return (
    <LectureSeule.Provider value={!!moi?.consultation}>
    <div className="app">
      <AppNav
        items={items}
        active={route.screen === 'categories' ? 'configuration' : route.screen}
        home="accueil"
        onSelect={(id) => navigate(id as Screen)}
        top={
          <div className="nav-top">
            {moi ? <EspaceMenu moi={moi} /> : null}
            {moi?.consultation ? (
              <div className="nav-consultation caption" role="note">
                <Icon name="eye" />
                <span>Consultation : vous voyez ce qui est partagé avec vous, sans rien modifier.</span>
              </div>
            ) : null}
            {multi && moi ? (
              moi.personne_id != null ? (
                <div className="nav-vue">
                  <Segmented
                    label="Vue"
                    value={moi.vue}
                    onChange={setVue}
                    options={[
                      { value: 'moi', label: moi.personne ?? 'Moi' },
                      { value: 'foyer', label: 'Foyer' },
                    ]}
                  />
                </div>
              ) : (
                <a className="nav-vue-choisir caption" href="#/configuration?voir=membres">
                  Qui êtes-vous dans le foyer ?
                </a>
              )
            ) : null}
            <button type="button" className="nav-search" onClick={() => setPalette(true)} aria-keyshortcuts="Control+K Meta+K">
              <Icon name="search" />
              <span>Rechercher</span>
              <kbd>{MAC ? '⌘ K' : 'Ctrl K'}</kbd>
            </button>
            {moi?.consultation ? null : <button type="button" className="nav-import" aria-current={route.screen === 'import' ? 'page' : undefined} onClick={() => navigate('import')}>
              <Icon name="upload" />
              <span className="nav-import-text">
                Importer des relevés
                <span className="caption">{lastImportLabel(meta?.dernierImport)}</span>
              </span>
            </button>}
          </div>
        }
        footer={
          <>
            <Button variant="quiet" size="sm" icon={theme === 'dark' ? 'sun' : 'moon'} onClick={() => setTheme(toggleTheme())} aria-label="Changer de thème">
              {theme === 'dark' ? 'Clair' : 'Sombre'}
            </Button>
            <Button variant="quiet" size="sm" icon="logout" onClick={logout}>
              Quitter
            </Button>
          </>
        }
      />
      {!moi ? null : <>
      <CommandPalette meta={meta} open={palette} onClose={() => setPalette(false)} onToggleTheme={() => setTheme(toggleTheme())} />
      {route.screen === 'accueil' && <Accueil key={route.n} {...props} />}
      {route.screen === 'transactions' && <Transactions key={route.n} {...props} />}
      {route.screen === 'analyse' && <Analyse key={route.n} {...props} />}
      {route.screen === 'budget' && <BudgetScreen key={route.n} {...props} />}
      {route.screen === 'comptes' && <Comptes key={route.n} {...props} />}
      {route.screen === 'import' && <ImportScreen key={route.n} {...props} />}
      {route.screen === 'anomalies' && <Anomalies key={route.n} {...props} />}
      {route.screen === 'configuration' && <Configuration key={route.n} {...props} />}
      {route.screen === 'categories' && <Categories key={route.n} {...props} />}
      </>}
    </div>
    </LectureSeule.Provider>
  );
}

export interface ScreenProps {
  meta: Meta | null;
  refreshMeta: () => void;
  params: URLSearchParams;
  /** Utilisateur connecté et sa vue (null pendant le chargement). */
  moi: Moi | null;
  refreshMoi: () => void;
  /** Bascule Moi / Foyer (aussi proposée en haut de l'accueil sur mobile). */
  setVue?: (vue: 'moi' | 'foyer') => void;
}

/** Vue Moi active : identifiant de la personne de l'utilisateur, sinon null (vue Foyer). */
export const vueMoi = (moi: Moi | null): number | null => (moi?.vue === 'moi' && moi.personne_id != null ? moi.personne_id : null);
/**
 * Filtre par défaut de la vue Moi (Transactions, Analyse) : ses comptes, comme le Budget et l'Accueil. Ce qu'elle verse
 * aux comptes partagés sort de son périmètre (dépense), et ce qu'elle paie avec la carte du compte joint n'est pas
 * compté une seconde fois. Sans compte à elle : ses opérations (filtre par personne). null : vue Foyer.
 */
export const filtreMoi = (moi: Moi | null): { accounts: number[] } | { personnes: number[] } | null => {
  const p = vueMoi(moi);
  if (p == null) return null;
  return moi?.comptes?.length ? { accounts: moi.comptes } : { personnes: [p] };
};
