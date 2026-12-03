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
import { BudgetsScreen } from './screens/Budgets';
import { Categorisation } from './screens/Categorisation';
import { ChargesScreen } from './screens/Charges';
import { PlacementsScreen } from './screens/Placements';

const SCREENS = ['accueil', 'import', 'transactions', 'analyse', 'budgets', 'charges', 'comptes', 'placements', 'categorisation', 'anomalies', 'configuration'] as const;
export type Screen = (typeof SCREENS)[number];

function readRoute(): { screen: Screen; params: URLSearchParams } {
  const [path, query = ''] = window.location.hash.replace(/^#\/?/, '').split('?');
  const screen = (SCREENS as readonly string[]).includes(path) ? (path as Screen) : 'accueil';
  return { screen, params: new URLSearchParams(query) };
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
    { id: 'import', label: 'Import', icon: 'upload' },
    { id: 'transactions', label: 'Transactions', icon: 'list' },
    { id: 'analyse', label: 'Analyse', icon: 'chart' },
    { id: 'budgets', label: 'Budgets', icon: 'budget' },
    { id: 'charges', label: 'Charges fixes', icon: 'recurring' },
    { id: 'comptes', label: 'Comptes', icon: 'wallet' },
    { id: 'placements', label: 'Placements', icon: 'trending' },
    { id: 'categorisation', label: 'Catégorisation', icon: 'tags', count: meta?.aVerifier || undefined },
    { id: 'anomalies', label: 'Anomalies', icon: 'alert', count: meta?.anomalies || undefined },
    { id: 'configuration', label: 'Configuration', icon: 'settings' },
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
        onSelect={(id) => navigate(id as Screen)}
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
      {route.screen === 'accueil' && <Accueil key={route.params.toString()} {...props} />}
      {route.screen === 'transactions' && <Transactions key={route.params.toString()} {...props} />}
      {route.screen === 'analyse' && <Analyse {...props} />}
      {route.screen === 'budgets' && <BudgetsScreen {...props} />}
      {route.screen === 'charges' && <ChargesScreen key={route.params.get('mois') ?? ''} {...props} />}
      {route.screen === 'categorisation' && <Categorisation {...props} />}
      {route.screen === 'comptes' && <Comptes {...props} />}
      {route.screen === 'placements' && <PlacementsScreen key={route.params.toString()} {...props} />}
      {route.screen === 'import' && <ImportScreen {...props} />}
      {route.screen === 'anomalies' && <Anomalies {...props} />}
      {route.screen === 'configuration' && <Configuration {...props} />}
    </div>
  );
}

export interface ScreenProps {
  meta: Meta | null;
  refreshMeta: () => void;
  params: URLSearchParams;
}
