import { useCallback, useEffect, useState } from 'react';
import {
  Avatar, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Divider, IconButton,
  MenuItem, Stack, TextField, ToggleButton, ToggleButtonGroup, Tooltip, Typography,
} from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import { useNavigate } from 'react-router-dom';
import { api, errMsg } from '../../api/client';
import { toast } from '../toast';
import { formatDate, formatDateTime } from '../../utils/format';
import LoadError from '../LoadError';
import { FeedComments } from '../FeedDetailDialog';
import { HOLD_REFUND_LABEL, type HoldRefund } from '../../utils/salesHolding';

/**
 * Following up one deal on hold (owner, 2026-12-05): "show the staff photo face, show why its still
 * on hold? ... before its reach to the day need to follow up with customer and agency, show how many
 * time we follow up ... communicate on the follow up of the holding with the related team member
 * here, have option here to update the holding status from holding to sold, or cancel and show why".
 *
 *   - the seller and closer, big;
 *   - the deadline (the deal's expiry date) and where the hold stands against it;
 *   - why it is still on hold, with who wrote it and when;
 *   - every follow-up with the customer and the agency (recorded here, plus calls logged since it went
 *     on hold), and a box to record one;
 *   - the team conversation: the deal's own thread, the same one Home's feed shows;
 *   - Sold (the deal's Convert to Sold) or Cancel with the reason, which the "left the hold" list and
 *     the deal keep.
 */

export interface Face { id: string; name: string; photoUrl: string | null }
export interface HoldSummary {
  dealId: string; since: string; deadline: string | null;
  state: 'none' | 'ok' | 'soon' | 'today' | 'overdue'; days: number | null;
  holdNote: string | null; holdNoteAt: string | null; holdNoteBy: Face | null;
  /** Whether the hold's money comes back (owner, 2027-01-02): the Sales & Holding report prints it. */
  holdRefund?: HoldRefund | null;
  followUps: { customer: number; agency: number; total: number; calls: number; lastAt: string | null };
  comments: number; sale: Face | null; closer: Face | null;
}
interface Entry {
  id: string; kind: 'follow_up' | 'call'; withWhom: string; channel: string | null; note: string; at: string; by: Face | null;
}
interface Detail extends HoldSummary { entries: Entry[] }
export interface HoldDealInfo { id: string; bookingNo: string | null; customer: string; project: string; room: string; agency: string }

const initials = (n: string) => n.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();

/** "3 days left", "Due today", "2 days over", or that there is no deadline. */
export function deadlineText(s: Pick<HoldSummary, 'state' | 'days'>): string {
  if (s.state === 'none') return 'No deadline set';
  if (s.state === 'today') return 'Due today';
  if (s.state === 'overdue') return `${Math.abs(s.days ?? 0)} day${Math.abs(s.days ?? 0) === 1 ? '' : 's'} over`;
  return `${s.days} day${s.days === 1 ? '' : 's'} left`;
}
export const DEADLINE_COLOR: Record<HoldSummary['state'], 'default' | 'success' | 'warning' | 'error'> = {
  none: 'default', ok: 'success', soon: 'warning', today: 'warning', overdue: 'error',
};

function BigFace({ who, role }: { who: Face | null; role: string }) {
  if (!who) return null;
  return (
    <Stack alignItems="center" spacing={0.5} sx={{ minWidth: 96 }}>
      <Avatar src={who.photoUrl ?? undefined} sx={{ width: 72, height: 72, fontSize: 24 }}>{initials(who.name)}</Avatar>
      <Typography fontWeight={700} textAlign="center" sx={{ lineHeight: 1.2 }}>{who.name}</Typography>
      <Typography variant="caption" color="text.secondary">{role}</Typography>
    </Stack>
  );
}

export default function HoldFollowUpDialog({ deal, onClose, onChanged }: {
  deal: HoldDealInfo | null;
  onClose: () => void;
  /** The hold's figures or status changed: the list should read them again. */
  onChanged: () => void;
}) {
  const navigate = useNavigate();
  const [d, setD] = useState<Detail | null>(null);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [deadline, setDeadline] = useState('');
  const [withWhom, setWithWhom] = useState<'customer' | 'agency'>('customer');
  const [channel, setChannel] = useState('call');
  const [fuNote, setFuNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');

  const load = useCallback(() => {
    if (!deal) return;
    setError('');
    api.get<Detail>(`/holds/${deal.id}`).then((r) => {
      setD(r.data); setNote(r.data.holdNote ?? ''); setDeadline(r.data.deadline ?? '');
    }).catch((e) => setError(errMsg(e)));
  }, [deal]);
  useEffect(() => { setD(null); setCancelling(false); setReason(''); setFuNote(''); load(); }, [load]);

  if (!deal) return null;

  const saveHold = async (body: { holdNote?: string | null; expireDate?: string | null; holdRefund?: HoldRefund | null }, done: string) => {
    setBusy(true);
    try { const { data } = await api.patch<Detail>(`/holds/${deal.id}`, body); setD(data); toast.success(done); onChanged(); }
    catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };
  const addFollowUp = async () => {
    if (!fuNote.trim()) return;
    setBusy(true);
    try {
      const { data } = await api.post<Detail>(`/holds/${deal.id}/follow-ups`, { withWhom, channel, note: fuNote.trim() });
      setD(data); setFuNote(''); toast.success('Follow-up recorded'); onChanged();
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };
  const cancelHold = async () => {
    if (!reason.trim()) return;
    setBusy(true);
    try {
      // the deal's own lost stage, through the deal's own move (it insists on a reason as well)
      const { data: stages } = await api.get<Array<{ key: string; isLost?: boolean; isActive?: boolean }>>('/deals/stages');
      const lost = (stages ?? []).find((s) => s.isLost && s.isActive !== false) ?? (stages ?? []).find((s) => s.isLost);
      if (!lost) { toast.error('No "lost" stage is set up on the Deals board'); return; }
      await api.patch(`/deals/${deal.id}/stage`, { stage: lost.key, reason: reason.trim() });
      toast.success('Hold cancelled — the reason is kept on the deal and in "Left the hold"');
      onChanged(); onClose();
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };

  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle sx={{ display: 'flex', alignItems: 'flex-start', gap: 1 }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography fontWeight={800} sx={{ fontSize: 20 }}>{deal.customer} · {deal.project}{deal.room && deal.room !== '—' ? ` ${deal.room}` : ''}</Typography>
          <Typography variant="body2" color="text.secondary">
            {deal.bookingNo ?? 'Deal'} · Agency: {deal.agency}{d ? ` · on hold since ${formatDate(d.since)}` : ''}
          </Typography>
        </Box>
        <Tooltip title="Close"><IconButton aria-label="Close" onClick={onClose}><CloseIcon /></IconButton></Tooltip>
      </DialogTitle>
      <DialogContent dividers>
        {error && <LoadError what="this hold" error={error} onRetry={load} />}
        {!d && !error && <Box sx={{ py: 4, textAlign: 'center' }}><CircularProgress /></Box>}
        {d && (
          <Stack spacing={2.5}>
            <Stack direction="row" spacing={3} alignItems="flex-start" flexWrap="wrap" useFlexGap>
              <BigFace who={d.sale} role="Seller" />
              <BigFace who={d.closer} role="Closer" />
              <Box sx={{ flex: 1, minWidth: 240 }}>
                <Stack direction="row" spacing={1} alignItems="center" mb={1}>
                  <Chip color={DEADLINE_COLOR[d.state]} label={deadlineText(d)} sx={{ fontWeight: 800 }} />
                  <Chip variant="outlined" label={`Customer ${d.followUps.customer} · Agency ${d.followUps.agency} follow-ups`} />
                </Stack>
                <Stack direction="row" spacing={1} alignItems="center">
                  <TextField size="small" type="date" label="Finish date (deadline)" InputLabelProps={{ shrink: true }}
                    value={deadline} onChange={(e) => setDeadline(e.target.value)} />
                  <Button disabled={busy || deadline === (d.deadline ?? '')}
                    onClick={() => saveHold({ expireDate: deadline || null }, 'Deadline saved')}>Save</Button>
                </Stack>
                {d.state === 'overdue' && (
                  <Typography color="error" variant="body2" sx={{ mt: 0.5 }}>
                    Past the deadline and still on hold — say why below, then follow up or move it on.
                  </Typography>
                )}
              </Box>
            </Stack>

            <Box>
              <Typography fontWeight={800} sx={{ mb: 0.5 }}>Is the hold's money refundable?</Typography>
              <ToggleButtonGroup exclusive size="small" color="primary" value={d.holdRefund ?? null} disabled={busy}
                aria-label="Whether the hold's money comes back"
                onChange={(_e, v: HoldRefund | null) => saveHold({ holdRefund: v ?? null }, v ? `Marked ${HOLD_REFUND_LABEL[v]}` : 'Cleared')}
                sx={{ flexWrap: 'wrap' }}>
                {(Object.keys(HOLD_REFUND_LABEL) as HoldRefund[]).map((k) => (
                  <ToggleButton key={k} value={k} sx={{ textTransform: 'none', fontWeight: 700 }}>{HOLD_REFUND_LABEL[k]}</ToggleButton>
                ))}
              </ToggleButtonGroup>
              {!d.holdRefund && <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>Not chosen yet - tap one. Tap it again to clear.</Typography>}
            </Box>

            <Box>
              <Typography fontWeight={800} sx={{ mb: 0.5 }}>Why is it still on hold?</Typography>
              <TextField fullWidth multiline minRows={2} value={note} onChange={(e) => setNote(e.target.value)}
                placeholder="e.g. waiting for the customer's bank approval; the agency asked for one more week" inputProps={{ maxLength: 1000 }} />
              <Stack direction="row" alignItems="center" spacing={1} sx={{ mt: 0.5 }}>
                <Typography variant="caption" color="text.secondary" sx={{ flex: 1 }}>
                  {d.holdNoteAt ? `Written by ${d.holdNoteBy?.name ?? 'someone'} · ${formatDateTime(d.holdNoteAt)}` : 'Nobody has written why yet'}
                </Typography>
                <Button variant="outlined" disabled={busy || note === (d.holdNote ?? '')} onClick={() => saveHold({ holdNote: note }, 'Saved')}>Save why</Button>
              </Stack>
            </Box>

            <Divider />
            <Box>
              <Typography fontWeight={800} sx={{ mb: 1 }}>Follow-ups ({d.followUps.total})</Typography>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'flex-start' }}>
                <ToggleButtonGroup exclusive size="small" value={withWhom} onChange={(_, v) => v && setWithWhom(v)}>
                  <ToggleButton value="customer">Customer</ToggleButton>
                  <ToggleButton value="agency">Agency</ToggleButton>
                </ToggleButtonGroup>
                <TextField select size="small" label="How" value={channel} onChange={(e) => setChannel(e.target.value)} sx={{ minWidth: 120 }}>
                  {[['call', 'Call'], ['line', 'LINE'], ['meeting', 'Meeting'], ['email', 'Email'], ['other', 'Other']].map(([k, l]) => <MenuItem key={k} value={k}>{l}</MenuItem>)}
                </TextField>
                <TextField size="small" fullWidth multiline label="What was said or agreed" value={fuNote} onChange={(e) => setFuNote(e.target.value)} />
                <Button variant="contained" disabled={busy || !fuNote.trim()} onClick={addFollowUp} sx={{ whiteSpace: 'nowrap' }}>Record</Button>
              </Stack>
              <Stack spacing={1} sx={{ mt: 1.5, maxHeight: 260, overflowY: 'auto' }}>
                {d.entries.length === 0 && <Typography variant="body2" color="text.secondary">No follow-up recorded since it went on hold.</Typography>}
                {d.entries.map((e) => (
                  <Stack key={e.id} direction="row" spacing={1.25} alignItems="flex-start">
                    <Avatar src={e.by?.photoUrl ?? undefined} sx={{ width: 30, height: 30, fontSize: 12 }}>{e.by ? initials(e.by.name) : '☎'}</Avatar>
                    <Box sx={{ minWidth: 0 }}>
                      <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap>
                        <Chip size="small" label={e.withWhom === 'agency' ? 'Agency' : 'Customer'} color={e.withWhom === 'agency' ? 'secondary' : 'primary'} variant="outlined" />
                        {e.channel && <Typography variant="caption" sx={{ textTransform: 'capitalize' }}>{e.channel}</Typography>}
                        <Typography variant="caption" color="text.secondary">{formatDateTime(e.at)}{e.by ? ` · ${e.by.name}` : ' · logged call'}</Typography>
                      </Stack>
                      <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{e.note || '—'}</Typography>
                    </Box>
                  </Stack>
                ))}
              </Stack>
            </Box>

            <Divider />
            <Box>
              <Typography fontWeight={800} sx={{ mb: 0.5 }}>Team conversation</Typography>
              <FeedComments feedId={`bk-${deal.id}`} />
            </Box>

            {cancelling && (
              <Box sx={{ p: 1.5, borderRadius: 1.5, bgcolor: 'action.hover' }}>
                <TextField autoFocus fullWidth multiline minRows={2} label="Why is the hold cancelled? (required, shown in the reports)"
                  value={reason} onChange={(e) => setReason(e.target.value)} />
                <Stack direction="row" spacing={1} justifyContent="flex-end" sx={{ mt: 1 }}>
                  <Button onClick={() => setCancelling(false)} disabled={busy}>Back</Button>
                  <Button color="error" variant="contained" disabled={busy || !reason.trim()} onClick={cancelHold}>Cancel the hold</Button>
                </Stack>
              </Box>
            )}
          </Stack>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 1.5 }}>
        <Button onClick={() => { navigate(`/deals?open=${deal.id}`); onClose(); }} sx={{ mr: 'auto' }}>Open the deal</Button>
        <Button color="error" variant="outlined" disabled={!d || cancelling} onClick={() => setCancelling(true)}>Cancel…</Button>
        <Tooltip title="Opens the deal, where Convert to Sold records the sale">
          <Button color="success" variant="contained" onClick={() => { navigate(`/deals?open=${deal.id}`); onClose(); }}>Mark as sold</Button>
        </Tooltip>
      </DialogActions>
    </Dialog>
  );
}
