import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Paper, Stack, Tab, Table,
  TableBody, TableCell, TableContainer, TableHead, TablePagination, TableRow, Tabs, TextField, Tooltip, Typography,
} from '@mui/material';
import PercentRoundedIcon from '@mui/icons-material/PercentRounded';
import CheckRoundedIcon from '@mui/icons-material/CheckRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import TuneRoundedIcon from '@mui/icons-material/TuneRounded';
import ReplayRoundedIcon from '@mui/icons-material/ReplayRounded';
import { api, errMsg } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { ADMIN_ROLES, can } from '../auth/roleAccess';
import { useRealtime } from '../realtime/realtime';
import { formatDateTime, formatMoney } from '../utils/format';
import { chosenDates, datesParams } from '../utils/listFilters';
import FromToDates from '../components/FromToDates';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import { TableSkeleton } from '../components/Skeletons';

type Status = 'pending' | 'approved' | 'adjusted' | 'rejected';
type Decision = 'approved' | 'rejected' | 'adjusted';

interface DiscountRequest {
  id: string;
  requestId: string;
  agencyRef: string | null;
  agencyUserName: string | null;
  agency: { id: string; code: string | null; name: string } | null;
  quotationNo: string | null;
  project: string;
  roomCode: string;
  quota: string | null;
  standardPrice: string | null;
  requestedDiscount: string;
  customerName: string | null;
  requestedAt: string;
  status: Status;
  approvedDiscount: string | null;
  decisionReason: string | null;
  decidedByName: string | null;
  decidedAt: string | null;
  usedQuotationNo: string | null;
  deliveryStatus: string;
  deliveryAttempts: number;
  deliveryError: string | null;
}

interface ListResponse {
  rows: DiscountRequest[];
  total: number;
  byStatus: Record<string, number>;
  deliveryConfigured: boolean;
  canDecide: boolean;
}

const STATUS_TABS: { value: '' | Status; label: string }[] = [
  { value: 'pending', label: 'Pending' },
  { value: 'approved', label: 'Approved' },
  { value: 'adjusted', label: 'Adjusted' },
  { value: 'rejected', label: 'Rejected' },
  { value: '', label: 'All' },
];

const STATUS_CHIP: Record<Status, { label: string; color: 'warning' | 'success' | 'info' | 'error' }> = {
  pending: { label: 'Pending', color: 'warning' },
  approved: { label: 'Approved', color: 'success' },
  adjusted: { label: 'Adjusted', color: 'info' },
  rejected: { label: 'Rejected', color: 'error' },
};

/** Where the decision is on its way back to Booking. */
const DELIVERY_CHIP: Record<string, { label: string; color: 'default' | 'success' | 'warning' | 'error' | 'info'; hint: string }> = {
  pending: { label: 'Sending', color: 'default', hint: 'Queued for Booking' },
  sending: { label: 'Sending', color: 'default', hint: 'Being sent to Booking' },
  failed: { label: 'Retrying', color: 'warning', hint: 'Booking did not accept it yet — retrying automatically' },
  delivered: { label: 'Sent to Booking', color: 'success', hint: 'Booking received the decision' },
  decided_in_booking: { label: 'Decided in Booking', color: 'info', hint: 'This request was already decided on Booking\'s own approval screen — the decision here was not applied there' },
  dead_letter: { label: 'Not sent', color: 'error', hint: 'Booking refused the decision — an admin can resend after checking' },
  not_configured: { label: 'Not sent', color: 'error', hint: 'BOOKING_BASE_URL is not set, so decisions are not sent to Booking' },
};

const MAX_ADJUSTED = 100_000;

const agencyLabel = (r: DiscountRequest) => r.agency ? `${r.agency.name}${r.agency.code ? ` (${r.agency.code})` : ''}` : (r.agencyRef || '—');

/**
 * Discount requests from agencies in Booking (AC-02, AC-03). Approvers (admin / closer)
 * approve, reject (reason required) or adjust the figure; the decision is queued back to
 * Booking without making the approver wait.
 */
export default function AgencyDiscountRequestsPage() {
  const { user } = useAuth();
  const isAdmin = can(user, ADMIN_ROLES);
  const [params, setParams] = useSearchParams();
  // no param = Pending (the approver's to-do list); "all" = every status
  const statusParam = params.get('status') ?? 'pending';
  const status = (statusParam === 'all' ? '' : statusParam) as '' | Status;
  const q = params.get('q') ?? '';
  const from = params.get('from') ?? '';
  const to = params.get('to') ?? '';
  const dates = chosenDates({ from, to });
  const page = Number(params.get('page') ?? 0);
  const rowsPerPage = Number(params.get('size') ?? 25);

  const [data, setData] = useState<ListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [err, setErr] = useState('');
  const [search, setSearch] = useState(q);

  const [dialog, setDialog] = useState<{ row: DiscountRequest; decision: Decision } | null>(null);
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [dialogErr, setDialogErr] = useState('');
  const [busy, setBusy] = useState(false);

  const setMany = useCallback((values: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(values)) if (v) next.set(k, v); else next.delete(k);
    if (!('page' in values)) next.delete('page');
    setParams(next, { replace: true });
  }, [params, setParams]);
  const setParam = useCallback((k: string, v: string) => setMany({ [k]: v }), [setMany]);

  const load = useCallback(() => {
    setLoading(true);
    const query: Record<string, string | number> = { limit: rowsPerPage, offset: page * rowsPerPage };
    for (const [k, v] of Object.entries({ status, q, ...datesParams(chosenDates({ from, to })) })) if (v) query[k] = v;
    api.get<ListResponse>('/agency-care/discount-requests', { params: query })
      .then((r) => { setData(r.data); setLoadErr(null); })
      .catch((e) => setLoadErr(errMsg(e)))
      .finally(() => setLoading(false));
  }, [status, q, from, to, page, rowsPerPage]);
  useEffect(load, [load]);
  useRealtime('agency-discount-requests', load);

  // debounce the free-text search into the URL
  useEffect(() => {
    if (search === q) return;
    const t = setTimeout(() => setParam('q', search.trim()), 400);
    return () => clearTimeout(t);
  }, [search, q, setParam]);

  const open = (row: DiscountRequest, decision: Decision) => {
    setDialog({ row, decision });
    setAmount(decision === 'adjusted' ? String(Number(row.requestedDiscount)) : '');
    setReason('');
    setDialogErr('');
  };

  const price = dialog?.row.standardPrice != null && Number(dialog.row.standardPrice) > 0 ? Number(dialog.row.standardPrice) : null;
  const amountNum = Number(amount);
  const amountError = dialog?.decision !== 'adjusted' ? ''
    : amount.trim() === '' || !Number.isInteger(amountNum) ? 'Enter a whole number of baht'
      : amountNum < 1 ? 'At least ฿1 — use Reject for no discount'
        : amountNum > MAX_ADJUSTED ? `At most ${formatMoney(MAX_ADJUSTED)} (Booking limit)`
          : price !== null && amountNum > price ? 'Cannot be more than the standard price' : '';
  const reasonError = dialog?.decision === 'rejected' && !reason.trim() ? 'A reason is required to reject' : '';

  const submit = async () => {
    if (!dialog || amountError || reasonError) return;
    setBusy(true);
    setDialogErr('');
    try {
      await api.post(`/agency-care/discount-requests/${dialog.row.id}/decision`, {
        decision: dialog.decision,
        ...(dialog.decision === 'adjusted' ? { approvedDiscount: amountNum } : {}),
        ...(reason.trim() ? { reason: reason.trim() } : {}),
      });
      setDialog(null);
      load();
    } catch (e) {
      setDialogErr(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const redeliver = async (row: DiscountRequest) => {
    try {
      await api.post(`/agency-care/discount-requests/${row.id}/redeliver`);
      load();
    } catch (e) {
      setErr(errMsg(e));
    }
  };

  const rows = data?.rows ?? [];
  const canDecide = !!data?.canDecide;

  return (
    <Box>
      <Stack direction="row" alignItems="center" spacing={1} mb={2}>
        <PercentRoundedIcon color="primary" />
        <Typography variant="h5" fontWeight={800}>Discount Requests</Typography>
      </Stack>
      <Typography variant="body2" color="text.secondary" mb={2}>
        Requests sent by agencies from Booking. Agencies cannot give discounts themselves — every request is decided here and the result goes back to Booking.
      </Typography>

      {data && !data.deliveryConfigured && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          Sending decisions to Booking is not configured (BOOKING_BASE_URL). Decisions are saved here but Booking will not receive them.
        </Alert>
      )}
      {err && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setErr('')}>{err}</Alert>}

      <Paper sx={{ borderRadius: 3, mb: 2 }}>
        <Tabs value={status} onChange={(_, v) => setParam('status', v === 'pending' ? '' : v || 'all')} variant="scrollable">
          {STATUS_TABS.map((t) => (
            <Tab
              key={t.value || 'all'}
              value={t.value}
              label={t.value && data?.byStatus?.[t.value] != null ? `${t.label} (${data.byStatus[t.value]})` : t.label}
            />
          ))}
        </Tabs>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ p: 2 }}>
          <TextField size="small" label="Search agency, customer, unit, quotation" value={search} onChange={(e) => setSearch(e.target.value)} sx={{ minWidth: 280 }} />
          <FromToDates what="Requested" value={{ from, to }} onChange={(v) => setMany({ ...v })} backwards={dates === 'backwards'} />
          {(q || from || to) && <Button onClick={() => { setSearch(''); setParams(new URLSearchParams(params.get('status') ? { status: params.get('status')! } : {}), { replace: true }); }}>Clear filters</Button>}
        </Stack>
      </Paper>

      {loadErr && <LoadError what="discount requests" error={loadErr} onRetry={load} />}

      <Paper sx={{ borderRadius: 3 }}>
        <TableContainer>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Requested</TableCell>
                <TableCell>Agency</TableCell>
                <TableCell>Customer</TableCell>
                <TableCell>Project / Unit</TableCell>
                <TableCell align="right">Standard price</TableCell>
                <TableCell align="right">Requested discount</TableCell>
                <TableCell>Status</TableCell>
                <TableCell align="right">Actions</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {loading && !data ? <TableSkeleton rows={6} cols={8} /> : rows.map((r) => {
                const chip = STATUS_CHIP[r.status] ?? STATUS_CHIP.pending;
                const delivery = r.status !== 'pending' ? DELIVERY_CHIP[r.deliveryStatus] : undefined;
                return (
                  <TableRow key={r.id} hover>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{formatDateTime(r.requestedAt)}</TableCell>
                    <TableCell>
                      <Typography variant="body2" fontWeight={700}>{agencyLabel(r)}</Typography>
                      {!r.agency && <Chip size="small" variant="outlined" color="warning" label="Not matched to an agency" sx={{ mt: 0.5 }} />}
                      {r.agencyUserName && <Typography variant="caption" color="text.secondary" display="block">by {r.agencyUserName}</Typography>}
                    </TableCell>
                    <TableCell>{r.customerName || '—'}</TableCell>
                    <TableCell>
                      <Typography variant="body2">{r.project || '—'}</Typography>
                      <Typography variant="caption" color="text.secondary">
                        {[r.roomCode && `Unit ${r.roomCode}`, r.quota, r.quotationNo].filter(Boolean).join(' · ') || '—'}
                      </Typography>
                    </TableCell>
                    <TableCell align="right">{r.standardPrice != null && Number(r.standardPrice) > 0 ? formatMoney(r.standardPrice) : '—'}</TableCell>
                    <TableCell align="right">
                      <Typography variant="body2" fontWeight={700}>{formatMoney(r.requestedDiscount)}</Typography>
                      {r.approvedDiscount != null && r.status !== 'rejected' && Number(r.approvedDiscount) !== Number(r.requestedDiscount) && (
                        <Typography variant="caption" color="info.main" display="block">Approved {formatMoney(r.approvedDiscount)}</Typography>
                      )}
                    </TableCell>
                    <TableCell>
                      <Stack spacing={0.5} alignItems="flex-start">
                        <Chip size="small" label={chip.label} color={chip.color} sx={{ fontWeight: 700 }} />
                        {r.decidedByName && (
                          <Tooltip title={r.decisionReason ?? ''}>
                            <Typography variant="caption" color="text.secondary">
                              {r.decidedByName} · {formatDateTime(r.decidedAt)}
                            </Typography>
                          </Tooltip>
                        )}
                        {delivery && (
                          <Tooltip title={r.deliveryError || delivery.hint}>
                            <Chip size="small" variant="outlined" color={delivery.color} label={delivery.label} />
                          </Tooltip>
                        )}
                        {r.usedQuotationNo && <Typography variant="caption" color="text.secondary">Used in {r.usedQuotationNo}</Typography>}
                      </Stack>
                    </TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                      {r.status === 'pending' && canDecide && (
                        <Stack direction="row" spacing={0.5} useFlexGap flexWrap="wrap" justifyContent="flex-end">
                          <Button size="small" variant="contained" color="success" startIcon={<CheckRoundedIcon />} onClick={() => open(r, 'approved')}>Approve</Button>
                          <Button size="small" variant="outlined" startIcon={<TuneRoundedIcon />} onClick={() => open(r, 'adjusted')}>Adjust</Button>
                          <Button size="small" variant="outlined" color="error" startIcon={<CloseRoundedIcon />} onClick={() => open(r, 'rejected')}>Reject</Button>
                        </Stack>
                      )}
                      {r.status !== 'pending' && isAdmin && ['dead_letter', 'not_configured'].includes(r.deliveryStatus) && (
                        <Button size="small" startIcon={<ReplayRoundedIcon />} onClick={() => redeliver(r)}>Resend to Booking</Button>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </TableContainer>
        {!loading && data && rows.length === 0 && (
          <EmptyState
            icon={<PercentRoundedIcon />}
            title={status === 'pending' ? 'No requests waiting' : 'No discount requests'}
            message={q || from || to ? 'Nothing matches these filters.' : 'Requests appear here as soon as an agency presses Request Discount in Booking.'}
          />
        )}
        <TablePagination
          component="div"
          count={data?.total ?? 0}
          page={page}
          rowsPerPage={rowsPerPage}
          rowsPerPageOptions={[25, 50, 100]}
          onPageChange={(_, p) => setParam('page', String(p))}
          onRowsPerPageChange={(e) => setParam('size', e.target.value)}
        />
      </Paper>

      <Dialog open={!!dialog} onClose={() => !busy && setDialog(null)} maxWidth="xs" fullWidth>
        {dialog && (
          <>
            <DialogTitle>
              {dialog.decision === 'approved' ? 'Approve discount' : dialog.decision === 'adjusted' ? 'Adjust discount' : 'Reject request'}
            </DialogTitle>
            <DialogContent>
              <Stack spacing={1.5} sx={{ pt: 1 }}>
                <Typography variant="body2">
                  {agencyLabel(dialog.row)} · {dialog.row.customerName || '—'}<br />
                  {dialog.row.project} {dialog.row.roomCode && `· Unit ${dialog.row.roomCode}`}
                </Typography>
                <Typography variant="body2">
                  Standard price <b>{price !== null ? formatMoney(price) : '—'}</b> · Requested <b>{formatMoney(dialog.row.requestedDiscount)}</b>
                </Typography>
                {dialog.decision === 'adjusted' && (
                  <TextField
                    label="Approved discount (฿)"
                    type="number"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    error={!!amountError}
                    helperText={amountError || 'Whole baht, 1–100,000. May be higher or lower than requested.'}
                    inputProps={{ min: 1, max: MAX_ADJUSTED, step: 1 }}
                    autoFocus
                  />
                )}
                <TextField
                  label={dialog.decision === 'rejected' ? 'Reason (required)' : 'Note to the agency (optional)'}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  multiline
                  minRows={2}
                  error={!!reasonError && reason.length > 0}
                  helperText={dialog.decision === 'rejected' ? 'The agency sees this in Booking.' : undefined}
                  inputProps={{ maxLength: 1000 }}
                  autoFocus={dialog.decision !== 'adjusted'}
                />
                {dialogErr && <Alert severity="error">{dialogErr}</Alert>}
              </Stack>
            </DialogContent>
            <DialogActions>
              <Button onClick={() => setDialog(null)} disabled={busy}>Cancel</Button>
              <Button
                variant="contained"
                color={dialog.decision === 'rejected' ? 'error' : dialog.decision === 'approved' ? 'success' : 'primary'}
                onClick={submit}
                disabled={busy || !!amountError || !!reasonError}
              >
                {dialog.decision === 'approved' ? 'Approve' : dialog.decision === 'adjusted' ? 'Save adjusted discount' : 'Reject'}
              </Button>
            </DialogActions>
          </>
        )}
      </Dialog>
    </Box>
  );
}
