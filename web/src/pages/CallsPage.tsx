import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Box, Typography, Paper, Grid, Stack, Button, Chip, CircularProgress, Collapse,
  Table, TableHead, TableRow, TableCell, TableBody, TablePagination, Dialog, DialogTitle, DialogContent, DialogActions,
  TextField, MenuItem, Divider, Alert,
} from '@mui/material';
import CallRoundedIcon from '@mui/icons-material/CallRounded';
import CallReceivedRoundedIcon from '@mui/icons-material/CallReceivedRounded';
import CallMadeRoundedIcon from '@mui/icons-material/CallMadeRounded';
import ExpandMoreRoundedIcon from '@mui/icons-material/ExpandMoreRounded';
import AutoAwesomeRoundedIcon from '@mui/icons-material/AutoAwesomeRounded';
import SyncRoundedIcon from '@mui/icons-material/SyncRounded';
import FileDownloadRoundedIcon from '@mui/icons-material/FileDownloadRounded';
import CampaignRoundedIcon from '@mui/icons-material/CampaignRounded';
import { api, errMsg } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import EmptyState from '../components/EmptyState';
import { usePref } from '../hooks/usePref';
import { usePageState } from '../hooks/usePageState';
import { useOnChange } from '../hooks/useOnChange';
import LoadError from '../components/LoadError';
import { TableSkeleton } from '../components/Skeletons';
import { statusColor } from '../utils/status';
import { formatDateTime } from '../utils/format';
import { businessToday } from '../utils/today';
import { useUnsavedGuard } from '../hooks/useUnsavedGuard';
import CallStatsPanel from '../components/CallStatsPanel';
import SharedNumbersDialog, { type SharedNumberRow } from '../components/SharedNumbersDialog';
import CallCampaignFields, { NO_CAMPAIGN, campaignPayload, type CampaignValue } from '../components/CallCampaignFields';
import CallCampaignTag from '../components/CallCampaignTag';
import { CAMPAIGN_REPORT_PATH, responseColor, responseLabel, statusLabel, type CallCampaign } from '../utils/callCampaigns';
import { useNavigate } from 'react-router-dom';
import {
  ANY_MISSED, MISSED_STATUSES, fmtTalk, groupsFor, hasNextPeriod, periodRange, shiftPeriod, statusMatches, totalsOf,
  type CallGroup, type PeriodKind, type PersonSort,
} from '../utils/callStats';
import { ExportOnly } from '../auth/exportAccess';

interface Call {
  id: string; leadId?: string | null; agencyId?: string | null; direction: string;
  fromNumber?: string | null; toNumber?: string | null; status: string;
  contactName?: string | null; deviceName?: string | null; employeeName?: string | null;
  matchedType?: 'agency' | 'lead' | null; matchedName?: string | null;
  matchedAgencyId?: string | null; matchedLeadId?: string | null;
  startedAt?: string | null; endedAt?: string | null; durationSec?: number | null;
  recordingUrl?: string | null; transcript?: string | null; summary?: string | null;
  keyPoints?: string[] | null; followUp?: string | null; actionItems?: { text: string; done?: boolean }[] | null;
  provider?: string | null; createdAt: string;
  employeeId?: string | null; createdById?: string | null;
  campaignId?: string | null; campaignName?: string | null; campaignResponse?: string | null; campaignCallStatus?: string | null;
}

const fmtDur = (s?: number | null) => (s == null ? '—' : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`);
const fmtDT = (s?: string | null) => formatDateTime(s);

export default function CallsPage() {
  const [calls, setCalls] = useState<Call[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [expanded, setExpanded] = usePageState<string | null>('calls.expanded', null);
  const [logOpen, setLogOpen] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [msg, setMsg] = useState('');
  const { user } = useAuth();
  const isMgr = ['manager', 'super_admin', 'admin'].includes(user?.role ?? '');
  const navigate = useNavigate();
  // Every campaign, once for the page: each call's row offers them, and a list of a hundred rows
  // must not ask a hundred times.
  const [campaigns, setCampaigns] = useState<CallCampaign[]>([]);
  useEffect(() => {
    api.get<CallCampaign[]>('/calls/campaigns').then((r) => setCampaigns(r.data ?? [])).catch(() => setCampaigns([]));
  }, []);

  // filters — from/to are server-side (bound the dataset); the rest filter the loaded set live
  const [from, setFrom] = usePageState('calls.from', '');
  const [to, setTo] = usePageState('calls.to', '');
  const [fDir, setFDir] = usePageState('calls.direction', '', { url: 'direction' });
  const [fStatus, setFStatus] = usePageState('calls.status', '', { url: 'status' });
  const [fPerson, setFPerson] = usePageState('calls.person', '', { url: 'person' }); // device or employee name
  const [q, setQ] = usePageState('calls.q', '', { url: 'q' }); // number / contact / matched name
  const [aiOnly, setAiOnly] = usePageState('calls.aiOnly', false); // set by the "With AI summary" figure

  // The period the statistics (and so the whole page) show: day / week / month / year / all
  // (owner, 2026-11-19). It writes From / To; typing a date by hand makes it 'custom'.
  const today = businessToday();
  const [periodKind, setPeriodKind] = usePageState<PeriodKind | 'custom'>('calls.period', 'all');
  const [anchor, setAnchor] = usePageState('calls.anchor', today);
  const applyPeriod = (kind: PeriodKind, at: string) => {
    const r = periodRange(kind, at);
    setPeriodKind(kind); setAnchor(at); setFrom(r.from); setTo(r.to);
  };
  const period = periodKind === 'custom'
    ? { kind: 'custom' as const, label: from || to ? `${from || '...'} to ${to || '...'}` : 'All time', canPrev: false, canNext: false }
    : { kind: periodKind, label: periodRange(periodKind, anchor).label, canPrev: periodKind !== 'all', canNext: hasNextPeriod(periodKind, anchor, today) };

  // Every call in the date range, counted per person x direction x status (`/calls/stats`). The
  // figures and the ranking come from these, so they cover every call - not the newest 5,000 the
  // list holds (owner, 2026-11-19).
  const [groups, setGroups] = useState<CallGroup[]>([]);
  const [statsLoading, setStatsLoading] = useState(true);
  const [statsErr, setStatsErr] = useState('');
  const [personSort, setPersonSort] = usePageState<PersonSort>('calls.personSort', 'calls');
  const statsRef = useRef<HTMLDivElement>(null);
  const tableRef = useRef<HTMLDivElement>(null);
  const loadStats = useCallback(() => {
    setStatsLoading(true); setStatsErr('');
    const params: Record<string, string> = {};
    if (from) params.from = from;
    if (to) params.to = to;
    api.get<{ groups: CallGroup[] }>('/calls/stats', { params })
      .then((r) => setGroups(r.data?.groups ?? []))
      .catch((e) => { setGroups([]); setStatsErr(errMsg(e)); })
      .finally(() => setStatsLoading(false));
  }, [from, to]);
  useEffect(() => { loadStats(); }, [loadStats]);
  const [page, setPage] = usePageState('calls.page', 0);
  const [rowsPerPage, setRowsPerPage] = usePref('calls.pageSize', 100); // #16 persists across sessions

  const load = useCallback(() => {
    setLoading(true);
    setLoadErr(null);
    const params: Record<string, string> = { limit: '5000' };
    if (from) params.from = from;
    if (to) params.to = to;
    api.get<Call[]>('/calls', { params })
      .then((r) => setCalls(r.data ?? [])).catch((e) => setLoadErr(errMsg(e))).finally(() => setLoading(false));
  }, [from, to]);
  useEffect(() => { load(); }, [load]);

  /**
   * Whether SureMDM is refusing the credentials this instance holds.
   *
   * The server has answered this at `/calls/suremdm/status` since it was built, and this page has
   * never asked. The hourly sync stops after the first refusal, so the only sign on screen was
   * that call history quietly stopped growing — and pressing Sync produced a generic failure with
   * a hint ("check that SUREMDM_* env vars are set") that is wrong in exactly this case: the
   * variables ARE set, the password behind one of them is expired. On 21 October that is what
   * happened, and the only place it said so was the Cloud Run log.
   */
  const [sure, setSure] = useState<{ credentialsRejected?: boolean; credentialsRejectedSince?: string | null; credentialsRejectedMessage?: string | null } | null>(null);
  const loadSureStatus = useCallback(() => {
    api.get('/calls/suremdm/status').then((r) => setSure(r.data)).catch(() => setSure(null));
  }, []);
  useEffect(() => { loadSureStatus(); }, [loadSureStatus]);

  // Numbers on more than one agency - their calls stay unlinked until the team fixes the records
  // (owner, 2026-11-19). Managers only, like the sync.
  const [shared, setShared] = useState<SharedNumberRow[]>([]);
  const [sharedOpen, setSharedOpen] = useState(false);
  useEffect(() => {
    if (!isMgr) return;
    api.get<{ rows: SharedNumberRow[] }>('/calls/shared-numbers').then((r) => setShared(r.data?.rows ?? [])).catch(() => setShared([]));
  }, [isMgr]);
  const sharedWaiting = shared.reduce((n, r) => n + r.calls, 0);

  const otherNum = (c: Call) => (c.direction === 'inbound' ? c.fromNumber : c.toNumber) || '';
  const whoLabel = (c: Call) => c.matchedName || c.contactName || '';

  // people/device options for the filter dropdown
  const people = useMemo(
    () => [...new Set([...calls.map((c) => c.deviceName || c.employeeName || ''), ...groups.map((g) => g.person)].filter(Boolean))].sort(),
    [calls, groups],
  );

  const filtered = useMemo(() => calls.filter((c) => {
    if (fDir && c.direction !== fDir) return false;
    if (!statusMatches(c.status, fStatus)) return false;
    if (aiOnly && !(c.summary || c.transcript)) return false;
    if (fPerson && (c.deviceName || c.employeeName || '') !== fPerson) return false;
    if (q) {
      const s = q.trim().toLowerCase();
      const hay = `${otherNum(c)} ${whoLabel(c)} ${c.employeeName ?? ''}`.toLowerCase();
      if (!hay.includes(s)) return false;
    }
    return true;
  }), [calls, fDir, fStatus, fPerson, q, aiOnly]);

  // reset to first page whenever a filter changes — not on arrival with the ones it came Back with
  useOnChange(() => setPage(0), [fDir, fStatus, fPerson, q, from, to, aiOnly]);
  // a list that shrank under the page (new calls loaded): its last page, once it has rows at all
  const lastPage = Math.max(0, Math.ceil(filtered.length / rowsPerPage) - 1);
  useEffect(() => { if (filtered.length > 0 && page > lastPage) setPage(lastPage); }, [filtered.length, page, lastPage, setPage]);
  const paged = useMemo(() => filtered.slice(page * rowsPerPage, page * rowsPerPage + rowsPerPage), [filtered, page, rowsPerPage]);

  const syncSure = async () => {
    setSyncing(true); setErr(''); setMsg('');
    try {
      const r = await api.post<{ devices: number; total: number; created: number; updated: number }>('/calls/suremdm/sync');
      const d = r.data;
      setMsg(`SureMDM sync: ${d.created} new, ${d.updated} updated from ${d.devices} device(s) (${d.total} logs scanned).`);
      load();
      loadStats();
      loadSureStatus();
    } catch (e) {
      // The server's own message names the remedy when the credentials are the problem; the old
      // fallback guessed at unset variables, which is the one thing it is not.
      setErr(errMsg(e) || 'SureMDM sync failed.');
      loadSureStatus();
    } finally {
      setSyncing(false);
    }
  };

  // The figures. From the server's groups (every call in the range) with the page's filters applied;
  // only a free-text search cannot be applied to a group, so then they count the loaded rows.
  const filters = { direction: fDir, status: fStatus, person: fPerson };
  const fromGroups = !q && !statsErr && !statsLoading;
  const totals = fromGroups
    ? totalsOf(groupsFor(groups, filters), aiOnly)
    : {
      calls: filtered.length,
      talkSec: filtered.reduce((n, c) => n + (c.durationSec || 0), 0),
      talkSecKnown: true,
      withAi: filtered.filter((c) => c.summary || c.transcript).length,
      missed: filtered.filter((c) => MISSED_STATUSES.includes(c.status)).length,
      inbound: filtered.filter((c) => c.direction === 'inbound').length,
      outbound: filtered.filter((c) => c.direction === 'outbound').length,
    };
  // How many calls the range holds against how many the list could load - the list stops at 5,000.
  const inRange = totalsOf(groups).calls;
  const listCapped = !statsLoading && !statsErr && inRange > calls.length;
  // The ranking follows the direction / status filters, never the person filter (it is the picker).
  const rankingGroups = groupsFor(groups, { direction: fDir, status: fStatus });

  const scrollTo = (r: React.RefObject<HTMLDivElement>) => r.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  // A figure filters the list to the calls it counts; clicking the one already on clears it.
  const pickFigure = (kind: 'all' | 'inbound' | 'outbound' | 'missed' | 'ai' | 'talk') => {
    if (kind === 'talk') { setPersonSort('talkSec'); scrollTo(statsRef); return; }
    if (kind === 'all') { setFDir(''); setFStatus(''); setAiOnly(false); }
    if (kind === 'inbound' || kind === 'outbound') setFDir(fDir === kind ? '' : kind);
    if (kind === 'missed') setFStatus(fStatus === ANY_MISSED ? '' : ANY_MISSED);
    if (kind === 'ai') setAiOnly(!aiOnly);
    scrollTo(tableRef);
  };

  const exportCsv = () => {
    const esc = (v: unknown) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const head = ['When', 'Direction', 'Number', 'Matched To', 'Match Type', 'Contact (device)', 'Duration (sec)', 'Status', 'Device', 'Handled By'];
    const lines = filtered.map((c) => [
      c.startedAt || c.createdAt ? new Date(c.startedAt || c.createdAt).toLocaleString('en-GB') : '',
      c.direction, otherNum(c), c.matchedName ?? '', c.matchedType ?? '',
      c.contactName ?? '', c.durationSec ?? '', c.status, c.deviceName ?? '', c.employeeName ?? '',
    ].map(esc).join(','));
    const csv = '﻿' + [head.join(','), ...lines].join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
    a.download = `call-log-${businessToday()}.csv`;
    a.click(); URL.revokeObjectURL(a.href);
  };

  const Stat = ({ label, value, color, onClick, active, hint }: { label: string; value: string; color: string; onClick: () => void; active?: boolean; hint: string }) => (
    <Grid item xs={6} sm={4} md={2}>
      <Paper variant="outlined" component="button" type="button" onClick={onClick} title={hint} aria-pressed={!!active}
        sx={{
          p: 1.5, width: '100%', textAlign: 'left', cursor: 'pointer', font: 'inherit', color: 'inherit',
          borderLeft: `4px solid ${color}`, bgcolor: active ? 'action.selected' : 'background.paper',
          outline: active ? `2px solid ${color}` : 'none', transition: 'background-color .15s',
          '&:hover': { bgcolor: 'action.hover' },
        }}>
        <Typography variant="h5" fontWeight={800}>{value}</Typography>
        <Typography variant="caption" color="text.secondary">{label}</Typography>
      </Paper>
    </Grid>
  );

  return (
    <Box sx={{ p: { xs: 1.5, md: 3 }, width: '100%', maxWidth: '100%' }}>
      <Stack direction="row" alignItems="center" sx={{ mb: 2 }}>
        <Typography variant="h5" fontWeight={800}>📞 Call Log</Typography>
        <Box flexGrow={1} />
        {isMgr && (
          <Button variant="outlined" startIcon={syncing ? <CircularProgress size={16} /> : <SyncRoundedIcon />}
            onClick={syncSure} disabled={syncing} sx={{ mr: 1 }}>
            {syncing ? 'Syncing…' : 'Sync from SureMDM'}
          </Button>
        )}
        <Button variant="outlined" startIcon={<CampaignRoundedIcon />} onClick={() => navigate(CAMPAIGN_REPORT_PATH)} sx={{ mr: 1 }}>
          Special tasks
        </Button>
        <ExportOnly><Button variant="outlined" startIcon={<FileDownloadRoundedIcon />} onClick={exportCsv} disabled={!filtered.length} sx={{ mr: 1 }}>
          Export ({filtered.length.toLocaleString()})
        </Button></ExportOnly>
        <Button variant="contained" startIcon={<CallRoundedIcon />} onClick={() => setLogOpen(true)}>Log a call</Button>
      </Stack>

      {msg && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setMsg('')}>{msg}</Alert>}

      {/* Not dismissible on purpose: it is true until somebody deploys, and a banner people can
          wave away is how a stopped sync goes unnoticed for another week. */}
      {sure?.credentialsRejected && (
        <Alert severity="error" sx={{ mb: 2 }}>
          <b>Call history has stopped syncing.</b>{' '}
          {sure.credentialsRejectedMessage}
          {sure.credentialsRejectedSince && (
            <> — refused since {new Date(sure.credentialsRejectedSince).toLocaleString()}.</>
          )}
        </Alert>
      )}

      {/* Filters */}
      <Paper variant="outlined" sx={{ p: 1.5, mb: 2 }}>
        <Grid container spacing={1.5} alignItems="center">
          <Grid item xs={6} md={2}>
            <TextField label="From" type="date" size="small" fullWidth InputLabelProps={{ shrink: true }}
              value={from} onChange={(e) => { setFrom(e.target.value); setPeriodKind('custom'); }} />
          </Grid>
          <Grid item xs={6} md={2}>
            <TextField label="To" type="date" size="small" fullWidth InputLabelProps={{ shrink: true }}
              value={to} onChange={(e) => { setTo(e.target.value); setPeriodKind('custom'); }} />
          </Grid>
          <Grid item xs={6} md={2}>
            <TextField label="Direction" select size="small" fullWidth value={fDir} onChange={(e) => setFDir(e.target.value)}>
              <MenuItem value="">All</MenuItem>
              <MenuItem value="inbound">Inbound</MenuItem>
              <MenuItem value="outbound">Outbound</MenuItem>
            </TextField>
          </Grid>
          <Grid item xs={6} md={2}>
            <TextField label="Status" select size="small" fullWidth value={fStatus} onChange={(e) => setFStatus(e.target.value)}>
              <MenuItem value="">All</MenuItem>
              <MenuItem value={ANY_MISSED}>Missed / rejected (all)</MenuItem>
              <MenuItem value="completed">Completed</MenuItem>
              <MenuItem value="missed">Missed</MenuItem>
              <MenuItem value="rejected">Rejected</MenuItem>
            </TextField>
          </Grid>
          <Grid item xs={6} md={2}>
            <TextField label="Person / Device" select size="small" fullWidth value={fPerson} onChange={(e) => setFPerson(e.target.value)}>
              <MenuItem value="">Everyone</MenuItem>
              {people.map((p) => <MenuItem key={p} value={p}>{p}</MenuItem>)}
            </TextField>
          </Grid>
          <Grid item xs={6} md={2}>
            <TextField label="Search number / name" size="small" fullWidth value={q} onChange={(e) => setQ(e.target.value)} />
          </Grid>
        </Grid>
      </Paper>

      <Grid container spacing={1.5} sx={{ mb: 1 }}>
        <Stat label="Calls" value={totals.calls.toLocaleString()} color="#0369A1" hint="Show every call (clears direction, status and AI)"
          active={!fDir && !fStatus && !aiOnly} onClick={() => pickFigure('all')} />
        <Stat label="Outbound" value={totals.outbound.toLocaleString()} color="#0EA5E9" hint="Show only calls we made"
          active={fDir === 'outbound'} onClick={() => pickFigure('outbound')} />
        <Stat label="Inbound" value={totals.inbound.toLocaleString()} color="#10B981" hint="Show only calls we received"
          active={fDir === 'inbound'} onClick={() => pickFigure('inbound')} />
        <Stat label="Missed / rejected" value={totals.missed.toLocaleString()} color="#EF4444" hint="Show only missed, rejected or failed calls"
          active={fStatus === ANY_MISSED} onClick={() => pickFigure('missed')} />
        <Stat label="Total talk time" value={totals.talkSecKnown ? fmtTalk(totals.talkSec) : '-'} color="#7E57C2" hint="Who talked the longest"
          onClick={() => pickFigure('talk')} />
        <Stat label="With AI summary" value={totals.withAi.toLocaleString()} color="#22C55E" hint="Show only calls with an AI summary"
          active={aiOnly} onClick={() => pickFigure('ai')} />
      </Grid>
      <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 2 }}>
        {fromGroups
          ? `Every call ${from || to ? `in ${period.label}` : 'on record'}${fPerson ? ` for ${fPerson}` : ''}. Click a figure to filter the list.`
          : q ? 'Counted from the calls loaded below, because a search is in use.'
            : statsErr ? 'Counted from the calls loaded below - the full figures could not be loaded.' : 'Loading the full figures...'}
      </Typography>

      <CallStatsPanel ref={statsRef} groups={rankingGroups} selected={fPerson}
        onPick={(p) => { setFPerson(p); if (p) scrollTo(tableRef); }}
        sort={personSort} onSort={setPersonSort} loading={statsLoading} error={statsErr}
        period={period}
        onPeriodKind={(k) => applyPeriod(k, periodKind === 'custom' || periodKind === 'all' ? today : anchor)}
        onPeriodShift={(dir) => { if (periodKind !== 'custom' && periodKind !== 'all') applyPeriod(periodKind, shiftPeriod(periodKind, anchor, dir)); }} />

      {isMgr && shared.length > 0 && (
        <Alert severity="warning" sx={{ mb: 2 }}
          action={<Button color="inherit" size="small" onClick={() => setSharedOpen(true)}>View the list</Button>}>
          {sharedWaiting.toLocaleString()} {sharedWaiting === 1 ? 'call is' : 'calls are'} not linked to an agency because {shared.length.toLocaleString()} {shared.length === 1 ? 'number is' : 'numbers are'} on more than one agency.
        </Alert>
      )}
      <SharedNumbersDialog open={sharedOpen} onClose={() => setSharedOpen(false)} rows={shared} />

      {listCapped && (
        <Alert severity="info" sx={{ mb: 2 }}>
          The list shows the newest {calls.length.toLocaleString()} of {inRange.toLocaleString()} calls. The figures and the statistics above count all of them - choose a date range to list older calls.
        </Alert>
      )}

      <Paper variant="outlined" sx={{ p: 1, mb: 2, bgcolor: 'action.hover' }}>
        <Typography variant="caption" color="text.secondary">
          <AutoAwesomeRoundedIcon sx={{ fontSize: 14, verticalAlign: 'middle', mr: 0.5 }} />
          Call logs auto-sync from SureMDM every hour, 08:00–16:00 (Bangkok), daily — or press “Sync from SureMDM” anytime. Recording + AI (transcript, summary, action items) fill in automatically once the AI pipeline is connected.
        </Typography>
      </Paper>

      {err && <Typography color="error" sx={{ mb: 1 }}>{err}</Typography>}

      <Paper ref={tableRef} variant="outlined" sx={{ overflowX: 'auto', scrollMarginTop: 80 }}>
        {loading ? (
          <Table size="small" sx={{ width: '100%', minWidth: 900 }}><TableBody><TableSkeleton cols={8} /></TableBody></Table>
        ) : loadErr ? (
          <Box sx={{ px: 1 }}><LoadError what="calls" error={loadErr} onRetry={load} /></Box>
        ) : calls.length === 0 ? (
          <EmptyState icon={<CallRoundedIcon />} title="No calls logged yet"
            message="Log a call manually, or press “Sync from SureMDM” to import your call history."
            onCreate={() => setLogOpen(true)} createLabel="Log a call" />
        ) : filtered.length === 0 ? (
          <EmptyState icon={<AutoAwesomeRoundedIcon />} title="No calls match the filters"
            message="Try widening the date range or clearing a filter." />
        ) : (
          <Table size="small" sx={{ width: '100%', minWidth: 900 }}>
            <TableHead>
              <TableRow sx={{ '& th': { fontWeight: 700, whiteSpace: 'nowrap' } }}>
                {['', 'When', 'Direction', 'Number', 'Matched To', 'Duration', 'Status', 'Device'].map((h) => <TableCell key={h}>{h}</TableCell>)}
              </TableRow>
            </TableHead>
            <TableBody>
              {paged.map((c) => {
                const open = expanded === c.id;
                const hasAi = !!(c.summary || c.transcript || (c.keyPoints?.length ?? 0) || (c.actionItems?.length ?? 0));
                return (
                  <Fragment key={c.id}>
                    <TableRow key={c.id} hover sx={{ cursor: 'pointer' }} onClick={() => setExpanded(open ? null : c.id)}>
                      <TableCell><ExpandMoreRoundedIcon sx={{ transform: open ? 'none' : 'rotate(-90deg)', transition: '0.2s' }} fontSize="small" /></TableCell>
                      <TableCell>{fmtDT(c.startedAt || c.createdAt)}</TableCell>
                      <TableCell>
                        <Chip size="small" variant="outlined"
                          color={c.direction === 'inbound' ? 'success' : 'info'}
                          icon={c.direction === 'inbound' ? <CallReceivedRoundedIcon /> : <CallMadeRoundedIcon />}
                          label={c.direction} sx={{ textTransform: 'capitalize' }} />
                      </TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>
                        {otherNum(c) || '—'}
                        {c.contactName && <Typography variant="caption" color="text.secondary" display="block">{c.contactName}</Typography>}
                      </TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>
                        {c.matchedName ? (
                          <Chip size="small" color={c.matchedType === 'agency' ? 'primary' : 'info'} variant="outlined"
                            label={`${c.matchedType === 'agency' ? '🏢' : '👤'} ${c.matchedName}`} />
                        ) : <Typography variant="caption" color="text.disabled">—</Typography>}
                        {c.campaignName && (
                          <Chip size="small" sx={{ ml: 0.5 }} color={responseColor(c.campaignResponse)}
                            label={`${c.campaignName} · ${c.campaignCallStatus ? `${statusLabel(c.campaignCallStatus)} · ` : ''}${responseLabel(c.campaignResponse)}`} />
                        )}
                      </TableCell>
                      <TableCell>{fmtDur(c.durationSec)}</TableCell>
                      <TableCell><Chip size="small" color={statusColor(c.status)} label={c.status} sx={{ textTransform: 'capitalize' }} /></TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap', color: 'text.secondary', fontSize: 12 }}>{c.deviceName || '—'}</TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell colSpan={8} sx={{ py: 0, borderBottom: open ? undefined : 'none' }}>
                        <Collapse in={open}>
                          <Box sx={{ p: 2 }}>
                            {c.recordingUrl && (
                              <Box sx={{ mb: 1.5 }}>
                                <Typography variant="caption" color="text.secondary">Recording</Typography>
                                <audio controls src={c.recordingUrl} style={{ display: 'block', width: '100%', maxWidth: 420 }} />
                              </Box>
                            )}
                            <CallCampaignTag call={c} campaigns={campaigns} onSaved={load} />
                            {!hasAi && !c.recordingUrl && <Typography variant="body2" color="text.secondary">No recording or AI results yet.</Typography>}
                            {c.summary && (<><Typography variant="subtitle2">📝 Summary</Typography><Typography variant="body2" sx={{ mb: 1 }}>{c.summary}</Typography></>)}
                            {(c.keyPoints?.length ?? 0) > 0 && (
                              <><Typography variant="subtitle2">🔑 Key points</Typography>
                                <ul style={{ margin: '4px 0 8px', paddingLeft: 18 }}>{c.keyPoints!.map((k, i) => <li key={i}><Typography variant="body2" component="span">{k}</Typography></li>)}</ul></>
                            )}
                            {c.followUp && (<><Typography variant="subtitle2">🔁 Follow-up</Typography><Typography variant="body2" sx={{ mb: 1 }}>{c.followUp}</Typography></>)}
                            {(c.actionItems?.length ?? 0) > 0 && (
                              <><Typography variant="subtitle2">✅ Action items</Typography>
                                <Stack sx={{ mb: 1 }}>{c.actionItems!.map((a, i) => <Typography key={i} variant="body2">• {a.text}{a.done ? ' ✓' : ''}</Typography>)}</Stack></>
                            )}
                            {c.transcript && (<><Divider sx={{ my: 1 }} /><Typography variant="subtitle2">🗒 Transcript</Typography>
                              <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', color: 'text.secondary', maxHeight: 200, overflow: 'auto' }}>{c.transcript}</Typography></>)}
                          </Box>
                        </Collapse>
                      </TableCell>
                    </TableRow>
                  </Fragment>
                );
              })}
            </TableBody>
          </Table>
        )}
        {filtered.length > 0 && (
          <TablePagination
            component="div"
            count={filtered.length}
            page={Math.min(page, lastPage)}
            onPageChange={(_, p) => setPage(p)}
            rowsPerPage={rowsPerPage}
            onRowsPerPageChange={(e) => { setRowsPerPage(parseInt(e.target.value, 10)); setPage(0); }}
            rowsPerPageOptions={[100, 200, 500]}
            labelRowsPerPage="Rows per page"
          />
        )}
      </Paper>

      {logOpen && <LogCallDialog onClose={() => setLogOpen(false)} onSaved={() => { setLogOpen(false); load(); }} />}
    </Box>
  );
}

function LogCallDialog({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ direction: 'outbound', toNumber: '', fromNumber: '', status: 'completed', durationSec: '', note: '' });
  const [campaign, setCampaign] = useState<CampaignValue>(NO_CAMPAIGN);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const upd = (k: string, v: string) => setF((p) => ({ ...p, [k]: v }));
  const guard = useUnsavedGuard(!!(f.toNumber || f.fromNumber || f.durationSec || f.note || campaign.campaignId || f.direction !== 'outbound' || f.status !== 'completed'));
  const save = async () => {
    setBusy(true); setErr('');
    try { await api.post('/calls', { ...f, durationSec: f.durationSec ? Number(f.durationSec) : undefined, provider: 'manual', ...campaignPayload(campaign) }); onSaved(); }
    catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={guard(onClose)} maxWidth="xs" fullWidth>
      <DialogTitle>Log a call</DialogTitle>
      <DialogContent dividers>
        {err && <Typography color="error" sx={{ mb: 1 }}>{err}</Typography>}
        <Stack spacing={2} sx={{ mt: 0.5 }}>
          <TextField select size="small" label="Direction" value={f.direction} onChange={(e) => upd('direction', e.target.value)}>
            <MenuItem value="outbound">Outbound</MenuItem>
            <MenuItem value="inbound">Inbound</MenuItem>
          </TextField>
          <TextField size="small" label={f.direction === 'inbound' ? 'From number' : 'To number'}
            value={f.direction === 'inbound' ? f.fromNumber : f.toNumber}
            onChange={(e) => upd(f.direction === 'inbound' ? 'fromNumber' : 'toNumber', e.target.value)} />
          <Stack direction="row" spacing={2}>
            <TextField select size="small" fullWidth label="Status" value={f.status} onChange={(e) => upd('status', e.target.value)}>
              {['completed', 'missed', 'failed'].map((s) => <MenuItem key={s} value={s} sx={{ textTransform: 'capitalize' }}>{s}</MenuItem>)}
            </TextField>
            <TextField size="small" fullWidth label="Duration (sec)" type="number" inputProps={{ min: 0 }} value={f.durationSec} onChange={(e) => upd('durationSec', e.target.value)} />
          </Stack>
          <CallCampaignFields value={campaign} onChange={setCampaign} />
          <TextField size="small" label="Note" multiline minRows={2} value={f.note} onChange={(e) => upd('note', e.target.value)} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={guard(onClose)} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={busy}>Save</Button>
      </DialogActions>
    </Dialog>
  );
}
