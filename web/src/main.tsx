import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './ds/tokens.css';
import './ds/components.css';
import './app.css';
import { App } from './App';
import { initTheme } from './theme';

initTheme();

// Retour de la banque après identification (Enable Banking) : l'écran Comptes finalise la connexion.
// Le cookie de session (SameSite=Strict) n'accompagne pas cette navigation venue d'un autre site,
// mais il accompagne les appels que l'application fait ensuite.
if (window.location.pathname === '/retour-banque') {
  sessionStorage.setItem('budgeto-retour-banque', window.location.search);
  window.history.replaceState(null, '', '/#/comptes');
}
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
