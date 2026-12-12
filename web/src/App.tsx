import { CommandPalette } from './CommandPalette';
import { takeNavigation } from './history';
import { setIconRegistry } from './icons';
import { useCallback, useEffect, useState } from 'react';
import { api, setUnauthorizedHandler, type Meta, type Moi } from './api';
import { AppNav, Button, Icon, type AppNavItem } from './ds';
import { currentTheme, toggleTheme } from './theme';
import { Login } from './screens/Login';
import { LectureSeule } from './lecture';
import { EspaceMenu, RejoindreEspace, SansEspace } from './screens/Espaces';
import { Accueil } from './screens/Accueil';
import { Analyse } from './screens/Analyse';
import { Budget } from './screens/Budget';
import { AClasser } from './screens/AClasser';
import { Transactions } from './screens/Transactions';
import { Regles } from './screens/Regles';
import { Comptes } from './screens/Comptes';
import { Categories } from './screens/Categories';
import { Configuration } from './screens/Configuration';
import { Demarrage } from './screens/Demarrage';

const SCREENS = ['accueil', 'analyse', 'budget', 'a-classer', 'transactions', 'regles', 'comptes', 'categories', 'configuration'] as const;
export type Screen = (typeof SCREENS)[number];

function readRoute(): { screen: Screen; params: URLSearchParams; n: number } {
  const [raw, query = ''] = window.location.hash.replace(/^#\/?/, '').split('?');
  const screen = (SCREENS as readonly string[]).includes(raw) ? (raw as Screen) : 'accueil';
  const params = new URLSearchParams(query);
  return { screen, params, n: 0 };
}

export function navigate(screen: Screen, params?: Record<string, string>) {
  const q = params ? '?' + new URLSearchParams(params).toString() : '';
  window.location.hash = `#/${screen}${q}`;
}

/** Raccourcis « G » puis une lettre. */
export const GOTO: Record<string, Screen> = { h: 'accueil', a: 'analyse', b: 'budget', l: 'a-classer', t: 'transactions', r: 'regles', c: 'comptes', k: 'categories', p: 'configuration' };
export const MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

function isTyping(t: EventTarget | null) {
  const el = t as HTMLElement | null;
  return !!el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName));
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

  // Consultation : la classe est posée sur <body>, pour couvrir aussi les menus et fenêtres affichés hors de l'application.
  const lecture = moi?.role === 'consultation';
  useEffect(() => {
    document.body.classList.toggle('lecture-seule', lecture);
  }, [lecture]);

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
  // Premier lancement : connecter une première source, avant l'application.
  if (moi?.premierLancement && !window.sessionStorage.getItem('budgeto-retour-banque'))
    return <Demarrage moi={moi} refreshMoi={refreshMoi} onLogout={logout} />;

  const items: AppNavItem[] = [
    { id: 'accueil', label: 'Accueil', icon: 'home' },
    { id: 'analyse', label: 'Analyse', icon: 'chart', section: 'Comprendre' },
    { id: 'budget', label: 'Budget', icon: 'split' },
    { id: 'a-classer', label: 'À classer', icon: 'todo', count: meta?.aClasser || undefined, section: 'Catégoriser' },
    { id: 'transactions', label: 'Transactions', icon: 'list' },
    { id: 'regles', label: 'Règles', icon: 'wand' },
    { id: 'comptes', label: 'Comptes', icon: 'wallet', section: 'Régler' },
    { id: 'categories', label: 'Catégories', icon: 'tags' },
    { id: 'configuration', label: 'Configuration', icon: 'settings' },
  ];

  const props: ScreenProps = { meta, refreshMeta, params: route.params, moi, refreshMoi };
  return (
    <LectureSeule.Provider value={lecture}>
      <div className="app">
        <AppNav
          items={items}
          active={route.screen}
          home="accueil"
          onSelect={(id) => navigate(id as Screen)}
          top={
            <div className="nav-top">
              {moi ? <EspaceMenu moi={moi} /> : null}
              {lecture ? (
                <div className="nav-consultation caption" role="note">
                  <Icon name="eye" />
                  <span>Consultation : vous voyez cet espace sans pouvoir le modifier.</span>
                </div>
              ) : null}
              <button type="button" className="nav-search" onClick={() => setPalette(true)} aria-keyshortcuts="Control+K Meta+K">
                <Icon name="search" />
                <span>Rechercher</span>
                <kbd>{MAC ? '⌘ K' : 'Ctrl K'}</kbd>
              </button>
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
        {!moi ? null : (
          <>
            <CommandPalette meta={meta} open={palette} onClose={() => setPalette(false)} onToggleTheme={() => setTheme(toggleTheme())} />
            {route.screen === 'accueil' && <Accueil key={route.n} {...props} />}
            {route.screen === 'analyse' && <Analyse key={route.n} {...props} />}
            {route.screen === 'budget' && <Budget key={route.n} {...props} />}
            {route.screen === 'a-classer' && <AClasser key={route.n} {...props} />}
            {route.screen === 'transactions' && <Transactions key={route.n} {...props} />}
            {route.screen === 'regles' && <Regles key={route.n} {...props} />}
            {route.screen === 'comptes' && <Comptes key={route.n} {...props} />}
            {route.screen === 'categories' && <Categories key={route.n} {...props} />}
            {route.screen === 'configuration' && <Configuration key={route.n} {...props} />}
          </>
        )}
      </div>
    </LectureSeule.Provider>
  );
}

export interface ScreenProps {
  meta: Meta | null;
  refreshMeta: () => void;
  params: URLSearchParams;
  /** Utilisateur connecté, espace ouvert et rôle (null pendant le chargement). */
  moi: Moi | null;
  refreshMoi: () => void;
}
