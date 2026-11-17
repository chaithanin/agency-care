import { useEffect, useMemo, useState } from 'react';
import {
  Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, Divider, MenuItem, Stack,
  TextField, Typography,
} from '@mui/material';
import { api, errMsg } from '../api/client';
import { holdings } from '../api/holdings';
import { useAuth } from '../auth/AuthContext';
import { businessToday } from '../utils/today';

/**
 * Put a deal on hold — the first and only way to create a Holding Unit from the interface.
 *
 * `POST /holdings` has existed since the Holding Units module was built, and `holdings.create()`
 * has existed in the API client, but NOTHING called it: /holdings is a read-only screen with
 * follow-ups, refunds and six reports, all of them reporting on rows that no screen could make.
 * This dialog is that missing door, opened from the deal so the holding starts out knowing which
 * deal, which customer, which agency and which seller it belongs to.
 *
 * ── The two fields that are not prefilled, and why ──
 *
 * `startDate` is asked for every time, and `project` whenever the deal is interested in more than
 * one — a holding is for ONE unit in ONE project.
 *
 * `room` used to be asked for too, because a deal could not say which unit it was for. It can now
 * (`unitIds`), so the field is a CHOICE between the units the deal has picked rather than a box to
 * type a room number into a second time, differently. A deal with no units picked still gets the
 * free-text box: most deals predate the picker, and refusing them a holding would be worse than
 * asking somebody to type.
 *
 * ── The duration rule is the server's ──
 *
 * 7 and 14 days are standard for anyone; anything else is a manager's call and needs a written
 * reason, capped at 90 days. That rule lives in `holding.rules.ts` and is enforced on write. This
 * dialog states it and hides the option a non-manager cannot use, but never decides it: if the two
 * ever disagree, the server is right and its message is what the user sees.
 */

const STANDARD_HOLD_DAYS = [7, 14];
const MAX_CUSTOM_HOLD_DAYS = 90;
/** Mirrors HOLDING_MANAGER_ROLES in api/src/holding/holding.rules.ts. */
const HOLDING_MANAGER_ROLES = ['admin', 'super_admin', 'manager'];

export interface HoldingDealSource {
  id: string;
  leadId?: string | null;
  agencyId?: string | null;
  customerName?: string | null;
  customerPhone?: string | null;
  interestedProjects?: string[];
  value?: number | null;
  bookingNo?: string | null;
  /** The units this deal has picked — see deals/unit-link.rules.ts. */
  unitIds?: string[];
}

interface Props {
  open: boolean;
  deal: HoldingDealSource | null;
  onClose: () => void;
  onCreated?: (holdingNo: string) => void;
}

export default function SendToHoldingDialog({ open, deal, onClose, onCreated }: Props) {
  const { user } = useAuth();
  const isHoldingManager = HOLDING_MANAGER_ROLES.includes(user?.role ?? '');

  const [project, setProject] = useState('');
  const [room, setRoom] = useState('');
  const [dealUnits, setDealUnits] = useState<{ id: string; room: string; project?: string }[]>([]);
  const [buyerName, setBuyerName] = useState('');
  const [buyerPhone, setBuyerPhone] = useState('');
  const [startDate, setStartDate] = useState('');
  const [holdDays, setHoldDays] = useState('7');
  const [customDays, setCustomDays] = useState('');
  const [durationReason, setDurationReason] = useState('');
  const [sellingPrice, setSellingPrice] = useState('');
  const [holdingAmount, setHoldingAmount] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const projects = deal?.interestedProjects ?? [];

  // Re-seeded every time it opens rather than once on mount: the same dialog instance is reused for
  // whichever deal is open, and stale state here would start a holding for the previous customer.
  useEffect(() => {
    if (!open || !deal) return;
    setProject(projects.length === 1 ? projects[0] : '');
    setRoom('');
    setBuyerName(deal.customerName ?? '');
    setBuyerPhone(deal.customerPhone ?? '');
    setStartDate(businessToday());
    setHoldDays('7');
    setCustomDays('');
    setDurationReason('');
    setSellingPrice(deal.value ? String(deal.value) : '');
    setHoldingAmount('');
    setError('');

    // Resolve the deal's picked units to room numbers. Asked for here rather than passed in,
    // because the caller holds ids and this dialog is the only place that needs the names.
    const picked = deal.unitIds ?? [];
    if (!picked.length) { setDealUnits([]); return; }
    let dropped = false;
    api.get<{ units: { id: string; room: string; building?: string | null; project?: string }[] }>(`/deals/${deal.id}/units`)
      .then((r) => {
        if (dropped) return;
        const mine = (r.data?.units ?? []).filter((u) => picked.includes(u.id));
        setDealUnits(mine);
        // One unit means no choice to make.
        if (mine.length === 1) setRoom(mine[0].room);
      })
      // Not fatal: the room falls back to the free-text box, which is what every deal without
      // picked units gets anyway. A holding refused because a lookup failed would be worse.
      .catch(() => { if (!dropped) setDealUnits([]); });
    // eslint-disable-next-line consistent-return
    return () => { dropped = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, deal?.id]);

  const days = holdDays === 'custom' ? Number(customDays) : Number(holdDays);
  const custom = holdDays === 'custom';

  /** The last day the holding is live. Day 1 is the start day, so 7 days from the 1st ends the 7th. */
  const lastDay = useMemo(() => {
    if (!startDate || !Number.isInteger(days) || days <= 0) return '';
    const d = new Date(`${startDate}T00:00:00Z`);
    if (Number.isNaN(d.getTime())) return '';
    d.setUTCDate(d.getUTCDate() + days - 1);
    return d.toISOString().slice(0, 10);
  }, [startDate, days]);

  const problem = (() => {
    if (!project.trim()) return 'Choose the project';
    if (!room.trim()) return 'Enter the unit or room';
    if (!buyerName.trim()) return 'Enter the buyer name';
    if (!startDate) return 'Enter the start date';
    if (!Number.isInteger(days) || days <= 0) return 'The holding duration must be a whole number of days';
    if (custom && days > MAX_CUSTOM_HOLD_DAYS) return `A holding cannot run longer than ${MAX_CUSTOM_HOLD_DAYS} days`;
    if (custom && !durationReason.trim()) return 'A custom holding duration needs a reason';
    return '';
  })();

  const submit = async () => {
    if (!deal || problem) return;
    setSaving(true); setError('');
    try {
      const created = await holdings.create({
        project: project.trim(),
        room: room.trim(),
        // The real Unit row, when the deal has picked one. `POST /holdings` has always accepted
        // `unitId`; nothing was ever able to supply it, because a deal could not say which unit
        // it was for. The holding and the unit master now point at the same row rather than at
        // two strings that happen to match.
        ...(dealUnits.find((u) => u.room === room.trim())?.id
          ? { unitId: dealUnits.find((u) => u.room === room.trim())!.id }
          : {}),
        buyerName: buyerName.trim(),
        buyerPhone: buyerPhone.trim() || undefined,
        startDate,
        holdDays: days,
        durationReason: custom ? durationReason.trim() : undefined,
        sellingPrice: sellingPrice ? Number(sellingPrice) : undefined,
        holdingAmount: holdingAmount ? Number(holdingAmount) : undefined,
        // The links that make the holding findable from everywhere it belongs. `bookingId` also
        // lets the server default the holding amount from the deal's booking fee.
        bookingId: deal.id,
        customerLeadId: deal.leadId ?? undefined,
        agencyId: deal.agencyId ?? undefined,
        // No seller or closer is sent. The deal's `saleId` and `closerId` are login-account ids
        // and a holding stores staff-record ids; the first version sent one as the other and the
        // seller could not open their own holding. The server reads both off the deal named by
        // `bookingId` and resolves them, so there is nothing here to get wrong.
      });
      onCreated?.(created?.holdingNo ?? '');
      onClose();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>Send for Holding{deal?.customerName ? ` — ${deal.customerName}` : ''}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          {error && <Alert severity="error">{error}</Alert>}

          {projects.length > 1 ? (
            <TextField select label="Project" value={project} onChange={(e) => setProject(e.target.value)} fullWidth
              helperText="This deal is interested in more than one — a holding is for one unit in one project">
              {projects.map((p) => <MenuItem key={p} value={p}>{p}</MenuItem>)}
            </TextField>
          ) : (
            <TextField label="Project" value={project} onChange={(e) => setProject(e.target.value)} fullWidth
              helperText={projects.length === 1 ? 'From the deal' : 'The deal does not say which project'} />
          )}

          {dealUnits.length > 0 ? (
            <TextField select label="Unit / Room" value={room} onChange={(e) => setRoom(e.target.value)} fullWidth
              helperText={dealUnits.length === 1 ? "The unit this deal is for" : "This deal is for more than one unit — a holding is for one"}>
              {dealUnits.map((u) => <MenuItem key={u.id} value={u.room}>{u.room}</MenuItem>)}
            </TextField>
          ) : (
            <TextField label="Unit / Room" value={room} onChange={(e) => setRoom(e.target.value)} fullWidth
              helperText="This deal has no unit picked yet — choose one on the deal, or type the room" />
          )}

          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField label="Buyer name" value={buyerName} onChange={(e) => setBuyerName(e.target.value)} fullWidth />
            <TextField label="Buyer phone" value={buyerPhone} onChange={(e) => setBuyerPhone(e.target.value)} fullWidth />
          </Stack>

          <Divider />

          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField type="date" label="Start date" value={startDate} onChange={(e) => setStartDate(e.target.value)}
              fullWidth InputLabelProps={{ shrink: true }} />
            <TextField select label="Hold for" value={holdDays} onChange={(e) => setHoldDays(e.target.value)} fullWidth>
              {STANDARD_HOLD_DAYS.map((d) => <MenuItem key={d} value={String(d)}>{d} days</MenuItem>)}
              {isHoldingManager && <MenuItem value="custom">Custom…</MenuItem>}
            </TextField>
          </Stack>

          {!isHoldingManager && (
            <Typography variant="caption" color="text.secondary">
              Only a manager can set a duration other than {STANDARD_HOLD_DAYS.join(' or ')} days.
            </Typography>
          )}

          {custom && (
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField type="number" label="Days" value={customDays} onChange={(e) => setCustomDays(e.target.value)}
                sx={{ width: { sm: 140 } }} inputProps={{ min: 1, max: MAX_CUSTOM_HOLD_DAYS }}
                helperText={`Up to ${MAX_CUSTOM_HOLD_DAYS}`} />
              <TextField label="Reason for the custom duration" value={durationReason}
                onChange={(e) => setDurationReason(e.target.value)} fullWidth />
            </Stack>
          )}

          {lastDay && (
            <Alert severity="info" sx={{ py: 0.5 }}>
              Live until the end of <strong>{lastDay}</strong> — the start day counts as day 1.
            </Alert>
          )}

          <Divider />

          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField type="number" label="Selling price" value={sellingPrice}
              onChange={(e) => setSellingPrice(e.target.value)} fullWidth helperText="From the deal" />
            <TextField type="number" label="Holding amount" value={holdingAmount}
              onChange={(e) => setHoldingAmount(e.target.value)} fullWidth
              helperText="Leave empty to take the deal's booking fee" />
          </Stack>

          {problem && <Typography variant="caption" color="text.secondary">{problem}</Typography>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" onClick={submit} disabled={saving || !!problem}>
          {saving ? 'Creating…' : 'Create holding'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
