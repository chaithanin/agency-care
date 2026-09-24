import { Fragment, useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Button, Chip, CircularProgress, Collapse, Dialog, DialogActions, DialogContent,
  DialogTitle, Grid, IconButton, Menu, MenuItem, Paper, Stack, Table, TableBody, TableCell,
  TableHead, TableRow, TextField, Tooltip, Typography,
} from '@mui/material';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import CalculateRoundedIcon from '@mui/icons-material/CalculateRounded';
import EditRoundedIcon from '@mui/icons-material/EditRounded';
import ExpandLessRoundedIcon from '@mui/icons-material/ExpandLessRounded';
import ExpandMoreRoundedIcon from '@mui/icons-material/ExpandMoreRounded';
import MoreVertRoundedIcon from '@mui/icons-material/MoreVertRounded';
import {
  ACTIONS, BASIS_LABEL, RECIPIENT_LABEL, REASON_REQUIRED, commissionApi,
  type BasisType, type CommissionAction, type CommissionEntry, type CommissionEvent,
  type DealCommissions, type RecipientType, type CommissionSuggestion,
  commissionActionLabel, commissionStatusLabel,
} from '../api/commission';
import { errMsg } from '../api/client';
import { formatDate, formatMoney } from '../utils/format';
import { statusColor, statusLabel } from '../utils/status';
import LoadError from './LoadError';
import ReasonDialog from './ReasonDialog';
import PromotionValueDialog from './PromotionValueDialog';
import { toast } from './toast';

// Phase 3 — commission entries on one deal.
//
// The panel shows the basis before it shows a single amount, because that is where a wrong figure
// comes from: Net Price = Sale Price − Discount − Promotion value, and the promotion value is a
// breakdown someone answered, not a number the system guessed.
//
// Nothing here is a free-text amount, nothing advances on its own, and an approved entry can no
// longer be edited — it takes an adjustment, which is a new entry carrying the difference.

export interface DealCommissionPanelProps {
  dealId: string;
  /** Review actions (submit, hold, add entries) — managers and administrators. */
  canReview?: boolean;
  /** Approve / pay / adjust — administrators, the Finance role in this app. */
  canApprove?: boolean;
  showHeader?: boolean;
}

/** Which actions make sense from a given status — the server decides again, this only tidies the menu. */
const NEXT: Record<string, CommissionAction[]> = {
  calculated: ['submit', 'hold', 'cancel'],
  pending_approval: ['approve', 'reject', 'hold', 'cancel'],
  approved: ['ready', 'hold', 'reverse'],
  ready_for_payment: ['pay', 'hold', 'reverse'],
  paid: ['reverse'],
  rejected: ['cancel'],
  on_hold: ['release', 'cancel'],
  cancelled: [],
  reversed: [],
};

const APPROVAL_ACTIONS: CommissionAction[] = ['approve', 'ready', 'pay', 'reverse'];

function Tile({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <Paper variant="outlined" sx={{ p: 1.5, height: '100%' }}>
      <Typography variant="h6" fontWeight={800} sx={{ color: tone ?? 'text.primary', lineHeight: 1.2 }}>{value}</Typography>
      <Typography variant="caption" color="text.secondary">{label}</Typography>
    </Paper>
  );
}

export default function DealCommissionPanel({ dealId, canReview = false, canApprove = false, showHeader = false }: DealCommissionPanelProps) {
  const [data, setData] = useState<DealCommissions | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const [openRow, setOpenRow] = useState<string | null>(null);
  const [history, setHistory] = useState<Record<string, CommissionEvent[]>>({});
  const [menu, setMenu] = useState<{ el: HTMLElement; entry: CommissionEntry } | null>(null);
  const [reasonFor, setReasonFor] = useState<{ entry: CommissionEntry; action: CommissionAction } | null>(null);
  const [adjusting, setAdjusting] = useState<CommissionEntry | null>(null);
  const [editing, setEditing] = useState<CommissionEntry | null>(null);
  const [adding, setAdding] = useState(false);
  const [promoOpen, setPromoOpen] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await commissionApi.deal(dealId));
      setError('');
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setLoading(false);
    }
  }, [dealId]);

  useEffect(() => { void load(); }, [load]);

  // PR 3: the server says what each person may do (closers approve the agency's lines only)
  const canAdd = data?.permissions ? data.permissions.canAdd : canReview;
  const entryActions = (e: CommissionEntry): CommissionAction[] =>
    e.actions ?? (NEXT[e.status] ?? []).filter((a) => (APPROVAL_ACTIONS.includes(a) ? canApprove : canReview));
  const showActions = !!data && (data.entries.some((e) => entryActions(e).length || e.canEdit || e.canAdjust) || (!data.permissions && (canReview || canApprove)));

  const run = async (fn: () => Promise<DealCommissions | unknown>, done: string) => {
    setBusy(true);
    try {
      const out = await fn();
      if (out && typeof out === 'object' && 'entries' in (out as DealCommissions)) setData(out as DealCommissions);
      else await load();
      toast.success(done);
      return true;
    } catch (e: any) {
      toast.error(e?.response?.data?.message ?? 'That could not be saved.');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const act = async (entry: CommissionEntry, action: CommissionAction, reason?: string) => {
    await run(() => commissionApi.act(entry.id, action, reason ? { reason } : {}), `${ACTIONS[action]} — done`);
  };

  const showHistory = async (entry: CommissionEntry) => {
    setOpenRow(openRow === entry.id ? null : entry.id);
    if (!history[entry.id]) {
      const rows = await commissionApi.history(entry.id).catch(() => [] as CommissionEvent[]);
      setHistory((h) => ({ ...h, [entry.id]: rows }));
    }
  };

  if (loading && !data) return <Stack alignItems="center" sx={{ py: 4 }}><CircularProgress size={28} /></Stack>;
  if (error && !data) return <LoadError what="the commission entries" error={error} onRetry={load} />;
  if (!data) return null;

  const { basis, entries, totals, deal } = data;

  return (
    <Box>
      {showHeader && (
        <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1.5 }}>
          <Typography variant="subtitle1" fontWeight={700}>{deal.customerName ?? deal.dealName ?? deal.bookingNo}</Typography>
          <Chip size="small" variant="outlined" label={deal.bookingNo} />
        </Stack>
      )}

      {/* The basis first — a wrong commission almost always starts here */}
      <Paper variant="outlined" sx={{ p: 1.5, mb: 2 }}>
        <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 1 }}>
          <Typography variant="subtitle2" fontWeight={700}>The basis</Typography>
          {canReview && (
            <Button size="small" onClick={() => setPromoOpen(true)}>
              {basis.promotionValue == null ? 'Set promotion value' : 'Review promotion value'}
            </Button>
          )}
        </Stack>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={{ xs: 0.5, sm: 3 }} sx={{ mb: basis.promotionUndecided.length || basis.promotionStale || basis.promotionValueAssumed ? 1.5 : 0 }}>
          <Figure label="Sale price" value={basis.salePrice} />
          <Figure label="less Discount" value={-basis.discount} />
          <Figure label="less Promotion value" value={-(basis.promotionValue ?? 0)} />
          <Figure label="Net Price" value={basis.netPrice} strong />
        </Stack>
        {basis.promotionValueAssumed && (
          <Alert severity="warning" sx={{ mt: 1 }}>
            The promotion value on this deal was assumed as 0 when the column was added and has never been reviewed.
          </Alert>
        )}
        {!!basis.promotionUndecided.length && (
          <Alert severity="warning" sx={{ mt: 1 }}>
            {basis.promotionUndecided.length} promotion line{basis.promotionUndecided.length > 1 ? 's are' : ' is'} undecided and
            therefore left out of the basis — nobody has answered whether {basis.promotionUndecided.length > 1 ? 'they reduce' : 'it reduces'} it.
          </Alert>
        )}
        {basis.promotionStale && (
          <Alert severity="info" sx={{ mt: 1 }}>
            The cashback has changed since the promotion value was saved. It never follows on its own — review it to re-derive.
          </Alert>
        )}
      </Paper>

      <Grid container spacing={1.5} sx={{ mb: 2 }}>
        <Grid item xs={6} md={3}><Tile label="Total Commission" value={formatMoney(totals.total)} /></Grid>
        <Grid item xs={6} md={3}><Tile label="Approved" value={formatMoney(totals.approved)} tone="success.main" /></Grid>
        <Grid item xs={6} md={3}><Tile label="Pending" value={formatMoney(totals.pending)} tone="warning.main" /></Grid>
        <Grid item xs={6} md={3}><Tile label="On Hold" value={formatMoney(totals.onHold)} /></Grid>
      </Grid>

      <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 1 }}>
        <Typography variant="subtitle2" fontWeight={700}>Commission entries</Typography>
        {canAdd && (
          <Stack direction="row" spacing={1}>
            <Button
              size="small" startIcon={<CalculateRoundedIcon />} disabled={busy || !entries.length}
              onClick={() => run(() => commissionApi.recalculate(dealId, 'Recalculated by hand'), 'Recalculated')}
            >
              Recalculate
            </Button>
            <Button size="small" variant="contained" startIcon={<AddRoundedIcon />} onClick={() => setAdding(true)}>
              Add entry
            </Button>
          </Stack>
        )}
      </Stack>

      {data.cashBonus?.mismatch && (
        <Alert severity="warning" sx={{ mb: 1.5 }}>
          The deal's Cash Bonus is {formatMoney(data.cashBonus.onDeal)} THB but the Cash Bonus line{data.cashBonus.onLines ? 's' : ''} add up
          to {formatMoney(data.cashBonus.onLines)} THB. A submitted line is locked — issue an adjustment on it to match.
        </Alert>
      )}
      {!entries.length ? (
        <Alert severity="info">
          No commission entries yet.{canAdd ? " Add what this deal pays the agency — its commission and any Cash Bonus — and the agency's salesperson." : ''}
        </Alert>
      ) : (
        <Paper variant="outlined">
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell width={40} />
                <TableCell>Recipient</TableCell>
                <TableCell>Type</TableCell>
                <TableCell>Basis</TableCell>
                <TableCell align="right">Rate</TableCell>
                <TableCell align="right">Amount</TableCell>
                <TableCell>Status</TableCell>
                {showActions && <TableCell align="right" width={90}>Actions</TableCell>}
              </TableRow>
            </TableHead>
            <TableBody>
              {entries.map((e) => (
                <Fragment key={e.id}>
                  <TableRow hover sx={{ opacity: e.status === 'cancelled' ? 0.6 : 1 }}>
                    <TableCell>
                      <IconButton size="small" onClick={() => showHistory(e)} aria-label="Show history">
                        {openRow === e.id ? <ExpandLessRoundedIcon fontSize="small" /> : <ExpandMoreRoundedIcon fontSize="small" />}
                      </IconButton>
                    </TableCell>
                    <TableCell>
                      <Typography variant="body2" fontWeight={600}>{e.recipientName}</Typography>
                      {e.isAdjustment && <Chip size="small" label="Adjustment" sx={{ mt: 0.25 }} />}
                      {e.note && !e.isAdjustment && <Typography variant="caption" color="text.secondary" display="block">{e.note}</Typography>}
                    </TableCell>
                    <TableCell>
                      {RECIPIENT_LABEL[e.recipientType as RecipientType] ?? statusLabel(e.recipientType)}
                      {e.lineKind === 'cash_bonus' && <Chip size="small" color="secondary" variant="outlined" label="Cash Bonus" sx={{ ml: 0.5 }} />}
                    </TableCell>
                    <TableCell>
                      <Typography variant="body2">{BASIS_LABEL[e.basisType as BasisType] ?? e.basisType}</Typography>
                      <Typography variant="caption" color="text.secondary">{formatMoney(e.basisAmount)}</Typography>
                    </TableCell>
                    <TableCell align="right">{e.ratePct != null ? `${e.ratePct}%` : 'fixed'}</TableCell>
                    <TableCell align="right" sx={{ fontWeight: 700, color: e.amount < 0 ? 'error.main' : 'inherit' }}>
                      {formatMoney(e.amount)}
                    </TableCell>
                    <TableCell><Chip size="small" label={commissionStatusLabel(e.status)} color={statusColor(e.status)} /></TableCell>
                    {showActions && (
                      <TableCell align="right">
                        <Stack direction="row" spacing={0.25} justifyContent="flex-end">
                          <Tooltip title="Edit rate or basis">
                            <span>
                              <IconButton
                                size="small" disabled={e.canEdit === undefined ? !canReview || e.status !== 'calculated' : !e.canEdit}
                                onClick={() => setEditing(e)}
                              >
                                <EditRoundedIcon fontSize="small" />
                              </IconButton>
                            </span>
                          </Tooltip>
                          <IconButton size="small" onClick={(ev) => setMenu({ el: ev.currentTarget, entry: e })} aria-label="More actions">
                            <MoreVertRoundedIcon fontSize="small" />
                          </IconButton>
                        </Stack>
                      </TableCell>
                    )}
                  </TableRow>
                  <TableRow>
                    <TableCell colSpan={showActions ? 8 : 7} sx={{ py: 0, border: 0 }}>
                      <Collapse in={openRow === e.id} unmountOnExit>
                        <Box sx={{ py: 1.5, pl: 5 }}>
                          {(history[e.id] ?? []).map((h) => (
                            <Stack key={h.id} direction="row" spacing={1.5} sx={{ py: 0.5, borderBottom: '1px dashed', borderColor: 'divider' }}>
                              <Typography variant="body2" sx={{ minWidth: 150 }} color="text.secondary">{formatDate(h.createdAt)}</Typography>
                              <Typography variant="body2" fontWeight={600} sx={{ minWidth: 110 }}>{commissionActionLabel(h.action)}</Typography>
                              <Typography variant="body2" sx={{ flex: 1 }}>
                                {h.oldAmount != null && h.newAmount != null && h.oldAmount !== h.newAmount
                                  ? `${formatMoney(h.oldAmount)} → ${formatMoney(h.newAmount)}`
                                  : h.toStatus ? commissionStatusLabel(h.toStatus) : ''}
                                {h.reason ? ` · ${h.reason}` : ''}
                              </Typography>
                              <Typography variant="body2" color="text.secondary">{h.actorName}</Typography>
                            </Stack>
                          ))}
                          {!(history[e.id] ?? []).length && (
                            <Typography variant="body2" color="text.disabled">No history yet.</Typography>
                          )}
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
        Each entry is rounded on its own, then summed. An entry can be edited only while it is a Draft. Once submitted it is
        locked — a change is an adjustment (amount, reason, who, when) that goes through approval, and the original stays on the record.
      </Typography>

      <Menu open={!!menu} anchorEl={menu?.el} onClose={() => setMenu(null)}>
        {(menu ? entryActions(menu.entry) : [])
          .map((a) => (
            <MenuItem
              key={a}
              onClick={() => {
                const entry = menu!.entry;
                setMenu(null);
                if (REASON_REQUIRED.includes(a)) setReasonFor({ entry, action: a });
                else void act(entry, a);
              }}
            >
              {ACTIONS[a]}
            </MenuItem>
          ))}
        {(menu?.entry.canAdjust ?? (canApprove && ['approved', 'ready_for_payment', 'paid'].includes(menu?.entry.status ?? ''))) && (
          <MenuItem onClick={() => { const entry = menu!.entry; setMenu(null); setAdjusting(entry); }}>
            Issue an adjustment
          </MenuItem>
        )}
        {menu && !entryActions(menu.entry).length && !menu.entry.canAdjust && <MenuItem disabled>Nothing you can do from here</MenuItem>}
      </Menu>

      <ReasonDialog
        open={!!reasonFor}
        title={`${reasonFor ? ACTIONS[reasonFor.action] : ''} — ${reasonFor?.entry.recipientName ?? ''}`}
        label="Reason"
        description="Written to the audit log with your name, and shown in this entry's history."
        required destructive confirmLabel={reasonFor ? ACTIONS[reasonFor.action] : 'Confirm'}
        onCancel={() => setReasonFor(null)}
        onConfirm={async (reason) => {
          const r = reasonFor;
          setReasonFor(null);
          if (r) await act(r.entry, r.action, reason);
        }}
      />

      <PromotionValueDialog
        open={promoOpen} dealId={dealId}
        onCancel={() => setPromoOpen(false)}
        onSaved={(_value, recalculated) => {
          setPromoOpen(false);
          if (recalculated) toast.info(`${recalculated} unapproved entr${recalculated === 1 ? 'y' : 'ies'} recalculated`);
          void load();
        }}
      />

      <EntryDialog
        open={adding || !!editing} dealId={dealId} entry={editing} busy={busy}
        onCancel={() => { setAdding(false); setEditing(null); }}
        onSave={async (body) => {
          const ok = editing
            ? await run(() => commissionApi.updateEntry(editing.id, body), 'Entry updated')
            : await run(() => commissionApi.addEntries(dealId, [body]), 'Entry added');
          if (ok) { setAdding(false); setEditing(null); }
        }}
      />

      <AdjustDialog
        open={!!adjusting} entry={adjusting} busy={busy}
        onCancel={() => setAdjusting(null)}
        onSave={async (body) => {
          const e = adjusting;
          if (!e) return;
          const ok = await run(() => commissionApi.adjust(e.id, body), 'Adjustment issued');
          if (ok) setAdjusting(null);
        }}
      />
    </Box>
  );
}

function Figure({ label, value, strong }: { label: string; value: number; strong?: boolean }) {
  return (
    <Box>
      <Typography variant="caption" color="text.secondary" display="block">{label}</Typography>
      <Typography variant="body2" fontWeight={strong ? 800 : 500}>
        {value < 0 ? `− ${formatMoney(Math.abs(value))}` : formatMoney(value)}
      </Typography>
    </Box>
  );
}

/** Add or edit one entry. The amount is never typed in directly — a basis and a rate produce it. */
function EntryDialog({ open, dealId, entry, busy, onCancel, onSave }: {
  open: boolean;
  dealId: string;
  entry: CommissionEntry | null;
  busy?: boolean;
  onCancel: () => void;
  onSave: (body: any) => void;
}) {
  const [recipientType, setRecipientType] = useState<RecipientType>('agency');
  const [lineKind, setLineKind] = useState<'commission' | 'cash_bonus'>('commission');
  const [recipientId, setRecipientId] = useState<string | null>(null);
  const [recipientName, setRecipientName] = useState('');
  const [basisType, setBasisType] = useState<BasisType>('net_price');
  const [ratePct, setRatePct] = useState('');
  const [fixedAmount, setFixedAmount] = useState('');
  const [note, setNote] = useState('');
  const [suggestions, setSuggestions] = useState<CommissionSuggestion[]>([]);

  useEffect(() => {
    if (!open) return;
    if (entry) {
      setRecipientType(entry.recipientType as RecipientType);
      setLineKind(entry.lineKind === 'cash_bonus' ? 'cash_bonus' : 'commission');
      setRecipientId(entry.recipientId ?? null);
      setRecipientName(entry.recipientName);
      setBasisType(entry.basisType as BasisType);
      setRatePct(entry.ratePct != null ? String(entry.ratePct) : '');
      setFixedAmount(entry.fixedAmount != null ? String(entry.fixedAmount) : '');
      setNote(entry.note ?? '');
      return;
    }
    setRecipientType('agency'); setLineKind('commission'); setRecipientId(null); setRecipientName('');
    setBasisType('sale_price'); setRatePct(''); setFixedAmount(''); setNote('');
    commissionApi.suggestions(dealId).then(setSuggestions).catch(() => setSuggestions([]));
  }, [open, entry, dealId]);

  const pick = (s: CommissionSuggestion) => {
    setRecipientType(s.recipientType);
    setLineKind(s.lineKind === 'cash_bonus' ? 'cash_bonus' : 'commission');
    setRecipientId(s.recipientId);
    setRecipientName(s.recipientName);
    setBasisType(s.basisType);
    setRatePct(s.ratePct != null ? String(s.ratePct) : '');
    setFixedAmount(s.fixedAmount != null ? String(s.fixedAmount) : '');
  };

  const isBonus = lineKind === 'cash_bonus';
  const valid = !!recipientName.trim() && (isBonus ? Number(fixedAmount) > 0 : Number(ratePct) > 0 || Number(fixedAmount) > 0);
  // Staff commission is worked out outside the system (owner, 2026-09-24): new entries are the agency's
  // lines, the agency's salesperson, or a referral. An existing seller/closer entry still shows its type.
  const TYPE_OPTIONS: { value: string; label: string }[] = [
    { value: 'agency', label: RECIPIENT_LABEL.agency },
    { value: 'agency_cash_bonus', label: `${RECIPIENT_LABEL.agency} — Cash Bonus` },
    { value: 'agent', label: RECIPIENT_LABEL.agent },
    { value: 'referral', label: RECIPIENT_LABEL.referral },
  ];
  const typeValue = isBonus ? 'agency_cash_bonus' : recipientType;

  return (
    <Dialog open={open} onClose={onCancel} maxWidth="sm" fullWidth>
      <DialogTitle sx={{ fontWeight: 700 }}>{entry ? `Edit ${entry.recipientName}` : 'Add a commission entry'}</DialogTitle>
      <DialogContent dividers>
        {!entry && !!suggestions.length && (
          <Box sx={{ mb: 2 }}>
            <Typography variant="caption" color="text.secondary">This deal's recipients</Typography>
            <Stack direction="row" spacing={1} sx={{ mt: 0.5, flexWrap: 'wrap', gap: 1 }}>
              {suggestions.map((s) => (
                <Chip
                  key={`${s.recipientType}-${s.recipientId}-${s.lineKind ?? 'commission'}`}
                  label={`${RECIPIENT_LABEL[s.recipientType]}${s.lineKind === 'cash_bonus' ? ' — Cash Bonus' : ''}: ${s.recipientName}`}
                  onClick={() => pick(s)} variant="outlined" size="small"
                />
              ))}
            </Stack>
          </Box>
        )}
        <Grid container spacing={2}>
          <Grid item xs={12} sm={5}>
            <TextField
              select fullWidth size="small" label="Type" value={typeValue} disabled={!!entry}
              onChange={(e) => {
                const v = e.target.value;
                const bonus = v === 'agency_cash_bonus';
                const t = (bonus ? 'agency' : v) as RecipientType;
                setLineKind(bonus ? 'cash_bonus' : 'commission');
                setRecipientType(t);
                setBasisType(bonus ? 'custom' : t === 'agency' ? 'sale_price' : t === 'agent' ? 'agency_commission' : 'net_price');
                if (bonus) setRatePct('');
              }}
            >
              {TYPE_OPTIONS.map((o) => <MenuItem key={o.value} value={o.value}>{o.label}</MenuItem>)}
              {entry && !TYPE_OPTIONS.some((o) => o.value === typeValue) && (
                <MenuItem value={typeValue}>{RECIPIENT_LABEL[recipientType] ?? recipientType}</MenuItem>
              )}
            </TextField>
          </Grid>
          <Grid item xs={12} sm={7}>
            <TextField
              required fullWidth size="small" label="Recipient" value={recipientName} disabled={!!entry}
              onChange={(e) => { setRecipientName(e.target.value); setRecipientId(null); }}
            />
          </Grid>
          <Grid item xs={12} sm={5}>
            <TextField
              select fullWidth size="small" label="Calculated on" value={basisType} disabled={isBonus}
              onChange={(e) => setBasisType(e.target.value as BasisType)}
            >
              {Object.entries(BASIS_LABEL).map(([v, l]) => <MenuItem key={v} value={v}>{l}</MenuItem>)}
            </TextField>
          </Grid>
          <Grid item xs={6} sm={3}>
            <TextField
              fullWidth size="small" type="number" label="Rate %" value={ratePct} disabled={isBonus}
              onChange={(e) => { setRatePct(e.target.value); if (e.target.value) setFixedAmount(''); }}
              inputProps={{ min: 0, step: '0.01' }}
            />
          </Grid>
          <Grid item xs={6} sm={4}>
            <TextField
              fullWidth size="small" type="number" label={isBonus ? 'Cash Bonus amount' : 'or Fixed amount'} value={fixedAmount}
              onChange={(e) => { setFixedAmount(e.target.value); if (e.target.value) setRatePct(''); }}
              inputProps={{ min: 0, step: '0.01' }}
            />
          </Grid>
          <Grid item xs={12}>
            <TextField fullWidth size="small" label="Note" value={note} onChange={(e) => setNote(e.target.value)} />
          </Grid>
        </Grid>
        <Alert severity="info" sx={{ mt: 2 }}>
          {isBonus
            ? "A Cash Bonus is paid to the agency on top of its commission — a fixed amount, from the deal's Cash Bonus. The agency passes it on to its staff."
            : "The amount is worked out from the basis and the rate — it is never typed in. An agent's percentage runs on the agency commission on this deal."}
        </Alert>
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 2 }}>
        <Button onClick={onCancel} disabled={busy}>Cancel</Button>
        <Button
          variant="contained" disabled={!valid || busy}
          onClick={() => onSave({
            recipientType, recipientId, recipientName: recipientName.trim(), basisType, lineKind,
            ratePct: !isBonus && ratePct ? Number(ratePct) : null,
            fixedAmount: fixedAmount ? Number(fixedAmount) : null,
            note: note.trim() || null,
          })}
        >
          {entry ? 'Save entry' : 'Add entry'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/** A committed entry is corrected by a new entry carrying the difference — never by an edit. */
function AdjustDialog({ open, entry, busy, onCancel, onSave }: {
  open: boolean;
  entry: CommissionEntry | null;
  busy?: boolean;
  onCancel: () => void;
  onSave: (body: { newAmount: number; reason: string }) => void;
}) {
  const [newAmount, setNewAmount] = useState('');
  const [reason, setReason] = useState('');

  useEffect(() => {
    if (!open || !entry) return;
    setNewAmount(String(entry.amount));
    setReason('');
  }, [open, entry]);

  const delta = entry ? Math.round((Number(newAmount) - entry.amount) * 100) / 100 : 0;

  return (
    <Dialog open={open} onClose={onCancel} maxWidth="xs" fullWidth>
      <DialogTitle sx={{ fontWeight: 700 }}>Adjust {entry?.recipientName}</DialogTitle>
      <DialogContent dividers>
        <Alert severity="info" sx={{ mb: 2 }}>
          The entry of {formatMoney(entry?.amount ?? 0)} THB is locked and stays exactly as it is. A new entry is added for the
          difference — it starts as a Draft and goes through approval with your name and reason on it.
        </Alert>
        <Stack spacing={2}>
          <TextField
            fullWidth size="small" type="number" label="What it should be (THB)" value={newAmount}
            onChange={(e) => setNewAmount(e.target.value)} inputProps={{ step: '0.01' }}
          />
          <Typography variant="body2" color={delta === 0 ? 'text.secondary' : delta > 0 ? 'success.main' : 'error.main'}>
            Adjustment: {delta > 0 ? '+' : ''}{formatMoney(delta)} THB
          </Typography>
          <TextField
            required fullWidth size="small" label="Reason" multiline minRows={2}
            value={reason} onChange={(e) => setReason(e.target.value)}
          />
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 2 }}>
        <Button onClick={onCancel} disabled={busy}>Cancel</Button>
        <Button
          variant="contained" disabled={!reason.trim() || !delta || busy}
          onClick={() => onSave({ newAmount: Number(newAmount), reason: reason.trim() })}
        >
          Issue adjustment
        </Button>
      </DialogActions>
    </Dialog>
  );
}
