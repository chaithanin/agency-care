import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link as RouterLink, useNavigate } from 'react-router-dom';
import {
  Box, Button, Chip, Collapse, IconButton, Link, MenuItem, Paper, Stack, Table, TableBody, TableCell,
  TableContainer, TableHead, TableRow, TextField, Tooltip, Typography,
} from '@mui/material';
import WarningAmberRoundedIcon from '@mui/icons-material/WarningAmberRounded';
import ExpandMoreRoundedIcon from '@mui/icons-material/ExpandMoreRounded';
import OpenInNewRoundedIcon from '@mui/icons-material/OpenInNewRounded';
import DownloadRoundedIcon from '@mui/icons-material/DownloadRounded';
import PictureAsPdfRoundedIcon from '@mui/icons-material/PictureAsPdfRounded';
import { api, errMsg } from '../api/client';
import LoadError from '../components/LoadError';
import EmptyState from '../components/EmptyState';
import TablePager from '../components/TablePager';
import ResponsiveFilters from '../components/ResponsiveFilters';
import SearchField from '../components/SearchField';
import IncompleteNotice from '../components/IncompleteNotice';
import { TableSkeleton } from '../components/Skeletons';
import { usePagination } from '../hooks/usePagination';
import { usePageState } from '../hooks/usePageState';
import { formatDate, formatDateTime, formatMoneyShort } from '../utils/format';
import { groupBySeller, hasSale, SALE_FILTERS } from '../utils/saleStatusGroups';
import { textMatches } from '../utils/textMatch';
import { businessToday } from '../utils/today';
import { buildSaleStatusRows, saleStatusNotes, SALE_STATUS_HEADERS } from '../utils/saleStatusExport';
import { exportSaleStatusPdf } from '../utils/exportSaleStatusPdf';
import { exportCsv } from '../utils/csvExport';
import StaffName from '../components/StaffName';
import { useAuth } from '../auth/AuthContext';
import { ADMIN_ROLES, can } from '../auth/roleAccess';
import { ExportOnly } from '../auth/exportAccess';

/**
 * Sale Status — agencies per salesperson, and what each has booked (owner, 2026-10-26).
 *
 * The owner asked to see all THREE sources side by side rather than pick one, because they answer
 * the same question honestly and differently: CTN is the room's own status, Deal is what the seller
 * entered here, Mango is the contract. The column that matters most is the last one — where they
 * disagree, which nothing in this app could show before.
 *
 * Every counting rule is the server's, printed under the table so the figures can be argued with.
 *
 * ── Grouped by salesperson (owner, 2026-10-27) ──────────────────────────────────────────────────
 *
 * It used to be one flat row per salesperson × agency. A seller with nine agencies was nine rows,
 * so "what is in this seller's book?" took scrolling and arithmetic and a busy seller could
 * straddle a page boundary. Now: one row per salesperson, click to open the agencies underneath,
 * and click an agency to open its own page. The per-agency detail was not summarised away — it is
 * the same twelve columns, moved inside the expansion.
 *
 * Paging is over SELLERS now, not rows, which is the only way a page boundary cannot split a book.
 *
 * Group figures come from the rows the filters leave, so with a filter on, a seller's line
 * describes their matching agencies and not their whole book. The page says so while a filter is
 * active, because a parent total that disagrees with its own visible children is the bug this
 * codebase keeps meeting.
 *
 * ── Live rooms, and dates (2026-12-08: "not correct data, need to sync, search by dates or years") ──
 *
 * The rooms came from status messages the Booking system never sent, so the page said nobody had a
 * booking. They are now read from Booking itself, and the period is the reader's: a year, or From / To.
 */

type MatchRow = {
  saleId: string; saleName: string;
  agencyId: string; agencyCode: string; agencyName: string; agencyStatus: string;
  ctn: { rooms: number; booked: number; latestStatus: string | null; latestAt: string | null };
  deal: { total: number; open: number; won: number; lost: number; value: number; units: number; latestAt: string | null; latestStage: string | null };
  mango: { sales: number; units: number; value: number; latestAt: string | null };
  disagreement: string[];
  transferEligibility: 'not_verified';
};

type Resp = {
  rows: MatchRow[];
  summary: {
    sellers: number; agencies: number; rows: number;
    agenciesWithBooking: number; agenciesWithoutBooking: number;
    roomsBooked: number; roomsHeld: number; mangoSales: number; mangoValue: number; disagreements: number;
  };
  basis: { counting: string; sources: string; booked: string; transfer: string };
  mangoAvailable: boolean;
  sources: {
    booking: { connected: boolean; error: string | null; readAt: string | null };
    mangoSyncedAt: string | null;
    /** Every Mango sale of the period, with the ones that belong to no agency in the rows. */
    mangoSold?: number;
  };
  incomplete: boolean; missing: string[];
};

/** This year and the five before it. */
const YEARS = Array.from({ length: 6 }, (_, i) => String(Number(businessToday().slice(0, 4)) - i));

/**
 * A summary figure that opens its rows (owner, 2026-11-26: "make this dashboard interactive — when I
 * click the number it opens the data"). Every figure here is answered by the table below, so a click
 * sets the filter that produces exactly those rows and opens the sellers they belong to.
 */
const Card = ({ label, value, sub, warn, active, onClick }: {
  label: string; value: string; sub?: string; warn?: boolean; active?: boolean; onClick?: () => void;
}) => (
  <Paper variant="outlined" onClick={onClick} role={onClick ? 'button' : undefined} tabIndex={onClick ? 0 : undefined}
    onKeyDown={onClick ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick(); } } : undefined}
    sx={{
      p: 1.5, minWidth: 140, flex: '1 1 140px', borderLeft: '4px solid', borderColor: warn ? 'warning.main' : 'primary.main',
      cursor: onClick ? 'pointer' : undefined, outline: active ? '2px solid' : undefined, outlineColor: 'primary.main',
      transition: 'background-color .15s', '&:hover': onClick ? { bgcolor: 'action.hover' } : undefined,
    }}>
    <Typography variant="h5" fontWeight={800} color={warn ? 'warning.main' : 'primary.main'}>{value}</Typography>
    <Typography variant="body2" fontWeight={600}>{label}</Typography>
    {sub && <Typography variant="caption" color="text.secondary">{sub}</Typography>}
  </Paper>
);

/** A number in a table cell that opens the records behind it. Zero stays a plain dash. */
const NumLink = ({ n, children, onClick, title }: { n: number; children?: React.ReactNode; onClick: () => void; title: string }) => (
  n ? (
    <Tooltip title={title}>
      <Box component="span" role="link" tabIndex={0}
        onClick={(e) => { e.stopPropagation(); onClick(); }}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.stopPropagation(); onClick(); } }}
        sx={{ color: 'primary.main', fontWeight: 700, cursor: 'pointer', textDecoration: 'underline', textDecorationStyle: 'dotted' }}>
        {children ?? n}
      </Box>
    </Tooltip>
  ) : <>—</>
);

const PARENT_COLS = 11;

export default function SaleStatusPage() {
  const nav = useNavigate();
  const { user } = useAuth();
  const [from, setFrom] = usePageState('saleStatus.from', '');
  const [to, setTo] = usePageState('saleStatus.to', '');
  const [data, setData] = useState<Resp | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = usePageState('saleStatus.q', '');
  const [saleFilter, setSaleFilter] = usePageState('saleStatus.seller', '');
  const [bookingFilter, setBookingFilter] = usePageState('saleStatus.booking', '');
  const [statusFilter, setStatusFilter] = usePageState('saleStatus.status', '');
  const [open, setOpen] = usePageState<Record<string, boolean>>('saleStatus.open', {});

  const asked = useRef(0);
  const load = useCallback(() => {
    if (from && to && from > to) return; // a typed date can pass the picker's limits: wait for a real range
    const mine = ++asked.current;        // a year chosen after another answers for itself, whichever arrives first
    setLoading(true); setErr(null);
    api.get<Resp>('/reports/sale-agency-status', { params: { ...(from ? { from } : {}), ...(to ? { to } : {}) } })
      .then((r) => { if (mine === asked.current) setData(r.data); })
      .catch((e) => { if (mine === asked.current) setErr(errMsg(e)); })
      .finally(() => { if (mine === asked.current) setLoading(false); });
  }, [from, to]);
  useEffect(() => { load(); }, [load]);
  const year = !from && !to ? 'all' : YEARS.find((y) => from === `${y}-01-01` && to === `${y}-12-31`) ?? 'custom';
  const pickYear = (y: string) => {
    if (y === 'all') { setFrom(''); setTo(''); } else if (y !== 'custom') { setFrom(`${y}-01-01`); setTo(`${y}-12-31`); }
  };

  const rows = data?.rows ?? [];
  const sellers = useMemo(() => [...new Set(rows.map((r) => r.saleName))].sort(), [rows]);

  const filtered = useMemo(() => rows.filter((r) => {
    if (saleFilter && r.saleName !== saleFilter) return false;
    if (statusFilter && r.agencyStatus !== statusFilter) return false;
    if (bookingFilter && !SALE_FILTERS[bookingFilter].test(r)) return false;
    return textMatches([
      r.agencyName, r.agencyCode, r.saleName, r.agencyStatus, r.ctn.latestStatus, r.deal.latestStage, hasSale(r) ? 'with sale' : 'no sale',
      ...r.disagreement, ...[r.ctn.latestAt, r.deal.latestAt, r.mango.latestAt].map((d) => d && formatDate(d)),
    ], q);
  }), [rows, saleFilter, statusFilter, bookingFilter, q]);

  const groups = useMemo(() => groupBySeller(filtered), [filtered]);
  const pg = usePagination(groups, 'sale-status');
  const hasFilter = !!(q || saleFilter || bookingFilter || statusFilter);
  const clear = () => { setQ(''); setSaleFilter(''); setBookingFilter(''); setStatusFilter(''); };

  // One match needs no click to be useful. More than one, and opening them all is the user's call.
  const soleGroup = groups.length === 1 ? groups[0].saleId : null;
  useEffect(() => { if (soleGroup) setOpen((o) => ({ ...o, [soleGroup]: true })); }, [soleGroup]);

  const allOpen = pg.pageRows.length > 0 && pg.pageRows.every((g) => open[g.saleId]);
  const toggleAll = () => {
    const next = { ...open };
    for (const g of pg.pageRows) next[g.saleId] = !allOpen;
    setOpen(next);
  };

  // Both exports take the GROUPS, which are built from the filtered rows — so a file is exactly
  // what is on screen, and the notes say so when a filter is on. Every page, not just the one being
  // paged: an export that silently stopped at 25 rows would be the capped-total bug in file form.
  const exportMeta = () => ({
    filtered: hasFilter,
    sellers: groups.length,
    agencyRows: filtered.length,
    basis: data ? [data.basis.counting, data.basis.sources, data.basis.booked, data.basis.transfer] : [],
    dates: from || to ? `${from ? formatDate(from) : 'the start'} – ${to ? formatDate(to) : 'today'}` : 'all dates',
  });
  const onExportPdf = () => {
    if (!groups.length) return;
    exportSaleStatusPdf(buildSaleStatusRows(groups, formatDate), exportMeta());
  };
  const onExportCsv = () => {
    if (!groups.length) return;
    const meta = exportMeta();
    const rows = buildSaleStatusRows(groups, formatDate).map((r) => r.cells);
    // the notes ride along after a blank line, so the file still explains itself next week
    exportCsv([...SALE_STATUS_HEADERS], [...rows, [], ...saleStatusNotes(meta).map((n) => [n])], 'sale-status');
  };

  /** A summary card: set the filter that yields its rows, open every seller they belong to, show the table. */
  const showRows = (booking: string) => {
    setQ(''); setSaleFilter(''); setStatusFilter(''); setBookingFilter(booking);
    const ids = new Set(rows.filter((r) => !booking || SALE_FILTERS[booking].test(r)).map((r) => r.saleId));
    setOpen(Object.fromEntries([...ids].map((id) => [id, booking !== ''])));
    pg.pager.onPageChange(null, 0);
    setTimeout(() => document.getElementById('sale-status-table')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  };
  // the agency's own records: the Deals board filtered to it, or its Booking / Mango tab
  const openDeals = (agencyId: string) => nav(`/deals?agencyId=${encodeURIComponent(agencyId)}`);
  const openTab = (agencyId: string, tab: string) => nav(`/agencies/${agencyId}?tab=${encodeURIComponent(tab)}`);

  return (
    <Box>
      {data && !err && (
        // the figures of the dates before stay up, faded, until the new ones have loaded
        <Stack direction="row" sx={{ opacity: loading ? 0.5 : 1 }} gap={1.5} flexWrap="wrap" useFlexGap mb={2}>
          <Card label="Salespeople" value={String(data.summary.sellers)} onClick={() => showRows('')} active={!hasFilter} />
          {/* distinct, and it says so — the rows below are more when an agency has several sellers */}
          <Card label="Agencies" value={String(data.summary.agencies)} sub={`${data.summary.rows} rows — an agency can have several sellers`}
            onClick={() => showRows('')} />
          <Card label="With a sale" value={String(data.summary.agenciesWithBooking)} sub="in Booking, our deals or Mango"
            onClick={() => showRows('with')} active={bookingFilter === 'with'} />
          <Card label="Without a sale" value={String(data.summary.agenciesWithoutBooking)}
            onClick={() => showRows('without')} active={bookingFilter === 'without'} />
          <Card label="Rooms booked" value={String(data.summary.roomsBooked)} sub="in Booking, through these agencies"
            onClick={() => showRows('booked')} active={bookingFilter === 'booked'} />
          <Card label="On hold or reserved" value={String(data.summary.roomsHeld)} sub="in Booking now, not sold yet"
            onClick={() => showRows('held')} active={bookingFilter === 'held'} />
          <Card label="Sold in Mango" value={String(data.summary.mangoSales)} sub={formatMoneyShort(data.summary.mangoValue)}
            onClick={() => showRows('mango')} active={bookingFilter === 'mango'} />
          <Card label="Disagreements" value={String(data.summary.disagreements)} sub="the three sources differ" warn={data.summary.disagreements > 0}
            onClick={() => showRows('disagree')} active={bookingFilter === 'disagree'} />
        </Stack>
      )}

      {!err && data?.incomplete && <IncompleteNotice missing={data.missing} onReload={load} />}
      {data && (
        <Typography variant="body2" color="text.secondary" mb={1.5}>
          {data.sources.booking.error ? <Box component="span" color="error.main">Booking could not be read, so its rooms may be missing. </Box>
            : !data.sources.booking.connected ? 'The Booking system is not connected, so its rooms are not shown. '
              : `Booking read ${formatDateTime(data.sources.booking.readAt)}. `}
          {data.sources.mangoSyncedAt && `Mango read ${formatDateTime(data.sources.mangoSyncedAt)}. `}
          {can(user, ADMIN_ROLES) && (data.sources.mangoSold ?? 0) > data.summary.mangoSales && (
            <>
              Mango has {data.sources.mangoSold} sales in these dates; {(data.sources.mangoSold ?? 0) - data.summary.mangoSales} of them belong to no agency in this list.{' '}
              <Link component={RouterLink} to="/bookings/sold">See every sale</Link>
            </>
          )}
        </Typography>
      )}

      {data && !data.mangoAvailable && (
        <Paper variant="outlined" sx={{ p: 1.5, mb: 2, borderLeft: '4px solid', borderColor: 'warning.main' }}>
          <Typography variant="body2" fontWeight={700}>Mango figures are not available</Typography>
          <Typography variant="caption" color="text.secondary">
            The Mango column is empty for a reason that has nothing to do with these agencies — the cached
            Mango table is empty or the credentials are not set. It is not evidence that nothing was sold.
          </Typography>
        </Paper>
      )}

      <Paper variant="outlined" sx={{ p: 1.5, borderRadius: 2, mb: 2 }}>
        <Stack direction="row" gap={1} flexWrap="wrap" alignItems="center">
          <SearchField value={q} onChange={setQ} placeholder="Search agency, salesperson, status or date" width="min(320px, 100%)" />
          <TextField select size="small" label="Year" value={year} onChange={(e) => pickYear(e.target.value)} sx={{ minWidth: 130 }}>
            <MenuItem value="all">All years</MenuItem>
            {YEARS.map((y) => <MenuItem key={y} value={y}>{y}</MenuItem>)}
            {year === 'custom' && <MenuItem value="custom">Chosen dates</MenuItem>}
          </TextField>
          <TextField size="small" type="date" label="From" value={from} onChange={(e) => setFrom(e.target.value)}
            InputLabelProps={{ shrink: true }} inputProps={{ max: to || undefined }} sx={{ width: 150 }} />
          <TextField size="small" type="date" label="To" value={to} onChange={(e) => setTo(e.target.value)}
            InputLabelProps={{ shrink: true }} inputProps={{ min: from || undefined }} sx={{ width: 150 }} />
          <ResponsiveFilters activeCount={[saleFilter, bookingFilter, statusFilter].filter(Boolean).length} onClear={clear}>
            <Stack direction="row" gap={1} flexWrap="wrap" sx={{ display: { xs: 'flex', md: 'contents' } }}>
              <TextField select size="small" label="Salesperson" value={saleFilter}
                onChange={(e) => setSaleFilter(e.target.value)} sx={{ minWidth: 160 }}>
                <MenuItem value="">All</MenuItem>
                {sellers.map((s) => <MenuItem key={s} value={s}>{s}</MenuItem>)}
              </TextField>
              <TextField select size="small" label="Sale" value={bookingFilter}
                onChange={(e) => setBookingFilter(e.target.value)} sx={{ minWidth: 170 }}>
                <MenuItem value="">All</MenuItem>
                {Object.entries(SALE_FILTERS).map(([key, f]) => <MenuItem key={key} value={key}>{f.label}</MenuItem>)}
              </TextField>
              <TextField select size="small" label="Agency status" value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)} sx={{ minWidth: 140 }}>
                <MenuItem value="">All</MenuItem>
                {[...new Set(rows.map((r) => r.agencyStatus))].sort().map((s) => <MenuItem key={s} value={s}>{s}</MenuItem>)}
              </TextField>
            </Stack>
          </ResponsiveFilters>
        </Stack>
      </Paper>

      {err ? <LoadError what="the sale status report" error={err} onRetry={load} /> : (
      <>
      <Stack direction="row" alignItems="center" justifyContent="space-between" flexWrap="wrap" gap={1} mb={1}>
        <Typography variant="caption" color="text.secondary">
          {hasFilter
            // Said plainly, because a seller's line is NOT their whole book while this is on
            ? `${groups.length} salespeople · figures below describe the ${filtered.length} matching agencies, not each seller's whole book`
            : `${groups.length} salespeople · ${filtered.length} agency rows · click a name to open its agencies`}
        </Typography>
        <Stack direction="row" gap={1} alignItems="center">
          {groups.length > 0 && (
            <Button size="small" onClick={toggleAll}>{allOpen ? 'Collapse all' : 'Expand all'}</Button>
          )}
          {/* CSV rather than .xlsx (owner, 2026-10-27): no spreadsheet library is installed and the
              file opens in Excel either way. Counts and money are exported as NUMBERS so the
              columns can be summed — which is most of why anyone exports a report at all. */}
          <ExportOnly>
          <Button size="small" variant="outlined" startIcon={<DownloadRoundedIcon />}
            disabled={!groups.length} onClick={onExportCsv}>Export CSV</Button>
          <Button size="small" variant="outlined" startIcon={<PictureAsPdfRoundedIcon />}
            disabled={!groups.length} onClick={onExportPdf}>Export PDF</Button>
          </ExportOnly>
        </Stack>
      </Stack>

      <TableContainer id="sale-status-table" component={Paper} variant="outlined" sx={{ borderRadius: 2, overflowX: 'auto', scrollMarginTop: 80 }}>
        <Table size="small" stickyHeader>
          <TableHead>
            <TableRow sx={{ '& th': { fontWeight: 700, whiteSpace: 'nowrap' } }}>
              <TableCell sx={{ width: 44 }} />
              <TableCell>Salesperson</TableCell>
              <TableCell align="center">Agencies</TableCell>
              <TableCell>Statuses</TableCell>
              <TableCell align="center">With a sale</TableCell>
              <TableCell align="center">Deals</TableCell>
              <TableCell align="center">Won</TableCell>
              <TableCell align="right">Deal value</TableCell>
              <TableCell align="center">Mango</TableCell>
              <TableCell align="right">Mango value</TableCell>
              <TableCell>Agreement</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {loading ? <TableSkeleton cols={PARENT_COLS} /> : pg.pageRows.map((g) => {
              const isOpen = !!open[g.saleId];
              return (
                <Fragment key={g.saleId}>
                  <TableRow
                    hover
                    sx={{ cursor: 'pointer', '& > td': { borderBottom: isOpen ? 'none' : undefined } }}
                    onClick={() => setOpen((o) => ({ ...o, [g.saleId]: !o[g.saleId] }))}
                  >
                    <TableCell>
                      <IconButton size="small" aria-label={isOpen ? 'Hide agencies' : 'Show agencies'}>
                        <ExpandMoreRoundedIcon
                          sx={{ fontSize: 20, transition: 'transform .15s', transform: isOpen ? 'rotate(180deg)' : 'none' }}
                        />
                      </IconButton>
                    </TableCell>
                    <TableCell>
                      {/* Despite the name, `saleId` here is an EMPLOYEE id: the sellers are read from prisma.employee. */}
                      <StaffName name={g.saleName} employeeId={g.saleId} bold />
                      <Typography variant="caption" color="text.secondary">
                        {g.ctnBooked > 0 ? `${g.ctnBooked} rooms booked` : 'no rooms booked'}
                      </Typography>
                    </TableCell>
                    <TableCell align="center">
                      <Typography variant="body2" fontWeight={700}>{g.agencies}</Typography>
                    </TableCell>
                    <TableCell>
                      {/* "which statuses, and how many of each" — commonest first */}
                      <Stack direction="row" gap={0.5} flexWrap="wrap" useFlexGap>
                        {g.statuses.map((s) => (
                          <Chip key={s.status} size="small" variant="outlined" label={`${s.status} ${s.count}`} />
                        ))}
                      </Stack>
                    </TableCell>
                    <TableCell align="center">
                      {g.agenciesWithBooking > 0
                        ? <Chip size="small" color="success" label={`${g.agenciesWithBooking} / ${g.agencies}`} />
                        : <Typography variant="caption" color="text.secondary">0 / {g.agencies}</Typography>}
                    </TableCell>
                    <TableCell align="center">{g.deals || '—'}</TableCell>
                    <TableCell align="center">{g.dealsWon || '—'}</TableCell>
                    <TableCell align="right">{g.dealValue > 0 ? formatMoneyShort(g.dealValue) : '—'}</TableCell>
                    <TableCell align="center">{g.mangoSales || '—'}</TableCell>
                    <TableCell align="right">{g.mangoValue > 0 ? formatMoneyShort(g.mangoValue) : '—'}</TableCell>
                    <TableCell>
                      {g.disagreements === 0 ? (
                        <Typography variant="caption" color="success.main">all agree</Typography>
                      ) : (
                        <Stack direction="row" alignItems="center" spacing={0.5}>
                          <WarningAmberRoundedIcon sx={{ fontSize: 14, color: 'warning.main' }} />
                          <Typography variant="caption" color="warning.main" noWrap>
                            {g.disagreements} of {g.agencies}
                          </Typography>
                        </Stack>
                      )}
                    </TableCell>
                  </TableRow>

                  <TableRow>
                    <TableCell colSpan={PARENT_COLS} sx={{ py: 0, borderBottom: isOpen ? undefined : 'none' }}>
                      <Collapse in={isOpen} unmountOnExit>
                        <Box sx={{ py: 1.5, pl: { xs: 0, sm: 2 } }}>
                          <Typography variant="caption" color="text.secondary" display="block" mb={0.5}>
                            {g.agencies} {g.agencies === 1 ? 'agency' : 'agencies'} — click one to open it
                          </Typography>
                          <TableContainer sx={{ overflowX: 'auto' }}>
                            <Table size="small">
                              <TableHead>
                                <TableRow sx={{ '& th': { fontWeight: 700, whiteSpace: 'nowrap' } }}>
                                  <TableCell>Agency</TableCell>
                                  <TableCell>Status</TableCell>
                                  <TableCell align="center">CTN rooms</TableCell>
                                  <TableCell align="center">Booked</TableCell>
                                  <TableCell align="center">Deals</TableCell>
                                  <TableCell align="center">Won</TableCell>
                                  <TableCell align="right">Deal value</TableCell>
                                  <TableCell align="center">Mango</TableCell>
                                  <TableCell align="right">Mango value</TableCell>
                                  <TableCell>Latest</TableCell>
                                  <TableCell>Agreement</TableCell>
                                  <TableCell>Transfer</TableCell>
                                </TableRow>
                              </TableHead>
                              <TableBody>
                                {g.rows.map((r) => (
                                  <TableRow
                                    key={r.agencyId}
                                    hover
                                    sx={{ cursor: 'pointer' }}
                                    onClick={() => nav(`/agencies/${r.agencyId}`)}
                                  >
                                    <TableCell>
                                      <Tooltip title="Open this agency">
                                        <Stack direction="row" alignItems="center" spacing={0.5}>
                                          <Box>
                                            <Typography variant="body2" fontWeight={600} color="primary.main" noWrap
                                              sx={{ textDecoration: 'underline', textDecorationStyle: 'dotted' }}>
                                              {r.agencyName}
                                            </Typography>
                                            <Typography variant="caption" color="text.secondary">{r.agencyCode}</Typography>
                                          </Box>
                                          <OpenInNewRoundedIcon sx={{ fontSize: 13, color: 'text.disabled' }} />
                                        </Stack>
                                      </Tooltip>
                                    </TableCell>
                                    <TableCell><Chip size="small" variant="outlined" label={r.agencyStatus} /></TableCell>
                                    <TableCell align="center">{r.ctn.rooms || '—'}</TableCell>
                                    <TableCell align="center">
                                      {r.ctn.booked > 0
                                        ? <Chip size="small" color="success" label={r.ctn.booked} title="Open the units sold, on the agency's Booking tab"
                                            onClick={(e) => { e.stopPropagation(); openTab(r.agencyId, 'Booking'); }} />
                                        : '—'}
                                    </TableCell>
                                    <TableCell align="center"><NumLink n={r.deal.total} title="Open this agency's deals" onClick={() => openDeals(r.agencyId)} /></TableCell>
                                    <TableCell align="center"><NumLink n={r.deal.won} title="Open this agency's deals" onClick={() => openDeals(r.agencyId)} /></TableCell>
                                    <TableCell align="right">{r.deal.value > 0 ? formatMoneyShort(r.deal.value) : '—'}</TableCell>
                                    <TableCell align="center"><NumLink n={r.mango.sales} title="Open the agency's Mango sales" onClick={() => openTab(r.agencyId, 'Mango Sales')} /></TableCell>
                                    <TableCell align="right">{r.mango.value > 0 ? formatMoneyShort(r.mango.value) : '—'}</TableCell>
                                    <TableCell>
                                      <Typography variant="caption" color="text.secondary" noWrap>
                                        {r.ctn.latestAt ? `${r.ctn.latestStatus} ${formatDate(r.ctn.latestAt)}` : (r.deal.latestAt ? `${r.deal.latestStage} ${formatDate(r.deal.latestAt)}` : '—')}
                                      </Typography>
                                    </TableCell>
                                    <TableCell>
                                      {r.disagreement.length === 0 ? (
                                        <Typography variant="caption" color="success.main">agree</Typography>
                                      ) : (
                                        <Tooltip title={r.disagreement.join(' · ')}>
                                          <Stack direction="row" alignItems="center" spacing={0.5}>
                                            <WarningAmberRoundedIcon sx={{ fontSize: 14, color: 'warning.main' }} />
                                            <Typography variant="caption" color="warning.main" noWrap>
                                              {r.disagreement[0]}{r.disagreement.length > 1 ? ` +${r.disagreement.length - 1}` : ''}
                                            </Typography>
                                          </Stack>
                                        </Tooltip>
                                      )}
                                    </TableCell>
                                    {/* The system has no room-transfer concept at all, so this never claims otherwise */}
                                    <TableCell><Typography variant="caption" color="text.disabled">Not verified</Typography></TableCell>
                                  </TableRow>
                                ))}
                              </TableBody>
                            </Table>
                          </TableContainer>
                        </Box>
                      </Collapse>
                    </TableCell>
                  </TableRow>
                </Fragment>
              );
            })}
          </TableBody>
        </Table>
        {!loading && groups.length === 0 && (
          <EmptyState
            title={hasFilter ? 'No matching salespeople' : 'No agencies assigned yet'}
            message={hasFilter ? 'Try other search words or clear the filters.' : 'Agencies assigned to a salesperson appear here.'}
          />
        )}
        <TablePager {...pg.pager} />
      </TableContainer>
      </>
      )}

      {data && (
        <Paper variant="outlined" sx={{ p: 1.5, mt: 2, borderRadius: 2 }}>
          {[data.basis.counting, data.basis.sources, data.basis.booked, data.basis.transfer].map((line) => (
            <Typography key={line.slice(0, 24)} variant="caption" color="text.secondary" display="block" mb={0.5}>
              {line}
            </Typography>
          ))}
        </Paper>
      )}
    </Box>
  );
}
