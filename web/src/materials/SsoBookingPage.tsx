import { useEffect, useState } from 'react';
import { Alert, Box, Button, CircularProgress, Paper, Stack, Typography } from '@mui/material';
import { api, tokenStore } from '../api/client';
import { useM } from './text';

/**
 * The exchange is started once per page load, outside the component. React runs an effect twice in development
 * (and may remount at any time): the first run strips the ticket from the address bar, so a second run would find
 * nothing and show a failure while the first run's exchange was succeeding. Both runs now share this one attempt.
 */
let attempt: Promise<void> | null = null;
function startExchange(): Promise<void> {
  if (attempt) return attempt;
  const raw = window.location.hash.startsWith('#') ? window.location.hash.slice(1) : '';
  const ticket = new URLSearchParams(raw).get('ticket');
  window.history.replaceState(null, '', window.location.pathname);
  attempt = !ticket
    ? Promise.reject(new Error('no ticket'))
    : api.post('/auth/sso/booking/exchange', { ticket }).then(({ data }) => {
        tokenStore.set(data.accessToken, data.refreshToken);
        window.location.replace('/agency-portal');
      });
  return attempt;
}

/**
 * Where the booking system sends an agency's person. The one-time ticket is in the URL FRAGMENT
 * (`#ticket=…`), which the browser never sends to any server and which is removed from the address bar
 * before anything else happens, so it cannot end up in history, a log or a referrer.
 *
 * The ticket is exchanged once; whatever goes wrong shows the same message (the reason is logged on the
 * server). On success the page is reloaded onto the portal so the whole app starts clean as that person.
 */
export default function SsoBookingPage() {
  const { m } = useM();
  const [failed, setFailed] = useState(false);

  useEffect(() => { startExchange().catch(() => setFailed(true)); }, []);

  return (
    <Box component="main" sx={{ display: 'grid', placeItems: 'center', minHeight: '100vh', p: 2 }}>
      <Paper sx={{ p: 4, width: '100%', maxWidth: 420 }} elevation={3}>
        {failed ? (
          <Stack spacing={2}>
            <Alert severity="error">{m('portal.ssoFailed')}</Alert>
            <Button variant="outlined" href="https://booking.chaithanin.com">{m('portal.backToBooking')}</Button>
          </Stack>
        ) : (
          <Stack spacing={2} alignItems="center">
            <CircularProgress />
            <Typography>{m('portal.signingIn')}</Typography>
          </Stack>
        )}
      </Paper>
    </Box>
  );
}
