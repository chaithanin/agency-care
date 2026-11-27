import { useCallback, useEffect, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { Alert, Box, Button, CircularProgress, Link, Paper, Stack, Table, TableBody, TableCell, TableRow, Typography } from '@mui/material';
import { api, errMsg } from '../../api/client';
import LoadError from '../../components/LoadError';
import { toast } from '../../components/toast';
import { useAuth } from '../../auth/AuthContext';
import { can } from '../../auth/roleAccess';

/**
 * Social Center → Settings (2026-11-27, phase 5). The two ways a post goes out, kept apart:
 * personal accounts are published by a person (guided); Facebook Pages and Instagram professional
 * accounts enabled on Settings → Meta are published through Meta's API. This page shows whether the
 * second is ready and what is missing. The token itself is only ever handled on Settings → Meta.
 */
interface S { metaConnected: boolean; missingPermissions: string[]; writesDisabled: boolean; officialAccounts: number; mediaLinksReady: boolean }

export default function SocialSettingsTab() {
  const { user } = useAuth();
  const manager = can(user, ['admin', 'super_admin', 'manager']);
  const [s, setS] = useState<S | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => { setError(''); api.get<S>('/social-center/settings').then((r) => setS(r.data)).catch((e) => setError(errMsg(e))); }, []);
  useEffect(load, [load]);
  const sync = async () => {
    setBusy(true);
    try { const r = await api.post('/social-center/official/sync'); toast.success(`${r.data.added} added, ${r.data.updated} updated${r.data.skipped.length ? `, ${r.data.skipped.length} skipped` : ''}`); load(); }
    catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };
  if (error) return <LoadError what="the settings" error={error} onRetry={load} />;
  if (!s) return <CircularProgress size={24} />;
  const ready = s.metaConnected && !s.missingPermissions.length && !s.writesDisabled && s.mediaLinksReady;
  return (
    <Box>
      <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
        <Typography variant="subtitle1" fontWeight={700} mb={1}>Personal profiles and accounts</Typography>
        <Typography variant="body2">
          Published by a person, on their own phone or computer. Agency Care prepares the post, shows the steps and records the person's confirmation with the post's link.
          Meta offers no way to post to a personal profile or a personal Instagram account, so nothing here ever tries, and no password, cookie or sign-in is kept.
        </Typography>
      </Paper>
      <Paper variant="outlined" sx={{ p: 2 }}>
        <Stack direction="row" justifyContent="space-between" alignItems="center" mb={1} flexWrap="wrap" gap={1}>
          <Typography variant="subtitle1" fontWeight={700}>Facebook Pages and Instagram professional accounts</Typography>
          {manager && <Button variant="outlined" disabled={busy} onClick={sync}>Refresh connected accounts</Button>}
        </Stack>
        <Typography variant="body2" mb={1.5}>
          Published through Meta's API by the company's one Meta connection. Enable the Pages and Instagram accounts on <Link component={RouterLink} to="/settings/integrations/meta">Settings → Meta</Link>; they then appear under Accounts. A post to one is marked "Published (verified by Meta)" only when Meta returns the post.
        </Typography>
        {ready ? <Alert severity="success" sx={{ mb: 1.5 }}>Ready: {s.officialAccounts} connected account{s.officialAccounts === 1 ? '' : 's'}.</Alert>
          : <Alert severity="warning" sx={{ mb: 1.5 }}>Not ready yet. What is missing is below; personal accounts are not affected.</Alert>}
        <Table size="small">
          <TableBody>
            <TableRow><TableCell sx={{ color: 'text.secondary' }}>Meta connection</TableCell><TableCell>{s.metaConnected ? 'Connected' : 'Not connected - an administrator pastes the token on Settings → Meta'}</TableCell></TableRow>
            <TableRow><TableCell sx={{ color: 'text.secondary' }}>Permissions still needed</TableCell><TableCell>{s.missingPermissions.length ? s.missingPermissions.join(', ') : 'None'}</TableCell></TableRow>
            <TableRow><TableCell sx={{ color: 'text.secondary' }}>Writing to Meta</TableCell><TableCell>{s.writesDisabled ? 'Switched off on the server (META_WRITES_DISABLED)' : 'On'}</TableCell></TableRow>
            <TableRow><TableCell sx={{ color: 'text.secondary' }}>Links for Meta to fetch photos</TableCell><TableCell>{s.mediaLinksReady ? 'Ready (signed, one hour each)' : 'Missing a server key'}</TableCell></TableRow>
            <TableRow><TableCell sx={{ color: 'text.secondary' }}>Connected accounts</TableCell><TableCell>{s.officialAccounts}</TableCell></TableRow>
          </TableBody>
        </Table>
        <Typography variant="caption" color="text.secondary" display="block" mt={1.5}>
          Instagram takes JPEG photos only, or one video as a reel, and allows a limited number of API posts a day; a post over the limit waits and is tried again. Video to a Facebook Page is posted by hand for now.
        </Typography>
      </Paper>
    </Box>
  );
}
