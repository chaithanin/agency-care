import { useEffect, useState } from 'react';
import { Box, Paper, Typography, Stack, Chip, Button, Avatar, Divider, Alert } from '@mui/material';
import SettingsRoundedIcon from '@mui/icons-material/SettingsRounded';
import { useNavigate } from 'react-router-dom';
import { api, errMsg } from '../../api/client';
import { statusColor } from '../../utils/status';
import LoadError from '../../components/LoadError';
import { CardSkeleton } from '../../components/Skeletons';
import { useRealtime } from '../../realtime/realtime';
import { PLATFORMS, PLATFORM_META, Platform } from './platforms';

interface Account {
  id: string; platform: Platform; accountName: string; username?: string; profileImageUrl?: string;
  status: string; mode: 'live' | 'mock'; canPublish: boolean;
}

// Read-only on /social. Connecting/disconnecting lives in Settings → Integrations → Social Media.
// Colors come from the shared status map; these are only the account-specific wordings.
const ACCOUNT_STATUS_LABEL: Record<string, string> = {
  active: '● Connected',
  token_expired: '⚠ Token Expired',
  reauth_required: '⚠ Reauthorization Required',
  disconnected: '○ Disconnected',
  error: '✕ Error',
};

export default function SocialAccounts() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const navigate = useNavigate();

  const load = () => {
    setLoading(true);
    api.get<Account[]>('/social/accounts')
      .then((r) => { setAccounts(r.data ?? []); setError(null); })
      .catch((e) => setError(errMsg(e)))
      .finally(() => setLoading(false));
  };
  useEffect(load, []);
  useRealtime('social', load);

  const byPlatform = (p: Platform) => accounts.filter((a) => a.platform === p);
  const needsAttention = accounts.some((a) => a.status === 'reauth_required' || a.status === 'token_expired');

  const goSettings = () => navigate('/settings/integrations/social');

  return (
    <Box>
      <Stack direction="row" alignItems="center" sx={{ mb: 2 }}>
        <Typography variant="subtitle1" fontWeight={700} sx={{ flex: 1 }}>Connected Accounts</Typography>
        <Button variant="outlined" startIcon={<SettingsRoundedIcon />} onClick={goSettings}>Manage in Settings</Button>
      </Stack>

      {needsAttention && (
        <Alert severity="warning" sx={{ mb: 2 }} action={<Button color="inherit" size="small" onClick={goSettings}>Go to Social Media Settings</Button>}>
          Some accounts need reconnection before you can publish to them.
        </Alert>
      )}

      {error && <LoadError what="social accounts" error={error} onRetry={load} />}
      {loading && !accounts.length ? <CardSkeleton count={4} height={96} /> : !error && PLATFORMS.map((p) => (
        <Paper key={p} variant="outlined" sx={{ p: 2, mb: 2, borderRadius: 3 }}>
          <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1 }}>
            <Typography fontWeight={800} sx={{ color: PLATFORM_META[p].color }}>{PLATFORM_META[p].emoji} {PLATFORM_META[p].label}</Typography>
            <Chip size="small" label={`${byPlatform(p).length} account${byPlatform(p).length === 1 ? '' : 's'}`} />
          </Stack>
          {byPlatform(p).length === 0
            ? <Typography variant="body2" color="text.secondary">No accounts — connect one in <Button size="small" onClick={goSettings} sx={{ p: 0, minWidth: 0, verticalAlign: 'baseline' }}>Settings</Button>.</Typography>
            : (
              <Stack divider={<Divider />} spacing={1}>
                {byPlatform(p).map((a) => {
                  const s = { label: ACCOUNT_STATUS_LABEL[a.status] ?? a.status, color: statusColor(a.status) };
                  return (
                    <Stack key={a.id} direction="row" alignItems="center" spacing={1.5}>
                      <Avatar src={a.profileImageUrl || undefined} sx={{ width: 34, height: 34 }}>{a.accountName?.slice(0, 1)}</Avatar>
                      <Box sx={{ flex: 1, minWidth: 0 }}>
                        <Typography variant="body2" fontWeight={700} noWrap>{a.accountName}</Typography>
                        {a.username && <Typography variant="caption" color="text.secondary" noWrap>@{a.username}</Typography>}
                      </Box>
                      {a.mode === 'mock' && <Chip size="small" variant="outlined" label="MOCK" sx={{ height: 20, fontSize: 10 }} />}
                      <Chip size="small" color={s.color} label={s.label} />
                    </Stack>
                  );
                })}
              </Stack>
            )}
        </Paper>
      ))}
    </Box>
  );
}
