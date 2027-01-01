import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';
import {
  Alert, Avatar, Box, Button, Chip, Collapse, Dialog, DialogActions, DialogContent, DialogTitle, Grid, IconButton, Link, Menu, MenuItem,
  Paper, Stack, Tab, Table, TableBody, TableCell, TableHead, TablePagination, TableRow, Tabs, TextField, Tooltip, Typography,
} from '@mui/material';
import ArrowBackRoundedIcon from '@mui/icons-material/ArrowBackRounded';
import CampaignRoundedIcon from '@mui/icons-material/CampaignRounded';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import FileDownloadRoundedIcon from '@mui/icons-material/FileDownloadRounded';
import PersonAddAltRoundedIcon from '@mui/icons-material/PersonAddAltRounded';
import PhoneForwardedRoundedIcon from '@mui/icons-material/PhoneForwardedRounded';
import MoreVertRoundedIcon from '@mui/icons-material/MoreVertRounded';
import EditRoundedIcon from '@mui/icons-material/EditRounded';
import KeyboardArrowDownRoundedIcon from '@mui/icons-material/KeyboardArrowDownRounded';
import KeyboardArrowUpRoundedIcon from '@mui/icons-material/KeyboardArrowUpRounded';
import { isAxiosError } from 'axios';
import { api, errMsg } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import StaffName from '../components/StaffName';
import { initialsOf } from '../components/PersonChip';
import { staffPhotoFor, useStaffPhotos } from '../hooks/useStaffPhotos';
import { TableSkeletonBlock } from '../components/Skeletons';
import { toast } from '../components/toast';
import { confirmAction } from '../components/confirm';
import { formatDate, formatDateTime } from '../utils/format';
import {
  CALL_STATUSES, CAMPAIGN_RESPONSES, campaignDays, responseColor, responseLabel, statusColor, statusLabel, type CallCampaign,
} from '../utils/callCampaigns';
import { AddCustomersDialog, AttemptDialog, ReassignDialog } from '../components/specialTask/SpecialTaskDialogs';
import {
  empLabel, takesGuestCount, type AgencyInvitationFigures, type AgencyInvitationRow, type EmpOption, type TaskCall, type TaskCustomer,
  type TaskPerson, type TaskReport,
} from '../components/specialTask/types';
import { RowNoCell, RowNoHead } from '../components/RowNo';
import { usePageState } from '../hooks/usePageState';
import { useOnChange } from '../hooks/useOnChange';
import { useBackTo } from '../hooks/useBackTo';
import { ExportOnly } from '../auth/exportAccess';

/**
 * Special tasks: calling customers to invite them to an event (owner's spec, 2026-12-06: "Special
 * Task - Grand Opening LOVE IT SHOWROOM"). Built on the invite campaigns of 2026-12-06: a campaign
 * is the event; this page adds its customer list, five call statuses, four invitation results, the
 * per-salesperson report, the filters and the Excel file.
 *
 * - A manager starts the event and lists the customers to call, each assigned to a salesperson.
 * - The salesperson records every attempt (or tags a call from their phone on the Call Log).
 * - Figures count each customer once: by their newest result, with every attempt kept in the history.
 *
 * Who sees what is decided by the server (special-task.rules.ts specialTaskLevel): admins and
 * managers everything, management positions read everything, a team lead their team, a salesperson
 * their own customers; nobody else.
 */

type View = 'people' | 'agencies' | 'customers' | 'calls';
const PAGE = 50;

function Figure({ label, value, color, hint, onClick, active }: {
  label: string; value: string; color: string; hint?: string; onClick?: () => void; active?: boolean;
}) {
  const clickable = !!onClick;
  return (
    <Grid item xs={6} sm={4} md={3} lg>
      <Tooltip title={hint ?? ''} disableHoverListener={!hint}>
        <Paper variant="outlined" role={clickable ? 'button' : undefined} tabIndex={clickable ? 0 : undefined} onClick={onClick}
          onKeyDown={(e) => { if (clickable && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onClick?.(); } }}
          sx={{
            p: 1.5, height: '100%', cursor: clickable ? 'pointer' : 'default',
            borderColor: active ? color : undefined, borderWidth: active ? 2 : 1,
            '&:hover': clickable ? { bgcolor: 'action.hover' } : undefined,
          }}>
          <Typography variant="h5" fontWeight={800} sx={{ color }}>{value}</Typography>
          <Typography variant="caption" color="text.secondary">{label}</Typography>
        </Paper>
      </Tooltip>
    </Grid>
  );
}

const pct = (n: number) => `${n.toLocaleString(undefined, { maximumFractionDigits: 1 })}%`;

function CustomerLink({ name, customerLeadId, agencyId }: { name: string; customerLeadId: string | null; agencyId: string | null }) {
  if (customerLeadId) return <Link component={RouterLink} to={`/customers/${customerLeadId}`}>👤 {name}</Link>;
  if (agencyId) return <Link component={RouterLink} to={`/agencies/${agencyId}`}>🏢 {name}</Link>;
  return <>{name}</>;
}

export default function CallCampaignsPage() {
  const backToCalls = useBackTo('/calls');
  const { user } = useAuth();
  // Starting an event: the same roles as POST /calls/campaigns (and the special task's admin level).
  const mayCreate = ['manager', 'super_admin', 'admin'].includes(user?.role ?? '');
  const [sp, setSp] = useSearchParams();
  const pickedId = sp.get('c') ?? '';

  // ── the events ──
  const [campaigns, setCampaigns] = useState<CallCampaign[] | null>(null);
  const [listErr, setListErr] = useState('');
  const loadCampaigns = useCallback(() => {
    setListErr('');
    api.get<CallCampaign[]>('/calls/campaigns').then((r) => setCampaigns(r.data ?? [])).catch((e) => setListErr(errMsg(e)));
  }, []);
  useEffect(() => { loadCampaigns(); }, [loadCampaigns]);
  // The newest event when none is picked. Picking one adds a history entry, so Back returns to it.
  const current = campaigns?.find((c) => c.id === pickedId) ?? campaigns?.[0] ?? null;
  // Another event starts with no filters and on its first page. Done here, on the pick, rather than
  // in an effect on the event shown, so Back to an event finds its own filters (usePageState).
  const pick = (id: string) => {
    if (id !== current?.id) { clearFilters(); setPage(0); }
    const n = new URLSearchParams(sp); n.set('c', id); setSp(n);
  };

  // ── filters (sent to the server) ──
  const [employeeId, setEmployeeId] = usePageState('callTasks.seller', '', { url: 'seller' });
  const photos = useStaffPhotos();
  const [from, setFrom] = usePageState('callTasks.from', '');
  const [to, setTo] = usePageState('callTasks.to', '');
  const [callStatus, setCallStatus] = usePageState('callTasks.status', '', { url: 'status' });
  const [result, setResult] = usePageState('callTasks.result', '', { url: 'result' });
  const filtered = !!(employeeId || from || to || callStatus || result);
  const clearFilters = () => { setEmployeeId(''); setFrom(''); setTo(''); setCallStatus(''); setResult(''); };
  const params = useMemo(() => ({
    ...(employeeId ? { employeeId } : {}), ...(from ? { from } : {}), ...(to ? { to } : {}),
    ...(callStatus ? { callStatus } : {}), ...(result ? { result } : {}),
  }), [employeeId, from, to, callStatus, result]);

  // ── the report ──
  const [report, setReport] = useState<TaskReport | null>(null);
  const [reportErr, setReportErr] = useState('');
  const [refused, setRefused] = useState('');
  const loadReport = useCallback(() => {
    if (!current) return;
    setReportErr(''); setRefused('');
    api.get<TaskReport>(`/calls/campaigns/${current.id}/report`, { params })
      .then((r) => setReport(r.data))
      .catch((e) => {
        if (isAxiosError(e) && e.response?.status === 403) setRefused(errMsg(e));
        else setReportErr(errMsg(e));
      });
  }, [current?.id, params]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { loadReport(); }, [loadReport]);
  useEffect(() => { setReport(null); }, [current?.id]);

  const access = report?.access;
  const isAdmin = access?.level === 'admin';

  // Everybody the reader has seen in this event, so the salesperson filter keeps its choices
  // while it narrows the report to one of them.
  const [known, setKnown] = useState<Map<string, TaskPerson>>(new Map());
  useEffect(() => { setKnown(new Map()); }, [current?.id]);
  useEffect(() => {
    if (!report) return;
    setKnown((prev) => {
      const next = new Map(prev);
      for (const p of report.people) if (p.employeeId) next.set(p.employeeId, p);
      return next;
    });
  }, [report]);

  // Every active employee, for admins assigning customers.
  const [employees, setEmployees] = useState<EmpOption[]>([]);
  useEffect(() => {
    if (!isAdmin) return;
    api.get<EmpOption[]>('/employees/options').then((r) => setEmployees(r.data ?? [])).catch(() => setEmployees([]));
  }, [isAdmin]);
  const filterPeople = useMemo(() => {
    const m = new Map<string, { id: string; name: string; code: string | null }>();
    for (const p of known.values()) if (p.employeeId) m.set(p.employeeId, { id: p.employeeId, name: p.name, code: p.code });
    for (const e of employees) if (!m.has(e.id)) m.set(e.id, e);
    return [...m.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [known, employees]);

  // ── what is shown ──
  const [view, setView] = usePageState<View>('callTasks.view', 'people');
  const [search, setSearch] = usePageState('callTasks.q', '', { url: 'q' });
  const [onlyPending, setOnlyPending] = usePageState<'' | 'pending' | 'not_called'>('callTasks.pending', '');
  const [page, setPage] = usePageState('callTasks.page', 0);
  // Back to the first page when what is shown changes — not when the page appears with what it came
  // Back with, nor when the report is fetched again (useOnChange; the clamp below)
  useOnChange(() => setPage(0), [view, search, onlyPending, employeeId, from, to, callStatus, result]);
  const [openKey, setOpenKey] = usePageState<string | null>('callTasks.openKey', null);

  const needle = search.trim().toLowerCase();
  const customers = useMemo(() => (report?.customers ?? []).filter((c) =>
    (!needle || c.name.toLowerCase().includes(needle) || (c.phone ?? '').includes(needle) || (c.assignedName ?? '').toLowerCase().includes(needle))
    && (onlyPending !== 'pending' || c.pendingFollowUp)
    && (onlyPending !== 'not_called' || (c.listed && c.attempts === 0))), [report, needle, onlyPending]);
  const calls = useMemo(() => (report?.calls ?? []).filter((c) =>
    !needle || c.customerName.toLowerCase().includes(needle) || (c.phone ?? '').includes(needle) || (c.employeeName ?? '').toLowerCase().includes(needle)),
  [report, needle]);
  // a list that shrank under the page: its last page, once it has rows at all
  const pagedCount = view === 'calls' ? calls.length : customers.length;
  const lastPage = Math.max(0, Math.ceil(pagedCount / PAGE) - 1);
  useEffect(() => { if (pagedCount > 0 && page > lastPage) setPage(lastPage); }, [pagedCount, page, lastPage, setPage]);
  const callsOf = useMemo(() => {
    const m = new Map<string, TaskCall[]>();
    for (const c of report?.calls ?? []) { const l = m.get(c.customerKey); if (l) l.push(c); else m.set(c.customerKey, [c]); }
    return m;
  }, [report]);

  // ── actions ──
  const [editing, setEditing] = useState<null | 'new' | CallCampaign>(null);
  const [adding, setAdding] = useState(false);
  const [recording, setRecording] = useState<TaskCustomer | null>(null);
  const [correcting, setCorrecting] = useState<TaskCall | null>(null);
  const [reassigning, setReassigning] = useState<TaskCustomer | null>(null);
  const [menu, setMenu] = useState<{ el: HTMLElement; c: TaskCustomer } | null>(null);
  const [exporting, setExporting] = useState(false);

  const setActive = async (c: CallCampaign, active: boolean) => {
    try {
      await api.patch(`/calls/campaigns/${c.id}`, { active });
      toast.success(active ? 'Reopened' : 'Closed - no more calls can be recorded');
      loadCampaigns(); loadReport();
    } catch (e) { toast.error(errMsg(e)); }
  };

  const removeCustomer = async (c: TaskCustomer) => {
    const ok = await confirmAction({
      title: `Take ${c.name} off the list?`,
      message: 'Their calls stay in the history; they are no longer counted as assigned. You can add them again later.',
      confirmLabel: 'Take off', destructive: true,
    });
    if (!ok || !current) return;
    try {
      await api.patch(`/calls/campaigns/${current.id}/targets/${c.targetId}`, { removed: true });
      toast.success('Taken off the list');
      loadReport();
    } catch (e) { toast.error(errMsg(e)); }
  };

  const exportExcel = async () => {
    if (!current) return;
    setExporting(true);
    try {
      const r = await api.get(`/calls/campaigns/${current.id}/export`, { params, responseType: 'blob' });
      const cd = String(r.headers['content-disposition'] ?? '');
      const name = /filename="([^"]+)"/.exec(cd)?.[1] ?? 'special-task.xlsx';
      const a = document.createElement('a');
      a.href = URL.createObjectURL(r.data as Blob);
      a.download = name;
      a.click(); URL.revokeObjectURL(a.href);
    } catch (e) { toast.error(errMsg(e)); } finally { setExporting(false); }
  };

  const openPerson = (p: TaskPerson) => {
    // "Clicking an employee opens their detailed customer call list."
    setEmployeeId(p.employeeId ?? '');
    setView('customers');
  };

  const t = report?.totals;
  const ag = report?.byAgency;
  const personName = employeeId ? filterPeople.find((p) => p.id === employeeId)?.name ?? 'Unknown' : '';

  return (
    <Box sx={{ p: { xs: 1.5, md: 3 }, width: '100%', maxWidth: '100%' }}>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 2 }} flexWrap="wrap" useFlexGap>
        <Button startIcon={<ArrowBackRoundedIcon />} onClick={backToCalls}>Call Log</Button>
        <Typography variant="h5" fontWeight={800}>📣 Special tasks</Typography>
        <Box flexGrow={1} />
        {report && (
          <ExportOnly><Button variant="outlined" startIcon={<FileDownloadRoundedIcon />} onClick={exportExcel} disabled={exporting}>
            {exporting ? 'Preparing…' : 'Excel'}
          </Button></ExportOnly>
        )}
        {isAdmin && current && (
          <Button variant="outlined" startIcon={<PersonAddAltRoundedIcon />} onClick={() => setAdding(true)}>Add customers</Button>
        )}
        {mayCreate && (
          <Button variant="contained" startIcon={<AddRoundedIcon />} onClick={() => setEditing('new')}>New event</Button>
        )}
      </Stack>

      {listErr && <LoadError what="special tasks" error={listErr} onRetry={loadCampaigns} />}
      {!listErr && !campaigns && <TableSkeletonBlock rows={4} />}
      {campaigns && !campaigns.length && (
        <EmptyState icon={<CampaignRoundedIcon />} title="No special tasks yet"
          message='A manager starts one - for example "Grand Opening - LOVE IT SHOWROOM" - and lists the customers to call. Sales then record each call here.' />
      )}

      {campaigns && campaigns.length > 0 && current && (
        <>
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mb: 2 }}>
            {campaigns.map((c) => (
              <Chip key={c.id} clickable onClick={() => pick(c.id)} color={c.id === current.id ? 'primary' : 'default'}
                variant={c.id === current.id ? 'filled' : 'outlined'}
                label={`${c.name}${c.active ? '' : ' (closed)'}`} />
            ))}
          </Stack>

          <Paper variant="outlined" sx={{ p: 1.5, mb: 2 }}>
            <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }}>
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography variant="subtitle1" fontWeight={800}>{current.name}</Typography>
                <Typography variant="caption" color="text.secondary">
                  {['Special Task / Event Campaign', campaignDays(current, (d) => formatDate(d)), current.active ? 'Open' : 'Closed - calls can no longer be recorded']
                    .filter(Boolean).join(' · ')}
                  {access && access.level !== 'admin' && (access.level === 'all' ? ' · Read only' : access.level === 'team' ? ' · Your team' : ' · Your customers')}
                </Typography>
              </Box>
              {isAdmin && (
                <Stack direction="row" spacing={1}>
                  <Button size="small" variant="outlined" onClick={() => setEditing(current)}>Edit</Button>
                  <Button size="small" variant="outlined" color={current.active ? 'warning' : 'success'} onClick={() => setActive(current, !current.active)}>
                    {current.active ? 'Close' : 'Reopen'}
                  </Button>
                </Stack>
              )}
            </Stack>
          </Paper>

          {refused && <Alert severity="info" sx={{ mb: 2 }}>{refused}</Alert>}
          {reportErr && <LoadError what="the special task report" error={reportErr} onRetry={loadReport} />}
          {!reportErr && !refused && !report && <TableSkeletonBlock rows={5} />}
          {access?.note && <Alert severity="warning" sx={{ mb: 2 }}>{access.note}</Alert>}

          {report && t && (
            <>
              {/* Filters: event (the chips above), salesperson, call dates, call status, result. */}
              <Paper variant="outlined" sx={{ p: 1.5, mb: 2 }}>
                <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }} flexWrap="wrap" useFlexGap>
                  {access?.level !== 'own' && (
                    <TextField select size="small" label="Sales employee" value={employeeId} onChange={(e) => setEmployeeId(e.target.value)} sx={{ minWidth: 200 }}>
                      <MenuItem value="">Everyone</MenuItem>
                      {filterPeople.map((p) => <MenuItem key={p.id} value={p.id}>{empLabel(p)}</MenuItem>)}
                    </TextField>
                  )}
                  <TextField size="small" type="date" label="Calls from" InputLabelProps={{ shrink: true }} value={from} onChange={(e) => setFrom(e.target.value)} />
                  <TextField size="small" type="date" label="to" InputLabelProps={{ shrink: true }} value={to} onChange={(e) => setTo(e.target.value)} />
                  <TextField select size="small" label="Call status" value={callStatus} onChange={(e) => setCallStatus(e.target.value)} sx={{ minWidth: 150 }}>
                    <MenuItem value="">Any</MenuItem>
                    {CALL_STATUSES.map((s) => <MenuItem key={s.key} value={s.key}>{s.label}</MenuItem>)}
                  </TextField>
                  <TextField select size="small" label="Invitation result" value={result} onChange={(e) => setResult(e.target.value)} sx={{ minWidth: 160 }}>
                    <MenuItem value="">Any</MenuItem>
                    {CAMPAIGN_RESPONSES.map((r) => <MenuItem key={r.key} value={r.key}>{r.label}</MenuItem>)}
                    <MenuItem value="none">No result yet</MenuItem>
                  </TextField>
                  {filtered && <Button size="small" onClick={clearFilters}>Clear filters</Button>}
                </Stack>
              </Paper>

              <Grid container spacing={1.5} sx={{ mb: 1 }}>
                <Figure label="Customers assigned" value={t.assigned.toLocaleString()} color="#2563EB"
                  onClick={() => { setView('customers'); setOnlyPending(''); }} />
                <Figure label="Customers contacted" value={t.contacted.toLocaleString()} color="#0F766E"
                  hint={t.unlisted ? `${t.unlisted} of them are not on the list (calls tagged from the phone)` : 'Called at least once'} />
                <Figure label="Call attempts" value={t.attempts.toLocaleString()} color="#4F46E5" onClick={() => setView('calls')} />
                <Figure label="Successful contacts" value={t.successful.toLocaleString()} color="#16A34A" hint="Customers with a call marked Called or Call Back" />
                <Figure label="Confirmed" value={t.confirmed.toLocaleString()} color="#15803D" active={result === 'confirmed'}
                  onClick={() => setResult(result === 'confirmed' ? '' : 'confirmed')} />
                <Figure label="Interested" value={t.interested.toLocaleString()} color="#0284C7" active={result === 'interested'}
                  onClick={() => setResult(result === 'interested' ? '' : 'interested')} />
                <Figure label="Declined" value={t.declined.toLocaleString()} color="#DC2626" active={result === 'declined'}
                  onClick={() => setResult(result === 'declined' ? '' : 'declined')} />
                <Figure label="Pending follow-ups" value={t.pending.toLocaleString()} color="#D97706" active={onlyPending === 'pending' && view === 'customers'}
                  hint="Contacted, no final result yet (none or Pending), and the number is not invalid"
                  onClick={() => { setView('customers'); setOnlyPending(onlyPending === 'pending' ? '' : 'pending'); }} />
                <Figure label="Contact completion" value={pct(t.completionPct)} color="#7C3AED"
                  hint="Listed customers successfully contacted ÷ listed customers" />
                {ag && (
                  <>
                    <Figure label="Agencies invited" value={ag.agencies.toLocaleString()} color="#0E7490" active={view === 'agencies'}
                      hint="Agencies with at least one customer invited - listed, or called for this event"
                      onClick={() => setView('agencies')} />
                    <Figure label="People coming" value={ag.totals.guests.toLocaleString()} color="#15803D"
                      hint={guestsHint(ag.totals)} onClick={() => setView('agencies')} />
                  </>
                )}
              </Grid>
              <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 2 }}>
                Each customer counts once, by their newest result - three calls to the same customer are three attempts but one customer.
                {t.notContacted > 0 && ` ${t.notContacted.toLocaleString()} listed ${t.notContacted === 1 ? 'customer has' : 'customers have'} not been called yet.`}
                {(callStatus || result) && ' The call status and result filters narrow the lists below, not these figures.'}
              </Typography>

              <Tabs value={view} onChange={(_, v) => setView(v)} sx={{ mb: 1 }} variant="scrollable">
                <Tab value="people" label={`Sales performance (${report.people.length})`} />
                <Tab value="agencies" label={`By agency (${report.byAgency.agencies})`} />
                <Tab value="customers" label={`Customers (${report.customers.length})`} />
                <Tab value="calls" label={`Call history (${report.calls.length}${report.capped ? '+' : ''})`} />
              </Tabs>
              {view !== 'people' && view !== 'agencies' && (
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }} sx={{ mb: 1 }}>
                  <TextField size="small" placeholder="Search name, phone or salesperson" value={search} onChange={(e) => setSearch(e.target.value)} sx={{ minWidth: 280 }} />
                  {view === 'customers' && (
                    <TextField select size="small" value={onlyPending} onChange={(e) => setOnlyPending(e.target.value as typeof onlyPending)} sx={{ minWidth: 200 }}
                      SelectProps={{ displayEmpty: true }} inputProps={{ 'aria-label': 'Which customers' }}>
                      <MenuItem value="">Every customer</MenuItem>
                      <MenuItem value="pending">Pending follow-ups</MenuItem>
                      <MenuItem value="not_called">Not called yet</MenuItem>
                    </TextField>
                  )}
                  {employeeId && (
                    <Chip label={`Salesperson: ${personName}`} onDelete={() => setEmployeeId('')}
                      avatar={<Avatar src={staffPhotoFor(photos, { employeeId })} alt="">{initialsOf(personName)}</Avatar>} />
                  )}
                </Stack>
              )}

              {view === 'people' && (
                <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
                  <Table size="small" sx={{ minWidth: 980 }}>
                    <TableHead><TableRow sx={{ '& th': { fontWeight: 700, whiteSpace: 'nowrap' } }}>
                      <TableCell>Sales employee</TableCell>
                      <TableCell align="right">Assigned customers</TableCell>
                      <TableCell align="right">Unique contacted</TableCell>
                      <TableCell align="right">Attempts</TableCell>
                      <TableCell align="right">Successful</TableCell>
                      <TableCell align="right">Confirmed</TableCell>
                      <TableCell align="right">Interested</TableCell>
                      <TableCell align="right">Declined</TableCell>
                      <TableCell align="right">Pending</TableCell>
                      <TableCell align="right">Completion rate</TableCell>
                    </TableRow></TableHead>
                    <TableBody>
                      {report.people.map((p) => (
                        <TableRow key={p.employeeId ?? 'none'} hover sx={{ cursor: 'pointer' }} onClick={() => openPerson(p)}>
                          <TableCell>
                            {p.employeeId
                              ? <StaffName name={p.code ? `${p.name} (${p.code})` : p.name} employeeId={p.employeeId} userId={p.userId} photoUrl={p.photoUrl} />
                              : <Typography variant="body2" color="text.secondary">Not assigned</Typography>}
                          </TableCell>
                          <TableCell align="right">{p.assigned}</TableCell>
                          <TableCell align="right">{p.contacted}</TableCell>
                          <TableCell align="right">{p.attempts}</TableCell>
                          <TableCell align="right">{p.successful}</TableCell>
                          <TableCell align="right">{p.confirmed || ''}</TableCell>
                          <TableCell align="right">{p.interested || ''}</TableCell>
                          <TableCell align="right">{p.declined || ''}</TableCell>
                          <TableCell align="right">{p.pending || ''}</TableCell>
                          <TableCell align="right">{p.assigned ? pct(p.completionPct) : '—'}</TableCell>
                        </TableRow>
                      ))}
                      {!report.people.length && (
                        <TableRow><TableCell colSpan={10}><Typography variant="body2" color="text.secondary">
                          {isAdmin ? 'No customers on the list yet. Use “Add customers” to list who should be called, and by whom.' : 'Nothing assigned to you in this event yet.'}
                        </Typography></TableCell></TableRow>
                      )}
                    </TableBody>
                  </Table>
                </Paper>
              )}

              {view === 'agencies' && <AgencyInvitationsTable byAgency={report.byAgency} />}

              {view === 'customers' && (
                <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
                  <Table size="small" sx={{ minWidth: 1000, '& td': { verticalAlign: 'top' } }}>
                    <TableHead><TableRow sx={{ '& th': { fontWeight: 700, whiteSpace: 'nowrap' } }}>
                      <TableCell padding="checkbox" />
                      <TableCell>Customer</TableCell><TableCell>Assigned to</TableCell>
                      <TableCell align="right">Attempts</TableCell><TableCell>Last call</TableCell>
                      <TableCell>Call status</TableCell><TableCell>Invitation result</TableCell><TableCell>Remark</TableCell>
                      <TableCell align="right" />
                    </TableRow></TableHead>
                    <TableBody>
                      {customers.slice(page * PAGE, page * PAGE + PAGE).map((c) => {
                        const open = openKey === c.key;
                        const history = callsOf.get(c.key) ?? [];
                        return (
                          <Fragment key={c.key}>
                            <TableRow hover>
                              <TableCell padding="checkbox">
                                <IconButton size="small" disabled={!history.length} onClick={() => setOpenKey(open ? null : c.key)} aria-label="Call history">
                                  {open ? <KeyboardArrowUpRoundedIcon /> : <KeyboardArrowDownRoundedIcon />}
                                </IconButton>
                              </TableCell>
                              <TableCell>
                                <CustomerLink name={c.name} customerLeadId={c.customerLeadId} agencyId={c.agencyId} />
                                <Typography variant="caption" color="text.secondary" display="block">
                                  {c.phone ?? '—'}{!c.listed && ' · not on the list'}
                                </Typography>
                              </TableCell>
                              <TableCell sx={{ whiteSpace: 'nowrap' }}>{c.assignedName ?? (c.listed ? <Typography variant="caption" color="text.disabled">Not assigned</Typography> : '—')}</TableCell>
                              <TableCell align="right">{c.attempts}</TableCell>
                              <TableCell sx={{ whiteSpace: 'nowrap' }}>
                                {c.lastAt ? formatDateTime(c.lastAt) : <Typography variant="caption" color="text.disabled">Not called yet</Typography>}
                                {c.lastEmployeeName && <Typography variant="caption" color="text.secondary" display="block">{c.lastEmployeeName}</Typography>}
                              </TableCell>
                              <TableCell>{c.lastStatus ? <Chip size="small" variant="outlined" color={statusColor(c.lastStatus)} label={statusLabel(c.lastStatus)} /> : '—'}</TableCell>
                              <TableCell>
                                <Chip size="small" color={responseColor(c.result)} label={responseLabel(c.result)} />
                                <GuestsNote result={c.result} guests={c.guests} />
                                {c.pendingFollowUp && <Typography variant="caption" color="warning.main" display="block">Follow up</Typography>}
                              </TableCell>
                              <TableCell sx={{ maxWidth: 260, whiteSpace: 'pre-wrap' }}>{c.lastRemark ?? ''}</TableCell>
                              <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                                {c.mayRecord && (
                                  <Button size="small" variant="contained" startIcon={<PhoneForwardedRoundedIcon />} onClick={() => setRecording(c)}>Record call</Button>
                                )}
                                {isAdmin && c.targetId && (
                                  <IconButton size="small" onClick={(e) => setMenu({ el: e.currentTarget, c })} aria-label="More"><MoreVertRoundedIcon /></IconButton>
                                )}
                              </TableCell>
                            </TableRow>
                            {open && (
                              <TableRow>
                                <TableCell colSpan={9} sx={{ py: 0, bgcolor: 'action.hover' }}>
                                  <Collapse in={open}>
                                    <Box sx={{ py: 1 }}>
                                      <Typography variant="caption" color="text.secondary">Every attempt, newest first</Typography>
                                      <AttemptsTable calls={history} compact onEdit={setCorrecting} />
                                    </Box>
                                  </Collapse>
                                </TableCell>
                              </TableRow>
                            )}
                          </Fragment>
                        );
                      })}
                      {!customers.length && (
                        <TableRow><TableCell colSpan={9}><Typography variant="body2" color="text.secondary">No customers match.</Typography></TableCell></TableRow>
                      )}
                    </TableBody>
                  </Table>
                  {customers.length > PAGE && (
                    <TablePagination component="div" count={customers.length} page={page} rowsPerPage={PAGE} rowsPerPageOptions={[PAGE]}
                      onPageChange={(_, p) => setPage(p)} />
                  )}
                </Paper>
              )}

              {view === 'calls' && (
                <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
                  <AttemptsTable calls={calls.slice(page * PAGE, page * PAGE + PAGE)} onEdit={setCorrecting} />
                  {calls.length > PAGE && (
                    <TablePagination component="div" count={calls.length} page={page} rowsPerPage={PAGE} rowsPerPageOptions={[PAGE]}
                      onPageChange={(_, p) => setPage(p)} />
                  )}
                  {report.capped && <Alert severity="info" sx={{ m: 1 }}>Only the newest 10,000 attempts are shown. Narrow the dates to see older ones.</Alert>}
                </Paper>
              )}
            </>
          )}
        </>
      )}

      <Menu anchorEl={menu?.el} open={!!menu} onClose={() => setMenu(null)}>
        <MenuItem onClick={() => { if (menu) setReassigning(menu.c); setMenu(null); }}>Reassign</MenuItem>
        <MenuItem onClick={() => { if (menu) void removeCustomer(menu.c); setMenu(null); }} sx={{ color: 'error.main' }}>Take off the list</MenuItem>
      </Menu>

      {editing && (
        <CampaignDialog campaign={editing === 'new' ? null : editing} onClose={() => setEditing(null)}
          onSaved={(id) => { setEditing(null); loadCampaigns(); loadReport(); if (id) pick(id); }} />
      )}
      {adding && current && (
        <AddCustomersDialog campaignId={current.id} employees={employees} onClose={() => setAdding(false)} onSaved={loadReport} />
      )}
      {recording && current && (
        <AttemptDialog campaignId={current.id} customer={recording} employees={employees} mayPickEmployee={isAdmin}
          onClose={() => setRecording(null)} onSaved={() => { setRecording(null); loadReport(); }} />
      )}
      {correcting && current && (
        <AttemptDialog campaignId={current.id} call={correcting} employees={employees} mayPickEmployee={false}
          onClose={() => setCorrecting(null)} onSaved={() => { setCorrecting(null); loadReport(); }} />
      )}
      {reassigning && current && (
        <ReassignDialog campaignId={current.id} customer={reassigning} employees={employees}
          onClose={() => setReassigning(null)} onSaved={() => { setReassigning(null); loadReport(); }} />
      )}
    </Box>
  );
}

/** Call attempts: the whole history, or one customer's (compact, inside their row). */
function AttemptsTable({ calls, compact, onEdit }: { calls: TaskCall[]; compact?: boolean; onEdit: (c: TaskCall) => void }) {
  return (
    <Table size="small" sx={{ minWidth: compact ? 760 : 1100, '& td': { verticalAlign: 'top' } }}>
      <TableHead><TableRow sx={{ '& th': { fontWeight: 700, whiteSpace: 'nowrap' } }}>
        <TableCell>Call date and time</TableCell>
        {!compact && <TableCell>Customer</TableCell>}
        <TableCell>Sales employee</TableCell><TableCell>Call status</TableCell><TableCell>Invitation result</TableCell>
        <TableCell>Remark</TableCell><TableCell>Recorded</TableCell><TableCell />
      </TableRow></TableHead>
      <TableBody>
        {calls.map((c) => (
          <TableRow key={c.id} hover>
            <TableCell sx={{ whiteSpace: 'nowrap' }}>{formatDateTime(c.at)}</TableCell>
            {!compact && (
              <TableCell>
                <CustomerLink name={c.customerName} customerLeadId={c.customerLeadId} agencyId={c.agencyId} />
                <Typography variant="caption" color="text.secondary" display="block">{c.phone ?? ''}{!c.targetId && ' · not on the list'}</Typography>
              </TableCell>
            )}
            <TableCell>{c.employeeName ? <StaffName name={c.employeeName} employeeId={c.employeeId} userId={c.employeeUserId} photoUrl={c.employeePhotoUrl} /> : '—'}</TableCell>
            <TableCell>{c.callStatus ? <Chip size="small" variant="outlined" color={statusColor(c.callStatus)} label={statusLabel(c.callStatus)} /> : '—'}</TableCell>
            <TableCell>
              <Chip size="small" color={responseColor(c.result)} label={responseLabel(c.result)} />
              <GuestsNote result={c.result} guests={c.guestCount} />
            </TableCell>
            <TableCell sx={{ maxWidth: 300, whiteSpace: 'pre-wrap' }}>{c.remark ?? ''}</TableCell>
            <TableCell sx={{ whiteSpace: 'nowrap' }}>
              <Typography variant="caption" display="block">{c.source === 'phone' ? 'From the phone' : `By ${c.createdByName ?? '—'}`}</Typography>
              <Typography variant="caption" color="text.secondary" display="block">
                {formatDateTime(c.createdAt)}{c.updatedAt && Math.abs(new Date(c.updatedAt).getTime() - new Date(c.createdAt).getTime()) > 60_000 ? ` · edited ${formatDateTime(c.updatedAt)}` : ''}
              </Typography>
            </TableCell>
            <TableCell align="right">
              {c.mayEdit && <IconButton size="small" onClick={() => onEdit(c)} aria-label="Correct"><EditRoundedIcon fontSize="small" /></IconButton>}
            </TableCell>
          </TableRow>
        ))}
        {!calls.length && (
          <TableRow><TableCell colSpan={compact ? 7 : 8}><Typography variant="body2" color="text.secondary">No call attempts.</Typography></TableCell></TableRow>
        )}
      </TableBody>
    </Table>
  );
}

/** "4 coming" beside a result that takes a headcount; nothing beside one that does not. */
function GuestsNote({ result, guests }: { result: string | null; guests: number | null }) {
  if (!takesGuestCount(result)) return null;
  if (guests == null) {
    return result === 'confirmed'
      ? <Typography variant="caption" color="text.disabled" display="block">Headcount not given</Typography>
      : null;
  }
  return (
    <Typography variant="caption" color={result === 'confirmed' ? 'success.main' : 'text.secondary'} display="block">
      {result === 'confirmed' ? `${guests} coming` : `${guests} if they come`}
    </Typography>
  );
}

/** What the "People coming" figure does and does not include, in one sentence. */
function guestsHint(f: AgencyInvitationFigures): string {
  const parts = ['Headcounts of the Confirmed customers, each counting the customer too'];
  if (f.confirmedWithoutCount) parts.push(`${f.confirmedWithoutCount} confirmed without a headcount yet`);
  if (f.possibleGuests) parts.push(`${f.possibleGuests} more if the Interested come`);
  return parts.join(' · ');
}

/**
 * The report by agency (owner, 2026-12-10: "how many agency we invited, their name, how many people
 * will attened under each agency"). One row per agency with where its invitations stand and how many
 * people are coming; customers with no agency are one row at the end. The server groups and counts
 * (special-task.rules.ts foldByAgency), so this table and the Excel file cannot disagree.
 */
function AgencyInvitationsTable({ byAgency }: { byAgency: TaskReport['byAgency'] }) {
  const name = (r: AgencyInvitationRow) => {
    if (r.key === 'none') return <Typography variant="body2" color="text.secondary">No agency (direct customers)</Typography>;
    if (r.agencyId) return <Link component={RouterLink} to={`/agencies/${r.agencyId}`} fontWeight={600} underline="hover">{r.name ?? 'Agency not found'}</Link>;
    return <>{r.name}<Typography component="span" variant="caption" color="text.secondary"> · typed on the customer, not in the agency list</Typography></>;
  };
  const cells = (f: AgencyInvitationFigures) => (
    <>
      <TableCell align="right">{f.invited}</TableCell>
      <TableCell align="right">{f.confirmed || ''}</TableCell>
      <TableCell align="right">{f.interested || ''}</TableCell>
      <TableCell align="right">{f.declined || ''}</TableCell>
      <TableCell align="right">{f.pending || ''}</TableCell>
      <TableCell align="right">{f.notReached || ''}</TableCell>
      <TableCell align="right" sx={{ fontWeight: 800, color: 'success.main' }}>
        {f.guests || (f.confirmed ? 0 : '')}
        {f.confirmedWithoutCount > 0 && (
          <Typography variant="caption" color="text.secondary" display="block">+ {f.confirmedWithoutCount} without a headcount</Typography>
        )}
      </TableCell>
      <TableCell align="right">{f.possibleGuests || ''}</TableCell>
    </>
  );
  return (
    <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
      <Table size="small" sx={{ minWidth: 980, '& td': { verticalAlign: 'top' } }}>
        <TableHead><TableRow sx={{ '& th': { fontWeight: 700, whiteSpace: 'nowrap' } }}>
          <RowNoHead />
          <TableCell>Agency</TableCell>
          <TableCell align="right">Customers invited</TableCell>
          <TableCell align="right">Confirmed</TableCell>
          <TableCell align="right">Interested</TableCell>
          <TableCell align="right">Declined</TableCell>
          <TableCell align="right">Pending</TableCell>
          <TableCell align="right">Not reached</TableCell>
          <TableCell align="right">People coming</TableCell>
          <TableCell align="right">Possible (Interested)</TableCell>
        </TableRow></TableHead>
        <TableBody>
          {byAgency.rows.map((r, i) => (
            <TableRow key={r.key} hover>
              <RowNoCell n={i + 1} />
              <TableCell>{name(r)}</TableCell>
              {cells(r)}
            </TableRow>
          ))}
          {!byAgency.rows.length && (
            <TableRow><TableCell colSpan={10}><Typography variant="body2" color="text.secondary">Nobody has been invited yet.</Typography></TableCell></TableRow>
          )}
          {byAgency.rows.length > 0 && (
            <TableRow sx={{ '& td': { fontWeight: 800, borderTop: 2, borderColor: 'divider' } }}>
              <TableCell />
              <TableCell>Total - {byAgency.agencies.toLocaleString()} {byAgency.agencies === 1 ? 'agency' : 'agencies'}</TableCell>
              {cells(byAgency.totals)}
            </TableRow>
          )}
        </TableBody>
      </Table>
      <Typography variant="caption" color="text.secondary" display="block" sx={{ p: 1 }}>
        A customer is under the agency they were listed with, else the agency on their customer record. People coming counts
        everyone a Confirmed customer said would come, the customer included. Pending: answered, nothing decided yet. Not
        reached: not called yet, or nobody answered.
      </Typography>
    </Paper>
  );
}

function CampaignDialog({ campaign, onClose, onSaved }: { campaign: CallCampaign | null; onClose: () => void; onSaved: (id?: string) => void }) {
  const [name, setName] = useState(campaign?.name ?? '');
  const [startsOn, setStartsOn] = useState(campaign?.startsOn ?? '');
  const [endsOn, setEndsOn] = useState(campaign?.endsOn ?? '');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const save = async () => {
    setSaving(true); setErr('');
    try {
      const body = { name, startsOn: startsOn || null, endsOn: endsOn || null };
      if (campaign) { await api.patch(`/calls/campaigns/${campaign.id}`, body); onSaved(); }
      else { const r = await api.post<{ id: string }>('/calls/campaigns', body); toast.success('Event started'); onSaved(r.data.id); }
    } catch (e) { setErr(errMsg(e)); } finally { setSaving(false); }
  };
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{campaign ? 'Edit the event' : 'New special task'}</DialogTitle>
      <DialogContent dividers>
        {err && <Alert severity="error" sx={{ mb: 1.5 }}>{err}</Alert>}
        <Stack spacing={2} sx={{ mt: 0.5 }}>
          <TextField size="small" label="Event name" autoFocus value={name} onChange={(e) => setName(e.target.value)}
            placeholder="Grand Opening - LOVE IT SHOWROOM" inputProps={{ maxLength: 120 }}
            helperText="What sales see on their list and when they log a call" />
          <Stack direction="row" spacing={1.5}>
            <TextField size="small" fullWidth type="date" label="Calls from" InputLabelProps={{ shrink: true }} value={startsOn} onChange={(e) => setStartsOn(e.target.value)} />
            <TextField size="small" fullWidth type="date" label="until" InputLabelProps={{ shrink: true }} value={endsOn} onChange={(e) => setEndsOn(e.target.value)} />
          </Stack>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={saving || name.trim().length < 2}>{saving ? 'Saving…' : campaign ? 'Save' : 'Start'}</Button>
      </DialogActions>
    </Dialog>
  );
}
