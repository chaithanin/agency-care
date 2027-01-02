import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  Alert, Box, Button, Card, CardContent, Chip, Dialog, DialogActions, DialogContent, DialogTitle,
  Grid, InputAdornment, MenuItem, Paper, Stack, Table, TableBody, TableCell, TableHead, TableRow,
  TextField, Tooltip, Typography,
} from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import DownloadIcon from '@mui/icons-material/Download';
import RefreshIcon from '@mui/icons-material/Refresh';
import EventBusyIcon from '@mui/icons-material/EventBusy';
import AssessmentIcon from '@mui/icons-material/Assessment';
import { errMsg } from '../api/client';
import { Holding, HoldingQuery, HoldingSummary, holdings } from '../api/holdings';
import { RowNoCell, RowNoHead } from '../components/RowNo';
import { useAuth } from '../auth/AuthContext';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import HoldingFollowUps from '../components/HoldingFollowUps';
import HoldingRefundPanel from '../components/HoldingRefundPanel';
import HoldingReports from '../components/HoldingReports';
import PageBreadcrumbs from '../components/PageBreadcrumbs';
import StaffName from '../components/StaffName';
import ResponsiveFilters from '../components/ResponsiveFilters';
import TablePager from '../components/TablePager';
import { CardSkeleton, TableSkeletonBlock } from '../components/Skeletons';
import { usePagination } from '../hooks/usePagination';
import { usePageState } from '../hooks/usePageState';
import { exportCsv } from '../utils/csvExport';
import { ddmmyy } from '../utils/exportName';
import { formatDate, formatDateTime, formatMoney } from '../utils/format';
import { ExportOnly } from '../auth/exportAccess';

/**
 * Holding Unit Information (spec 2026-10-14), phase 2: the page.
 *
 * Every date and status on a row is what the SERVER decided - `effectiveStatus`, `daysRemaining`
 * and `lastDay` arrive with the row and are rendered as they came. The page does not work out
 * whether a holding has run out: "7 days" has to mean the same thing here, in the summary cards
 * and in a reminder, and one decider is the only way that holds.
 *
 * The 22 columns of section 9 are all here. A seller's name, a closer's name and a manager's name
 * are ids on the record in this phase - the names arrive with the picker work in a later phase -
 * so those columns show the id rather than inventing a name, which is visible as unfinished rather
 * than quietly wrong.
 */

const STATUSES = ['active', 'closed', 'extended', 'cancelled', 'refund_requested', 'expired'];
const REFUND_STATUSES = ['not_requested', 'requested', 'under_review', 'approved', 'rejected', 'refunded'];

const statusColour = (s: string): 'success' | 'warning' | 'error' | 'default' => {
  if (s === 'active') return 'success';
  if (s === 'expired' || s === 'cancelled') return 'error';
  if (s === 'refund_requested' || s === 'extended') return 'warning';
  return 'default';
};

/**
 * A holding's seller / closer / manager, with their face. The ids are EMPLOYEE ids - the server
 * names them from `prisma.employee` (holding.service `named`). Name when the server resolved one,
 * the id when it could not (the employee is gone), a dash when the field was never filled.
 */
function HoldingPerson({ name, id, bold }: { name?: string | null; id?: string | null; bold?: boolean }) {
  return name ? <StaffName name={name} employeeId={id} bold={bold} /> : <>{id ?? '—'}</>;
}

/** The remaining-days chip. 0 is today, which is the one a seller has to act on now. */
function RemainingChip({ row }: { row: Holding }) {
  if (row.effectiveStatus !== 'active' || row.daysRemaining === null) {
    return <Chip size="small" label="—" variant="outlined" />;
  }
  const d = row.daysRemaining;
  const label = d === 0 ? 'today' : d === 1 ? '1 day' : `${d} days`;
  return <Chip size="small" label={label} color={d <= 3 ? 'error' : d <= 7 ? 'warning' : 'default'} />;
}

function SummaryCards({ s }: { s: HoldingSummary }) {
  const cards: [string, string | number, string?][] = [
    ['On hold now', s.onHold],
    ['Holding amount', formatMoney(s.holdingAmount)],
    ['Refundable', formatMoney(s.refundableAmount)],
    ['Non-refundable', formatMoney(s.nonRefundableAmount)],
    ['Expiring in 3 days', s.expiringIn3Days, 'includes today, the last chance to act'],
    ['Expiring in 7 days', s.expiringIn7Days],
    ['Refund requests', s.refundRequests],
    ['Waiting on a manager', s.pendingManagerReview],
    ['Refunded', formatMoney(s.refundedAmount)],
  ];
  return (
    <Grid container spacing={1.5} mb={2}>
      {cards.map(([label, value, hint]) => (
        <Grid item xs={6} sm={4} md={2.4} key={label}>
          <Card variant="outlined" sx={{ height: '100%' }}>
            <CardContent sx={{ py: 1.5 }}>
              <Tooltip title={hint ?? ''}>
                <Typography variant="caption" color="text.secondary">{label}</Typography>
              </Tooltip>
              <Typography variant="h6" fontWeight={800}>{value}</Typography>
            </CardContent>
          </Card>
        </Grid>
      ))}
    </Grid>
  );
}

/** `embedded`: shown as the Holding tab of Booking, which owns the page title. */
export default function HoldingUnitsPage({ embedded = false }: { embedded?: boolean } = {}) {
  const { user } = useAuth();
  const isManager = ['admin', 'super_admin', 'manager'].includes(user?.role ?? '');

  const [rows, setRows] = useState<Holding[]>([]);
  const [summary, setSummary] = useState<HoldingSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [q, setQ] = usePageState<HoldingQuery>('holdings.filters', {});
  const [search, setSearch] = usePageState('holdings.q', '');
  const [open, setOpen] = useState<Holding | null>(null);
  const [extendFor, setExtendFor] = useState<Holding | null>(null);
  const [newLastDay, setNewLastDay] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const [reportsOpen, setReportsOpen] = useState(false);

  const load = useCallback(() => {
    setLoading(true); setLoadError('');
    const query: HoldingQuery = { ...q, ...(search.trim() ? { search: search.trim() } : {}) };
    Promise.all([holdings.list(query), holdings.summary(q.project)])
      .then(([list, sum]) => { setRows(list); setSummary(sum); })
      .catch((e) => { setRows([]); setSummary(null); setLoadError(errMsg(e)); })
      .finally(() => setLoading(false));
  }, [q, search]);
  useEffect(load, [load]);

  const projects = useMemo(
    () => [...new Set(rows.map((r) => r.project).filter(Boolean))].sort(),
    [rows],
  );
  const activeFilters = Object.values(q).filter(Boolean).length + (search.trim() ? 1 : 0);
  const pg = usePagination(rows, 'holdings');

  const doExtend = async () => {
    if (!extendFor) return;
    setBusy(true); setActionError('');
    try {
      await holdings.extend(extendFor.id, { newLastDay, reason });
      setExtendFor(null); setNewLastDay(''); setReason('');
      load();
    } catch (e) { setActionError(errMsg(e)); } finally { setBusy(false); }
  };

  const doDecide = async (row: Holding, decision: string) => {
    // The server requires a reason to cancel, so it is asked for here rather than refused there.
    let note: string | undefined;
    if (decision === 'cancelled') {
      note = window.prompt('Why is this holding being cancelled?') ?? '';
      if (!note.trim()) return; // they dismissed it, or typed nothing: do nothing rather than fail
    }
    setBusy(true); setActionError('');
    try {
      await holdings.decide(row.id, { decision, note });
      setOpen(null);
      load();
    } catch (e) { setActionError(errMsg(e)); } finally { setBusy(false); }
  };

  const download = () => {
    exportCsv(
      ['Holding ID', 'Project', 'Building', 'Room', 'Size', 'Buyer', 'Phone', 'Seller', 'Closer',
        'Agency', 'Agent', 'Holding amount', 'Refundable', 'Start', 'Expiry', 'Days left',
        'Status', 'Refund status', 'Manager', 'Last updated'],
      rows.map((r) => [
        r.holdingNo, r.project, r.building ?? '', r.room, r.unitSize ?? '', r.buyerName,
        r.buyerPhone ?? '', r.sellerName ?? r.sellerId ?? '', r.closerName ?? r.closerId ?? '',
        r.agencyName ?? r.agencyId ?? '', r.agentName ?? '',
        r.holdingAmount ?? 0, r.refundable ? 'Refundable' : 'Non-refundable',
        r.startDate?.slice(0, 10) ?? '', r.lastDay ?? '',
        r.effectiveStatus === 'active' && r.daysRemaining !== null ? r.daysRemaining : '',
        r.effectiveStatus, r.refundStatus, r.managerName ?? r.managerId ?? '', r.updatedAt?.slice(0, 10) ?? '',
      ]),
      `holding-units-${ddmmyy()}.csv`,
    );
  };

  return (
    <Box>
      {!embedded && <PageBreadcrumbs items={[{ label: 'Sales' }, { label: 'Holding Unit Information' }]} />}
      <Stack direction="row" alignItems="center" spacing={1} mb={2} flexWrap="wrap" useFlexGap>
        {!embedded && <EventBusyIcon color="primary" />}
        <Box>
          {!embedded && <Typography variant="h5" fontWeight={800}>Holding Unit Information</Typography>}
          <Typography variant="body2" color="text.secondary">
            Units held for a customer, what was paid, and how long is left.
          </Typography>
        </Box>
        <Box flexGrow={1} />
        <Button size="small" variant="outlined" startIcon={<RefreshIcon />} onClick={load} disabled={loading}>
          Refresh
        </Button>
        <Button size="small" variant="outlined" startIcon={<AssessmentIcon />} onClick={() => setReportsOpen(true)}>
          Reports
        </Button>
        <ExportOnly>
        <Button size="small" variant="outlined" startIcon={<DownloadIcon />} onClick={download} disabled={!rows.length}>
          Export CSV
        </Button>
        </ExportOnly>
      </Stack>

      {actionError && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setActionError('')}>{actionError}</Alert>}

      {loading && !summary ? <CardSkeleton count={5} height={80} /> : summary && <SummaryCards s={summary} />}

      <ResponsiveFilters activeCount={activeFilters} onClear={() => { setQ({}); setSearch(''); }}>
        <Paper sx={{ p: 1.5, mb: 2, borderRadius: 3 }}>
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            <TextField size="small" placeholder="Buyer, phone, email, holding no. or room"
              value={search} onChange={(e) => setSearch(e.target.value)} sx={{ flex: 1, minWidth: 260 }}
              InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }} />
            <TextField select size="small" label="Project" value={q.project ?? ''} sx={{ minWidth: 150 }}
              onChange={(e) => setQ({ ...q, project: e.target.value || undefined })}>
              <MenuItem value="">All projects</MenuItem>
              {projects.map((p) => <MenuItem key={p} value={p}>{p}</MenuItem>)}
            </TextField>
            <TextField select size="small" label="Status" value={q.status ?? ''} sx={{ minWidth: 140 }}
              onChange={(e) => setQ({ ...q, status: e.target.value || undefined })}>
              <MenuItem value="">Any status</MenuItem>
              {STATUSES.map((s) => <MenuItem key={s} value={s}>{s.replace(/_/g, ' ')}</MenuItem>)}
            </TextField>
            <TextField select size="small" label="Refund" value={q.refundStatus ?? ''} sx={{ minWidth: 150 }}
              onChange={(e) => setQ({ ...q, refundStatus: e.target.value || undefined })}>
              <MenuItem value="">Any refund status</MenuItem>
              {REFUND_STATUSES.map((s) => <MenuItem key={s} value={s}>{s.replace(/_/g, ' ')}</MenuItem>)}
            </TextField>
            <TextField select size="small" label="Refundable" value={q.refundable ?? ''} sx={{ minWidth: 140 }}
              onChange={(e) => setQ({ ...q, refundable: e.target.value || undefined })}>
              <MenuItem value="">Either</MenuItem>
              <MenuItem value="true">Refundable</MenuItem>
              <MenuItem value="false">Non-refundable</MenuItem>
            </TextField>
            <TextField select size="small" label="Expiring within" value={q.expiringInDays ?? ''} sx={{ minWidth: 150 }}
              onChange={(e) => setQ({ ...q, expiringInDays: e.target.value || undefined })}>
              <MenuItem value="">Any time</MenuItem>
              <MenuItem value="0">Today</MenuItem>
              <MenuItem value="3">3 days</MenuItem>
              <MenuItem value="7">7 days</MenuItem>
            </TextField>
            <TextField size="small" type="date" label="Started from" value={q.from ?? ''} InputLabelProps={{ shrink: true }}
              onChange={(e) => setQ({ ...q, from: e.target.value || undefined })} />
            <TextField size="small" type="date" label="Started to" value={q.to ?? ''} InputLabelProps={{ shrink: true }}
              onChange={(e) => setQ({ ...q, to: e.target.value || undefined })} />
          </Stack>
        </Paper>
      </ResponsiveFilters>

      {loadError ? (
        <LoadError what="holding units" error={loadError} onRetry={load} />
      ) : loading ? (
        <TableSkeletonBlock rows={8} />
      ) : !rows.length ? (
        <EmptyState
          title="No holding units"
          message={activeFilters ? 'No holding matches these filters.' : 'Nothing is on hold at the moment.'}
        />
      ) : (
        <Paper sx={{ borderRadius: 3, overflowX: 'auto' }}>
          <Table size="small">
            <TableHead>
              <TableRow>
                <RowNoHead />
                {['Holding ID', 'Project', 'Building', 'Room', 'Size', 'Buyer', 'Phone', 'Seller',
                  'Closer', 'Agency', 'Agent', 'Amount', 'Refundable', 'Start', 'Expiry',
                  'Days left', 'Status', 'Refund', 'Manager', 'Updated'].map((h) => (
                    <TableCell key={h} sx={{ whiteSpace: 'nowrap', fontWeight: 700 }}>{h}</TableCell>
                  ))}
              </TableRow>
            </TableHead>
            <TableBody>
              {pg.pageRows.map((r, i) => (
                <TableRow key={r.id} hover sx={{ cursor: 'pointer' }} onClick={() => setOpen(r)}>
                  <RowNoCell n={pg.pager.page * pg.pager.rowsPerPage + i + 1} />
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{r.holdingNo}</TableCell>
                  <TableCell>{r.project}</TableCell>
                  <TableCell>{r.building ?? '—'}</TableCell>
                  <TableCell>{r.room}</TableCell>
                  <TableCell>{r.unitSize ?? '—'}</TableCell>
                  <TableCell>{r.buyerName}</TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{r.buyerPhone ?? '—'}</TableCell>
                  {/* Name when the server resolved one, the id when it could not (the employee or
                      agency is gone), a dash when the field was never filled. Falling back to the
                      id keeps a row findable instead of showing an empty cell. */}
                  <TableCell><HoldingPerson name={r.sellerName} id={r.sellerId} /></TableCell>
                  <TableCell><HoldingPerson name={r.closerName} id={r.closerId} /></TableCell>
                  <TableCell>{r.agencyName ?? r.agencyId ?? '—'}</TableCell>
                  <TableCell>{r.agentName ?? '—'}</TableCell>
                  <TableCell align="right">{r.holdingAmount != null ? formatMoney(r.holdingAmount) : '—'}</TableCell>
                  <TableCell>
                    <Chip size="small" variant="outlined" label={r.refundable ? 'Refundable' : 'Non-refundable'} />
                  </TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{formatDate(r.startDate)}</TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{r.lastDay ? formatDate(r.lastDay) : '—'}</TableCell>
                  <TableCell><RemainingChip row={r} /></TableCell>
                  <TableCell>
                    <Chip size="small" color={statusColour(r.effectiveStatus)}
                      label={r.effectiveStatus.replace(/_/g, ' ')} />
                  </TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{r.refundStatus.replace(/_/g, ' ')}</TableCell>
                  <TableCell><HoldingPerson name={r.managerName} id={r.managerId} /></TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{formatDate(r.updatedAt)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <TablePager {...pg.pager} />
        </Paper>
      )}

      {/* ── one record ── */}
      <Dialog open={!!open} onClose={() => setOpen(null)} fullWidth maxWidth="md">
        {open && (
          <>
            <DialogTitle>
              {open.holdingNo} — {open.project} {open.room}
              <Chip size="small" sx={{ ml: 1 }} color={statusColour(open.effectiveStatus)}
                label={open.effectiveStatus.replace(/_/g, ' ')} />
            </DialogTitle>
            <DialogContent dividers>
              <Grid container spacing={2}>
                {([
                  ['Buyer', open.buyerName],
                  ['Phone', open.buyerPhone ?? '—'],
                  ['Email', open.buyerEmail ?? '—'],
                  ['Quotation', open.quotationNo ? `${open.quotationNo} · ${open.quotationAmount != null ? formatMoney(open.quotationAmount) : ''}` : '—'],
                  ['Agency', open.agencyName ?? open.agencyId ?? '—'],
                  ['Agency contact', open.agencyContact ?? '—'],
                  ['Seller', <HoldingPerson name={open.sellerName} id={open.sellerId} bold />],
                  ['Closer', <HoldingPerson name={open.closerName} id={open.closerId} bold />],
                  ['Manager', <HoldingPerson name={open.managerName} id={open.managerId} bold />],
                  ['Agent', [open.agentName, open.agentPhone, open.agentEmail].filter(Boolean).join(' · ') || '—'],
                  ['Holding amount', open.holdingAmount != null ? formatMoney(open.holdingAmount) : '—'],
                  ['Paid', open.paidAt ? `${formatDate(open.paidAt)} · ${open.paymentMethod ?? ''} ${open.paymentRef ?? ''}` : '—'],
                  ['Refund terms', open.refundTerms ?? '—'],
                  ['Period', `${formatDate(open.startDate)} → ${open.lastDay ? formatDate(open.lastDay) : '—'} (${open.holdDays} days)`],
                  ['Custom duration reason', open.durationReason ?? '—'],
                  ['Selling price', open.sellingPrice != null ? formatMoney(open.sellingPrice) : '—'],
                ] as [string, ReactNode][]).map(([k, v]) => (
                  <Grid item xs={12} sm={6} key={k}>
                    <Typography variant="caption" color="text.secondary">{k}</Typography>
                    <Typography variant="body2" fontWeight={700} component="div">{v}</Typography>
                  </Grid>
                ))}
              </Grid>

              {open.buyerNote && (
                <Alert severity="info" sx={{ mt: 2 }}>{open.buyerNote}</Alert>
              )}

              {/* Sections 4 and 5: the three closing follow-ups and the every-two-days call,
                  in one list because to a seller they are the same conversation. */}
              <Box sx={{ mt: 3 }}>
                <HoldingFollowUps holdingId={open.id} onChanged={load} />
              </Box>

              {/* Section 7: the refund steps. Shown on every holding, not only on one with a
                  request, because recording the request is itself one of the steps. */}
              <Box sx={{ mt: 3 }}>
                <HoldingRefundPanel holdingId={open.id} isManager={isManager} onChanged={load} />
              </Box>

              <Typography variant="subtitle2" fontWeight={800} sx={{ mt: 3, mb: 1 }}>
                Deadline history
              </Typography>
              {open.extensions.length === 0 ? (
                <Typography variant="body2" color="text.secondary">
                  The deadline has never been changed.
                </Typography>
              ) : (
                <Table size="small">
                  <TableHead>
                    <TableRow>
                      {['When', 'From', 'To', 'Reason'].map((h) => (
                        <TableCell key={h} sx={{ fontWeight: 700 }}>{h}</TableCell>
                      ))}
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {open.extensions.map((x) => (
                      <TableRow key={x.id}>
                        <TableCell sx={{ whiteSpace: 'nowrap' }}>{formatDateTime(x.createdAt)}</TableCell>
                        <TableCell sx={{ whiteSpace: 'nowrap' }}>{formatDate(x.fromExpiry)}</TableCell>
                        <TableCell sx={{ whiteSpace: 'nowrap' }}>{formatDate(x.toExpiry)}</TableCell>
                        <TableCell>{x.reason}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </DialogContent>
            <DialogActions sx={{ flexWrap: 'wrap', gap: 1 }}>
              {open.effectiveStatus === 'active' && (
                <>
                  {/* Extending is a manager's decision, so the button is only offered to one -
                      the server refuses it either way. */}
                  {isManager && (
                    <Button onClick={() => { setExtendFor(open); setNewLastDay(open.lastDay ?? ''); }}>
                      Extend deadline
                    </Button>
                  )}
                  <Button color="success" disabled={busy} onClick={() => doDecide(open, 'closed')}>
                    Mark closed
                  </Button>
                  <Button color="error" disabled={busy} onClick={() => doDecide(open, 'cancelled')}>
                    Cancel holding
                  </Button>
                </>
              )}
              <Box flexGrow={1} />
              <Button onClick={() => setOpen(null)}>Close</Button>
            </DialogActions>
          </>
        )}
      </Dialog>

      {/* ── extend ── */}
      <Dialog open={!!extendFor} onClose={() => setExtendFor(null)} fullWidth maxWidth="xs">
        <DialogTitle>Extend {extendFor?.holdingNo}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField type="date" label="New last day" value={newLastDay} fullWidth
              InputLabelProps={{ shrink: true }} onChange={(e) => setNewLastDay(e.target.value)}
              helperText="Must be later than the current deadline — use Cancel to end a holding early" />
            <TextField label="Reason" value={reason} onChange={(e) => setReason(e.target.value)}
              fullWidth multiline minRows={2} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setExtendFor(null)}>Cancel</Button>
          <Button variant="contained" disabled={busy || !newLastDay || !reason.trim()} onClick={doExtend}>
            {busy ? 'Saving…' : 'Extend'}
          </Button>
        </DialogActions>
      </Dialog>

      {/* ── the six reports (section 11) — opened with the list's project filter, so a report
             and the list behind it are never answering different questions. ── */}
      <HoldingReports open={reportsOpen} onClose={() => setReportsOpen(false)} project={q.project} />
    </Box>
  );
}
