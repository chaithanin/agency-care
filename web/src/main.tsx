import './utils/translatePatch'; // Must be imported first — prevents Google Translate from crashing React
import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { AuthProvider } from './auth/AuthContext';
import { I18nProvider } from './i18n';
import './styles/design-tokens.css';
import './fonts/fonts.css'; // Urbanist + Sarabun from our own build, not Google (2026-11-30)
import App from './App';
import { registerServiceWorker } from './push';
import { startNavMemory } from './utils/navMemory';

// Before the router stamps this history entry: a tab opened afresh forgets the pages of any other
// (see utils/navMemory). Back, Forward and a reload keep them.
startNavMemory();

// register the push service worker early (no-op if unsupported)
registerServiceWorker();

ReactDOM.createRoot(document.getElementById('root')!).render(
  /*
    ONE theme provider, and it is AppThemeProvider inside App.
    There used to be a second one here wrapping everything, with its own CssBaseline and its own
    palette (src/theme.ts — dark violet, `mode: 'dark'`). App mounts AppThemeProvider inside it, so
    the inner one won everywhere it reached and the outer one only ever showed on the two branches
    that render outside it: the splash and the LIFF linking page. Both are wrapped now, so this had
    nothing left to theme — and keeping a decorative provider around is how an afternoon gets spent
    editing a palette that cannot win.
  */
  <React.StrictMode>
    <BrowserRouter>
      <I18nProvider>
        <AuthProvider>
          <App />
        </AuthProvider>
      </I18nProvider>
    </BrowserRouter>
  </React.StrictMode>,
);
