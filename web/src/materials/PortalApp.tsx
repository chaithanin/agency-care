import { useEffect, useState, type ReactNode } from 'react';
import { Link as RouterLink, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AppBar, Box, Button, CircularProgress, Container, Tab, Tabs, Toolbar, Typography } from '@mui/material';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { AppThemeProvider } from '../theme/ThemeContext';
import { PortalDetailPage, PortalEditPage, PortalListPage, PortalNewPage } from './PortalPages';
import { useM } from './text';

/**
 * What an agency's own login sees: three pages and nothing else. The shell has no staff menu at all, and the
 * server refuses an agency account anything outside these routes (the Default-Deny guard), so this is the
 * friendly half of a rule the server enforces.
 */
function Shell({ children }: { children: ReactNode }) {
  const { user, logout } = useAuth();
  const { m, lang } = useM();
  const { pathname } = useLocation();
  const tab = pathname.startsWith('/agency-portal/requests') ? '/agency-portal/requests' : '/agency-portal';
  return (
    <Box sx={{ minHeight: '100vh', bgcolor: 'background.default' }}>
      <AppBar position="sticky" color="inherit" elevation={1}>
        <Toolbar sx={{ gap: 2, flexWrap: 'wrap' }}>
          <Typography variant="h6" sx={{ fontWeight: 700 }}>{m('portal.title')}</Typography>
          <Tabs value={tab} sx={{ flex: 1 }}>
            <Tab value="/agency-portal" label={m('portal.catalogue')} component={RouterLink} to="/agency-portal" />
            <Tab value="/agency-portal/requests" label={m('portal.mine')} component={RouterLink} to="/agency-portal/requests" />
          </Tabs>
          <Typography variant="body2" color="text.secondary">{user?.name}</Typography>
          <Button size="small" onClick={logout} lang={lang}>{m('portal.logout')}</Button>
        </Toolbar>
      </AppBar>
      <Container maxWidth="xl" sx={{ py: 3 }}>{children}</Container>
    </Box>
  );
}

/**
 * Decides, for a signed-in agency account, between the portal and the screens that existed before it.
 * The portal's own API answers 404 while the switch is off, so asking it once is how the browser learns
 * whether the portal is open; when it is not, the old screens carry on exactly as they did.
 */
export default function AgencyPortalEntry({ fallback }: { fallback: ReactNode }) {
  const [open, setOpen] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    api.get('/agency-portal/v1/projects').then(() => live && setOpen(true)).catch(() => live && setOpen(false));
    return () => { live = false; };
  }, []);
  if (open === null) return <Box sx={{ display: 'grid', placeItems: 'center', minHeight: '100vh' }}><CircularProgress /></Box>;
  if (!open) return <>{fallback}</>;
  return (
    <AppThemeProvider>
      <Shell>
        <Routes>
          <Route path="/agency-portal" element={<PortalNewPage />} />
          <Route path="/agency-portal/requests" element={<PortalListPage />} />
          <Route path="/agency-portal/requests/:id" element={<PortalDetailPage />} />
          <Route path="/agency-portal/requests/:id/edit" element={<PortalEditPage />} />
          <Route path="*" element={<Navigate to="/agency-portal" replace />} />
        </Routes>
      </Shell>
    </AppThemeProvider>
  );
}
