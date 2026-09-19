import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, Chip, CircularProgress, Collapse, Dialog, DialogActions, DialogContent,
  DialogTitle, Grid, IconButton, Link, MenuItem, Paper, Stack, Table, TableBody,
  TableCell, TableHead, TableRow, TextField, Tooltip, Typography,
} from '@mui/material';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import BlockRoundedIcon from '@mui/icons-material/BlockRounded';
import ExpandMoreRoundedIcon from '@mui/icons-material/ExpandMoreRounded';
import ExpandLessRoundedIcon from '@mui/icons-material/ExpandLessRounded';
import PaymentsRoundedIcon from '@mui/icons-material/PaymentsRounded';
import ReceiptLongRoundedIcon from '@mui/icons-material/ReceiptLongRounded';
import UndoRoundedIcon from '@mui/icons-material/UndoRounded';
import { paymentsApi, type DealPayments, type PlanMaster, type ScheduleRow } from '../api/payments';
import { errMsg } from '../api/client';
import { formatDate, formatMoney } from '../utils/format';
import { statusColor, statusLabel } from '../utils/status';
import { toast } from './toast';
import LoadError from './LoadError';
import ReasonDialog from './ReasonDialog';
import RecordPaymentDialog from './RecordPaymentDialog';

// Phase 2 — the Payment panel from the design sheet: the four tiles, the schedule, and the ways
// money moves. Two things it deliberately never does:
//   · it never shows a status the server did not compute (a row's status is derived from its
//     transactions and its due date, never stored);
//   · it never deletes anything. A payment is undone with a reversal that carries its reason.

export interface DealPaymentsPanelProps {
  dealId: string;
  /** Finance actions (record, reverse, schedule) — managers and administrators. */
  canEdit?: boolean;
  /** Shown above the tiles when the panel is used outside a deal page. */
  showHeader?: boolean;
}

const KINDS = [
  { value: 'booking', label: 'Booking' },
  { value: 'contract', label: 'Contract' },
  { value: 'deposit', label: 'Deposit' },
  { value: 'down_payment', label: 'Down Payment' },
  { value: 'installment', label: 'Installment' },
  { value: 'transfer', label: 'Transfer' },
  { value: 'other', label: 'Other' },
];

function Tile({ value, label, tone }: { value: string; label: string; tone?: 'warning' | 'error' | 'success' }) {
  return (
    <Paper variant="outlined" sx={{ p: 1.5, height: '100%' }}>
      <Typography variant="h6" fontWeight={800} color={tone ? `${tone}.main` : 'text.primary'} sx={{ lineHeight: 1.2 }}>
        {value}
      </Typography>
      <Typography variant="caption" color="text.secondary">{label}</Typography>
    </Paper>
  );
}

export default function DealPaymentsPanel({ dealId, canEdit = false, showHeader = false }: DealPaymentsPanelProps) {
  const [data, setData] = useState<DealPayments | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [open, setOpen] = useState<string | null>(null); // expanded row

  const [payRow, setPayRow] = useState<ScheduleRow | null>(null);
  const [cancelRow, setCancelRow] = useState<ScheduleRow | null>(null);
  const [reverseTx, setReverseTx] = useState<{ id: string; amount: number } | null>(null);
  const [planOpen, setPlanOpen] = useState(false);
  const [itemOpen, setItemOpen] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await paymentsApi.deal(dealId));
      setError('');
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setLoading(false);
    }
  }, [dealId]);

  useEffect(() => { void load(); }, [load]);

  const nextUnsettled = useMemo(
    () => data?.schedule.find((r) => !r.cancelledAt && r.outstanding > 0) ?? null,
    [data],
  );

  const act = async (fn: () => Promise<DealPayments | unknown>, done: string) => {
    setSaving(true);
    try {
      const out = await fn();
      if (out && typeof out === 'object' && 'schedule' in (out as DealPayments)) setData(out as DealPayments);
      else await load();
      toast.success(done);
      return true;
    } catch (e: any) {
      toast.error(e?.response?.data?.message ?? 'That could not be saved.');
      return false;
    } finally {
      setSaving(false);
    }
  };

  const openReceipt = async (path: string) => {
    try {
      const url = await paymentsApi.receipt(dealId, path);
      window.open(url, '_blank', 'noopener');
    } catch {
      toast.error('That receipt could not be opened.');
    }
  };

  if (loading && !data) {
    return <Stack alignItems="center" sx={{ py: 4 }}><CircularProgress size={28} /></Stack>;
  }
  if (error && !data) return <LoadError what="the payment schedule" error={error} onRetry={load} />;
  if (!data) return null;

  const { summary, schedule, plan, deal } = data;

  return (
    <Box>
      {showHeader && (
        <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1.5 }}>
          <Typography variant="subtitle1" fontWeight={700}>{deal.customerName ?? deal.dealName ?? deal.bookingNo}</Typography>
          <Chip size="small" label={deal.bookingNo} variant="outlined" />
          {plan && <Chip size="small" label={plan.name} color="info" variant="outlined" />}
        </Stack>
      )}

      <Grid container spacing={1.5} sx={{ mb: 2 }}>
        <Grid item xs={6} md={3}><Tile value={formatMoney(summary.total)} label="Total Contract Value" /></Grid>
        <Grid item xs={6} md={3}>
          <Tile value={formatMoney(summary.paid)} label={`Paid · ${summary.paidPct}% of contract value`} tone="success" />
        </Grid>
        <Grid item xs={6} md={3}><Tile value={formatMoney(summary.outstanding)} label="Outstanding" /></Grid>
        <Grid item xs={6} md={3}>
          <Tile value={formatMoney(summary.overdue)} label="Overdue" tone={summary.overdue > 0 ? 'error' : undefined} />
        </Grid>
      </Grid>

      <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1} sx={{ mb: 1 }}>
        <Stack direction="row" alignItems="center" spacing={1}>
          <Typography variant="subtitle2" fontWeight={700}>Payment Schedule</Typography>
          {summary.status !== 'none' && (
            <Chip size="small" label={statusLabel(summary.status)} color={statusColor(summary.status)} />
          )}
        </Stack>
        {canEdit && (
          <Stack direction="row" spacing={1}>
            {!plan && <Button size="small" onClick={() => setPlanOpen(true)}>Use a payment plan</Button>}
            <Button size="small" startIcon={<AddRoundedIcon />} onClick={() => setItemOpen(true)}>Add item</Button>
            <Button
              size="small" variant="contained" startIcon={<PaymentsRoundedIcon />}
              disabled={!nextUnsettled} onClick={() => setPayRow(nextUnsettled)}
            >
              Record Payment
            </Button>
          </Stack>
        )}
      </Stack>

      {!schedule.length ? (
        <Alert severity="info">
          This deal has no payment schedule yet.
          {canEdit ? ' Choose a payment plan for its project, or add the items one at a time.' : ''}
        </Alert>
      ) : (
        <Paper variant="outlined">
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell width={40} />
                <TableCell>Payment</TableCell>
                <TableCell>Due Date</TableCell>
                <TableCell align="right">Amount</TableCell>
                <TableCell align="right">Paid</TableCell>
                <TableCell>Status</TableCell>
                {canEdit && <TableCell align="right">Actions</TableCell>}
              </TableRow>
            </TableHead>
            <TableBody>
              {schedule.map((row) => (
                <Fragment key={row.id}>
                  <TableRow hover sx={{ opacity: row.cancelledAt ? 0.6 : 1 }}>
                    <TableCell>
                      {!!row.transactions.length && (
                        <IconButton size="small" onClick={() => setOpen(open === row.id ? null : row.id)} aria-label="Show payments">
                          {open === row.id ? <ExpandLessRoundedIcon fontSize="small" /> : <ExpandMoreRoundedIcon fontSize="small" />}
                        </IconButton>
                      )}
                    </TableCell>
                    <TableCell>
                      <Typography variant="body2" fontWeight={600}>{row.label}</Typography>
                      {row.cancelReason && <Typography variant="caption" color="text.secondary">{row.cancelReason}</Typography>}
                    </TableCell>
                    <TableCell>{row.dueDate ? formatDate(row.dueDate) : '—'}</TableCell>
                    <TableCell align="right">{formatMoney(row.amount)}</TableCell>
                    <TableCell align="right">{row.paid ? formatMoney(row.paid) : '—'}</TableCell>
                    <TableCell>
                      <Chip size="small" label={statusLabel(row.status)} color={statusColor(row.status)} />
                    </TableCell>
                    {canEdit && (
                      <TableCell align="right">
                        <Stack direction="row" spacing={0.5} justifyContent="flex-end">
                          <Tooltip title="Record a payment">
                            <span>
                              <IconButton
                                size="small" disabled={!!row.cancelledAt || row.outstanding <= 0}
                                onClick={() => setPayRow(row)}
                              >
                                <PaymentsRoundedIcon fontSize="small" />
                              </IconButton>
                            </span>
                          </Tooltip>
                          <Tooltip title="Cancel this item">
                            <span>
                              <IconButton size="small" disabled={!!row.cancelledAt} onClick={() => setCancelRow(row)}>
                                <BlockRoundedIcon fontSize="small" />
                              </IconButton>
                            </span>
                          </Tooltip>
                        </Stack>
                      </TableCell>
                    )}
                  </TableRow>
                  <TableRow>
                    <TableCell colSpan={canEdit ? 7 : 6} sx={{ py: 0, border: 0 }}>
                      <Collapse in={open === row.id} unmountOnExit>
                        <Box sx={{ py: 1.5, pl: 5 }}>
                          {row.transactions.map((t) => (
                            <Stack
                              key={t.id} direction="row" spacing={1.5} alignItems="center"
                              sx={{ py: 0.5, borderBottom: '1px dashed', borderColor: 'divider' }}
                            >
                              <Chip
                                size="small" label={t.kind === 'reversal' ? 'Reversed' : 'Payment'}
                                color={t.kind === 'reversal' ? 'error' : 'success'} variant="outlined"
                              />
                              <Typography variant="body2" fontWeight={600} sx={{ minWidth: 110 }}>
                                {t.kind === 'reversal' ? '−' : ''}{formatMoney(t.amount)}
                              </Typography>
                              <Typography variant="body2" color="text.secondary" sx={{ minWidth: 110 }}>
                                {formatDate(t.paidAt)}
                              </Typography>
                              <Typography variant="body2" color="text.secondary" sx={{ flex: 1 }} noWrap>
                                {[t.method, t.referenceNo, t.reason ?? t.remark, t.createdByName].filter(Boolean).join(' · ')}
                              </Typography>
                              {t.receiptPath && (
                                <Link component="button" variant="body2" onClick={() => openReceipt(t.receiptPath!)}>
                                  <Stack direction="row" alignItems="center" spacing={0.5}>
                                    <ReceiptLongRoundedIcon fontSize="small" /> <span>Receipt</span>
                                  </Stack>
                                </Link>
                              )}
                              {canEdit && t.kind !== 'reversal' && (
                                <Tooltip title="Reverse this payment">
                                  <IconButton size="small" onClick={() => setReverseTx({ id: t.id, amount: t.amount })}>
                                    <UndoRoundedIcon fontSize="small" />
                                  </IconButton>
                                </Tooltip>
                              )}
                            </Stack>
                          ))}
                        </Box>
                      </Collapse>
                    </TableCell>
                  </TableRow>
                </Fragment>
              ))}
            </TableBody>
          </Table>
        </Paper>
      )}

      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
        Every status is worked out from what was actually paid against what is due and when — it is never typed in.
      </Typography>

      <RecordPaymentDialog
        open={!!payRow} row={payRow} saving={saving}
        onCancel={() => setPayRow(null)}
        onSave={async ({ receipt, ...body }) => {
          const ok = await act(() => paymentsApi.record(dealId, body, receipt), 'Payment recorded');
          if (ok) setPayRow(null);
        }}
      />

      <ReasonDialog
        open={!!cancelRow}
        title={`Cancel ${cancelRow?.label ?? 'this item'}`}
        label="Reason"
        description="The item stays on the schedule as Cancelled — nothing is deleted. It cannot be cancelled while money sits against it."
        required destructive confirmLabel="Cancel item"
        onCancel={() => setCancelRow(null)}
        onConfirm={async (reason) => {
          const row = cancelRow;
          setCancelRow(null);
          if (row) await act(() => paymentsApi.cancelRow(row.id, reason), 'Payment item cancelled');
        }}
      />

      <ReasonDialog
        open={!!reverseTx}
        title="Reverse this payment"
        label="Reason"
        description={`${reverseTx ? formatMoney(reverseTx.amount) : ''} THB goes back out. The original payment stays on the record and a reversal is added beside it.`}
        required destructive confirmLabel="Reverse payment"
        onCancel={() => setReverseTx(null)}
        onConfirm={async (reason) => {
          const tx = reverseTx;
          setReverseTx(null);
          if (tx) await act(() => paymentsApi.reverse(tx.id, { reason }), 'Payment reversed');
        }}
      />

      <AttachPlanDialog
        open={planOpen} dealId={dealId} saving={saving}
        onCancel={() => setPlanOpen(false)}
        onSave={async (body) => {
          const ok = await act(() => paymentsApi.attachPlan(dealId, body), 'Payment schedule created');
          if (ok) setPlanOpen(false);
        }}
      />

      <AddItemDialog
        open={itemOpen} saving={saving}
        onCancel={() => setItemOpen(false)}
        onSave={async (body) => {
          const ok = await act(() => paymentsApi.addRow(dealId, body), 'Payment item added');
          if (ok) setItemOpen(false);
        }}
      />
    </Box>
  );
}

/**
 * Choosing a plan copies it onto the deal as a snapshot — once. The dialog says so, because after
 * this the master can change all it likes and this customer's schedule will not move.
 */
function AttachPlanDialog({ open, dealId, saving, onCancel, onSave }: {
  open: boolean;
  dealId: string;
  saving?: boolean;
  onCancel: () => void;
  onSave: (body: { planId: string; anchorDate?: string | null; contractValue?: number }) => void;
}) {
  const [plans, setPlans] = useState<(PlanMaster & { sameProject: boolean })[]>([]);
  const [planId, setPlanId] = useState('');
  const [anchorDate, setAnchorDate] = useState('');
  const [contractValue, setContractValue] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setBusy(true);
    paymentsApi.planOptions(dealId)
      .then((o) => {
        setPlans(o.plans);
        setPlanId(o.plans[0]?.id ?? '');
        setAnchorDate(o.suggestedAnchorDate ? String(o.suggestedAnchorDate).slice(0, 10) : '');
        setContractValue(o.contractValue ? String(o.contractValue) : '');
      })
      .catch(() => toast.error('The payment plans could not be loaded.'))
      .finally(() => setBusy(false));
  }, [open, dealId]);

  return (
    <Dialog open={open} onClose={onCancel} maxWidth="sm" fullWidth>
      <DialogTitle sx={{ fontWeight: 700 }}>Set up the payment schedule</DialogTitle>
      <DialogContent dividers>
        {busy ? (
          <Stack alignItems="center" sx={{ py: 3 }}><CircularProgress size={24} /></Stack>
        ) : !plans.length ? (
          <Alert severity="info">No payment plans have been set up yet. Master plans live under Properties → Payment Plans.</Alert>
        ) : (
          <Stack spacing={2}>
            <TextField
              select fullWidth size="small" label="Payment plan" value={planId}
              onChange={(e) => setPlanId(e.target.value)}
            >
              {plans.map((p) => (
                <MenuItem key={p.id} value={p.id}>
                  {p.name}{p.projectName ? ` — ${p.projectName}` : ''}{p.sameProject ? '' : ' (another project)'}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              fullWidth size="small" type="date" label="Schedule from (contract date)"
              value={anchorDate} onChange={(e) => setAnchorDate(e.target.value)} InputLabelProps={{ shrink: true }}
              helperText="Every due date is worked out from this day. Leave it empty and the items are created without due dates."
            />
            <TextField
              fullWidth size="small" type="number" label="Contract value (THB)"
              value={contractValue} onChange={(e) => setContractValue(e.target.value)}
              helperText="Used for percentage lines and for whatever is left over at transfer."
            />
            <Alert severity="info">
              The plan is copied onto this deal as it stands today. Editing the master afterwards will not change this schedule.
            </Alert>
          </Stack>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 2 }}>
        <Button onClick={onCancel} disabled={saving}>Cancel</Button>
        <Button
          variant="contained" disabled={!planId || saving}
          onClick={() => onSave({
            planId,
            anchorDate: anchorDate || null,
            contractValue: contractValue ? Number(contractValue) : undefined,
          })}
        >
          {saving ? 'Creating…' : 'Create schedule'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/** One extra milestone — a deposit on a deal with no master plan, or something agreed later. */
function AddItemDialog({ open, saving, onCancel, onSave }: {
  open: boolean;
  saving?: boolean;
  onCancel: () => void;
  onSave: (body: { label: string; amount: number; kind: string; dueDate?: string | null; note?: string }) => void;
}) {
  const [label, setLabel] = useState('');
  const [kind, setKind] = useState('other');
  const [amount, setAmount] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [note, setNote] = useState('');

  useEffect(() => {
    if (!open) return;
    setLabel(''); setKind('other'); setAmount(''); setDueDate(''); setNote('');
  }, [open]);

  return (
    <Dialog open={open} onClose={onCancel} maxWidth="xs" fullWidth>
      <DialogTitle sx={{ fontWeight: 700 }}>Add a payment item</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2} sx={{ mt: 0.5 }}>
          <TextField autoFocus required fullWidth size="small" label="Name" value={label} onChange={(e) => setLabel(e.target.value)} />
          <TextField select fullWidth size="small" label="Type" value={kind} onChange={(e) => setKind(e.target.value)}>
            {KINDS.map((k) => <MenuItem key={k.value} value={k.value}>{k.label}</MenuItem>)}
          </TextField>
          <TextField
            required fullWidth size="small" type="number" label="Amount (THB)"
            value={amount} onChange={(e) => setAmount(e.target.value)} inputProps={{ min: 0, step: '0.01' }}
          />
          <TextField
            fullWidth size="small" type="date" label="Due date" value={dueDate}
            onChange={(e) => setDueDate(e.target.value)} InputLabelProps={{ shrink: true }}
          />
          <TextField fullWidth size="small" label="Note" value={note} onChange={(e) => setNote(e.target.value)} />
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 2 }}>
        <Button onClick={onCancel} disabled={saving}>Cancel</Button>
        <Button
          variant="contained" disabled={!label.trim() || !(Number(amount) > 0) || saving}
          onClick={() => onSave({ label: label.trim(), kind, amount: Number(amount), dueDate: dueDate || null, note: note.trim() || undefined })}
        >
          Add item
        </Button>
      </DialogActions>
    </Dialog>
  );
}
