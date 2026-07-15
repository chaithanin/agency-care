import './utils/translatePatch'; // Must be imported first — prevents Google Translate from crashing React
import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { ThemeProvider, CssBaseline } from '@mui/material';
import { theme } from './theme';
import { AuthProvider } from './auth/AuthContext';
import { I18nProvider } from './i18n';
import './styles/design-tokens.css';
import App from './App';
import { registerServiceWorker } from './push';

// register the push service worker early (no-op if unsupported)
registerServiceWorker();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <BrowserRouter>
        <I18nProvider>
          <AuthProvider>
            <App />
          </AuthProvider>
        </I18nProvider>
      </BrowserRouter>
    </ThemeProvider>
  </React.StrictMode>,
);
