import { useEffect, useMemo, useState } from 'react';
import {
  Alert, Autocomplete, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Divider,
  Grid, IconButton, MenuItem, Paper, Stack, Table, TableBody, TableCell, TableHead, TableRow,
  TextField, Tooltip, Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import AttachFileIcon from '@mui/icons-material/AttachFile';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import Inventory2Icon from '@mui/icons-material/Inventory2Rounded';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { api, errMsg } from '../api/client';
import {
  materialRequestsApi, type MaterialOptions, type MaterialRequest, type StockCheck,
} from '../api/materialRequests';
import {
  approvalProblem, deliverProblem, itemOptionLabel, linesToItems, materialFormProblem, materialStageTone, pathForRequest, pathForTab,
  type FormLine, type MaterialListRow,
} from '../utils/agencyRequests';
import { statusColor } from '../utils/status';
import { formatDate, formatDateTime } from '../utils/format';
import Attachments from '../components/Attachments';
import PendingAttachments, { uploadPending } from '../components/PendingAttachments';
import { toast } from '../components/toast';
import { confirmAction } from '../components/confirm';
import EmptyState from '../components/EmptyState';
import FromToDates from '../components/FromToDates';
import LoadError from '../components/LoadError';
import { TableSkeleton } from '../components/Skeletons';
import { usePagination } from '../hooks/usePagination';
import { usePageState } from '../hooks/usePageState';
import TablePager from '../components/TablePager';
import SearchField, { NoMatchRow, useTextFilter } from '../components/SearchField';
import { useUnsavedGuard } from '../hooks/useUnsavedGuard';
import { materialPresetFrom, type MaterialPreset } from '../utils/onboardingAgency';
import StaffName from '../components/StaffName';
import AgencyRequestTaskLine from '../components/AgencyRequestTaskLine';
import { RequestActivitySection } from '../components/agency/RequestActivity';
import { NO_DATES, chosenDates, datesApply, datesParams, type FromTo } from '../utils/listFilters';

/**
 * Marketing Material Requests - the third tab of Agency Requests (2026-11-18).
 *
 * Built to read like the Advertising Support tab beside it: the same columns in the same order,
 * a row that opens the request, documents on the request at every stage. Which buttons a request
 * shows comes from the server (`can`), decided by the same function that would refuse the click -
 * this file holds no copy of who may approve or deliver.
 */

const COLS = ['Request No.', 'Agency', 'Items', 'Needed by', 'Stage', 'Documents', 'Date'];
const stageColor = (stage: string) => statusColor(materialStageTone(stage));

export default function MaterialRequestsPanel() {
  const { id: routeId } = useParams();
  const nav = useNavigate();
  const [rows, setRows] = useState<MaterialListRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [options, setOptions] = useState<MaterialOptions | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<MaterialRequest | null>(null);
  const [detail, setDetail] = useState<MaterialRequest | null>(null);
  // "Give materials" on an onboarding (2026-12-15): `?new=1&agency=<id>` opens a new request for that agency
  const location = useLocation();
  const [preset, setPreset] = useState<MaterialPreset | null>(null);

  const { query, setQuery, filter, active: searching } = useTextFilter<MaterialListRow>(
    (r) => [r.requestNo, r.agency?.name, r.agency?.code, r.summary, r.purpose, r.stageLabel, r.stage], '', 'materialRequests.q',
  );
  const shown = filter(rows);
  const pg = usePagination(shown, 'material-requests');
  // #40: the day a request was made, From–To. The list is the newest 500, so the server narrows it.
  const [dates, setDates] = usePageState<FromTo>('materialRequests.dates', NO_DATES);
  const range = chosenDates(dates);
  const daysKey = JSON.stringify(datesParams(range));

  const load = () => {
    setLoading(true);
    return materialRequestsApi.list(JSON.parse(daysKey))
      .then((r) => { setRows(r); setLoadErr(null); })
      .catch((e) => setLoadErr(errMsg(e)))
      .finally(() => setLoading(false));
  };
  // A request that cannot be opened leaves the address, so clicking its row again is a change
  // of address and tries again.
  const openDetail = (id: string) => materialRequestsApi.get(id).then(setDetail).catch((e) => { toast.error(errMsg(e)); nav(pathForTab('materials')); });
  useEffect(() => { materialRequestsApi.options().then(setOptions).catch(() => {}); }, []);
  useEffect(() => { load(); }, [daysKey]);
  useEffect(() => { if (routeId) openDetail(routeId); }, [routeId]);
  useEffect(() => {
    const ask = materialPresetFrom(location.search, location.state);
    if (!ask) return;
    const open = (p: MaterialPreset | null) => { setEditing(null); setPreset(p); setFormOpen(true); };
    if (ask.preset) open(ask.preset);
    // a copied link carries the id only: the agency's name is asked for, as the agency page asks
    else {
      api.get<{ id: string; name: string; code?: string | null }>(`/agencies/${ask.agencyId}`)
        .then((r) => open({ agency: { id: r.data.id, name: r.data.name, code: r.data.code ?? null }, purpose: '' }))
        .catch(() => open(null));
    }
    // the address goes back to the list, so a reload does not open the form again
    nav(pathForTab('materials'), { replace: true });
  }, []);

  const openNew = () => { setEditing(null); setPreset(null); setFormOpen(true); };
  const closeDetail = () => { setDetail(null); if (routeId) nav(pathForTab('materials')); };

  return (
    <Box>
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1.5 }} flexWrap="wrap" useFlexGap>
        <SearchField value={query} onChange={setQuery} placeholder="Search request no., agency, item or stage" width={340} />
        <FromToDates what="Made" value={dates} onChange={setDates} backwards={range === 'backwards'} />
        {searching && <Typography variant="caption" color="text.secondary">{shown.length} of {rows.length}</Typography>}
        <Box flexGrow={1} />
        <Button variant="contained" startIcon={<AddIcon />} onClick={openNew}>New Request</Button>
      </Stack>

      {loadErr ? <LoadError what="marketing material requests" error={loadErr} onRetry={load} /> : (
        <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
          <Table size="small">
            <TableHead>
              <TableRow>{COLS.map((h) => <TableCell key={h}>{h}</TableCell>)}</TableRow>
            </TableHead>
            <TableBody>
              {loading && rows.length === 0 && <TableSkeleton rows={5} cols={COLS.length} />}
              {!loading && rows.length === 0 && (
                <TableRow><TableCell colSpan={COLS.length} sx={{ p: 0 }}>
                  {datesApply(range)
                    ? <EmptyState icon={<Inventory2Icon />} title="No marketing material requests on these dates"
                        message="None was made between these dates. Choose other dates or clear them."
                        onCreate={() => setDates(NO_DATES)} createLabel="Clear the dates" />
                    : <EmptyState icon={<Inventory2Icon />} title="No marketing material requests yet"
                        message="Create a request when an agency asks for leaflets, gifts or other materials."
                        onCreate={openNew} createLabel="New Request" />}
                </TableCell></TableRow>
              )}
              {!loading && rows.length > 0 && shown.length === 0 && (
                <NoMatchRow query={query} cols={COLS.length} what="request" onClear={() => setQuery('')} />
              )}
              {pg.pageRows.map((r) => (
                <TableRow key={r.id} hover sx={{ cursor: 'pointer' }} onClick={() => nav(pathForRequest('materials', r.id))}>
                  <TableCell><b>{r.requestNo}</b></TableCell>
                  <TableCell>{r.agency?.name ?? '—'}{r.agency?.code ? ` (${r.agency.code})` : ''}</TableCell>
                  <TableCell>{r.summary || '—'}</TableCell>
                  <TableCell>{r.neededBy ? formatDate(r.neededBy) : '—'}</TableCell>
                  <TableCell><Chip size="small" color={stageColor(r.stage)} label={r.stageLabel ?? r.stage} /></TableCell>
                  <TableCell>
                    {r.fileCount
                      ? <Chip size="small" variant="outlined" icon={<AttachFileIcon />} label={r.fileCount} aria-label={`${r.fileCount} ${r.fileCount === 1 ? 'document' : 'documents'}`} />
                      : <Typography variant="caption" color="text.disabled">None</Typography>}
                  </TableCell>
                  <TableCell>{formatDate(r.createdAt)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <TablePager {...pg.pager} />
        </Paper>
      )}

      {formOpen && (
        <MaterialRequestForm initial={editing} preset={editing ? null : preset} options={options} onClose={() => setFormOpen(false)}
          onSaved={(id) => { setFormOpen(false); load(); nav(pathForRequest('materials', id)); if (id === routeId) openDetail(id); }} />
      )}
      {detail && (
        <MaterialRequestDetail req={detail} options={options} onClose={closeDetail}
          // Leaving the request's address too: otherwise, after Edit then Cancel, clicking the same
          // row navigated to the address already showing and nothing opened.
          onEdit={() => { setEditing(detail); setDetail(null); setFormOpen(true); nav(pathForTab('materials')); }}
          onChanged={() => { openDetail(detail.id); load(); }} />
      )}
    </Box>
  );
}

// ── Create / edit ─────────────────────────────────────────────────────────────

interface FormState { agencyId: string; purpose: string; neededBy: string; deliverTo: string; note: string; lines: FormLine[] }
const BLANK: FormState = { agencyId: '', purpose: '', neededBy: '', deliverTo: '', note: '', lines: [{ itemId: '', qty: '' }] };

function MaterialRequestForm({ initial, preset, options, onClose, onSaved }: {
  initial: MaterialRequest | null; options: MaterialOptions | null; onClose: () => void; onSaved: (id: string) => void;
  /** A new request already for one agency (an onboarding's "Give materials"). */
  preset?: MaterialPreset | null;
}) {
  const first: FormState = initial ? {
    agencyId: initial.agencyId, purpose: initial.purpose ?? '', neededBy: initial.neededBy ? String(initial.neededBy).slice(0, 10) : '',
    deliverTo: initial.deliverTo ?? '', note: initial.note ?? '',
    lines: initial.items.length ? initial.items.map((i) => ({ itemId: i.itemId, qty: String(i.qty) })) : BLANK.lines,
  } : preset ? { ...BLANK, agencyId: preset.agency.id, purpose: preset.purpose } : BLANK;
  const [f, setF] = useState<FormState>(first);
  const [start] = useState(() => JSON.stringify(first));
  // Pictures and files chosen before the request exists; sent once the save returns its id.
  const [pending, setPending] = useState<File[]>([]);
  const guard = useUnsavedGuard(JSON.stringify(f) !== start || pending.length > 0);
  const [agencyOpts, setAgencyOpts] = useState<{ id: string; name: string; code: string | null }[]>(
    initial?.agency ? [{ id: initial.agency.id, name: initial.agency.name, code: initial.agency.code ?? null }]
      : preset ? [preset.agency] : [],
  );
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const upd = <K extends keyof FormState>(k: K, v: FormState[K]) => setF((p) => ({ ...p, [k]: v }));
  const setLine = (i: number, patch: Partial<FormLine>) => upd('lines', f.lines.map((l, n) => (n === i ? { ...l, ...patch } : l)));
  const items = options?.items ?? [];
  const itemOf = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);

  // The same search the advertising form uses: typed, two characters or more, twenty answers.
  const searchAgencies = (q: string) => {
    if (q.trim().length < 2) return;
    api.get(`/agencies?search=${encodeURIComponent(q.trim())}&limit=20`)
      .then((r) => setAgencyOpts((r.data ?? []).map((a: { id: string; name: string; code?: string | null }) => ({ id: a.id, name: a.name, code: a.code ?? null }))))
      .catch(() => {});
  };

  const save = async () => {
    const problem = materialFormProblem(f);
    if (problem) { setErr(problem); return; }
    setBusy(true); setErr('');
    const body = {
      agencyId: f.agencyId, purpose: f.purpose, neededBy: f.neededBy || null, deliverTo: f.deliverTo, note: f.note,
      items: linesToItems(f.lines),
    };
    try {
      if (initial?.id) { await materialRequestsApi.update(initial.id, body); onSaved(initial.id); }
      else {
        const made = await materialRequestsApi.create(body);
        // The request is saved. A file that fails now is named, not lost with the request.
        if (pending.length) await uploadPending('material_request', made.id, pending);
        onSaved(made.id);
      }
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };

  return (
    <Dialog open onClose={guard(onClose)} maxWidth="sm" fullWidth>
      <DialogTitle>{initial?.id ? `Edit ${initial.requestNo}` : 'New Marketing Material Request'}</DialogTitle>
      <DialogContent dividers>
        {err && <Alert severity="error" sx={{ mb: 1.5 }}>{err}</Alert>}
        <Stack spacing={1.5}>
          <Autocomplete size="small" options={agencyOpts} value={agencyOpts.find((a) => a.id === f.agencyId) ?? null}
            getOptionLabel={(a) => `${a.name}${a.code ? ` (${a.code})` : ''}`} isOptionEqualToValue={(a, b) => a.id === b.id}
            onInputChange={(_, q, reason) => { if (reason === 'input') searchAgencies(q); }}
            onChange={(_, a) => upd('agencyId', a?.id ?? '')}
            noOptionsText="Type at least 2 letters of the agency name or code"
            renderInput={(p) => <TextField {...p} label="Agency" required />} />
          <TextField size="small" label="What it is for" placeholder="Open house on 30 Nov, new branch, restock" value={f.purpose}
            onChange={(e) => upd('purpose', e.target.value)} inputProps={{ maxLength: 200 }} />
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
            <TextField size="small" type="date" label="Needed by" InputLabelProps={{ shrink: true }} value={f.neededBy}
              onChange={(e) => upd('neededBy', e.target.value)} sx={{ minWidth: 180 }} />
            <TextField size="small" fullWidth label="Deliver to" placeholder="Address, contact person, or 'pick up at office'" value={f.deliverTo}
              onChange={(e) => upd('deliverTo', e.target.value)} inputProps={{ maxLength: 500 }} />
          </Stack>

          <Divider textAlign="left"><Typography variant="caption">Items</Typography></Divider>
          {!options && <Typography variant="caption" color="text.secondary">Loading the media list...</Typography>}
          {options && items.length === 0 && (
            <Alert severity="info">The media list is empty. Add items on the Marketing Materials page first.</Alert>
          )}
          {f.lines.map((l, i) => {
            const chosen = itemOf.get(l.itemId);
            return (
              <Stack key={i} direction="row" spacing={1} alignItems="flex-start">
                <TextField select size="small" fullWidth label={`Item ${i + 1}`} value={l.itemId} onChange={(e) => setLine(i, { itemId: e.target.value })}>
                  {/* An item that has since left the media list still has to be shown on the request that names it. */}
                  {l.itemId && !chosen && <MenuItem value={l.itemId}>{initial?.items.find((x) => x.itemId === l.itemId)?.name ?? 'Item no longer on the list'}</MenuItem>}
                  {items.map((it) => (
                    <MenuItem key={it.id} value={it.id}>{itemOptionLabel(it)}</MenuItem>
                  ))}
                </TextField>
                <TextField size="small" label="Qty" value={l.qty} onChange={(e) => setLine(i, { qty: e.target.value.replace(/[^\d]/g, '') })}
                  inputProps={{ inputMode: 'numeric', 'aria-label': `Quantity for item ${i + 1}` }} sx={{ width: 110 }}
                  helperText={chosen?.unit ?? ' '} />
                <Tooltip title="Remove this line">
                  <span>
                    <IconButton size="small" sx={{ mt: 0.5 }} aria-label={`Remove item ${i + 1}`} disabled={f.lines.length === 1}
                      onClick={() => upd('lines', f.lines.filter((_, n) => n !== i))}>
                      <DeleteOutlineIcon fontSize="small" />
                    </IconButton>
                  </span>
                </Tooltip>
              </Stack>
            );
          })}
          <Box><Button size="small" startIcon={<AddIcon />} onClick={() => upd('lines', [...f.lines, { itemId: '', qty: '' }])}>Add item</Button></Box>

          <TextField size="small" multiline minRows={2} label="Note" value={f.note} onChange={(e) => upd('note', e.target.value)} inputProps={{ maxLength: 2000 }} />

          <Divider textAlign="left"><Typography variant="caption">Documents</Typography></Divider>
          {initial?.id ? (
            <Attachments entity="material_request" id={initial.id} label="The agency's request, delivery proof" dense />
          ) : (
            <PendingAttachments files={pending} onChange={setPending} label="Pictures and documents" />
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={guard(onClose)}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={busy}>{initial?.id ? 'Save' : 'Save as draft'}</Button>
      </DialogActions>
    </Dialog>
  );
}

// ── One request ───────────────────────────────────────────────────────────────

function MaterialRequestDetail({ req, options, onClose, onEdit, onChanged }: {
  req: MaterialRequest; options: MaterialOptions | null; onClose: () => void; onEdit: () => void; onChanged: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState('');
  const [showReject, setShowReject] = useState(false);
  const [delivering, setDelivering] = useState(false);
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try { await fn(); onChanged(); } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };
  const cancel = async () => {
    const ok = await confirmAction({
      title: `Cancel ${req.requestNo}?`, message: 'The request is closed and nothing is handed over. This cannot be undone.',
      confirmLabel: 'Cancel request', destructive: true,
    });
    if (ok) act(() => materialRequestsApi.cancel(req.id));
  };

  // What each line could be given today, while the request is still asking (null once approved).
  const freeOf = new Map((req.availability ?? []).map((l) => [l.itemId, l]));
  const cannotApprove = req.can.approve ? approvalProblem(req.availability) : '';

  const Field = ({ label, value, wide }: { label: string; value: React.ReactNode; wide?: boolean }) => (
    <Grid item xs={wide ? 12 : 6}>
      <Typography variant="caption" color="text.secondary">{label}</Typography>
      <Typography variant="body2" fontWeight={600} sx={{ whiteSpace: 'pre-wrap' }}>{value || '—'}</Typography>
    </Grid>
  );

  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
        {req.requestNo}
        <Chip size="small" color={stageColor(req.stage)} label={req.stageLabel ?? req.stage} />
      </DialogTitle>
      <DialogContent dividers>
        <Grid container spacing={1.5}>
          <Field label="Agency" value={req.agency ? `${req.agency.name}${req.agency.code ? ` (${req.agency.code})` : ''}` : ''} />
          <Field label="Requested by" value={<StaffName name={req.createdByName} userId={req.createdById} inline />} />
          <Field label="What it is for" value={req.purpose} />
          <Field label="Needed by" value={req.neededBy ? formatDate(req.neededBy) : ''} />
          <Field label="Deliver to" value={req.deliverTo} wide />
          {req.note && <Field label="Note" value={req.note} wide />}
        </Grid>

        <Divider sx={{ my: 2 }}><Typography variant="caption">Items</Typography></Divider>
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell>Item</TableCell><TableCell>Code</TableCell><TableCell align="right">Quantity</TableCell>
              {freeOf.size > 0 && <TableCell align="right">Free stock</TableCell>}
            </TableRow>
          </TableHead>
          <TableBody>
            {req.items.map((i) => {
              const f = freeOf.get(i.itemId);
              return (
                <TableRow key={i.itemId}>
                  <TableCell>{i.name}</TableCell>
                  <TableCell>{i.code ?? '—'}</TableCell>
                  <TableCell align="right">{i.qty} {i.unit ?? ''}</TableCell>
                  {freeOf.size > 0 && (
                    <TableCell align="right" sx={f?.short ? { color: 'error.main', fontWeight: 700 } : undefined}>
                      {f ? `${f.free}${f.promised ? ` (${f.promised} promised)` : ''}${f.short ? ' - not enough' : ''}` : '—'}
                    </TableCell>
                  )}
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
        {cannotApprove && <Alert severity="warning" sx={{ mt: 1.5 }}>{cannotApprove}</Alert>}

        {req.stage === 'delivered' && (
          <Alert severity="success" sx={{ mt: 2 }}>
            Delivered {req.deliveredAt ? formatDateTime(req.deliveredAt) : ''}{req.location ? ` from ${req.location.name}` : ''}
            {req.deliveredByName ? <> by <StaffName name={req.deliveredByName} userId={(req as { deliveredById?: string | null }).deliveredById} inline variant="inherit" size={18} /></> : ''}{req.receivedBy ? ` · received by ${req.receivedBy}` : ''}.
            Stock was deducted, and it is in the Distribution log.
          </Alert>
        )}
        {req.stage === 'rejected' && req.rejectReason && <Alert severity="error" sx={{ mt: 2 }}>Not approved: {req.rejectReason}</Alert>}
        {/* its Management task - it follows the request stage by stage (owner, 2026-11-30) */}
        <AgencyRequestTaskLine base={`/material-requests/${req.id}`} task={req.linkedTask} canCreate={req.canCreateTask} onCreated={onChanged} />

        <Divider sx={{ my: 2 }}><Typography variant="caption">Documents</Typography></Divider>
        <Attachments entity="material_request" id={req.id} dense
          label="The agency's request, delivery proof" onChanged={onChanged} />

        {/* the activity record every request opens with (owner, 2026-12-10) - the same as on the combined list */}
        <Divider sx={{ my: 2 }}><Typography variant="caption">Activity</Typography></Divider>
        <RequestActivitySection kind="materials" id={req.id} refreshKey={`${req.stage}:${(req.approvals ?? []).length}`} />

        {showReject && (
          <Stack direction="row" spacing={1} sx={{ mt: 1.5 }}>
            <TextField size="small" fullWidth autoFocus placeholder="Why it is not approved" value={reason} onChange={(e) => setReason(e.target.value)} />
            <Button size="small" color="error" variant="contained" disabled={busy || !reason.trim()}
              onClick={() => act(() => materialRequestsApi.reject(req.id, reason))}>Send</Button>
          </Stack>
        )}
      </DialogContent>
      <DialogActions sx={{ flexWrap: 'wrap', gap: 0.5 }}>
        <Button onClick={onClose}>Close</Button>
        <Box flexGrow={1} />
        {req.can.cancel && <Button color="error" disabled={busy} onClick={cancel}>Cancel request</Button>}
        {req.can.edit && <Button disabled={busy} onClick={onEdit}>Edit</Button>}
        {req.can.submit && <Button variant="contained" disabled={busy} onClick={() => act(() => materialRequestsApi.submit(req.id))}>Submit for approval</Button>}
        {req.can.reject && <Button color="error" disabled={busy} onClick={() => setShowReject((v) => !v)}>Reject</Button>}
        {req.can.approve && <Button variant="contained" color="success" disabled={busy || !!cannotApprove} onClick={() => act(() => materialRequestsApi.approve(req.id))}>Approve</Button>}
        {req.can.deliver && <Button variant="contained" disabled={busy} onClick={() => setDelivering(true)}>Mark delivered</Button>}
      </DialogActions>

      {delivering && (
        <DeliverDialog req={req} options={options} onClose={() => setDelivering(false)}
          onDone={() => { setDelivering(false); onChanged(); }} onFilesChanged={onChanged} />
      )}
    </Dialog>
  );
}

// ── Handing it over ───────────────────────────────────────────────────────────

function DeliverDialog({ req, options, onClose, onDone, onFilesChanged }: {
  req: MaterialRequest; options: MaterialOptions | null; onClose: () => void; onDone: () => void; onFilesChanged: () => void;
}) {
  const locations = options?.locations ?? [];
  const [locationId, setLocationId] = useState(() => locations.find((l) => l.isDefault)?.id ?? locations[0]?.id ?? '');
  const [receivedBy, setReceivedBy] = useState('');
  const [check, setCheck] = useState<StockCheck | null>(null);
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  // What this location holds against what is asked for - shown before the button, because "not
  // enough stock" after pressing it is an answer the person could have had first.
  useEffect(() => {
    setCheck(null);
    if (!locationId) return;
    let cancelled = false;
    setChecking(true);
    materialRequestsApi.stock(req.id, locationId)
      .then((c) => { if (!cancelled) setCheck(c); })
      .catch((e) => { if (!cancelled) setErr(errMsg(e)); })
      .finally(() => { if (!cancelled) setChecking(false); });
    return () => { cancelled = true; };
  }, [req.id, locationId]);

  const problem = deliverProblem({ locationId, fileCount: req.proofCount ?? 0, short: check?.short.length ?? 0, checking: checking || (!!locationId && !check) });
  const deliver = async () => {
    setBusy(true); setErr('');
    try { await materialRequestsApi.deliver(req.id, { locationId, receivedBy }); toast.success(`${req.requestNo} delivered - stock deducted`); onDone(); }
    catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };

  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Mark {req.requestNo} delivered</DialogTitle>
      <DialogContent dividers>
        {err && <Alert severity="error" sx={{ mb: 1.5 }} onClose={() => setErr('')}>{err}</Alert>}
        <Alert severity="info" sx={{ mb: 1.5 }}>
          Stock goes down at the location you choose, and each item is written to the Distribution log{req.agency?.name ? ` (agency: ${req.agency.name})` : ''}. This cannot be undone from here.
        </Alert>
        <Stack spacing={1.5}>
          <TextField select size="small" label="Stock leaves from" value={locationId} onChange={(e) => setLocationId(e.target.value)} required>
            {locations.length === 0 && <MenuItem value="" disabled>No stock locations yet</MenuItem>}
            {locations.map((l) => <MenuItem key={l.id} value={l.id}>{l.name}</MenuItem>)}
          </TextField>
          <Table size="small">
            <TableHead><TableRow><TableCell>Item</TableCell><TableCell align="right">Needed</TableCell><TableCell align="right">On hand here</TableCell></TableRow></TableHead>
            <TableBody>
              {(check?.lines ?? req.items.map((i) => ({ itemId: i.itemId, name: i.name, unit: i.unit, needed: i.qty, onHand: NaN }))).map((l) => {
                const short = Number.isFinite(l.onHand) && l.onHand < l.needed;
                return (
                  <TableRow key={l.itemId}>
                    <TableCell>{l.name}</TableCell>
                    <TableCell align="right">{l.needed} {l.unit ?? ''}</TableCell>
                    <TableCell align="right" sx={short ? { color: 'error.main', fontWeight: 700 } : undefined}>
                      {Number.isFinite(l.onHand) ? `${l.onHand}${short ? ' - not enough' : ''}` : '…'}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          <TextField size="small" label="Received by (at the agency)" value={receivedBy} onChange={(e) => setReceivedBy(e.target.value)} inputProps={{ maxLength: 200 }} />
          {/* The proof is attached HERE, at the handover. Files attached before the approval - the
              agency's letter, a photo taken when asking - do not count (approvedAtOf). */}
          <Box>
            <Attachments entity="material_request" id={req.id} dense label="Delivery proof - signed note or photo" onChanged={onFilesChanged} />
            <Typography variant="caption" color={req.proofCount ? 'success.main' : 'text.secondary'}>
              {req.proofCount ? `${req.proofCount} attached since approval` : 'Nothing attached since approval yet'}
            </Typography>
          </Box>
          {problem && <Alert severity="warning">{problem}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Not yet</Button>
        <Button variant="contained" disabled={busy || !!problem} onClick={deliver}>Deliver and deduct stock</Button>
      </DialogActions>
    </Dialog>
  );
}
