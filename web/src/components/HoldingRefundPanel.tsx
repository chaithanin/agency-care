import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Stack,
  TextField, Typography,
} from '@mui/material';
import { errMsg } from '../api/client';
import { HoldingRefund, RESOLUTIONS, holdings } from '../api/holdings';
import { formatDate, formatDateTime, formatMoney } from '../utils/format';

/**
 * The refund workflow on one holding (spec section 7), as five steps in the order they happen.
 *
 * The thing this panel has to get right is the same one the server does: a refund that is due by
 * the holding's own terms is NOT held up by the customer meeting. So on a refundable request the
 * panel says so out loud and offers Approve straight away; on a non-refundable one it says the
 * conversation comes first. The server decides either way — this only makes sure the screen is not
 * telling the opposite story.
 *
 * `refundableAtRequest` is what the panel reads, not the holding's current flag: the terms are
 * snapshotted when the customer asks, and editing the holding later must not change what they were
 * promised.
 */

const STATUS_COLOUR: Record<string, 'warning' | 'info' | 'success' | 'error' | 'default'> = {
  requested: 'warning', under_review: 'info', approved: 'success', rejected: 'error', refunded: 'success',
};

export default function HoldingRefundPanel({ holdingId, isManager, onChanged }: {
  holdingId: string;
  isManager: boolean;
  onChanged?: () => void;
}) {
  const [rows, setRows] = useState<HoldingRefund[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<'request' | 'review' | 'meeting' | 'resolve' | 'complete' | null>(null);
  const [active, setActive] = useState<HoldingRefund | null>(null);
  const [form, setForm] = useState<Record<string, string>>({});

  const load = useCallback(() => {
    setLoading(true); setError('');
    holdings.refunds(holdingId)
      .then(setRows)
      .catch((e) => { setRows([]); setError(errMsg(e)); })
      .finally(() => setLoading(false));
  }, [holdingId]);
  useEffect(load, [load]);

  const openDialog = (kind: typeof dialog, refund?: HoldingRefund) => {
    setActive(refund ?? null); setForm({}); setDialog(kind); setError('');
  };

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true); setError('');
    try { await fn(); setDialog(null); load(); onChanged?.(); }
    catch (e) { setError(errMsg(e)); }
    finally { setBusy(false); }
  };

  const open = rows.find((r) => ['requested', 'under_review', 'approved'].includes(r.status));

  return (
    <Box>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1 }}>
        <Typography variant="subtitle2" fontWeight={800}>Refunds</Typography>
        <Box flexGrow={1} />
        {!open && (
          <Button size="small" onClick={() => openDialog('request')}>Record a refund request</Button>
        )}
      </Stack>

      {error && <Alert severity="error" sx={{ mb: 1 }} onClose={() => setError('')}>{error}</Alert>}

      {loading ? (
        <Typography variant="body2" color="text.secondary">Loading…</Typography>
      ) : !rows.length ? (
        <Typography variant="body2" color="text.secondary">No refund has been asked for.</Typography>
      ) : rows.map((r) => (
        <Box key={r.id} sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 2, p: 1.5, mb: 1 }}>
          <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
            <Chip size="small" color={STATUS_COLOUR[r.status] ?? 'default'} label={r.status.replace(/_/g, ' ')} />
            <Chip size="small" variant="outlined"
              label={r.refundableAtRequest ? 'refundable by its terms' : 'non-refundable by its terms'} />
            <Typography variant="caption" color="text.secondary">
              asked {formatDateTime(r.requestedAt)}
            </Typography>
            <Box flexGrow={1} />
            <Typography variant="body2" fontWeight={700}>
              {formatMoney(r.approvedAmount ?? r.requestedAmount ?? 0)}
            </Typography>
          </Stack>

          <Typography variant="body2" sx={{ mt: 1 }}>{r.customerReason}</Typography>

          {/* The sentence the whole workflow turns on, said on screen as well as in the code. */}
          {r.refundableAtRequest && ['requested', 'under_review'].includes(r.status) && (
            <Alert severity="info" sx={{ mt: 1 }}>
              This holding is refundable by its own terms, so the refund is not held up by the
              customer meeting. The meeting can still be recorded.
            </Alert>
          )}
          {!r.refundableAtRequest && ['requested', 'under_review'].includes(r.status) && !r.metAt && !r.exceptionReason && (
            <Alert severity="warning" sx={{ mt: 1 }}>
              This holding is non-refundable, so meet or contact the customer before deciding either
              way — or record an authorised exception.
            </Alert>
          )}

          {r.reviewComment && (
            <Typography variant="caption" display="block" sx={{ mt: 1 }}>
              Review: {r.reviewComment}
            </Typography>
          )}
          {r.metAt && (
            <Typography variant="caption" display="block">
              Met {formatDate(r.metAt)}
              {r.alternativesOffered ? ` · offered: ${r.alternativesOffered}` : ''}
              {r.customerFeedback ? ` · they said: ${r.customerFeedback}` : ''}
            </Typography>
          )}
          {r.exceptionReason && (
            <Typography variant="caption" display="block">
              Meeting excused: {r.exceptionReason}
            </Typography>
          )}
          {r.resolution && (
            <Typography variant="caption" display="block">
              Outcome: {r.resolution.replace(/_/g, ' ')}{r.decisionReason ? ` — ${r.decisionReason}` : ''}
            </Typography>
          )}
          {r.status === 'refunded' && (
            <Typography variant="caption" display="block">
              Paid {r.paidAt ? formatDate(r.paidAt) : ''} · {r.payMethod} · {r.payReference}
            </Typography>
          )}

          {isManager && (
            <Stack direction="row" spacing={1} sx={{ mt: 1 }} flexWrap="wrap" useFlexGap>
              {r.status === 'requested' && <Button size="small" onClick={() => openDialog('review', r)}>Start review</Button>}
              {['requested', 'under_review'].includes(r.status) && (
                <>
                  <Button size="small" onClick={() => openDialog('meeting', r)}>Record the meeting</Button>
                  <Button size="small" onClick={() => openDialog('resolve', r)}>Record the outcome</Button>
                </>
              )}
              {r.status === 'approved' && <Button size="small" onClick={() => openDialog('complete', r)}>Record the payment</Button>}
            </Stack>
          )}
        </Box>
      ))}

      {/* ── the step dialogs ── */}
      <Dialog open={!!dialog} onClose={() => setDialog(null)} fullWidth maxWidth="sm">
        <DialogTitle>
          {dialog === 'request' && 'Record a refund request'}
          {dialog === 'review' && 'Start the review'}
          {dialog === 'meeting' && 'Record the customer meeting'}
          {dialog === 'resolve' && 'Record the outcome'}
          {dialog === 'complete' && 'Record the payment'}
        </DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            {error && <Alert severity="error">{error}</Alert>}

            {dialog === 'request' && (
              <>
                <TextField label="What the customer said" multiline minRows={2} fullWidth autoFocus
                  value={form.customerReason ?? ''} onChange={(e) => setForm({ ...form, customerReason: e.target.value })}
                  helperText="Their own reason, in their words where possible" />
                <TextField label="Amount asked for" type="number" fullWidth
                  value={form.requestedAmount ?? ''} onChange={(e) => setForm({ ...form, requestedAmount: e.target.value })}
                  helperText="Leave empty to use the holding payment" />
                <TextField label="Evidence and notes" multiline minRows={2} fullWidth
                  value={form.evidenceNote ?? ''} onChange={(e) => setForm({ ...form, evidenceNote: e.target.value })} />
              </>
            )}

            {dialog === 'review' && (
              <TextField label="What the terms say, and your view" multiline minRows={3} fullWidth autoFocus
                value={form.comment ?? ''} onChange={(e) => setForm({ ...form, comment: e.target.value })} />
            )}

            {dialog === 'meeting' && (
              <>
                <TextField label="What was offered to keep the holding" multiline minRows={2} fullWidth
                  value={form.alternativesOffered ?? ''} onChange={(e) => setForm({ ...form, alternativesOffered: e.target.value })} />
                <TextField label="What the customer said" multiline minRows={2} fullWidth
                  value={form.customerFeedback ?? ''} onChange={(e) => setForm({ ...form, customerFeedback: e.target.value })} />
                <TextField label="Or: why there was no meeting" multiline minRows={2} fullWidth
                  value={form.exceptionReason ?? ''} onChange={(e) => setForm({ ...form, exceptionReason: e.target.value })}
                  helperText="Filling this records an authorised exception instead of a meeting, under your name" />
              </>
            )}

            {dialog === 'resolve' && (
              <>
                <TextField select label="Outcome" fullWidth value={form.resolution ?? ''}
                  onChange={(e) => setForm({ ...form, resolution: e.target.value })}>
                  {RESOLUTIONS.map((r) => <MenuItem key={r} value={r}>{r.replace(/_/g, ' ')}</MenuItem>)}
                </TextField>
                <TextField label="Reason" multiline minRows={2} fullWidth
                  value={form.reason ?? ''} onChange={(e) => setForm({ ...form, reason: e.target.value })}
                  helperText={active?.refundableAtRequest
                    ? 'Rejecting a refundable holding needs a full written reason'
                    : 'Required for a rejection'} />
                <TextField label="Approved amount" type="number" fullWidth
                  value={form.approvedAmount ?? ''} onChange={(e) => setForm({ ...form, approvedAmount: e.target.value })}
                  helperText="Only for an approval; never more than was paid" />
              </>
            )}

            {dialog === 'complete' && (
              <>
                <TextField label="Paid on" type="date" fullWidth InputLabelProps={{ shrink: true }}
                  value={form.paidAt ?? ''} onChange={(e) => setForm({ ...form, paidAt: e.target.value })} />
                <TextField label="How" fullWidth value={form.method ?? ''}
                  onChange={(e) => setForm({ ...form, method: e.target.value })} />
                <TextField label="Transaction reference" fullWidth value={form.reference ?? ''}
                  onChange={(e) => setForm({ ...form, reference: e.target.value })} />
                <TextField label="Proof of payment (link)" fullWidth value={form.proofUrl ?? ''}
                  onChange={(e) => setForm({ ...form, proofUrl: e.target.value })}
                  helperText="All four are needed: a date with no reference is a claim, not a record" />
              </>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDialog(null)}>Cancel</Button>
          <Button variant="contained" disabled={busy} onClick={() => {
            if (dialog === 'request') {
              return run(() => holdings.requestRefund(holdingId, {
                customerReason: form.customerReason ?? '',
                requestedAmount: form.requestedAmount ? Number(form.requestedAmount) : undefined,
                evidenceNote: form.evidenceNote || undefined,
              }));
            }
            if (!active) return undefined;
            if (dialog === 'review') return run(() => holdings.reviewRefund(active.id, { comment: form.comment ?? '' }));
            if (dialog === 'meeting') {
              return run(() => holdings.refundMeeting(active.id, {
                alternativesOffered: form.alternativesOffered || undefined,
                customerFeedback: form.customerFeedback || undefined,
                exceptionReason: form.exceptionReason || undefined,
              }));
            }
            if (dialog === 'resolve') {
              return run(() => holdings.resolveRefund(active.id, {
                resolution: form.resolution ?? '',
                reason: form.reason || undefined,
                approvedAmount: form.approvedAmount ? Number(form.approvedAmount) : undefined,
              }));
            }
            return run(() => holdings.completeRefund(active.id, {
              paidAt: form.paidAt ?? '', method: form.method ?? '',
              reference: form.reference ?? '', proofUrl: form.proofUrl ?? '',
            }));
          }}>
            {busy ? 'Saving…' : 'Save'}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
