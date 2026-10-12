import { useEffect, useMemo, useState } from 'react';
import {
  Alert, Autocomplete, Box, Button, Chip, Dialog, DialogActions,
  DialogContent, DialogTitle, Grid, InputAdornment, LinearProgress, MenuItem, Paper,
  Stack, TextField, Typography,
} from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import RocketLaunchIcon from '@mui/icons-material/RocketLaunch';
import WarningAmberIcon from '@mui/icons-material/WarningAmber';
import { api, errMsg } from '../../api/client';
import { statusColor, statusLabel } from '../../utils/status';
import { formatDateTime } from '../../utils/format';
import EmptyState from '../EmptyState';
import LoadError from '../LoadError';
import { CardSkeleton } from '../Skeletons';
import {
  ONB_STATUSES, OnbListItem, OnbListResponse, daysSince, statusBarColor, statusTextColor,
} from './types';

interface Startable { id: string; code: string; name: string; province: string | null }

const STAT_CARDS: { key: string; label: string; color: string }[] = [
  { key: 'total', label: 'Total', color: 'text.primary' },
  ...ONB_STATUSES.map((s) => ({ key: s, label: statusLabel(s), color: statusTextColor(s) })),
];

export default function OnboardingDashboard({ onOpen }: { onOpen: (agencyId: string) => void }) {
  const [data, setData] = useState<OnbListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const [phase, setPhase] = useState('');
  const [q, setQ] = useState('');
  /**
   * Date range (owner, #21). The server half has accepted from/to since 2026-10-02 and this
   * dashboard never sent it, so it could not be used. Nothing on the server changed.
   *
   * It filters on the LAST ACTIVITY, which is what "between these dates" means for an onboarding in
   * progress — and an onboarding that has never moved belongs to no date, so a range excludes it.
   * That is the server's rule; it is repeated in the hint below rather than left to be discovered.
   */
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  const [startOpen, setStartOpen] = useState(false);
  const [candidates, setCandidates] = useState<Startable[]>([]);
  const [picked, setPicked] = useState<Startable | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState('');

  const load = () => {
    setLoading(true); setLoadError(null);
    api.get<OnbListResponse>('/agency-onboarding', {
      params: {
        status: status || undefined, phase: phase || undefined, q: q || undefined,
        from: from || undefined, to: to || undefined,
      },
    })
      .then((r) => setData(r.data))
      .catch((e) => { setData(null); setLoadError(errMsg(e)); })
      .finally(() => setLoading(false));
  };
  useEffect(load, [status, phase, q, from, to]);

  const openStart = () => {
    setStartOpen(true); setPicked(null); setError('');
    api.get<Startable[]>('/agency-onboarding/startable').then((r) => setCandidates(r.data ?? [])).catch(() => setCandidates([]));
  };

  const doStart = async () => {
    if (!picked) return;
    setStarting(true); setError('');
    try {
      await api.post(`/agency-onboarding/${picked.id}/start`, {});
      setStartOpen(false);
      onOpen(picked.id);
    } catch (e) {
      setError(errText(e));
    } finally { setStarting(false); }
  };

  const items = data?.items ?? [];
  const stats = data?.stats ?? {};

  return (
    <Box>
      <Stack direction="row" alignItems="center" spacing={1} mb={2} flexWrap="wrap" useFlexGap>
        <RocketLaunchIcon color="primary" />
        <Box sx={{ flex: 1, minWidth: 220 }}>
          <Typography variant="h5" fontWeight={800}>New Agency Onboarding</Typography>
          <Typography variant="caption" color="text.secondary">
            Track every agency from first meeting to full partnership
          </Typography>
        </Box>
        {data?.can.reassign && (
          <Button variant="contained" onClick={openStart} sx={{ borderRadius: 999 }}>Start Onboarding</Button>
        )}
      </Stack>

      <Grid container spacing={1.5} mb={2}>
        {STAT_CARDS.map((s) => (
          <Grid item xs={6} sm={4} md={2} key={s.key}>
            <Paper
              onClick={() => setStatus(s.key === 'total' ? '' : (status === s.key ? '' : s.key))}
              sx={{
                p: 2, cursor: 'pointer', borderRadius: 3,
                border: (t) => `1px solid ${status === s.key ? t.palette.primary.main : t.palette.divider}`,
              }}
            >
              <Typography variant="h5" fontWeight={800} sx={{ color: s.color }}>{stats[s.key] ?? 0}</Typography>
              <Typography variant="caption" fontWeight={600}>{s.label}</Typography>
            </Paper>
          </Grid>
        ))}
      </Grid>

      <Paper sx={{ p: 1.5, mb: 2, borderRadius: 3 }}>
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
          <TextField
            size="small" placeholder="Search agency / code / seller…" value={q}
            onChange={(e) => setQ(e.target.value)} sx={{ flex: 1, minWidth: 240 }}
            InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
          />
          <TextField size="small" select label="Status" value={status} onChange={(e) => setStatus(e.target.value)} sx={{ minWidth: 170 }}>
            <MenuItem value="">All statuses</MenuItem>
            {ONB_STATUSES.map((k) => (
              <MenuItem key={k} value={k}>{statusLabel(k)}</MenuItem>
            ))}
          </TextField>
          <TextField size="small" select label="Phase" value={phase} onChange={(e) => setPhase(e.target.value)} sx={{ minWidth: 150 }}>
            <MenuItem value="">All phases</MenuItem>
            {[1, 2, 3, 4, 5, 6, 7].map((n) => <MenuItem key={n} value={String(n)}>Phase {n}</MenuItem>)}
          </TextField>
          <TextField size="small" type="date" label="Active from" InputLabelProps={{ shrink: true }}
            value={from} onChange={(e) => setFrom(e.target.value)} sx={{ minWidth: 155 }} />
          <TextField size="small" type="date" label="Active to" InputLabelProps={{ shrink: true }}
            value={to} onChange={(e) => setTo(e.target.value)} sx={{ minWidth: 155 }}
            error={!!from && !!to && to < from}
            helperText={!!from && !!to && to < from ? 'Ends before it starts' : undefined} />
          {(from || to) && <Button size="small" onClick={() => { setFrom(''); setTo(''); }}>Clear dates</Button>}
        </Stack>
        {(from || to) && (
          <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }}>
            Filtering on last activity. An onboarding that has not moved yet belongs to no date and is left out.
          </Typography>
        )}
      </Paper>

      {loading ? (
        <CardSkeleton count={4} height={220} />
      ) : loadError ? (
        <LoadError what="onboarding records" error={loadError} onRetry={load} />
      ) : items.length === 0 ? (
        <Paper sx={{ borderRadius: 3 }}>
          {status || phase || q ? (
            <EmptyState icon={<RocketLaunchIcon />} title="No matching onboarding"
              message="Try clearing the search, status or phase filter." />
          ) : (
            <EmptyState icon={<RocketLaunchIcon />} title="No onboarding yet"
              message="Start onboarding for a new agency to track it from first meeting to full partnership."
              onCreate={data?.can.reassign ? openStart : undefined} createLabel="Start Onboarding" />
          )}
        </Paper>
      ) : (
        <Grid container spacing={2}>
          {items.map((row) => <Grid item xs={12} md={6} key={row.id}><AgencyCard row={row} onOpen={onOpen} /></Grid>)}
        </Grid>
      )}

      <Dialog open={startOpen} onClose={() => setStartOpen(false)} fullWidth maxWidth="sm">
        <DialogTitle fontWeight={800}>Start Onboarding</DialogTitle>
        <DialogContent>
          {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
          <Autocomplete
            options={candidates} value={picked} onChange={(_, v) => setPicked(v)}
            getOptionLabel={(o) => `${o.name} · ${o.code}`}
            renderInput={(p) => <TextField {...p} label="Agency" required autoFocus sx={{ mt: 1 }} />}
          />
          <Typography variant="caption" color="text.secondary" sx={{ mt: 1, display: 'block' }}>
            Only agencies without an onboarding record are listed.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setStartOpen(false)}>Cancel</Button>
          <Button variant="contained" disabled={!picked || starting} onClick={doStart}>Start</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

function AgencyCard({ row, onOpen }: { row: OnbListItem; onOpen: (id: string) => void }) {
  const silent = useMemo(() => daysSince(row.lastActivityAt), [row.lastActivityAt]);
  const alert = row.status === 'waiting_agency' || row.status === 'need_attention'
    ? `Silent for ${silent ?? 0} day(s) — the system sets this status automatically`
    : null;

  return (
    <Paper sx={{ p: 2, borderRadius: 3, height: '100%', display: 'flex', flexDirection: 'column', gap: 1.5 }}>
      <Stack direction="row" spacing={1} alignItems="flex-start">
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography variant="subtitle1" fontWeight={800} noWrap>{row.agencyName}</Typography>
          <Typography variant="caption" color="text.secondary">
            {row.agencyCode} · Assigned: {row.employeeName || '—'}
            {!!row.participantNames?.length && ` · with ${row.participantNames.join(', ')}`}
          </Typography>
        </Box>
        <Chip size="small" color={statusColor(row.status)} label={statusLabel(row.status)} />
      </Stack>

      <Box>
        <Stack direction="row" alignItems="center" spacing={1}>
          <Typography variant="caption" fontWeight={700} color="text.secondary" sx={{ flex: 1 }}>
            Phase {row.phase} of 7 — {row.phaseName}
          </Typography>
          <Typography variant="body2" fontWeight={800} color={statusTextColor(row.status)}>{row.pct}%</Typography>
        </Stack>
        <LinearProgress
          variant="determinate" value={row.pct} color={statusBarColor(row.status)}
          sx={{ height: 8, borderRadius: 4, my: 0.5 }}
        />
        <Typography variant="caption" color="text.secondary">
          {row.done} / {row.total} required items completed
        </Typography>
      </Box>

      {alert && (
        <Stack direction="row" spacing={1} alignItems="center"
          sx={{ p: 1, borderRadius: 2, bgcolor: 'warning.main', opacity: 0.9, color: 'warning.contrastText' }}>
          <WarningAmberIcon fontSize="small" />
          <Typography variant="caption" fontWeight={700}>{alert}</Typography>
        </Stack>
      )}

      <Stack direction="row" spacing={2} alignItems="flex-start" sx={{ mt: 'auto' }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography variant="caption" color="text.secondary" fontWeight={700} display="block">Next Action</Typography>
          <Typography variant="body2" fontWeight={600}>{row.nextAction}</Typography>
        </Box>
        <Box sx={{ textAlign: 'right' }}>
          <Typography variant="caption" color="text.secondary" fontWeight={700} display="block">Last activity</Typography>
          <Typography variant="body2">{formatDateTime(row.lastActivityAt)}</Typography>
        </Box>
      </Stack>

      <Button size="small" variant="contained" sx={{ alignSelf: 'flex-start', borderRadius: 999 }} onClick={() => onOpen(row.agencyId)}>
        Open Onboarding
      </Button>
    </Paper>
  );
}

export function errText(e: unknown): string {
  const r = e as { response?: { data?: { message?: string | string[] } } };
  const m = r?.response?.data?.message;
  if (Array.isArray(m)) return m.join(', ');
  return m || 'Something went wrong';
}
