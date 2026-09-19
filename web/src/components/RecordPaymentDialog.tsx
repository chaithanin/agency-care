import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Grid, MenuItem,
  Stack, TextField, Typography,
} from '@mui/material';
import UploadFileRoundedIcon from '@mui/icons-material/UploadFileRounded';
import { formatMoney } from '../utils/format';
import type { ScheduleRow } from '../api/payments';

// Phase 2 — the Record Payment dialog from the Payment sheet.
// It shows what is required, what has been paid and what is left, then takes one payment against
// one schedule row. Every rule it hints at is ALSO enforced on the server (payment.rules.ts):
// greater than zero, not more than the amount due, and not dated in the future.

const METHODS = ['Bank Transfer', 'Cash', 'Cheque', 'Credit Card', 'Other'];

export interface RecordPaymentDialogProps {
  open: boolean;
  row: ScheduleRow | null;
  saving?: boolean;
  onCancel: () => void;
  onSave: (data: {
    scheduleId: string;
    amount: number;
    paidAt: string;
    method?: string;
    referenceNo?: string;
    remark?: string;
    receipt?: File | null;
  }) => void;
}

/** Today in Bangkok as yyyy-mm-dd — the same day the server will compare against. */
function todayInBangkok(): string {
  return new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
}

export default function RecordPaymentDialog({ open, row, saving, onCancel, onSave }: RecordPaymentDialogProps) {
  const [amount, setAmount] = useState('');
  const [paidAt, setPaidAt] = useState(todayInBangkok());
  const [method, setMethod] = useState('Bank Transfer');
  const [referenceNo, setReferenceNo] = useState('');
  const [remark, setRemark] = useState('');
  const [receipt, setReceipt] = useState<File | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const outstanding = row ? Math.max(row.amount - row.paid, 0) : 0;

  useEffect(() => {
    if (!open || !row) return;
    setAmount(String(Math.max(row.amount - row.paid, 0) || ''));
    setPaidAt(todayInBangkok());
    setMethod('Bank Transfer');
    setReferenceNo('');
    setRemark('');
    setReceipt(null);
  }, [open, row]);

  // The same three refusals the server gives, shown before the trip rather than after it.
  const problem = useMemo(() => {
    const value = Number(amount);
    if (!amount.trim()) return null;
    if (!Number.isFinite(value) || value <= 0) return 'The payment must be greater than zero.';
    if (value > outstanding) return `This is more than the amount due. ${formatMoney(outstanding)} THB is outstanding on this item.`;
    if (paidAt > todayInBangkok()) return 'The payment date cannot be in the future.';
    return null;
  }, [amount, outstanding, paidAt]);

  const canSave = !!row && !!amount.trim() && !problem && !saving;

  return (
    <Dialog open={open} onClose={onCancel} maxWidth="sm" fullWidth aria-labelledby="record-payment-title">
      <DialogTitle id="record-payment-title" sx={{ fontWeight: 700 }}>Record Payment</DialogTitle>
      <DialogContent dividers>
        {row && (
          <Box sx={{ bgcolor: 'action.hover', borderRadius: 1, p: 1.5, mb: 2 }}>
            <Stack direction="row" justifyContent="space-between" sx={{ mb: 0.5 }}>
              <Typography variant="body2" color="text.secondary">Payment Item</Typography>
              <Typography variant="body2" fontWeight={700}>{row.label}</Typography>
            </Stack>
            <Stack direction="row" justifyContent="space-between" sx={{ mb: 0.5 }}>
              <Typography variant="body2" color="text.secondary">Required</Typography>
              <Typography variant="body2">{formatMoney(row.amount)} THB</Typography>
            </Stack>
            <Stack direction="row" justifyContent="space-between" sx={{ mb: 0.5 }}>
              <Typography variant="body2" color="text.secondary">Paid to Date</Typography>
              <Typography variant="body2">{formatMoney(row.paid)} THB</Typography>
            </Stack>
            <Stack direction="row" justifyContent="space-between">
              <Typography variant="body2" color="text.secondary">Outstanding</Typography>
              <Typography variant="body2" fontWeight={700} color={outstanding > 0 ? 'warning.main' : 'success.main'}>
                {formatMoney(outstanding)} THB
              </Typography>
            </Stack>
          </Box>
        )}

        <Grid container spacing={2}>
          <Grid item xs={12} sm={6}>
            <TextField
              autoFocus required fullWidth size="small" type="number" label="New Payment (THB)"
              value={amount} onChange={(e) => setAmount(e.target.value)}
              inputProps={{ min: 0, step: '0.01' }}
            />
          </Grid>
          <Grid item xs={12} sm={6}>
            <TextField
              required fullWidth size="small" type="date" label="Payment Date"
              value={paidAt} onChange={(e) => setPaidAt(e.target.value)}
              InputLabelProps={{ shrink: true }} inputProps={{ max: todayInBangkok() }}
            />
          </Grid>
          <Grid item xs={12} sm={6}>
            <TextField
              select fullWidth size="small" label="Payment Method"
              value={method} onChange={(e) => setMethod(e.target.value)}
            >
              {METHODS.map((m) => <MenuItem key={m} value={m}>{m}</MenuItem>)}
            </TextField>
          </Grid>
          <Grid item xs={12} sm={6}>
            <TextField
              fullWidth size="small" label="Reference No." placeholder="Transfer reference"
              value={referenceNo} onChange={(e) => setReferenceNo(e.target.value)}
            />
          </Grid>
          <Grid item xs={12}>
            <Stack direction="row" spacing={1} alignItems="center">
              <Button
                variant="outlined" size="small" startIcon={<UploadFileRoundedIcon />}
                onClick={() => fileInput.current?.click()}
              >
                {receipt ? 'Change receipt' : 'Upload receipt'}
              </Button>
              <Typography variant="body2" color="text.secondary" noWrap>
                {receipt ? receipt.name : 'Optional — stored privately, never on a public link'}
              </Typography>
              <input
                ref={fileInput} type="file" hidden accept="image/*,application/pdf"
                onChange={(e) => setReceipt(e.target.files?.[0] ?? null)}
              />
            </Stack>
          </Grid>
          <Grid item xs={12}>
            <TextField
              fullWidth size="small" label="Remark" multiline minRows={2}
              value={remark} onChange={(e) => setRemark(e.target.value)}
            />
          </Grid>
        </Grid>

        {problem && <Alert severity="warning" sx={{ mt: 2 }}>{problem}</Alert>}
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 2 }}>
        <Button onClick={onCancel} disabled={saving}>Cancel</Button>
        <Button
          variant="contained" disabled={!canSave}
          onClick={() => row && onSave({
            scheduleId: row.id,
            amount: Number(amount),
            paidAt,
            method,
            referenceNo: referenceNo.trim() || undefined,
            remark: remark.trim() || undefined,
            receipt,
          })}
        >
          {saving ? 'Saving…' : 'Save Payment'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
