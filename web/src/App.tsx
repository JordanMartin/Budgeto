import { CommandPalette } from './CommandPalette';
import { takeNavigation } from './history';
import { setIconRegistry } from './icons';
import { useCallback, useEffect, useState } from 'react';
import { api, setUnauthorizedHandler, type Meta } from './api';
import { AppNav, Button, Icon, type AppNavItem } from './ds';
import { currentTheme, toggleTheme } from './theme';
import { Login } from './screens/Login';
import { Transactions } from './screens/Transactions';
import { Accueil } from './screens/Accueil';
import { Comptes } from './screens/Comptes';
import { ImportScreen } from './screens/Import';
import { Anomalies } from './screens/Anomalies';
import { Configuration } from './screens/Configuration';
import { Categories } from './screens/Categorisation';
import { Analyse } from './screens/Analyse';
import { BudgetScreen } from './screens/Budget';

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

export function App() {
  const [auth, setAuth] = useState<AuthState>('loading');
  const [route, setRoute] = useState(readRoute);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [theme, setTheme] = useState(currentTheme);
  const [palette, setPalette] = useState(false);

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

  setIconRegistry(meta);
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
    { id: 'categories', label: 'Catégories', icon: 'tags', count: meta?.aVerifier || undefined, subs: [
      { label: 'Libellés sans catégorie', href: '#/categories?voir=sans-categorie' },
      { label: 'Règles', href: '#/categories?voir=regles' },
      { label: 'Catégories et icônes', href: '#/categories?voir=categories' },
    ] },
    { id: 'configuration', label: 'Configuration', icon: 'settings', subs: [
      { label: 'Foyer', href: '#/configuration?voir=foyer' },
      { label: 'Sécurité', href: '#/configuration?voir=securite' },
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
            <button type="button" className="nav-search" onClick={() => setPalette(true)} aria-keyshortcuts="Control+K Meta+K">
              <Icon name="search" />
              <span>Rechercher</span>
              <kbd>{MAC ? '⌘ K' : 'Ctrl K'}</kbd>
            </button>
            <button type="button" className="nav-import" aria-current={route.screen === 'import' ? 'page' : undefined} onClick={() => navigate('import')}>
              <Icon name="upload" />
              <span className="nav-import-text">
                Importer des relevés
                <span className="caption">{lastImportLabel(meta?.dernierImport)}</span>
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
    </div>
  );
}

export interface ScreenProps {
  meta: Meta | null;
  refreshMeta: () => void;
  params: URLSearchParams;
}
