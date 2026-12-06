import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link as RouterLink, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Grid, Link, Paper, Stack, Table,
  TableBody, TableCell, TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import ArrowBackRoundedIcon from '@mui/icons-material/ArrowBackRounded';
import CampaignRoundedIcon from '@mui/icons-material/CampaignRounded';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import FileDownloadRoundedIcon from '@mui/icons-material/FileDownloadRounded';
import { api, errMsg } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import StaffName from '../components/StaffName';
import { TableSkeletonBlock } from '../components/Skeletons';
import { toast } from '../components/toast';
import { formatDate, formatDateTime } from '../utils/format';
import { businessToday } from '../utils/today';
import {
  CAMPAIGN_RESPONSES, RESPONSE_COLOR, campaignDays, responseLabel, type CallCampaign, type CampaignResponse,
} from '../utils/callCampaigns';

/**
 * Invite campaigns: who called whom, and what they said (owner, 2026-12-06: "add that we can
 * report activities as call to invite for Grand Opening of LOVE IT SHOWROOM so we can see report
 * which sales call them to invite them").
 *
 * A manager starts a campaign. Sales put their calls in it - when they log a call (Log a call, an
 * agency's Call button) or afterwards on the Call Log, for the calls that came from their phones -
 * and record the answer. This page counts them per salesperson; every figure and every person
 * filters the calls listed under them. Sales see their own calls; managers see everyone's.
 */

type Responses = Record<CampaignResponse | 'none', number>;
interface Person { employeeId: string | null; name: string; userId?: string | null; photoUrl?: string | null; calls: number; reached: number; responses: Responses }
interface ReportCall {
  id: string; startedAt: string | null; createdAt: string; direction: string; status: string; durationSec: number | null;
  fromNumber: string | null; toNumber: string | null; contactName: string | null;
  employeeId: string | null; employeeName: string | null; employeeUserId: string | null; employeePhotoUrl: string | null;
  matchedType: 'agency' | 'lead' | null; matchedName: string | null; matchedAgencyId: string | null; matchedLeadId: string | null;
  campaignResponse: string | null; summary: string | null;
}
interface Report {
  campaign: Omit<CallCampaign, 'calls'>;
  totals: { calls: number; reached: number; responses: Responses };
  people: Person[];
  calls: ReportCall[];
  capped: boolean;
}

const otherNumber = (c: ReportCall) => (c.direction === 'inbound' ? c.fromNumber : c.toNumber) ?? '';

function Figure({ label, value, color, onClick, active }: { label: string; value: number; color: string; onClick: () => void; active: boolean }) {
  return (
    <Grid item xs={6} sm={4} md>
      <Paper variant="outlined" role="button" tabIndex={0} onClick={onClick}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick(); } }}
        sx={{ p: 1.5, cursor: 'pointer', borderColor: active ? color : undefined, borderWidth: active ? 2 : 1, '&:hover': { bgcolor: 'action.hover' } }}>
        <Typography variant="h5" fontWeight={800} sx={{ color }}>{value.toLocaleString()}</Typography>
        <Typography variant="caption" color="text.secondary">{label}</Typography>
      </Paper>
    </Grid>
  );
}

export default function CallCampaignsPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const isMgr = ['manager', 'super_admin', 'admin'].includes(user?.role ?? '');
  const [sp, setSp] = useSearchParams();
  const pickedId = sp.get('c') ?? '';

  const [campaigns, setCampaigns] = useState<CallCampaign[] | null>(null);
  const [listErr, setListErr] = useState('');
  const loadCampaigns = useCallback(() => {
    setListErr('');
    api.get<CallCampaign[]>('/calls/campaigns').then((r) => setCampaigns(r.data ?? [])).catch((e) => setListErr(errMsg(e)));
  }, []);
  useEffect(() => { loadCampaigns(); }, [loadCampaigns]);

  // The open campaign newest first, when none is picked yet. Picking one adds a history entry, so
  // Back returns to the campaign you were reading.
  const current = campaigns?.find((c) => c.id === pickedId) ?? campaigns?.[0] ?? null;
  const pick = (id: string) => { const n = new URLSearchParams(sp); n.set('c', id); setSp(n); };

  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [report, setReport] = useState<Report | null>(null);
  const [reportErr, setReportErr] = useState('');
  const loadReport = useCallback(() => {
    if (!current) return;
    setReportErr('');
    api.get<Report>(`/calls/campaigns/${current.id}/report`, { params: { ...(from ? { from } : {}), ...(to ? { to } : {}) } })
      .then((r) => setReport(r.data))
      .catch((e) => setReportErr(errMsg(e)));
  }, [current?.id, from, to]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setReport(null); loadReport(); }, [loadReport]);

  // What the list under the figures shows: one answer, one person, or everything.
  const [answer, setAnswer] = useState<CampaignResponse | 'none' | ''>('');
  const [person, setPerson] = useState<string | null>(null);
  useEffect(() => { setAnswer(''); setPerson(null); }, [current?.id]);
  const shown = useMemo(() => (report?.calls ?? []).filter((c) =>
    (!answer || (answer === 'none' ? !CAMPAIGN_RESPONSES.some((r) => r.key === c.campaignResponse) : c.campaignResponse === answer))
    && (person === null || (c.employeeId ?? '') === person)), [report, answer, person]);

  const [editing, setEditing] = useState<null | 'new' | CallCampaign>(null);
  const setActive = async (c: CallCampaign, active: boolean) => {
    try {
      await api.patch(`/calls/campaigns/${c.id}`, { active });
      toast.success(active ? 'Campaign reopened' : 'Campaign closed - it is no longer offered when logging a call');
      loadCampaigns(); loadReport();
    } catch (e) { toast.error(errMsg(e)); }
  };

  const exportCsv = () => {
    if (!report) return;
    const esc = (v: unknown) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const head = ['When', 'Salesperson', 'Called', 'Number', 'Contact (phone)', 'Call status', 'Answer', 'Note'];
    const lines = shown.map((c) => [
      formatDateTime(c.startedAt || c.createdAt), c.employeeName ?? '', c.matchedName ?? '', otherNumber(c), c.contactName ?? '',
      c.status, responseLabel(c.campaignResponse), c.summary ?? '',
    ].map(esc).join(','));
    const csv = '﻿' + [head.join(','), ...lines].join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
    a.download = `invite-campaign-${businessToday()}.csv`;
    a.click(); URL.revokeObjectURL(a.href);
  };

  const t = report?.totals;
  const toggleAnswer = (k: CampaignResponse | 'none') => setAnswer(answer === k ? '' : k);

  return (
    <Box sx={{ p: { xs: 1.5, md: 3 }, width: '100%', maxWidth: '100%' }}>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 2 }} flexWrap="wrap" useFlexGap>
        <Button startIcon={<ArrowBackRoundedIcon />} onClick={() => navigate('/calls')}>Call Log</Button>
        <Typography variant="h5" fontWeight={800}>📣 Invite campaigns</Typography>
        <Box flexGrow={1} />
        {report && <Button variant="outlined" startIcon={<FileDownloadRoundedIcon />} onClick={exportCsv} disabled={!shown.length}>Export ({shown.length})</Button>}
        {isMgr && <Button variant="contained" startIcon={<AddRoundedIcon />} onClick={() => setEditing('new')}>New campaign</Button>}
      </Stack>

      {listErr && <LoadError what="campaigns" error={listErr} onRetry={loadCampaigns} />}
      {!listErr && !campaigns && <TableSkeletonBlock rows={4} />}
      {campaigns && !campaigns.length && (
        <EmptyState icon={<CampaignRoundedIcon />} title="No campaigns yet"
          message={isMgr
            ? 'Start one - for example "Grand Opening - LOVE IT SHOWROOM". Sales then pick it when they log a call, and this page shows who called whom.'
            : 'A manager starts a campaign - for example a grand opening invitation. Then you pick it when you log a call.'}
          {...(isMgr ? { onCreate: () => setEditing('new'), createLabel: 'New campaign' } : {})} />
      )}

      {campaigns && campaigns.length > 0 && current && (
        <>
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mb: 2 }}>
            {campaigns.map((c) => (
              <Chip key={c.id} clickable onClick={() => pick(c.id)} color={c.id === current.id ? 'primary' : 'default'}
                variant={c.id === current.id ? 'filled' : 'outlined'}
                label={`${c.name}${c.active ? '' : ' (closed)'} · ${c.calls} ${c.calls === 1 ? 'call' : 'calls'}`} />
            ))}
          </Stack>

          <Paper variant="outlined" sx={{ p: 1.5, mb: 2 }}>
            <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }}>
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography variant="subtitle1" fontWeight={800}>{current.name}</Typography>
                <Typography variant="caption" color="text.secondary">
                  {[campaignDays(current, (d) => formatDate(d)), current.active ? 'Open - offered when logging a call' : 'Closed'].filter(Boolean).join(' · ')}
                  {!isMgr && ' · Your own calls'}
                </Typography>
              </Box>
              <TextField size="small" type="date" label="Calls from" InputLabelProps={{ shrink: true }} value={from} onChange={(e) => setFrom(e.target.value)} />
              <TextField size="small" type="date" label="to" InputLabelProps={{ shrink: true }} value={to} onChange={(e) => setTo(e.target.value)} />
              {(from || to) && <Button size="small" onClick={() => { setFrom(''); setTo(''); }}>All days</Button>}
              {isMgr && (
                <Stack direction="row" spacing={1}>
                  <Button size="small" variant="outlined" onClick={() => setEditing(current)}>Edit</Button>
                  <Button size="small" variant="outlined" color={current.active ? 'warning' : 'success'} onClick={() => setActive(current, !current.active)}>
                    {current.active ? 'Close' : 'Reopen'}
                  </Button>
                </Stack>
              )}
            </Stack>
          </Paper>

          {reportErr && <LoadError what="the campaign report" error={reportErr} onRetry={loadReport} />}
          {!reportErr && !report && <TableSkeletonBlock rows={5} />}
          {report && t && (
            <>
              <Grid container spacing={1.5} sx={{ mb: 2 }}>
                <Figure label="Calls" value={t.calls} color="#2563EB" active={!answer && person === null} onClick={() => { setAnswer(''); setPerson(null); }} />
                <Figure label="Agencies / people reached" value={t.reached} color="#0F766E" active={false} onClick={() => { setAnswer(''); setPerson(null); }} />
                <Figure label="Will come" value={t.responses.yes} color="#16A34A" active={answer === 'yes'} onClick={() => toggleAnswer('yes')} />
                <Figure label="Maybe" value={t.responses.maybe} color="#0284C7" active={answer === 'maybe'} onClick={() => toggleAnswer('maybe')} />
                <Figure label="Won't come" value={t.responses.no} color="#DC2626" active={answer === 'no'} onClick={() => toggleAnswer('no')} />
                <Figure label="Call back later" value={t.responses.call_back} color="#D97706" active={answer === 'call_back'} onClick={() => toggleAnswer('call_back')} />
                <Figure label="No answer recorded" value={t.responses.none} color="#6B7280" active={answer === 'none'} onClick={() => toggleAnswer('none')} />
              </Grid>
              <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: -1, mb: 2 }}>
                Answers count each agency or person once, by the latest answer - calling the same agency three times is one invitation.
                Click a figure or a salesperson to list those calls.
              </Typography>

              <Typography variant="subtitle2" fontWeight={800} sx={{ mb: 0.5 }}>Who called</Typography>
              <Paper variant="outlined" sx={{ overflowX: 'auto', mb: 2 }}>
                <Table size="small" sx={{ minWidth: 720 }}>
                  <TableHead><TableRow sx={{ '& th': { fontWeight: 700, whiteSpace: 'nowrap' } }}>
                    <TableCell>Salesperson</TableCell><TableCell align="right">Calls</TableCell><TableCell align="right">Reached</TableCell>
                    {CAMPAIGN_RESPONSES.map((r) => <TableCell key={r.key} align="right">{r.label}</TableCell>)}
                    <TableCell align="right">Not recorded</TableCell>
                  </TableRow></TableHead>
                  <TableBody>
                    {report.people.map((p) => {
                      const key = p.employeeId ?? '';
                      return (
                        <TableRow key={key || 'unknown'} hover selected={person === key} sx={{ cursor: 'pointer' }}
                          onClick={() => setPerson(person === key ? null : key)}>
                          <TableCell><StaffName name={p.name} employeeId={p.employeeId} photoUrl={p.photoUrl} /></TableCell>
                          <TableCell align="right">{p.calls}</TableCell>
                          <TableCell align="right">{p.reached}</TableCell>
                          {CAMPAIGN_RESPONSES.map((r) => <TableCell key={r.key} align="right">{p.responses[r.key] || ''}</TableCell>)}
                          <TableCell align="right">{p.responses.none || ''}</TableCell>
                        </TableRow>
                      );
                    })}
                    {!report.people.length && (
                      <TableRow><TableCell colSpan={7}><Typography variant="body2" color="text.secondary">
                        No calls in this campaign yet. Pick it under “What was this call for?” when logging a call, or open a call on the Call Log and choose it there.
                      </Typography></TableCell></TableRow>
                    )}
                  </TableBody>
                </Table>
              </Paper>

              <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 0.5 }}>
                <Typography variant="subtitle2" fontWeight={800}>
                  {answer ? `${responseLabel(answer === 'none' ? null : answer)} — ` : ''}{person !== null ? `${report.people.find((p) => (p.employeeId ?? '') === person)?.name ?? 'Unknown'} — ` : ''}
                  {shown.length} {shown.length === 1 ? 'call' : 'calls'}{report.capped ? ' (the newest 5,000)' : ''}
                </Typography>
                {(answer || person !== null) && <Button size="small" onClick={() => { setAnswer(''); setPerson(null); }}>Show every call</Button>}
              </Stack>
              <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
                <Table size="small" sx={{ minWidth: 900, '& td': { verticalAlign: 'top' } }}>
                  <TableHead><TableRow sx={{ '& th': { fontWeight: 700, whiteSpace: 'nowrap' } }}>
                    <TableCell>When</TableCell><TableCell>Salesperson</TableCell><TableCell>Called</TableCell>
                    <TableCell>Call</TableCell><TableCell>Answer</TableCell><TableCell>Note</TableCell>
                  </TableRow></TableHead>
                  <TableBody>
                    {shown.map((c) => (
                      <TableRow key={c.id} hover>
                        <TableCell sx={{ whiteSpace: 'nowrap' }}>{formatDateTime(c.startedAt || c.createdAt)}</TableCell>
                        <TableCell>{c.employeeName ? <StaffName name={c.employeeName} employeeId={c.employeeId} userId={c.employeeUserId} photoUrl={c.employeePhotoUrl} /> : '—'}</TableCell>
                        <TableCell>
                          {c.matchedType === 'agency' && c.matchedAgencyId ? (
                            <Link component={RouterLink} to={`/agencies/${c.matchedAgencyId}`}>🏢 {c.matchedName}</Link>
                          ) : c.matchedType === 'lead' && c.matchedLeadId ? (
                            <Link component={RouterLink} to={`/customers/${c.matchedLeadId}`}>👤 {c.matchedName}</Link>
                          ) : (c.contactName || '—')}
                          <Typography variant="caption" color="text.secondary" display="block">{otherNumber(c)}</Typography>
                        </TableCell>
                        <TableCell sx={{ whiteSpace: 'nowrap', textTransform: 'capitalize' }}>{c.status}</TableCell>
                        <TableCell>
                          <Chip size="small" color={RESPONSE_COLOR[(c.campaignResponse as CampaignResponse) || 'none'] ?? 'default'} label={responseLabel(c.campaignResponse)} />
                        </TableCell>
                        <TableCell sx={{ maxWidth: 320, whiteSpace: 'pre-wrap' }}>{c.summary ?? ''}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </Paper>
            </>
          )}
        </>
      )}

      {editing && (
        <CampaignDialog campaign={editing === 'new' ? null : editing} onClose={() => setEditing(null)}
          onSaved={(id) => { setEditing(null); loadCampaigns(); loadReport(); if (id) pick(id); }} />
      )}
    </Box>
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
      else { const r = await api.post<{ id: string }>('/calls/campaigns', body); toast.success('Campaign started'); onSaved(r.data.id); }
    } catch (e) { setErr(errMsg(e)); } finally { setSaving(false); }
  };
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{campaign ? 'Edit the campaign' : 'New campaign'}</DialogTitle>
      <DialogContent dividers>
        {err && <Alert severity="error" sx={{ mb: 1.5 }}>{err}</Alert>}
        <Stack spacing={2} sx={{ mt: 0.5 }}>
          <TextField size="small" label="Name" autoFocus value={name} onChange={(e) => setName(e.target.value)}
            placeholder="Grand Opening - LOVE IT SHOWROOM" inputProps={{ maxLength: 120 }}
            helperText="What sales pick when they log a call" />
          <Stack direction="row" spacing={1.5}>
            <TextField size="small" fullWidth type="date" label="Starts" InputLabelProps={{ shrink: true }} value={startsOn} onChange={(e) => setStartsOn(e.target.value)} />
            <TextField size="small" fullWidth type="date" label="Ends" InputLabelProps={{ shrink: true }} value={endsOn} onChange={(e) => setEndsOn(e.target.value)} />
          </Stack>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={saving || name.trim().length < 2}>{saving ? 'Saving…' : campaign ? 'Save' : 'Start the campaign'}</Button>
      </DialogActions>
    </Dialog>
  );
}
