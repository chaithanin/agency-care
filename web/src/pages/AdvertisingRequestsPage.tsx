import { useEffect, useState } from 'react';
import {
  Box, Typography, Stack, Button, Paper, Table, TableHead, TableBody, TableRow, TableCell, Chip,
  Dialog, DialogTitle, DialogContent, DialogActions, TextField, MenuItem, Autocomplete, Divider,
  FormControlLabel, Checkbox, Alert, Grid, Tabs, Tab, IconButton, Rating, Tooltip,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import CampaignIcon from '@mui/icons-material/CampaignRounded';
import { useParams } from 'react-router-dom';
import { api, errMsg } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { statusColor } from '../utils/status';
import { formatDate, formatMoney } from '../utils/format';
import { confirmAction } from '../components/confirm';
import { toast } from '../components/toast';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import { TableSkeleton } from '../components/Skeletons';
import { usePagination } from '../hooks/usePagination';
import TablePager from '../components/TablePager';
import SearchField, { NoMatchRow, useTextFilter } from '../components/SearchField';
import { useUnsavedGuard } from '../hooks/useUnsavedGuard';
import { useDraft } from '../hooks/useDraft';

const CAMPAIGN_TYPES = ['Facebook Ads', 'Google Ads', 'TikTok', 'YouTube', 'Instagram', 'Booth Event', 'Roadshow', 'Offline Event', 'Billboard', 'Flyer', 'Other'];
const OBJECTIVES = ['Lead Generation', 'Awareness', 'Traffic', 'Conversion', 'Branding', 'Retention', 'Grand Opening', 'Promotion', 'Inventory Clearance'];
const BUDGET_CATEGORIES = ['Facebook', 'Google', 'TikTok', 'YouTube', 'Graphic Design', 'Video Production', 'Photographer', 'Booth', 'Printing', 'Gift', 'Other'];
const PAYMENT_METHODS = ['Agency Pay First', 'GTG Reimburse', 'GTG Direct Payment', 'Split Payment'];
const CHANNELS = [['facebook', 'Facebook'], ['tiktok', 'TikTok'], ['youtube', 'YouTube'], ['portal', 'Property Portal'], ['other', 'Other']];
const CHAIN = ['marketing', 'agency_support', 'cmo', 'ceo'];
// Every approval-chain step (marketing → agency_support → cmo → ceo) is "waiting for approval";
// "running" is the campaign in progress. Everything else is a shared status word.
const stageColor = (stage: string) =>
  statusColor(CHAIN.includes(stage) ? 'pending_approval' : stage === 'running' ? 'in_progress' : stage);
const fmt = (v?: number | null) => formatMoney(v);
const fmtD = (s?: string | null) => formatDate(s);

interface Req { id: string; requestNo: string; agencyId: string; campaignName?: string; stage: string; stageLabel?: string; budgetRequested?: number | null; agency?: { name: string; code?: string } | null; createdAt: string; }

export default function AdvertisingRequestsPage() {
  const { user } = useAuth();
  const isMgr = ['manager', 'super_admin', 'admin'].includes(user?.activeRole ?? user?.role ?? '');
  const [rows, setRows] = useState<Req[]>([]);
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  // Filtering happens before paging, so the box looks through every request rather than only the
  // page on screen — filtering what is already visible and calling it a search is the trap here.
  const { query, setQuery, filter, active: searching } = useTextFilter<Req>(
    (r) => [r.requestNo, r.agency?.name, r.agency?.code, r.campaignName, r.stageLabel, r.stage],
  );
  const shown = filter(rows);
  const pg = usePagination(shown, 'advertising-requests');
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<any>(null);
  const [detail, setDetail] = useState<any>(null);

  const { id: routeId } = useParams();
  const load = () => {
    setLoading(true);
    return api.get<Req[]>('/advertising-requests')
      .then((r) => { setRows(r.data ?? []); setLoadErr(null); })
      .catch((e) => setLoadErr(errMsg(e)))
      .finally(() => setLoading(false));
  };
  const openDetail = (id: string) => api.get(`/advertising-requests/${id}`).then((r) => setDetail(r.data)).catch((e) => setErr(errMsg(e)));
  useEffect(() => { load(); }, []);
  useEffect(() => { if (routeId) openDetail(routeId); }, [routeId]);

  return (
    <Box>
      <Stack direction="row" alignItems="center" spacing={1} mb={2}>
        <CampaignIcon color="primary" />
        <Typography variant="h5" fontWeight={800}>Advertising Support Requests</Typography>
        <Box flexGrow={1} />
        <Button variant="contained" startIcon={<AddIcon />} onClick={() => { setEditing(null); setFormOpen(true); }}>New Request</Button>
      </Stack>
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1.5 }} flexWrap="wrap" useFlexGap>
        <SearchField value={query} onChange={setQuery}
          placeholder="Search request no., agency, campaign or stage" width={340} />
        {searching && (
          <Typography variant="caption" color="text.secondary">{shown.length} of {rows.length}</Typography>
        )}
      </Stack>

      {err && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setErr('')}>{err}</Alert>}

      {loadErr ? <LoadError what="advertising requests" error={loadErr} onRetry={load} /> : (
      <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
        <Table size="small">
          <TableHead>
            <TableRow>
              {['Request No.', 'Agency', 'Campaign', 'Budget', 'Stage', 'Date'].map((h) => <TableCell key={h}>{h}</TableCell>)}
            </TableRow>
          </TableHead>
          <TableBody>
            {loading && rows.length === 0 && <TableSkeleton rows={5} cols={6} />}
            {!loading && rows.length === 0 && (
              <TableRow><TableCell colSpan={6} sx={{ p: 0 }}>
                <EmptyState icon={<CampaignIcon />} title="No advertising requests yet"
                  message="Create a request when an agency needs budget or support for a campaign."
                  onCreate={() => { setEditing(null); setFormOpen(true); }} createLabel="New Request" />
              </TableCell></TableRow>
            )}
            {!loading && rows.length > 0 && shown.length === 0 && (
              <NoMatchRow query={query} cols={6} what="request" onClear={() => setQuery('')} />
            )}
            {pg.pageRows.map((r) => (
              <TableRow key={r.id} hover sx={{ cursor: 'pointer' }} onClick={() => openDetail(r.id)}>
                <TableCell><b>{r.requestNo}</b></TableCell>
                <TableCell>{r.agency?.name ?? '—'}{r.agency?.code ? ` (${r.agency.code})` : ''}</TableCell>
                <TableCell>{r.campaignName ?? '—'}</TableCell>
                <TableCell>{fmt(r.budgetRequested)}</TableCell>
                <TableCell><Chip size="small" color={stageColor(r.stage)} label={r.stageLabel ?? r.stage} /></TableCell>
                <TableCell>{fmtD(r.createdAt)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <TablePager {...pg.pager} />
      </Paper>
      )}

      {formOpen && <RequestForm initial={editing} onClose={() => setFormOpen(false)} onSaved={() => { setFormOpen(false); load(); }} />}
      {detail && <DetailDialog req={detail} isMgr={isMgr} meId={user?.id} onClose={() => setDetail(null)}
        onEdit={() => { setEditing(detail); setDetail(null); setFormOpen(true); }}
        onChanged={() => { openDetail(detail.id); load(); }} />}
    </Box>
  );
}

// ── Create / Edit form ──
const BLANK_REQUEST = { projects: [], channels: {}, feeInclusive: true };
function RequestForm({ initial, onClose, onSaved }: { initial: any; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState<any>(initial ?? BLANK_REQUEST);
  const [start] = useState(() => JSON.stringify(initial ?? BLANK_REQUEST));
  const guard = useUnsavedGuard(JSON.stringify(f) !== start);
  // Draft only for a new request — never for editing an existing one.
  const draft = useDraft<any>(initial?.id ? null : 'advertising-request-new', f, !initial?.id);
  const [draftHandled, setDraftHandled] = useState(false);
  const showRestore = !initial?.id && !draftHandled && !!draft.saved && JSON.stringify(draft.saved) !== JSON.stringify(BLANK_REQUEST);
  const [agencyOpts, setAgencyOpts] = useState<{ id: string; name: string; code: string | null }[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const upd = (k: string, v: any) => setF((p: any) => ({ ...p, [k]: v }));
  const searchAg = (q: string) => { if (q.trim().length < 2) return; api.get(`/agencies?search=${encodeURIComponent(q.trim())}&limit=20`).then((r) => setAgencyOpts((r.data ?? []).map((a: any) => ({ id: a.id, name: a.name, code: a.code })))).catch(() => {}); };
  const ch = (f.channels ?? {}) as Record<string, boolean>;

  const [agencyMissing, setAgencyMissing] = useState(false);
  const save = async () => {
    if (!f.agencyId) { setAgencyMissing(true); setErr('Choose the agency this request is for.'); return; }
    if (f.budgetRequested !== undefined && f.budgetRequested !== '' && Number(f.budgetRequested) < 0) { setErr('Budget Requested can\'t be negative.'); return; }
    if (f.feeAmount !== undefined && f.feeAmount !== '' && Number(f.feeAmount) < 0) { setErr('Advertising Fee can\'t be negative.'); return; }
    if (f.periodFrom && f.periodTo && String(f.periodTo).slice(0, 10) < String(f.periodFrom).slice(0, 10)) { setErr('The period end date must be on or after the start date.'); return; }
    setBusy(true); setErr('');
    try {
      if (initial?.id) await api.patch(`/advertising-requests/${initial.id}`, f);
      else { await api.post('/advertising-requests', f); draft.clear(); }
      onSaved();
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };

  return (
    <Dialog open onClose={guard(onClose)} maxWidth="sm" fullWidth>
      <DialogTitle>{initial?.id ? 'Edit Advertising Request' : 'New Advertising Request'}</DialogTitle>
      <DialogContent dividers>
        {err && <Alert severity="error" sx={{ mb: 1.5 }}>{err}</Alert>}
        {showRestore && (
          <Alert severity="info" sx={{ mb: 1.5 }}
            action={<>
              <Button color="inherit" size="small" onClick={() => { if (draft.saved) setF(draft.saved); setDraftHandled(true); }}>Restore</Button>
              <Button color="inherit" size="small" onClick={() => { draft.clear(); setDraftHandled(true); }}>Discard</Button>
            </>}>
            You have an unsaved draft from before.
          </Alert>
        )}
        <Stack spacing={1.5}>
          <Autocomplete size="small" options={agencyOpts} getOptionLabel={(o) => `${o.name}${o.code ? ` · ${o.code}` : ''}`}
            isOptionEqualToValue={(a, b) => a.id === b.id}
            value={f.agencyId ? (agencyOpts.find((a) => a.id === f.agencyId) ?? { id: f.agencyId, name: f.agency?.name ?? 'Selected', code: null }) : null}
            onInputChange={(_, v) => searchAg(v)} onChange={(_, v) => { upd('agencyId', v?.id ?? ''); if (v) setAgencyMissing(false); }}
            renderInput={(p) => <TextField {...p} label="Agency" required placeholder="Type ≥2 chars"
              error={agencyMissing && !f.agencyId} helperText={agencyMissing && !f.agencyId ? 'Choose the agency this request is for' : undefined} />} />
          <TextField size="small" label="Campaign Name" value={f.campaignName ?? ''} onChange={(e) => upd('campaignName', e.target.value)} fullWidth />
          <Stack direction="row" spacing={1}>
            <TextField select size="small" label="Campaign Type" value={f.campaignType ?? ''} onChange={(e) => upd('campaignType', e.target.value)} fullWidth>
              <MenuItem value=""><em>—</em></MenuItem>{CAMPAIGN_TYPES.map((t) => <MenuItem key={t} value={t}>{t}</MenuItem>)}
            </TextField>
            <TextField select size="small" label="Objective" value={f.objective ?? ''} onChange={(e) => upd('objective', e.target.value)} fullWidth>
              <MenuItem value=""><em>—</em></MenuItem>{OBJECTIVES.map((o) => <MenuItem key={o} value={o}>{o}</MenuItem>)}
            </TextField>
          </Stack>
          <Autocomplete multiple freeSolo size="small" options={[]} value={f.projects ?? []} onChange={(_, v) => upd('projects', v)}
            renderTags={(val, gp) => val.map((o, i) => <Chip {...gp({ index: i })} key={o} label={o} size="small" />)}
            renderInput={(p) => <TextField {...p} label="Projects" placeholder="Add project" />} />

          <Divider textAlign="left"><Typography variant="caption">Budget</Typography></Divider>
          <Stack direction="row" spacing={1}>
            <TextField size="small" type="number" label="Budget Requested (฿)" inputProps={{ min: 0 }} value={f.budgetRequested ?? ''} onChange={(e) => upd('budgetRequested', e.target.value)} fullWidth />
            <TextField select size="small" label="Category" value={f.budgetCategory ?? ''} onChange={(e) => upd('budgetCategory', e.target.value)} fullWidth>
              <MenuItem value=""><em>—</em></MenuItem>{BUDGET_CATEGORIES.map((c) => <MenuItem key={c} value={c}>{c}</MenuItem>)}
            </TextField>
          </Stack>
          <TextField select size="small" label="Payment Method" value={f.paymentMethod ?? ''} onChange={(e) => upd('paymentMethod', e.target.value)} fullWidth>
            <MenuItem value=""><em>—</em></MenuItem>{PAYMENT_METHODS.map((p) => <MenuItem key={p} value={p}>{p}</MenuItem>)}
          </TextField>

          <Divider textAlign="left"><Typography variant="caption">Period & Channels</Typography></Divider>
          <Stack direction="row" spacing={1}>
            <TextField size="small" type="date" label="From" InputLabelProps={{ shrink: true }} value={f.periodFrom?.slice?.(0, 10) ?? f.periodFrom ?? ''} onChange={(e) => upd('periodFrom', e.target.value)} fullWidth />
            <TextField size="small" type="date" label="To" InputLabelProps={{ shrink: true }} value={f.periodTo?.slice?.(0, 10) ?? f.periodTo ?? ''} onChange={(e) => upd('periodTo', e.target.value)} fullWidth />
          </Stack>
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
            {CHANNELS.map(([k, label]) => (
              <FormControlLabel key={k} control={<Checkbox size="small" checked={!!ch[k]} onChange={(e) => upd('channels', { ...ch, [k]: e.target.checked })} />} label={label} />
            ))}
          </Box>

          <Divider textAlign="left"><Typography variant="caption">Details</Typography></Divider>
          <TextField size="small" label="Target Audience" value={f.targetAudience ?? ''} onChange={(e) => upd('targetAudience', e.target.value)} fullWidth />
          <Stack direction="row" spacing={1}>
            <TextField size="small" label="Sales Expectation" value={f.salesExpectation ?? ''} onChange={(e) => upd('salesExpectation', e.target.value)} fullWidth />
            <TextField size="small" label="Conversion Rate" value={f.conversionRate ?? ''} onChange={(e) => upd('conversionRate', e.target.value)} fullWidth />
          </Stack>
          <Stack direction="row" spacing={1} alignItems="center">
            <TextField size="small" type="number" label="Advertising Fee (฿)" inputProps={{ min: 0 }} value={f.feeAmount ?? ''} onChange={(e) => upd('feeAmount', e.target.value)} fullWidth />
            <FormControlLabel control={<Checkbox size="small" checked={f.feeInclusive !== false} onChange={(e) => upd('feeInclusive', e.target.checked)} />} label="Incl. media cost" />
          </Stack>
          <TextField size="small" label="Ad Design & Content" value={f.adDesign ?? ''} onChange={(e) => upd('adDesign', e.target.value)} fullWidth multiline minRows={2} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={guard(onClose)}>Cancel</Button>
        <Button variant="contained" disabled={busy} onClick={save}>{initial?.id ? 'Save' : 'Create'}</Button>
      </DialogActions>
    </Dialog>
  );
}

// ── Detail + approval chain ──
// ── Modules 2–5 field config (kind → columns) ──
type EField = { k: string; label: string; num?: boolean; type?: string };
const ENTRY_KINDS: { kind: string; label: string; fields: EField[] }[] = [
  { kind: 'budget', label: 'Budget', fields: [{ k: 'category', label: 'Category' }, { k: 'planned', label: 'Planned', num: true }, { k: 'actual', label: 'Actual', num: true }, { k: 'note', label: 'Note' }] },
  { kind: 'asset', label: 'Assets', fields: [{ k: 'name', label: 'Name' }, { k: 'assetType', label: 'Type' }, { k: 'url', label: 'Link' }, { k: 'status', label: 'Status' }] },
  { kind: 'execution', label: 'Execution', fields: [{ k: 'channel', label: 'Channel' }, { k: 'from', label: 'From', type: 'date' }, { k: 'to', label: 'To', type: 'date' }, { k: 'spend', label: 'Spend', num: true }, { k: 'status', label: 'Status' }] },
  { kind: 'performance', label: 'Performance', fields: [{ k: 'date', label: 'Date', type: 'date' }, { k: 'impressions', label: 'Impr.', num: true }, { k: 'clicks', label: 'Clicks', num: true }, { k: 'leads', label: 'Leads', num: true }, { k: 'spend', label: 'Spend', num: true }] },
];

function LifecyclePanel({ req, onChanged }: { req: any; onChanged: () => void }) {
  const [tab, setTab] = useState(0);
  const [draft, setDraft] = useState<Record<string, any>>({});
  const [evalF, setEvalF] = useState<any>(req.evaluation ?? {});
  const [busy, setBusy] = useState(false);
  const summary = req.summary ?? {};
  const entries: any[] = req.entries ?? [];
  const isEvalTab = tab === ENTRY_KINDS.length;
  const cfg = ENTRY_KINDS[tab];

  const addRow = async () => {
    if (!cfg) return;
    setBusy(true);
    try { await api.post(`/advertising-requests/${req.id}/entries`, { kind: cfg.kind, data: draft }); setDraft({}); onChanged(); }
    catch (e) { toast.error(errMsg(e)); }
    finally { setBusy(false); }
  };
  const delRow = async (entryId: string) => {
    if (!(await confirmAction({ title: `Delete this ${cfg?.label.toLowerCase() ?? ''} entry?`, message: 'This can\'t be undone.', destructive: true }))) return;
    setBusy(true);
    try { await api.delete(`/advertising-requests/entries/${entryId}`); onChanged(); }
    catch (e) { toast.error(errMsg(e)); }
    finally { setBusy(false); }
  };
  const saveEval = async () => {
    setBusy(true);
    try { await api.put(`/advertising-requests/${req.id}/evaluation`, evalF); onChanged(); toast.success('Evaluation saved'); }
    catch (e) { toast.error(errMsg(e)); }
    finally { setBusy(false); }
  };

  return (
    <Box sx={{ mt: 1 }}>
      <Divider sx={{ my: 2 }}><Typography variant="caption">Campaign Lifecycle</Typography></Divider>
      {/* summary strip */}
      <Stack direction="row" spacing={0.5} sx={{ flexWrap: 'wrap', mb: 1.5 }}>
        <Chip size="small" variant="outlined" label={`Planned ${fmt(summary.budgetPlanned)}`} />
        <Chip size="small" variant="outlined" color={summary.budgetVariance < 0 ? 'error' : 'default'} label={`Actual ${fmt(summary.budgetActual)}`} />
        <Chip size="small" variant="outlined" label={`Leads ${summary.leads ?? 0}`} />
        <Chip size="small" variant="outlined" label={`CPL ${summary.costPerLead != null ? fmt(summary.costPerLead) : '—'}`} />
      </Stack>
      <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="scrollable" scrollButtons="auto" sx={{ minHeight: 36, mb: 1 }}>
        {ENTRY_KINDS.map((k) => <Tab key={k.kind} label={k.label} sx={{ minHeight: 36, py: 0 }} />)}
        <Tab label="Evaluation" sx={{ minHeight: 36, py: 0 }} />
      </Tabs>

      {!isEvalTab && cfg && (
        <Box sx={{ overflowX: 'auto' }}>
        <Table size="small">
          <TableHead>
            <TableRow>{cfg.fields.map((f) => <TableCell key={f.k} sx={{ fontWeight: 700, fontSize: 12 }}>{f.label}</TableCell>)}<TableCell /></TableRow>
          </TableHead>
          <TableBody>
            {entries.filter((e) => e.kind === cfg.kind).length === 0 && (
              <TableRow><TableCell colSpan={cfg.fields.length + 1} align="center" sx={{ color: 'text.secondary', py: 1.5 }}>No {cfg.label.toLowerCase()} entries yet — add one in the row below.</TableCell></TableRow>
            )}
            {entries.filter((e) => e.kind === cfg.kind).map((e) => (
              <TableRow key={e.id}>
                {cfg.fields.map((f) => (
                  <TableCell key={f.k} sx={{ fontSize: 13 }}>
                    {f.type === 'date' ? fmtD(e.data?.[f.k]) : f.num ? (e.data?.[f.k] != null ? Number(e.data[f.k]).toLocaleString() : '—')
                      : f.k === 'url' && e.data?.url ? <a href={e.data.url} target="_blank" rel="noreferrer">open</a> : (e.data?.[f.k] ?? '—')}
                  </TableCell>
                ))}
                <TableCell align="right"><Tooltip title="Delete entry"><span><IconButton size="small" aria-label={`Delete ${cfg.label.toLowerCase()} entry`} disabled={busy} onClick={() => delRow(e.id)}>✕</IconButton></span></Tooltip></TableCell>
              </TableRow>
            ))}
            {/* add row */}
            <TableRow>
              {cfg.fields.map((f) => (
                <TableCell key={f.k} sx={{ p: 0.5 }}>
                  <TextField size="small" variant="standard" type={f.type ?? (f.num ? 'number' : 'text')}
                    inputProps={f.num ? { min: 0, 'aria-label': f.label } : { 'aria-label': f.label }}
                    InputLabelProps={f.type === 'date' ? { shrink: true } : undefined}
                    value={draft[f.k] ?? ''} onChange={(ev) => setDraft((d) => ({ ...d, [f.k]: ev.target.value }))} />
                </TableCell>
              ))}
              <TableCell align="right"><Tooltip title="Add entry"><span><IconButton size="small" color="primary" aria-label={`Add ${cfg.label.toLowerCase()} entry`} disabled={busy} onClick={addRow}><AddIcon fontSize="small" /></IconButton></span></Tooltip></TableCell>
            </TableRow>
          </TableBody>
        </Table>
        </Box>
      )}

      {isEvalTab && (
        <Stack spacing={1.5} sx={{ mt: 1 }}>
          <Stack direction="row" spacing={2} alignItems="center">
            <Box><Typography variant="caption" color="text.secondary">Rating</Typography><Rating value={Number(evalF.rating) || 0} onChange={(_, v) => setEvalF((f: any) => ({ ...f, rating: v }))} /></Box>
            <TextField size="small" label="ROI %" type="number" value={evalF.roi ?? ''} onChange={(e) => setEvalF((f: any) => ({ ...f, roi: e.target.value }))} sx={{ width: 120 }} />
          </Stack>
          <TextField size="small" label="Result / Outcome" fullWidth value={evalF.result ?? ''} onChange={(e) => setEvalF((f: any) => ({ ...f, result: e.target.value }))} />
          <TextField size="small" label="Lessons Learned" fullWidth multiline minRows={2} value={evalF.lessons ?? ''} onChange={(e) => setEvalF((f: any) => ({ ...f, lessons: e.target.value }))} />
          {evalF.evaluatedByName && <Typography variant="caption" color="text.secondary">Last evaluated by {evalF.evaluatedByName}{evalF.evaluatedAt ? ` · ${fmtD(evalF.evaluatedAt)}` : ''}</Typography>}
          <Box><Button variant="contained" size="small" disabled={busy} onClick={saveEval}>Save Evaluation</Button></Box>
        </Stack>
      )}
    </Box>
  );
}

function DetailDialog({ req, isMgr, meId, onClose, onEdit, onChanged }: { req: any; isMgr: boolean; meId?: string; onClose: () => void; onEdit: () => void; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState('');
  const [showReject, setShowReject] = useState(false);
  const act = async (fn: () => Promise<unknown>) => { setBusy(true); try { await fn(); onChanged(); } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); } };
  const inChain = CHAIN.includes(req.stage);
  const isOwner = req.createdById === meId;

  const Row = ({ label, value }: { label: string; value: any }) => (
    <Grid item xs={6}><Typography variant="caption" color="text.secondary">{label}</Typography><Typography variant="body2" fontWeight={600}>{value ?? '—'}</Typography></Grid>
  );

  const wide = ['approved', 'running', 'completed'].includes(req.stage);
  return (
    <Dialog open onClose={onClose} maxWidth={wide ? 'md' : 'sm'} fullWidth>
      <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
        {req.requestNo}
        <Chip size="small" color={stageColor(req.stage)} label={req.stageLabel ?? req.stage} />
      </DialogTitle>
      <DialogContent dividers>
        <Grid container spacing={1.5}>
          <Row label="Agency" value={req.agency?.name} />
          <Row label="Campaign" value={req.campaignName} />
          <Row label="Type" value={req.campaignType} />
          <Row label="Objective" value={req.objective} />
          <Row label="Projects" value={(req.projects ?? []).join(', ')} />
          <Row label="Budget Requested" value={fmt(req.budgetRequested)} />
          <Row label="Budget Approved" value={fmt(req.budgetApproved)} />
          <Row label="Payment" value={req.paymentMethod} />
          <Row label="Period" value={`${fmtD(req.periodFrom)} – ${fmtD(req.periodTo)}`} />
          <Row label="Channels" value={Object.entries(req.channels ?? {}).filter(([, v]) => v).map(([k]) => k).join(', ') || '—'} />
          <Row label="Fee" value={`${fmt(req.feeAmount)}${req.feeInclusive ? ' (incl. media)' : ''}`} />
          <Grid item xs={12}><Typography variant="caption" color="text.secondary">Ad Design</Typography><Typography variant="body2">{req.adDesign ?? '—'}</Typography></Grid>
        </Grid>

        {req.rejectReason && <Alert severity="error" sx={{ mt: 2 }}>Rejected: {req.rejectReason}</Alert>}

        <Divider sx={{ my: 2 }}><Typography variant="caption">Approval Chain</Typography></Divider>
        <Stack spacing={0.5}>
          {(req.approvals ?? []).length === 0 && <Typography variant="caption" color="text.secondary">Not submitted yet.</Typography>}
          {(req.approvals ?? []).map((a: any, i: number) => (
            <Typography key={i} variant="caption">
              <b>{a.action}</b> @ {a.stage} — {a.byName}{a.note ? ` · ${a.note}` : ''}
            </Typography>
          ))}
        </Stack>

        {showReject && (
          <Stack direction="row" spacing={1} sx={{ mt: 1.5 }}>
            <TextField size="small" fullWidth autoFocus placeholder="Reject reason" value={reason} onChange={(e) => setReason(e.target.value)} />
            <Button size="small" color="error" variant="contained" disabled={busy || !reason.trim()} onClick={() => act(() => api.post(`/advertising-requests/${req.id}/reject`, { reason }))}>Send</Button>
          </Stack>
        )}

        {/* Modules 2–6 — visible once approved (budget/asset/execution/performance/evaluation) */}
        {['approved', 'running', 'completed'].includes(req.stage) && <LifecyclePanel req={req} onChanged={onChanged} />}
      </DialogContent>
      <DialogActions sx={{ flexWrap: 'wrap', gap: 0.5 }}>
        <Button onClick={onClose}>Close</Button>
        <Box flexGrow={1} />
        {req.stage === 'draft' && isOwner && <Button onClick={onEdit}>Edit</Button>}
        {req.stage === 'draft' && isOwner && <Button variant="contained" disabled={busy} onClick={() => act(() => api.post(`/advertising-requests/${req.id}/submit`, {}))}>Submit</Button>}
        {isMgr && inChain && <Button color="error" disabled={busy} onClick={() => setShowReject((v) => !v)}>Reject</Button>}
        {isMgr && inChain && <Button variant="contained" color="success" disabled={busy} onClick={() => act(() => api.post(`/advertising-requests/${req.id}/approve`, {}))}>Approve</Button>}
        {isMgr && req.stage === 'approved' && <Button variant="contained" disabled={busy} onClick={() => act(() => api.post(`/advertising-requests/${req.id}/status`, { stage: 'running' }))}>Mark Running</Button>}
        {isMgr && req.stage === 'running' && <Button variant="contained" color="success" disabled={busy} onClick={() => act(() => api.post(`/advertising-requests/${req.id}/status`, { stage: 'completed' }))}>Mark Completed</Button>}
      </DialogActions>
    </Dialog>
  );
}
