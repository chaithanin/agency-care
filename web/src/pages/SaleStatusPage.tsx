import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Box, Chip, MenuItem, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead,
  TableRow, TextField, Tooltip, Typography,
} from '@mui/material';
import WarningAmberRoundedIcon from '@mui/icons-material/WarningAmberRounded';
import { api, errMsg } from '../api/client';
import LoadError from '../components/LoadError';
import EmptyState from '../components/EmptyState';
import TablePager from '../components/TablePager';
import ResponsiveFilters from '../components/ResponsiveFilters';
import { TableSkeleton } from '../components/Skeletons';
import { usePagination } from '../hooks/usePagination';
import { formatDate, formatMoneyShort } from '../utils/format';

/**
 * Sale Status — agencies per salesperson, and what each has booked (owner, 2026-10-26).
 *
 * The owner asked to see all THREE sources side by side rather than pick one, because they answer
 * the same question honestly and differently: CTN is the room's own status, Deal is what the seller
 * entered here, Mango is the contract. The column that matters most is the last one — where they
 * disagree, which nothing in this app could show before.
 *
 * Every counting rule is the server's, printed under the table so the figures can be argued with.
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
    roomsBooked: number; disagreements: number;
  };
  basis: { counting: string; sources: string; booked: string; transfer: string };
  mangoAvailable: boolean;
};

const Card = ({ label, value, sub, warn }: { label: string; value: string; sub?: string; warn?: boolean }) => (
  <Paper variant="outlined" sx={{ p: 1.5, minWidth: 140, flex: '1 1 140px', borderLeft: '4px solid', borderColor: warn ? 'warning.main' : 'primary.main' }}>
    <Typography variant="h5" fontWeight={800} color={warn ? 'warning.main' : 'primary.main'}>{value}</Typography>
    <Typography variant="body2" fontWeight={600}>{label}</Typography>
    {sub && <Typography variant="caption" color="text.secondary">{sub}</Typography>}
  </Paper>
);

export default function SaleStatusPage() {
  const [data, setData] = useState<Resp | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [saleFilter, setSaleFilter] = useState('');
  const [bookingFilter, setBookingFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');

  const load = useCallback(() => {
    setLoading(true); setErr(null);
    api.get<Resp>('/reports/sale-agency-status')
      .then((r) => setData(r.data))
      .catch((e) => setErr(errMsg(e)))
      .finally(() => setLoading(false));
  }, []);
  useEffect(() => { load(); }, [load]);

  const rows = data?.rows ?? [];
  const sellers = useMemo(() => [...new Set(rows.map((r) => r.saleName))].sort(), [rows]);

  const filtered = useMemo(() => rows.filter((r) => {
    if (saleFilter && r.saleName !== saleFilter) return false;
    if (statusFilter && r.agencyStatus !== statusFilter) return false;
    if (bookingFilter === 'with' && r.ctn.booked === 0) return false;
    if (bookingFilter === 'without' && r.ctn.booked > 0) return false;
    if (bookingFilter === 'disagree' && r.disagreement.length === 0) return false;
    if (q.trim()) {
      const hay = `${r.agencyName} ${r.agencyCode} ${r.saleName}`.toLowerCase();
      if (!hay.includes(q.trim().toLowerCase())) return false;
    }
    return true;
  }), [rows, saleFilter, statusFilter, bookingFilter, q]);

  const pg = usePagination(filtered, 'sale-status');
  const hasFilter = !!(q || saleFilter || bookingFilter || statusFilter);
  const clear = () => { setQ(''); setSaleFilter(''); setBookingFilter(''); setStatusFilter(''); };

  if (err) return <LoadError what="the sale status report" error={err} onRetry={load} />;

  return (
    <Box>
      {data && (
        <Stack direction="row" gap={1.5} flexWrap="wrap" useFlexGap mb={2}>
          <Card label="Salespeople" value={String(data.summary.sellers)} />
          {/* distinct, and it says so — the rows below are more when an agency has several sellers */}
          <Card label="Agencies" value={String(data.summary.agencies)} sub={`${data.summary.rows} rows — an agency can have several sellers`} />
          <Card label="With a booking" value={String(data.summary.agenciesWithBooking)} sub="a room Booked in CTN" />
          <Card label="Without" value={String(data.summary.agenciesWithoutBooking)} />
          <Card label="Rooms booked" value={String(data.summary.roomsBooked)} />
          <Card label="Disagreements" value={String(data.summary.disagreements)} sub="the three sources differ" warn={data.summary.disagreements > 0} />
        </Stack>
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
          <TextField size="small" value={q} onChange={(e) => setQ(e.target.value)}
            placeholder="Search — agency or salesperson" sx={{ flex: 1, minWidth: { xs: '100%', sm: 240 } }} />
          <ResponsiveFilters activeCount={[saleFilter, bookingFilter, statusFilter].filter(Boolean).length} onClear={clear}>
            <Stack direction="row" gap={1} flexWrap="wrap" sx={{ display: { xs: 'flex', md: 'contents' } }}>
              <TextField select size="small" label="Salesperson" value={saleFilter}
                onChange={(e) => setSaleFilter(e.target.value)} sx={{ minWidth: 160 }}>
                <MenuItem value="">All</MenuItem>
                {sellers.map((s) => <MenuItem key={s} value={s}>{s}</MenuItem>)}
              </TextField>
              <TextField select size="small" label="Booking" value={bookingFilter}
                onChange={(e) => setBookingFilter(e.target.value)} sx={{ minWidth: 170 }}>
                <MenuItem value="">All</MenuItem>
                <MenuItem value="with">Has a booked room</MenuItem>
                <MenuItem value="without">No booked room</MenuItem>
                <MenuItem value="disagree">Sources disagree</MenuItem>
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

      <TableContainer component={Paper} variant="outlined" sx={{ borderRadius: 2, overflowX: 'auto' }}>
        <Table size="small" stickyHeader>
          <TableHead>
            <TableRow sx={{ '& th': { fontWeight: 700, whiteSpace: 'nowrap' } }}>
              <TableCell>Salesperson</TableCell>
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
            {loading ? <TableSkeleton cols={13} /> : pg.pageRows.map((r) => (
              <TableRow key={`${r.saleId}|${r.agencyId}`} hover>
                <TableCell>{r.saleName}</TableCell>
                <TableCell>
                  <Typography variant="body2" fontWeight={600} noWrap>{r.agencyName}</Typography>
                  <Typography variant="caption" color="text.secondary">{r.agencyCode}</Typography>
                </TableCell>
                <TableCell><Chip size="small" variant="outlined" label={r.agencyStatus} /></TableCell>
                <TableCell align="center">{r.ctn.rooms || '—'}</TableCell>
                <TableCell align="center">
                  {r.ctn.booked > 0 ? <Chip size="small" color="success" label={r.ctn.booked} /> : '—'}
                </TableCell>
                <TableCell align="center">{r.deal.total || '—'}</TableCell>
                <TableCell align="center">{r.deal.won || '—'}</TableCell>
                <TableCell align="right">{r.deal.value > 0 ? formatMoneyShort(r.deal.value) : '—'}</TableCell>
                <TableCell align="center">{r.mango.sales || '—'}</TableCell>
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
        {!loading && filtered.length === 0 && (
          <EmptyState
            title={hasFilter ? 'No matching rows' : 'No agencies assigned yet'}
            message={hasFilter ? 'Try other search words or clear the filters.' : 'Agencies assigned to a salesperson appear here.'}
          />
        )}
        <TablePager {...pg.pager} />
      </TableContainer>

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
