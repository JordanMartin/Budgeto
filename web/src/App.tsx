import { Search, Upload } from 'lucide-react';
import { CommandPalette } from './CommandPalette';
import { useCallback, useEffect, useState } from 'react';
import { api, setUnauthorizedHandler, type Meta } from './api';
import { AppNav, Button, type AppNavItem } from './ds';
import { currentTheme, toggleTheme } from './theme';
import { Login } from './screens/Login';
import { Transactions } from './screens/Transactions';
import { Accueil } from './screens/Accueil';
import { Comptes } from './screens/Comptes';
import { ImportScreen } from './screens/Import';
import { Anomalies } from './screens/Anomalies';
import { Configuration } from './screens/Configuration';
import { Analyse } from './screens/Analyse';
import { BudgetScreen } from './screens/Budget';

const SCREENS = ['accueil', 'import', 'transactions', 'analyse', 'budget', 'comptes', 'anomalies', 'configuration'] as const;
export type Screen = (typeof SCREENS)[number];

/**
 * Anciens écrans fusionnés ailleurs (budgets et charges dans Budget, placements dans Comptes,
 * catégorisation dans Configuration) : leurs liens restent valides.
 */
const ALIASES: Record<string, Screen> = { budgets: 'budget', charges: 'budget', placements: 'comptes', categorisation: 'configuration' };

function readRoute(): { screen: Screen; params: URLSearchParams } {
  const [raw, query = ''] = window.location.hash.replace(/^#\/?/, '').split('?');
  const path = ALIASES[raw] ?? raw;
  const screen = (SCREENS as readonly string[]).includes(path) ? (path as Screen) : 'accueil';
  const params = new URLSearchParams(query);
  if (raw === 'categorisation' && !params.has('voir')) params.set('voir', 'categorisation');
  return { screen, params };
}

export function navigate(screen: Screen, params?: Record<string, string>) {
  const q = params ? '?' + new URLSearchParams(params).toString() : '';
  window.location.hash = `#/${screen}${q}`;
}

type AuthState = 'loading' | 'setup' | 'login' | 'ok';

export function App() {
  const [auth, setAuth] = useState<AuthState>('loading');
  const [route, setRoute] = useState(readRoute);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [theme, setTheme] = useState(currentTheme);
  const [palette, setPalette] = useState(() => new URLSearchParams(window.location.search).has('cmdk'));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPalette((o) => !o);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const checkAuth = useCallback(async () => {
    const s = await api<{ authenticated: boolean; setupRequired: boolean }>('/api/auth/status');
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
    const onHash = () => setRoute(readRoute());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [checkAuth]);

  useEffect(() => {
    if (auth === 'ok') refreshMeta();
  }, [auth, refreshMeta, route.screen]);

  if (auth === 'loading') return null;
  if (auth !== 'ok') return <Login setup={auth === 'setup'} onDone={() => setAuth('ok')} />;

  const items: AppNavItem[] = [
    { id: 'accueil', label: 'Accueil', icon: 'home' },
    { id: 'transactions', label: 'Transactions', icon: 'list', section: 'Suivre' },
    { id: 'analyse', label: 'Analyse', icon: 'chart' },
    { id: 'budget', label: 'Budget', icon: 'budget', section: 'Prévoir', subs: [
      { label: 'Revenus fixes', href: '#/budget?voir=revenus-fixes' },
      { label: 'Charges fixes', href: '#/budget?voir=charges-fixes' },
      { label: 'Enveloppes', href: '#/budget?voir=enveloppes' },
    ] },
    { id: 'comptes', label: 'Comptes', icon: 'wallet', section: 'Patrimoine' },
    { id: 'anomalies', label: 'Anomalies', icon: 'alert', count: meta?.anomalies || undefined, section: 'Gérer' },
    { id: 'configuration', label: 'Configuration', icon: 'settings', count: meta?.aVerifier || undefined, subs: [
      { label: 'Foyer et contributions', href: '#/configuration?voir=foyer' },
      { label: 'Catégories et icônes', href: '#/configuration?voir=categorisation' },
    ] },
  ];

  const logout = async () => {
    await api('/api/auth/logout', { method: 'POST' });
    setAuth('login');
  };

  const props = { meta, refreshMeta, params: route.params };
  return (
    <div className="app">
      <AppNav
        items={items}
        active={route.screen}
        home="accueil"
        onSelect={(id) => navigate(id as Screen)}
        top={
          <div className="nav-top">
            <button type="button" className="nav-search" onClick={() => setPalette(true)}>
              <Search size={15} strokeWidth={1.9} />
              <span>Rechercher</span>
              <kbd>Ctrl K</kbd>
            </button>
            <button type="button" className="nav-import" onClick={() => navigate('import')}>
              <Upload size={15} strokeWidth={1.9} />
              <span className="nav-import-text">
                Importer des relevés
                <span className="caption">dernier import il y a 2 j</span>
              </span>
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
      <CommandPalette meta={meta} open={palette} onClose={() => setPalette(false)} initial={new URLSearchParams(window.location.search).get('cmdk') ?? ''} />
      {route.screen === 'accueil' && <Accueil key={route.params.toString()} {...props} />}
      {route.screen === 'transactions' && <Transactions key={route.params.toString()} {...props} />}
      {route.screen === 'analyse' && <Analyse {...props} />}
      {route.screen === 'budget' && <BudgetScreen key={route.params.toString()} {...props} />}
      {route.screen === 'comptes' && <Comptes key={route.params.toString()} {...props} />}
      {route.screen === 'import' && <ImportScreen {...props} />}
      {route.screen === 'anomalies' && <Anomalies {...props} />}
      {route.screen === 'configuration' && <Configuration key={route.params.toString()} {...props} />}
    </div>
  );
}

export interface ScreenProps {
  meta: Meta | null;
  refreshMeta: () => void;
  params: URLSearchParams;
}
