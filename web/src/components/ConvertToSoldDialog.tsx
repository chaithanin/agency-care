import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert, AlertTitle, Box, Button, Checkbox, Chip, CircularProgress, Dialog, DialogActions,
  DialogContent, DialogTitle, Divider, FormControlLabel, IconButton, Link, MenuItem, Stack, Step,
  StepButton, Stepper, TextField, ToggleButton, ToggleButtonGroup, Tooltip, Typography,
} from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import SaveIcon from '@mui/icons-material/Save';
import TaskAltIcon from '@mui/icons-material/TaskAlt';
import { api, errMsg } from '../api/client';
import { toast } from './toast';
import LoadError from './LoadError';
import { useDraft } from '../hooks/useDraft';
import { formatDate, formatMoney } from '../utils/format';
import { statusLabel } from '../utils/status';

/**
 * Convert to Sold Deal — the ONLY way a sale is created (Phase 1 · Sales CRM Restructure).
 *
 * Nobody changes a dropdown from Reservation to Sold and is done: five steps make sure the
 * mandatory data is complete from day one. The server refuses the same things and says which step
 * to fix, so a refusal is never a generic "Something went wrong".
 *
 * The form has ~30 fields, so it autosaves to a local draft keyed per deal. A DRAFT IS LOCAL ONLY —
 * it never calls the convert API and never counts as a sale anywhere.
 */

// ── Wire types (GET /deals/:id/sold-deal-context) ────────────────────────────
export interface MissingField { field: string; label: string; step: number }
interface SoldUnit { id: string; room: string | null; roomType: string | null; status: string | null; priceTC: number | null; bookingId: string | null }
interface SoldAgency { id: string; name: string; code?: string | null }
interface SoldAgent { id: string; name: string; phone?: string | null; agencyId: string }
interface SoldDealContext {
  deal: {
    id: string; bookingNo: string | null; customerName: string | null; projectName: string | null;
    unit: string | null; unitId: string | null; sellingPrice: number | null;
    saleId: string | null; closerId: string | null; agencyId: string | null; agencyStaffId: string | null;
    quotaCategory: string | null; contractDate: string | null; contractNo: string | null;
    specialRequest: string | null; contractFileUrl: string | null;
    status: string | null; subStatus: string | null; soldAt: string | null;
  };
  quotaCategories: string[];
  agencies: SoldAgency[];
  agents: SoldAgent[];
  units: SoldUnit[];
  missing: MissingField[];
  paymentPlans: { id: string; name: string }[];
}

// ── The form ─────────────────────────────────────────────────────────────────
interface SoldForm {
  customerName: string;
  unitId: string;
  unitLabel: string;
  unitFreeText: boolean;
  sellingPrice: string;
  leadSource: '' | 'direct' | 'agency';
  saleId: string;
  closerId: string;
  agencyId: string;
  agencyStaffId: string;
  contractDate: string;
  contractNo: string;
  quotaCategory: string;
  specialRequest: string;
  contractFileUrl: string;
  confirmed: boolean;
}

const EMPTY: SoldForm = {
  customerName: '', unitId: '', unitLabel: '', unitFreeText: false, sellingPrice: '',
  leadSource: '', saleId: '', closerId: '', agencyId: '', agencyStaffId: '',
  contractDate: '', contractNo: '', quotaCategory: '', specialRequest: '', contractFileUrl: '',
  confirmed: false,
};

const STEPS = ['Customer & Unit', 'Sales Information', 'Contract', 'Payment Plan', 'Review'];
/** Unit states that mean somebody already has a claim on it — shown as a note, blocked on the server. */
const HELD_UNIT = ['reserved', 'booked', 'sold'];

const isBlank = (v: string) => v.trim() === '';

/**
 * The same rules the server applies (api/src/deals/sold-deal.rules.ts), so the Review step can show
 * what is still missing BEFORE the request is sent. The server stays the authority.
 */
function missingFor(f: SoldForm): MissingField[] {
  const out: MissingField[] = [];
  const need = (ok: boolean, field: string, label: string, step: number) => { if (!ok) out.push({ field, label, step }); };
  need(!isBlank(f.customerName), 'customerName', 'Customer', 1);
  need(!isBlank(f.unitId) || !isBlank(f.unitLabel), 'unitId', 'Unit', 1);
  need(Number(f.sellingPrice) > 0, 'sellingPrice', 'Selling Price', 1);
  need(f.leadSource === 'direct' || f.leadSource === 'agency', 'leadSource', 'Lead Source', 2);
  need(!isBlank(f.saleId), 'saleId', 'Seller', 2);
  need(!isBlank(f.closerId), 'closerId', 'Closer', 2);
  if (f.leadSource === 'agency') {
    need(!isBlank(f.agencyId), 'agencyId', 'Agency Company', 2);
    need(!isBlank(f.agencyStaffId), 'agencyStaffId', 'Agent', 2);
  }
  need(!isBlank(f.contractDate), 'contractDate', 'Contract Date', 3);
  need(!isBlank(f.quotaCategory), 'quotaCategory', 'Quota', 3);
  need(f.confirmed, 'confirmed', 'Confirmation', 5);
  return out;
}

const hhmm = (d: Date) => d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

export interface ConvertToSoldDialogProps {
  dealId: string;
  /** Seller / Closer options (users already on the board — /deals/meta owners). */
  owners: { id: string; name: string }[];
  onClose: () => void;
  /** Called after the Sold Deal is created, so the board and the drawer behind refresh. */
  onCreated: () => void;
  /** "View Sold Deal" — where a created sale can be seen (Closed Deals). */
  onViewSoldDeal?: () => void;
}

export default function ConvertToSoldDialog({ dealId, owners, onClose, onCreated, onViewSoldDeal }: ConvertToSoldDialogProps) {
  const [ctx, setCtx] = useState<SoldDealContext | null>(null);
  const [loadErr, setLoadErr] = useState('');
  const [step, setStep] = useState(0);
  const [form, setForm] = useState<SoldForm>(EMPTY);
  const [agents, setAgents] = useState<SoldAgent[]>([]);
  const [agentsLoading, setAgentsLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [serverMissing, setServerMissing] = useState<MissingField[]>([]);
  const [serverError, setServerError] = useState('');
  const [created, setCreated] = useState<{ id: string; bookingNo: string | null } | null>(null);

  const ready = !!ctx;
  const set = <K extends keyof SoldForm>(k: K, v: SoldForm[K]) => setForm((s) => ({ ...s, [k]: v }));

  // ── Context ────────────────────────────────────────────────────────────────
  const loadCtx = useCallback(async () => {
    try {
      setLoadErr('');
      const { data } = await api.get<SoldDealContext>(`/deals/${dealId}/sold-deal-context`);
      setCtx(data);
      const d = data.deal;
      setForm({
        customerName: d.customerName ?? '',
        unitId: d.unitId ?? '',
        unitLabel: d.unitId ? '' : (d.unit ?? ''),
        unitFreeText: !d.unitId && !!d.unit,
        sellingPrice: d.sellingPrice != null ? String(d.sellingPrice) : '',
        leadSource: d.agencyId ? 'agency' : '',
        saleId: d.saleId ?? '',
        closerId: d.closerId ?? '',
        agencyId: d.agencyId ?? '',
        agencyStaffId: d.agencyStaffId ?? '',
        contractDate: d.contractDate ? d.contractDate.slice(0, 10) : '',
        contractNo: d.contractNo ?? '',
        quotaCategory: d.quotaCategory ?? '',
        specialRequest: d.specialRequest ?? '',
        contractFileUrl: d.contractFileUrl ?? '',
        confirmed: false,
      });
    } catch (e) {
      setLoadErr(errMsg(e));
    }
  }, [dealId]);
  useEffect(() => { void loadCtx(); }, [loadCtx]);

  // Agents are re-fetched with ?agencyId= so ONLY that agency's agents are offered.
  // (The server rejects a cross-agency agent too — the filter here is convenience, not the rule.)
  useEffect(() => {
    if (!form.agencyId) { setAgents([]); return; }
    let alive = true;
    setAgentsLoading(true);
    api.get<SoldDealContext>(`/deals/${dealId}/sold-deal-context`, { params: { agencyId: form.agencyId } })
      .then((r) => { if (alive) setAgents(r.data.agents ?? []); })
      .catch(() => { if (alive) setAgents([]); })
      .finally(() => { if (alive) setAgentsLoading(false); });
    return () => { alive = false; };
  }, [dealId, form.agencyId]);

  // ── Draft: local only, never a sale ────────────────────────────────────────
  const [draftHandled, setDraftHandled] = useState(false);
  const [restoreOffer, setRestoreOffer] = useState<SoldForm | null>(null);
  const [lastSaved, setLastSaved] = useState<Date | null>(null);
  const draft = useDraft<SoldForm>(`sold-deal-${dealId}`, form, ready && draftHandled && !created);

  const decided = useRef(false);
  useEffect(() => {
    if (!ready || decided.current) return;
    decided.current = true;
    if (draft.saved) setRestoreOffer(draft.saved); else setDraftHandled(true);
  }, [ready, draft.saved]);

  // "Last saved HH:MM" — mirrors the hook's own debounce; the first tick after enabling is the
  // seed value the hook deliberately doesn't re-write, so it isn't announced as a save.
  const firstTick = useRef(true);
  useEffect(() => {
    if (!ready || !draftHandled || created) return;
    if (firstTick.current) { firstTick.current = false; return; }
    const t = setTimeout(() => setLastSaved(new Date()), 600);
    return () => clearTimeout(t);
  }, [form, ready, draftHandled, created]);

  const saveDraft = () => {
    draft.save();
    setLastSaved(new Date());
    toast.success('Draft saved on this device — it is not a sale until you create it');
  };

  // Closing never loses typing: the draft is written first, and offered back next time.
  const close = () => {
    if (ready && draftHandled && !created) draft.save();
    onClose();
  };

  // ── Derived ────────────────────────────────────────────────────────────────
  const units = ctx?.units ?? [];
  const selectedUnit = useMemo(() => units.find((u) => u.id === form.unitId) ?? null, [units, form.unitId]);
  const heldUnit = selectedUnit && HELD_UNIT.includes(String(selectedUnit.status ?? '').toLowerCase());
  const useFreeText = form.unitFreeText || units.length === 0;
  const localMissing = useMemo(() => missingFor(form), [form]);
  const nameOf = (id: string) => owners.find((o) => o.id === id)?.name ?? '—';
  const agencyName = ctx?.agencies.find((a) => a.id === form.agencyId)?.name ?? '—';
  const agentName = agents.find((a) => a.id === form.agencyStaffId)?.name ?? '—';
  const unitText = selectedUnit?.room ?? (form.unitLabel || '—');

  // Direct disables AND clears Agency + Agent — not merely hides them.
  const pickLeadSource = (v: 'direct' | 'agency') => {
    setForm((s) => (v === 'direct'
      ? { ...s, leadSource: v, agencyId: '', agencyStaffId: '' }
      : { ...s, leadSource: v }));
  };

  const goToStep = (n: number) => setStep(Math.min(Math.max(n - 1, 0), STEPS.length - 1));

  // ── Create ─────────────────────────────────────────────────────────────────
  const createSoldDeal = async () => {
    if (saving) return;
    setSaving(true); setServerMissing([]); setServerError('');
    try {
      const { data } = await api.post<{ id: string; bookingNo: string | null }>(`/deals/${dealId}/convert-to-sold`, {
        customerName: form.customerName.trim(),
        unitId: useFreeText ? null : (form.unitId || null),
        unitLabel: useFreeText ? form.unitLabel.trim() : null,
        sellingPrice: Number(form.sellingPrice),
        leadSource: form.leadSource || null,
        saleId: form.saleId || null,
        closerId: form.closerId || null,
        agencyId: form.leadSource === 'agency' ? (form.agencyId || null) : null,
        agencyStaffId: form.leadSource === 'agency' ? (form.agencyStaffId || null) : null,
        contractDate: form.contractDate || null,
        contractNo: form.contractNo.trim() || null,
        quotaCategory: form.quotaCategory || null,
        specialRequest: form.specialRequest.trim() || null,
        contractFileUrl: form.contractFileUrl.trim() || null,
        confirmed: true,
      });
      draft.clear();
      setCreated({ id: data.id, bookingNo: data.bookingNo });
      onCreated();
    } catch (e) {
      const body = (e as { response?: { data?: { message?: string; missing?: MissingField[] } } })?.response?.data;
      if (body?.missing?.length) {
        setServerMissing(body.missing);
        setStep(Math.min(...body.missing.map((m) => m.step)) - 1);
      }
      setServerError(errMsg(e));
    } finally {
      setSaving(false);
    }
  };

  // ── Success panel ──────────────────────────────────────────────────────────
  if (created) {
    return (
      <Dialog open onClose={onClose} maxWidth="xs" fullWidth aria-labelledby="sold-created-title">
        <DialogTitle id="sold-created-title" sx={{ fontWeight: 700 }}>Sold Deal Created Successfully</DialogTitle>
        <DialogContent dividers>
          <Stack alignItems="center" spacing={1.5} sx={{ py: 2 }}>
            <TaskAltIcon color="success" sx={{ fontSize: 44 }} />
            <Typography variant="h6" fontWeight={800}>{created.bookingNo ?? created.id}</Typography>
            <Typography fontSize={13} color="text.secondary" textAlign="center">
              The deal number continues the existing booking sequence — no second counter was started.
            </Typography>
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={onClose}>Close</Button>
          {onViewSoldDeal && <Button variant="contained" onClick={onViewSoldDeal}>View Sold Deal</Button>}
        </DialogActions>
      </Dialog>
    );
  }

  return (
    <Dialog open onClose={close} maxWidth="md" fullWidth aria-labelledby="convert-sold-title">
      <DialogTitle id="convert-sold-title" sx={{ pr: 1, py: 1.5 }}>
        <Stack direction="row" alignItems="center" spacing={1}>
          <Typography variant="h6" fontWeight={700} sx={{ flex: 1 }}>Convert to Sold Deal</Typography>
          <Tooltip title="Close"><IconButton aria-label="Close" onClick={close}><CloseIcon /></IconButton></Tooltip>
        </Stack>
      </DialogTitle>

      <DialogContent dividers>
        {loadErr && <LoadError what="this deal" error={loadErr} onRetry={loadCtx} compact />}
        {!ctx && !loadErr && (
          <Stack alignItems="center" sx={{ py: 5 }}><CircularProgress size={28} /></Stack>
        )}

        {ctx && (
          <>
            {restoreOffer && (
              <Alert
                severity="info"
                sx={{ mb: 2 }}
                action={
                  <Stack direction="row" spacing={1}>
                    <Button size="small" color="inherit" onClick={() => { draft.clear(); setRestoreOffer(null); setDraftHandled(true); }}>
                      Discard
                    </Button>
                    <Button
                      size="small" variant="outlined" color="inherit"
                      onClick={() => { setForm(restoreOffer); setRestoreOffer(null); setDraftHandled(true); }}
                    >
                      Restore
                    </Button>
                  </Stack>
                }
              >
                <AlertTitle sx={{ mb: 0 }}>An unfinished draft was found on this device</AlertTitle>
                It was never sent — this deal has not been sold.
              </Alert>
            )}

            <Stepper nonLinear activeStep={step} alternativeLabel sx={{ mb: 3 }}>
              {STEPS.map((label, i) => (
                <Step key={label} completed={false}>
                  <StepButton onClick={() => setStep(i)}>{label}</StepButton>
                </Step>
              ))}
            </Stepper>

            {serverMissing.length > 0 && (
              <Alert severity="error" role="alert" sx={{ mb: 2 }}>
                <AlertTitle>Cannot create Sold Deal</AlertTitle>
                Please complete the following:
                <Box component="ul" sx={{ pl: 2.5, my: 1 }}>
                  {serverMissing.map((m) => (
                    <li key={m.field}>
                      <Stack direction="row" spacing={1} alignItems="center" component="span">
                        <Typography component="span" fontSize={14} fontWeight={700}>{m.label}</Typography>
                        <Link component="button" type="button" fontSize={13} onClick={() => goToStep(m.step)}>
                          Go to step {m.step}
                        </Link>
                      </Stack>
                    </li>
                  ))}
                </Box>
              </Alert>
            )}
            {!serverMissing.length && serverError && (
              <Alert severity="error" role="alert" sx={{ mb: 2 }}>{serverError}</Alert>
            )}

            {/* ── 1 · Customer & Unit ─────────────────────────────────────── */}
            {step === 0 && (
              <Stack spacing={2}>
                <TextField
                  size="small" fullWidth required label="Customer"
                  value={form.customerName} onChange={(e) => set('customerName', e.target.value)}
                  helperText="Carried over from the lead. Editable, and the edit is recorded."
                />
                <TextField
                  size="small" fullWidth label="Project" value={ctx.deal.projectName ?? '—'}
                  InputProps={{ readOnly: true }}
                  helperText="The project comes from the deal — change it on the deal itself."
                />
                {units.length > 0 && (
                  <FormControlLabel
                    control={<Checkbox size="small" checked={form.unitFreeText} onChange={(e) => setForm((s) => ({ ...s, unitFreeText: e.target.checked, unitId: '', unitLabel: '' }))} />}
                    label={<Typography fontSize={13}>The unit is not in the list — type it</Typography>}
                  />
                )}
                {useFreeText ? (
                  <TextField
                    size="small" fullWidth required label="Unit"
                    value={form.unitLabel} onChange={(e) => set('unitLabel', e.target.value)}
                    helperText={units.length === 0 ? 'This project has no unit list yet — type the unit number.' : 'Typed units are stored as text; no unit record is reserved.'}
                  />
                ) : (
                  <TextField
                    size="small" fullWidth required select label="Unit"
                    value={form.unitId} onChange={(e) => set('unitId', e.target.value)}
                  >
                    <MenuItem value=""><em>— Select a unit —</em></MenuItem>
                    {units.map((u) => (
                      <MenuItem key={u.id} value={u.id}>
                        {u.room ?? u.id}{u.roomType ? ` · ${u.roomType}` : ''}{u.status ? ` · ${statusLabel(u.status)}` : ''}
                      </MenuItem>
                    ))}
                  </TextField>
                )}
                {heldUnit && selectedUnit && (
                  <Alert severity="warning">
                    Unit {selectedUnit.room ?? selectedUnit.id} is already in {String(selectedUnit.status).toLowerCase()} status.
                    A unit held by another deal is refused by the server, not hidden here.
                  </Alert>
                )}
                <TextField
                  size="small" fullWidth required type="number" label="Selling Price (THB)"
                  value={form.sellingPrice} onChange={(e) => set('sellingPrice', e.target.value)}
                  inputProps={{ min: 0, step: 1000 }}
                  helperText={selectedUnit?.priceTC != null ? `Price list: ${formatMoney(selectedUnit.priceTC)}` : ' '}
                />
              </Stack>
            )}

            {/* ── 2 · Sales Information ───────────────────────────────────── */}
            {step === 1 && (
              <Stack spacing={2}>
                <Box>
                  <Typography fontSize={13} fontWeight={700} sx={{ mb: 0.75 }}>Lead Source *</Typography>
                  <ToggleButtonGroup
                    exclusive size="small" value={form.leadSource}
                    onChange={(_, v) => { if (v) pickLeadSource(v as 'direct' | 'agency'); }}
                    aria-label="Lead source"
                  >
                    <ToggleButton value="direct" aria-label="Direct">Direct</ToggleButton>
                    <ToggleButton value="agency" aria-label="Agency">Agency</ToggleButton>
                  </ToggleButtonGroup>
                  <Typography fontSize={12} color="text.secondary" sx={{ mt: 0.75 }}>
                    Direct clears Agency and Agent — they are required only for an agency sale.
                  </Typography>
                </Box>
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                  <TextField
                    size="small" fullWidth required select label="Seller"
                    value={form.saleId} onChange={(e) => set('saleId', e.target.value)}
                  >
                    <MenuItem value=""><em>— Select —</em></MenuItem>
                    {owners.map((o) => <MenuItem key={o.id} value={o.id}>{o.name}</MenuItem>)}
                  </TextField>
                  <TextField
                    size="small" fullWidth required select label="Closer"
                    value={form.closerId} onChange={(e) => set('closerId', e.target.value)}
                  >
                    <MenuItem value=""><em>— Select —</em></MenuItem>
                    {owners.map((o) => <MenuItem key={o.id} value={o.id}>{o.name}</MenuItem>)}
                  </TextField>
                </Stack>
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                  <TextField
                    size="small" fullWidth select label="Agency Company"
                    required={form.leadSource === 'agency'}
                    disabled={form.leadSource !== 'agency'}
                    value={form.agencyId}
                    onChange={(e) => setForm((s) => ({ ...s, agencyId: e.target.value, agencyStaffId: '' }))}
                  >
                    <MenuItem value=""><em>— Select —</em></MenuItem>
                    {ctx.agencies.map((a) => <MenuItem key={a.id} value={a.id}>{a.name}</MenuItem>)}
                  </TextField>
                  <TextField
                    size="small" fullWidth select label="Agent"
                    required={form.leadSource === 'agency'}
                    disabled={form.leadSource !== 'agency' || !form.agencyId || agentsLoading}
                    value={form.agencyStaffId}
                    onChange={(e) => set('agencyStaffId', e.target.value)}
                    helperText={
                      form.leadSource !== 'agency' ? 'Not used for a direct sale'
                        : !form.agencyId ? 'Pick the agency first'
                          : agentsLoading ? 'Loading this agency’s agents…'
                            : agents.length ? `${agents.length} agent(s) at this agency` : 'This agency has no agents on file'
                    }
                  >
                    <MenuItem value=""><em>— Select —</em></MenuItem>
                    {agents.map((a) => <MenuItem key={a.id} value={a.id}>{a.name}</MenuItem>)}
                  </TextField>
                </Stack>
              </Stack>
            )}

            {/* ── 3 · Contract ────────────────────────────────────────────── */}
            {step === 2 && (
              <Stack spacing={2}>
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                  <TextField
                    size="small" fullWidth required type="date" label="Contract Date"
                    InputLabelProps={{ shrink: true }}
                    value={form.contractDate} onChange={(e) => set('contractDate', e.target.value)}
                  />
                  <TextField
                    size="small" fullWidth label="Contract No."
                    value={form.contractNo} onChange={(e) => set('contractNo', e.target.value)}
                  />
                </Stack>
                <TextField
                  size="small" fullWidth required select label="Quota"
                  value={form.quotaCategory} onChange={(e) => set('quotaCategory', e.target.value)}
                  helperText="The values production already stores — no new list."
                >
                  <MenuItem value=""><em>— Select —</em></MenuItem>
                  {ctx.quotaCategories.map((qc) => <MenuItem key={qc} value={qc}>{qc}</MenuItem>)}
                </TextField>
                <TextField
                  size="small" fullWidth multiline minRows={2} label="Special Request"
                  value={form.specialRequest} onChange={(e) => set('specialRequest', e.target.value)}
                />
                <TextField
                  size="small" fullWidth label="Contract file link (optional)"
                  value={form.contractFileUrl} onChange={(e) => set('contractFileUrl', e.target.value)}
                  helperText="There is no contract upload on the deal yet — paste the link to the stored contract."
                />
              </Stack>
            )}

            {/* ── 4 · Payment Plan (Phase 2 owns this) ────────────────────── */}
            {step === 3 && (
              <Stack spacing={2}>
                <Alert severity="info">
                  <AlertTitle>Payment plans arrive in Phase 2</AlertTitle>
                  There is no plan to choose yet, and nothing is required here — carry on to Review.
                  When plans land, selecting one will copy a snapshot onto the deal so a later edit to
                  the master plan cannot change an existing customer&rsquo;s contract.
                </Alert>
                <TextField
                  size="small" fullWidth label="Project" value={ctx.deal.projectName ?? '—'}
                  InputProps={{ readOnly: true }}
                />
              </Stack>
            )}

            {/* ── 5 · Review ──────────────────────────────────────────────── */}
            {step === 4 && (
              <Stack spacing={1.5}>
                <ReviewRow label="Customer" value={form.customerName || '—'} />
                <ReviewRow label="Project / Unit" value={`${ctx.deal.projectName ?? '—'} / ${unitText}`} />
                <ReviewRow label="Sale Price" value={form.sellingPrice ? formatMoney(Number(form.sellingPrice)) : '—'} />
                <ReviewRow label="Quota" value={form.quotaCategory || '—'} />
                <Divider />
                <ReviewRow label="Lead Source" value={form.leadSource ? statusLabel(form.leadSource) : '—'} />
                <ReviewRow label="Seller" value={form.saleId ? nameOf(form.saleId) : '—'} />
                <ReviewRow label="Closer" value={form.closerId ? nameOf(form.closerId) : '—'} />
                <ReviewRow label="Agency" value={form.leadSource === 'agency' ? agencyName : 'Direct sale — no agency'} />
                <ReviewRow label="Agent" value={form.leadSource === 'agency' ? agentName : '—'} />
                <Divider />
                <ReviewRow label="Contract Date" value={form.contractDate ? formatDate(form.contractDate) : '—'} />
                <ReviewRow label="Contract No." value={form.contractNo || '—'} />
                <ReviewRow label="Special Request" value={form.specialRequest || '—'} />
                <ReviewRow label="Payment Plan" value="Not set — arrives in Phase 2" />

                {localMissing.filter((m) => m.field !== 'confirmed').length > 0 && (
                  <Alert severity="warning" sx={{ mt: 1 }}>
                    <AlertTitle>Still to complete</AlertTitle>
                    <Box component="ul" sx={{ pl: 2.5, my: 0.5 }}>
                      {localMissing.filter((m) => m.field !== 'confirmed').map((m) => (
                        <li key={m.field}>
                          <Stack direction="row" spacing={1} alignItems="center" component="span">
                            <Typography component="span" fontSize={14} fontWeight={700}>{m.label}</Typography>
                            <Link component="button" type="button" fontSize={13} onClick={() => goToStep(m.step)}>
                              Go to step {m.step}
                            </Link>
                          </Stack>
                        </li>
                      ))}
                    </Box>
                  </Alert>
                )}

                <FormControlLabel
                  sx={{ mt: 1 }}
                  control={<Checkbox checked={form.confirmed} onChange={(e) => set('confirmed', e.target.checked)} />}
                  label={<Typography fontSize={14} fontWeight={700}>I confirm the above information.</Typography>}
                />
              </Stack>
            )}
          </>
        )}
      </DialogContent>

      <DialogActions sx={{ px: 2, py: 1.5, gap: 1, flexWrap: 'wrap' }}>
        {ctx && (
          <Stack direction="row" alignItems="center" spacing={1} sx={{ mr: 'auto' }}>
            <Button size="small" startIcon={<SaveIcon fontSize="small" />} onClick={saveDraft}>Save as Draft</Button>
            {lastSaved
              ? <Chip size="small" variant="outlined" label={`Last saved ${hhmm(lastSaved)}`} sx={{ height: 22, fontSize: 11 }} />
              : <Typography fontSize={11} color="text.disabled">Not saved yet</Typography>}
          </Stack>
        )}
        <Button onClick={close}>Cancel</Button>
        <Button disabled={step === 0} onClick={() => setStep((s) => Math.max(0, s - 1))}>Back</Button>
        {step < STEPS.length - 1 ? (
          <Button variant="contained" disabled={!ctx} onClick={() => setStep((s) => Math.min(STEPS.length - 1, s + 1))}>Next</Button>
        ) : (
          <Button
            variant="contained" color="success"
            disabled={!ctx || saving || !form.confirmed}
            startIcon={saving ? <CircularProgress size={14} color="inherit" /> : undefined}
            onClick={createSoldDeal}
          >
            {saving ? 'Creating…' : 'Create Sold Deal'}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}

function ReviewRow({ label, value }: { label: string; value: string }) {
  return (
    <Stack direction="row" spacing={2} alignItems="baseline">
      <Typography fontSize={13} color="text.secondary" sx={{ width: 150, flex: 'none' }}>{label}</Typography>
      <Typography fontSize={14} fontWeight={600} sx={{ wordBreak: 'break-word' }}>{value}</Typography>
    </Stack>
  );
}
