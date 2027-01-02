import { useEffect, useMemo, useState } from 'react';
import {
  Alert, Autocomplete, Badge, Box, Button, Chip, Dialog, DialogActions,
  DialogContent, DialogTitle, Grid, InputAdornment, LinearProgress, MenuItem, Paper,
  Stack, TextField, ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material';
import ViewAgendaRoundedIcon from '@mui/icons-material/ViewAgendaRounded';
import ViewKanbanRoundedIcon from '@mui/icons-material/ViewKanbanRounded';
import CalendarMonthRoundedIcon from '@mui/icons-material/CalendarMonthRounded';
import SearchIcon from '@mui/icons-material/Search';
import RocketLaunchIcon from '@mui/icons-material/RocketLaunch';
import WarningAmberIcon from '@mui/icons-material/WarningAmber';
import ForumRoundedIcon from '@mui/icons-material/ForumRounded';
import TuneRoundedIcon from '@mui/icons-material/TuneRounded';
import { useAuth } from '../../auth/AuthContext';
import { usePageState } from '../../hooks/usePageState';
import ChecklistTopicsDialog from './ChecklistTopicsDialog';
import RecordChat from '../RecordChat';
import StaffName from '../StaffName';
import { api, errMsg } from '../../api/client';
import { statusColor, statusLabel } from '../../utils/status';
import { formatDateTime } from '../../utils/format';
import EmptyState from '../EmptyState';
import LoadError from '../LoadError';
import { CardSkeleton } from '../Skeletons';
import NewAgencyPipeline from './NewAgencyPipeline';
import OnboardingCalendarView from './OnboardingCalendarView';
import { ONB_VIEWS, ONB_VIEW_LABEL, filterParams, rememberView, storedView, type OnbView } from './onboardingViews';
import {
  ONB_STATUSES, OnbListItem, OnbListResponse, daysSince, statusBarColor, statusTextColor,
} from './types';

interface Startable { id: string; code: string; name: string; province: string | null }

const VIEW_ICON: Record<OnbView, JSX.Element> = {
  cards: <ViewAgendaRoundedIcon fontSize="small" />,
  pipeline: <ViewKanbanRoundedIcon fontSize="small" />,
  calendar: <CalendarMonthRoundedIcon fontSize="small" />,
};

const STAT_CARDS: { key: string; label: string; color: string }[] = [
  { key: 'total', label: 'Total', color: 'text.primary' },
  ...ONB_STATUSES.map((s) => ({ key: s, label: statusLabel(s), color: statusTextColor(s) })),
];

export default function OnboardingDashboard({ onOpen }: { onOpen: (agencyId: string) => void }) {
  const [data, setData] = useState<OnbListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [status, setStatus] = usePageState('onboarding.status', '');
  const [phase, setPhase] = usePageState('onboarding.phase', '');
  const [q, setQ] = usePageState('onboarding.q', '');
  /**
   * Date range (owner, #21). The server half has accepted from/to since 2026-10-02 and this
   * dashboard never sent it, so it could not be used. Nothing on the server changed.
   *
   * It filters on the LAST ACTIVITY, which is what "between these dates" means for an onboarding in
   * progress — and an onboarding that has never moved belongs to no date, so a range excludes it.
   * That is the server's rule; it is repeated in the hint below rather than left to be discovered.
   */
  const [from, setFrom] = usePageState('onboarding.from', '');
  const [to, setTo] = usePageState('onboarding.to', '');
  /**
   * Cards, Pipeline or Calendar (owner, 2026-12-31: "Please add option to see as Callander view or
   * pipline view"). The page's state, so Back from an onboarding opened in a view returns to that
   * view, and in the address (`?view=pipeline`) for a link; a new visit opens the one this device
   * picked last (onboardingViews.ts).
   */
  const [view, setView] = usePageState<OnbView>('onboarding.view', () => storedView(), { url: 'view' });
  useEffect(() => { rememberView(view); }, [view]);
  const viewParams = useMemo(() => filterParams({ q, status, phase, from, to }), [q, status, phase, from, to]);

  const [startOpen, setStartOpen] = useState(false);
  const [topicsOpen, setTopicsOpen] = useState(false);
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
  // after a chat: the card's last activity and waiting questions, without the page going blank
  const refresh = () => {
    api.get<OnbListResponse>('/agency-onboarding', {
      params: { status: status || undefined, phase: phase || undefined, q: q || undefined, from: from || undefined, to: to || undefined },
    }).then((r) => setData(r.data)).catch(() => {});
  };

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
        {/* the views, where the owner drew them: left of Checklist topics (2026-12-31) */}
        <ToggleButtonGroup size="small" exclusive color="primary" value={view} onChange={(_, v) => v && setView(v)}
          aria-label="View the onboardings as" translate="no"
          sx={{
            '& .MuiToggleButton-root': { px: 1.5, textTransform: 'none', gap: 0.75, fontWeight: 600 },
            '& .MuiToggleButtonGroup-firstButton': { borderTopLeftRadius: 999, borderBottomLeftRadius: 999 },
            '& .MuiToggleButtonGroup-lastButton': { borderTopRightRadius: 999, borderBottomRightRadius: 999 },
          }}>
          {ONB_VIEWS.map((v) => (
            <ToggleButton key={v} value={v} aria-label={`${ONB_VIEW_LABEL[v]} view`} translate="no">
              {VIEW_ICON[v]}{ONB_VIEW_LABEL[v]}
            </ToggleButton>
          ))}
        </ToggleButtonGroup>
        {/* managers keep the checklist topics (owner, 2026-12-15, #44) */}
        {data?.can.editChecklist && (
          <Button variant="outlined" startIcon={<TuneRoundedIcon />} onClick={() => setTopicsOpen(true)} sx={{ borderRadius: 999 }}>
            Checklist topics
          </Button>
        )}
        {data?.can.reassign && (
          <Button variant="contained" onClick={openStart} sx={{ borderRadius: 999 }}>Start Onboarding</Button>
        )}
      </Stack>
      <ChecklistTopicsDialog open={topicsOpen} onClose={(changed) => { setTopicsOpen(false); if (changed) refresh(); }} />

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

      {view === 'pipeline' ? (
        <NewAgencyPipeline embed={{ params: viewParams, onOpen }} />
      ) : view === 'calendar' ? (
        <OnboardingCalendarView params={viewParams} onOpen={onOpen} />
      ) : loading ? (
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
          {items.map((row) => <Grid item xs={12} md={6} key={row.id}><AgencyCard row={row} onOpen={onOpen} onChanged={refresh} /></Grid>)}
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

function AgencyCard({ row, onOpen, onChanged }: { row: OnbListItem; onOpen: (id: string) => void; onChanged: () => void }) {
  const { user } = useAuth();
  const [chatOpen, setChatOpen] = useState(false);
  const silent = useMemo(() => daysSince(row.lastActivityAt), [row.lastActivityAt]);
  const alert = row.status === 'waiting_agency' || row.status === 'need_attention'
    ? `Silent for ${silent ?? 0} day(s) — the system sets this status automatically`
    : null;
  const mine = !!user?.id && user.id === row.sellerUserId;
  const last = row.lastEvent;

  return (
    <Paper sx={{ p: 2, borderRadius: 3, height: '100%', display: 'flex', flexDirection: 'column', gap: 1.5 }}>
      <Stack direction="row" spacing={1} alignItems="flex-start">
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography variant="subtitle1" fontWeight={800} noWrap>{row.agencyName}</Typography>
          <Typography variant="caption" color="text.secondary">
            {row.agencyCode}
            {!!row.participantNames?.length && ` · with ${row.participantNames.join(', ')}`}
          </Typography>
        </Box>
        <Chip size="small" color={statusColor(row.status)} label={statusLabel(row.status)} />
      </Stack>

      {/* Who it is with, and who put them there (owner, 2026-12-10): faces, not a line of text */}
      <Stack direction="row" spacing={1.5} sx={{ minWidth: 0 }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <StaffName name={row.employeeName || null} employeeId={row.employeeId} size={36} bold sub="Seller" />
        </Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          {row.assignedBy
            ? <StaffName name={row.assignedBy.name} userId={row.assignedBy.userId} size={36} bold
                sub={row.assignedBy.via === 'started' ? 'Started it' : 'Assigned by'}
                title={row.assignedBy.via === 'started' ? 'Nobody is recorded as assigning the seller; this is who started the onboarding' : undefined} />
            : <Typography variant="caption" color="text.secondary">Assigned by: not recorded</Typography>}
        </Box>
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

      {/* The last thing that happened, what it was and by whom */}
      <Box sx={{ p: 1, borderRadius: 2, bgcolor: 'action.hover' }}>
        <Typography variant="caption" color="text.secondary" fontWeight={700} display="block">Last activity</Typography>
        {last ? (
          <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 0.5, minWidth: 0 }}>
            {last.by && <StaffName name={last.by.name} userId={last.by.userId} size={28} dense />}
            <Box sx={{ minWidth: 0 }}>
              <Typography variant="body2" fontWeight={600} sx={{ overflowWrap: 'anywhere' }}>{last.text}</Typography>
              <Typography variant="caption" color="text.secondary">
                {last.by?.name ? `by ${last.by.name} · ` : ''}{formatDateTime(last.at)}
              </Typography>
            </Box>
          </Stack>
        ) : (
          <Typography variant="body2" color="text.secondary">Nothing yet</Typography>
        )}
      </Box>

      <Box sx={{ mt: 'auto' }}>
        <Typography variant="caption" color="text.secondary" fontWeight={700} display="block">Next Action</Typography>
        <Typography variant="body2" fontWeight={600}>{row.nextAction}</Typography>
      </Box>

      <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
        <Button size="small" variant="contained" sx={{ borderRadius: 999 }} onClick={() => onOpen(row.agencyId)}>
          Open Onboarding
        </Button>
        {/* Talk to the seller right here: a message from anybody else is a task of theirs until answered */}
        <Badge color="error" badgeContent={row.openQuestions} invisible={!row.openQuestions}>
          <Button size="small" variant="outlined" sx={{ borderRadius: 999 }} startIcon={<ForumRoundedIcon />} onClick={() => setChatOpen(true)}>
            {mine || !row.employeeId ? 'Chat' : 'Message seller'}
          </Button>
        </Badge>
        {!!row.openQuestions && (
          <Chip size="small" color={mine ? 'error' : 'warning'} variant="outlined"
            label={mine ? 'Your answer is needed' : 'Waiting for the seller'} />
        )}
      </Stack>

      <Dialog open={chatOpen} onClose={() => { setChatOpen(false); onChanged(); }} fullWidth maxWidth="sm">
        <DialogTitle fontWeight={800} sx={{ pb: 0.5 }}>{row.agencyName}</DialogTitle>
        <DialogContent>
          {chatOpen && <RecordChat type="agency_onboarding" id={row.agencyId} to={row.employeeName || null} maxHeight={360} onChanged={onChanged} />}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => onOpen(row.agencyId)}>Open Onboarding</Button>
          <Button onClick={() => { setChatOpen(false); onChanged(); }}>Close</Button>
        </DialogActions>
      </Dialog>
    </Paper>
  );
}

export function errText(e: unknown): string {
  const r = e as { response?: { data?: { message?: string | string[] } } };
  const m = r?.response?.data?.message;
  if (Array.isArray(m)) return m.join(', ');
  return m || 'Something went wrong';
}
