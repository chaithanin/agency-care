import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Alert, Box, Button, Chip, Paper, Stack, Tab, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TableSortLabel, Tabs,
  TextField, Tooltip, Typography,
} from '@mui/material';
import InsightsRoundedIcon from '@mui/icons-material/InsightsRounded';
import DownloadRoundedIcon from '@mui/icons-material/DownloadRounded';
import { api, errMsg } from '../api/client';
import { useRealtime } from '../realtime/realtime';
import { formatDateTime, formatMoney, formatMoneyShort } from '../utils/format';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import { TableSkeleton } from '../components/Skeletons';

interface ActivityRow {
  key: string;
  agencyId: string | null;
  agencyCode: string | null;
  agencyName: string;
  matched: boolean;
  logins: number;
  priceListDownloads: number;
  quotationsIssued: number;
  quotationsDownloaded: number;
  discountRequests: number;
  bookings: number;
  firstLoginAt: string | null;
  lastLoginAt: string | null;
  lastActivityAt: string | null;
  discount: { pending: number; approved: number; adjusted: number; rejected: number };
  /** Monthly report only (B-01..B-07). */
  value?: ValueMetrics;
  /** Booking accounts of this agency that are suspended right now (C-08). */
  suspendedAccounts?: SuspendedAccount[];
}
interface SuspendedAccount { userId: string; name: string; since: string; reason: string | null; by: string | null }
interface ValueMetrics {
  quotationValue: number;
  requestedDiscount: number;
  approvedDiscount: number;
  avgDiscountPct: number | null;
  bookingsFromQuotes: number;
  conversionPct: number | null;
  bookingValue: number;
}
interface Totals extends Omit<ActivityRow, 'key' | 'agencyId' | 'agencyCode' | 'agencyName' | 'matched' | 'firstLoginAt' | 'lastLoginAt' | 'lastActivityAt' | 'suspendedAccounts'> {
  agencies: number;
}
type ChangeKey = 'quotationsIssued' | 'bookings' | 'quotationValue' | 'approvedDiscount' | 'bookingValue';
interface Summary {
  from?: string; to?: string; month?: string;
  rows: ActivityRow[];
  totals: Totals;
  quoteToBookingDays?: number;
  change?: ({ month: string } & Record<ChangeKey, number | null>) | null;
}

/** Monthly columns that can be sorted (B-08). Default = booking value. */
const SORTS = {
  bookingValue: (r: ActivityRow) => r.value?.bookingValue ?? 0,
  quotationValue: (r: ActivityRow) => r.value?.quotationValue ?? 0,
  approvedDiscount: (r: ActivityRow) => r.value?.approvedDiscount ?? 0,
  bookingsFromQuotes: (r: ActivityRow) => r.value?.bookingsFromQuotes ?? 0,
  conversionPct: (r: ActivityRow) => r.value?.conversionPct ?? -1,
  bookings: (r: ActivityRow) => r.bookings,
  quotationsIssued: (r: ActivityRow) => r.quotationsIssued,
} as const;
type SortKey = keyof typeof SORTS;

const pct = (n: number | null | undefined) => (n == null ? '—' : `${n.toLocaleString('en-US', { maximumFractionDigits: 1 })}%`);

/** "+12% vs Nov" — nothing when last month was zero. */
function ChangeNote({ value, month }: { value: number | null | undefined; month?: string }) {
  if (value == null || !month) return null;
  const label = new Date(`${month}-01T00:00:00Z`).toLocaleString('en-US', { month: 'short', timeZone: 'UTC' });
  return (
    <Typography variant="caption" color={value > 0 ? 'success.main' : value < 0 ? 'error.main' : 'text.secondary'}>
      {value > 0 ? '+' : ''}{pct(value)} vs {label}
    </Typography>
  );
}
interface EventRow {
  id: string;
  kind: string;
  occurredAt: string;
  status: string;
  project: string;
  roomCode: string;
  price: string | null;
  agencyRef: string | null;
  agency: { id: string; code: string | null; name: string } | null;
  byUser: string | null;
  quotationNo: string | null;
  customerName: string | null;
  discount: number | null;
  format: string | null;
}

/** Today in Asia/Bangkok (UTC+7, no DST). */
const bangkokToday = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
const bangkokThisMonth = () => bangkokToday().slice(0, 7);
const bangkokTime = (iso: string | null) => iso
  ? new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' })
  : '—';

const KIND_LABEL: Record<string, { label: string; color: 'default' | 'primary' | 'secondary' | 'info' | 'success' | 'warning' }> = {
  'agency.login': { label: 'Login', color: 'default' },
  'agency.pricelist_downloaded': { label: 'Price list', color: 'info' },
  'agency.quotation_issued': { label: 'Quotation issued', color: 'primary' },
  'agency.quotation_downloaded': { label: 'Quotation downloaded', color: 'secondary' },
  'agency.discount_requested': { label: 'Discount request', color: 'warning' },
  booking: { label: 'Booking', color: 'success' },
};

const EVENT_TYPES = [
  { value: '', label: 'All activity' },
  { value: 'agency.login', label: 'Logins' },
  { value: 'agency.pricelist_downloaded', label: 'Price list downloads' },
  { value: 'agency.quotation_issued', label: 'Quotations issued' },
  { value: 'agency.quotation_downloaded', label: 'Quotations downloaded' },
  { value: 'agency.discount_requested', label: 'Discount requests' },
  { value: 'booking', label: 'Bookings' },
];

function AgencyCell({ r }: { r: Pick<ActivityRow, 'agencyName' | 'agencyCode' | 'matched'> & Partial<Pick<ActivityRow, 'suspendedAccounts'>> }) {
  const suspended = r.suspendedAccounts ?? [];
  return (
    <>
      <Typography variant="body2" fontWeight={700}>{r.agencyName}</Typography>
      <Stack direction="row" spacing={0.5} alignItems="center" flexWrap="wrap" useFlexGap>
        {r.agencyCode && <Typography variant="caption" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>{r.agencyCode}</Typography>}
        {!r.matched && <Chip size="small" variant="outlined" color="warning" label="Not matched" />}
        {suspended.length > 0 && (
          <Tooltip title={suspended.map((a) => `${a.name}: suspended ${formatDateTime(a.since)}${a.by ? ` by ${a.by}` : ''}${a.reason ? ` — ${a.reason}` : ''}`).join('\n')}>
            <Chip size="small" color="error" label={suspended.length === 1 ? 'Suspended' : `${suspended.length} suspended`} />
          </Tooltip>
        )}
      </Stack>
    </>
  );
}

/**
 * Agency activity from Booking (AC-04, AC-06, AC-07): what each agency did for a day or a date
 * range — logins, price list downloads, quotations, discount requests and bookings — plus the
 * monthly per-agency report (counts + baht values, quotation → booking rate, ranking, change vs last
 * month — B-01..B-10) with CSV export. Dates are Bangkok days.
 */
export default function AgencyActivityPage() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'monthly' ? 'monthly' : 'daily';
  const from = params.get('from') || bangkokToday();
  const to = params.get('to') || from;
  const month = params.get('month') || bangkokThisMonth();
  const q = params.get('q') ?? '';
  const agencyId = params.get('agencyId') ?? '';
  const type = params.get('type') ?? '';
  const sortParam = params.get('sort') ?? '';
  const sort: SortKey = sortParam in SORTS ? (sortParam as SortKey) : 'bookingValue';

  const [summary, setSummary] = useState<Summary | null>(null);
  const [events, setEvents] = useState<{ rows: EventRow[]; truncated: boolean } | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [err, setErr] = useState('');
  const [search, setSearch] = useState(q);

  const setParam = useCallback((k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v); else next.delete(k);
    setParams(next, { replace: true });
  }, [params, setParams]);

  useEffect(() => {
    if (search === q) return;
    const t = setTimeout(() => setParam('q', search.trim()), 400);
    return () => clearTimeout(t);
  }, [search, q, setParam]);

  const filter = useCallback(() => {
    const f: Record<string, string> = {};
    if (agencyId) f.agencyId = agencyId; else if (q) f.q = q;
    return f;
  }, [agencyId, q]);

  const load = useCallback(() => {
    setLoading(true);
    const req = tab === 'monthly'
      ? api.get<Summary>('/agency-care/activity/monthly', { params: { month, ...filter() } }).then((r) => { setSummary(r.data); setEvents(null); })
      : Promise.all([
        api.get<Summary>('/agency-care/activity/summary', { params: { from, to, ...filter() } }),
        api.get<{ rows: EventRow[]; truncated: boolean }>('/agency-care/activity/events', { params: { from, to, ...filter(), ...(type ? { type } : {}) } }),
      ]).then(([s, e]) => { setSummary(s.data); setEvents(e.data); });
    req.then(() => setLoadErr(null)).catch((e) => setLoadErr(errMsg(e))).finally(() => setLoading(false));
  }, [tab, month, from, to, type, filter]);
  useEffect(load, [load]);
  useRealtime(['agency-activity', 'agency-discount-requests'], load);

  const exportCsv = async () => {
    try {
      const r = await api.get('/agency-care/activity/monthly', { params: { month, ...filter(), format: 'csv' }, responseType: 'blob' });
      const url = URL.createObjectURL(r.data as Blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `agency-activity-${month}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setErr(errMsg(e));
    }
  };

  const rows = useMemo(() => {
    const list = summary?.rows ?? [];
    if (tab !== 'monthly') return list;
    const by = SORTS[sort];
    return [...list].sort((a, b) => by(b) - by(a) || a.agencyName.localeCompare(b.agencyName));
  }, [summary, tab, sort]);
  const totals = summary?.totals;
  const tv = totals?.value;
  const change = summary?.change;
  const sortHead = (key: SortKey, label: string, hint?: string) => (
    <TableCell align="right" sortDirection={sort === key ? 'desc' : false}>
      <Tooltip title={hint ?? ''} disableHoverListener={!hint}>
        <TableSortLabel active={sort === key} direction="desc" onClick={() => setParam('sort', key === 'bookingValue' ? '' : key)}>
          {label}
        </TableSortLabel>
      </Tooltip>
    </TableCell>
  );
  const pickAgency = (r: ActivityRow) => {
    if (!r.agencyId) return;
    const next = new URLSearchParams(params);
    next.set('agencyId', r.agencyId);
    next.delete('q');
    setSearch('');
    setParams(next, { replace: true });
  };

  return (
    <Box>
      <Stack direction="row" alignItems="center" spacing={1} mb={2}>
        <InsightsRoundedIcon color="primary" />
        <Typography variant="h5" fontWeight={800}>Agency Activity</Typography>
      </Stack>
      <Typography variant="body2" color="text.secondary" mb={2}>
        What agencies do in Booking: logins, price list downloads, quotations, discount requests and bookings. Times are Bangkok time.
      </Typography>
      {err && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setErr('')}>{err}</Alert>}

      <Paper sx={{ borderRadius: 3, mb: 2 }}>
        <Tabs value={tab} onChange={(_, v) => setParam('tab', v === 'daily' ? '' : v)}>
          <Tab value="daily" label="Daily activity" />
          <Tab value="monthly" label="Monthly report" />
        </Tabs>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} sx={{ p: 2 }} alignItems={{ md: 'center' }}>
          {tab === 'daily' ? (
            <>
              <TextField size="small" type="date" label="From" InputLabelProps={{ shrink: true }} value={from} onChange={(e) => setParam('from', e.target.value)} />
              <TextField size="small" type="date" label="To" InputLabelProps={{ shrink: true }} value={to} onChange={(e) => setParam('to', e.target.value)} />
              <Button size="small" onClick={() => { const n = new URLSearchParams(params); n.delete('from'); n.delete('to'); setParams(n, { replace: true }); }}>Today</Button>
            </>
          ) : (
            <TextField size="small" type="month" label="Month" InputLabelProps={{ shrink: true }} value={month} onChange={(e) => setParam('month', e.target.value)} />
          )}
          {agencyId ? (
            <Chip
              label={`Agency: ${rows.find((r) => r.agencyId === agencyId)?.agencyName ?? 'selected'}`}
              onDelete={() => setParam('agencyId', '')}
              color="primary"
              variant="outlined"
            />
          ) : (
            <TextField size="small" label="Search agency (name or code)" value={search} onChange={(e) => setSearch(e.target.value)} sx={{ minWidth: 240 }} />
          )}
          {tab === 'monthly' && (
            <Box sx={{ flex: 1, textAlign: { md: 'right' } }}>
              <Button variant="outlined" startIcon={<DownloadRoundedIcon />} onClick={exportCsv} disabled={!rows.length}>Export CSV</Button>
            </Box>
          )}
        </Stack>
      </Paper>

      {loadErr && <LoadError what="agency activity" error={loadErr} onRetry={load} />}

      {totals && (
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap mb={2}>
          {[
            ['Agencies', totals.agencies], ['Logins', totals.logins], ['Price lists', totals.priceListDownloads],
            ['Quotations', totals.quotationsIssued], ['Discount requests', totals.discountRequests], ['Bookings', totals.bookings],
          ].map(([label, value]) => (
            <Paper key={label} variant="outlined" sx={{ px: 2, py: 1, borderRadius: 2, minWidth: 110 }}>
              <Typography variant="caption" color="text.secondary">{label}</Typography>
              <Typography variant="h6" fontWeight={800}>{value}</Typography>
              {tab === 'monthly' && label === 'Quotations' && <ChangeNote value={change?.quotationsIssued} month={change?.month} />}
              {tab === 'monthly' && label === 'Bookings' && <ChangeNote value={change?.bookings} month={change?.month} />}
            </Paper>
          ))}
        </Stack>
      )}

      {tab === 'monthly' && tv && (
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap mb={2}>
          {([
            ['Quotation value', formatMoneyShort(tv.quotationValue), 'quotationValue'],
            ['Discount requested', formatMoneyShort(tv.requestedDiscount), null],
            ['Discount approved', `${formatMoneyShort(tv.approvedDiscount)} (${pct(tv.avgDiscountPct)})`, 'approvedDiscount'],
            ['Bookings from quotations', `${tv.bookingsFromQuotes} (${pct(tv.conversionPct)})`, null],
            ['Booking value', formatMoneyShort(tv.bookingValue), 'bookingValue'],
          ] as [string, string, ChangeKey | null][]).map(([label, value, key]) => (
            <Paper key={label} variant="outlined" sx={{ px: 2, py: 1, borderRadius: 2, minWidth: 150 }}>
              <Typography variant="caption" color="text.secondary">{label}</Typography>
              <Typography variant="h6" fontWeight={800}>{value}</Typography>
              {key && <ChangeNote value={change?.[key]} month={change?.month} />}
            </Paper>
          ))}
        </Stack>
      )}

      <Paper sx={{ borderRadius: 3, mb: 2 }}>
        <TableContainer>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Agency</TableCell>
                <TableCell align="right">Logins</TableCell>
                {tab === 'daily' && <TableCell>First / last login</TableCell>}
                <TableCell align="right">Price lists</TableCell>
                {tab === 'monthly' ? sortHead('quotationsIssued', 'Quotations issued') : <TableCell align="right">Quotations issued</TableCell>}
                {tab === 'daily' && <TableCell align="right">Quotations downloaded</TableCell>}
                <TableCell align="right">Discount requests</TableCell>
                {tab === 'monthly' && <TableCell>Discount outcome</TableCell>}
                {tab === 'monthly' ? sortHead('bookings', 'Bookings') : <TableCell align="right">Bookings</TableCell>}
                {tab === 'monthly' && (
                  <>
                    {sortHead('bookingValue', 'Booking value', 'Value of the latest quotation before each booking from a quotation')}
                    {sortHead('bookingsFromQuotes', 'From quotations', `Bookings where the same agency quoted that unit up to ${summary?.quoteToBookingDays ?? 30} days before`)}
                    {sortHead('conversionPct', 'Quote → booking', 'Bookings from quotations ÷ quotations issued this month')}
                    {sortHead('quotationValue', 'Quotation value', 'Price minus discount of each quotation issued this month, counted once per quotation number')}
                    {sortHead('approvedDiscount', 'Discount approved', 'Approved and adjusted requests (the adjusted figure). Average % of the standard price and the amount asked below')}
                  </>
                )}
                {tab === 'daily' && <TableCell>Last activity</TableCell>}
              </TableRow>
            </TableHead>
            <TableBody>
              {loading && !summary ? <TableSkeleton rows={5} cols={tab === 'monthly' ? 12 : 8} /> : rows.map((r) => (
                <TableRow key={r.key} hover sx={{ cursor: r.agencyId && !agencyId ? 'pointer' : undefined }} onClick={() => !agencyId && pickAgency(r)}>
                  <TableCell><AgencyCell r={r} /></TableCell>
                  <TableCell align="right">{r.logins}</TableCell>
                  {tab === 'daily' && <TableCell sx={{ whiteSpace: 'nowrap' }}>{r.logins ? `${bangkokTime(r.firstLoginAt)} – ${bangkokTime(r.lastLoginAt)}` : '—'}</TableCell>}
                  <TableCell align="right">{r.priceListDownloads}</TableCell>
                  <TableCell align="right">{r.quotationsIssued}</TableCell>
                  {tab === 'daily' && <TableCell align="right">{r.quotationsDownloaded}</TableCell>}
                  <TableCell align="right">{r.discountRequests}</TableCell>
                  {tab === 'monthly' && (
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>
                      <Typography variant="caption" display="block">{r.discount.approved} approved · {r.discount.adjusted} adjusted</Typography>
                      <Typography variant="caption" display="block" color="text.secondary">{r.discount.rejected} rejected · {r.discount.pending} pending</Typography>
                    </TableCell>
                  )}
                  <TableCell align="right"><b>{r.bookings}</b></TableCell>
                  {tab === 'monthly' && (
                    <>
                      <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}><b>{formatMoney(r.value?.bookingValue)}</b></TableCell>
                      <TableCell align="right">{r.value?.bookingsFromQuotes ?? 0}</TableCell>
                      <TableCell align="right">{pct(r.value?.conversionPct)}</TableCell>
                      <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{formatMoney(r.value?.quotationValue)}</TableCell>
                      <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                        {formatMoney(r.value?.approvedDiscount)}
                        {(r.value?.requestedDiscount ?? 0) > 0 && (
                          <Typography variant="caption" color="text.secondary" display="block">
                            {r.value?.avgDiscountPct != null ? `${pct(r.value.avgDiscountPct)} · ` : ''}asked {formatMoney(r.value?.requestedDiscount)}
                          </Typography>
                        )}
                      </TableCell>
                    </>
                  )}
                  {tab === 'daily' && <TableCell sx={{ whiteSpace: 'nowrap' }}>{formatDateTime(r.lastActivityAt)}</TableCell>}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
        {!loading && summary && rows.length === 0 && (
          <EmptyState icon={<InsightsRoundedIcon />} title="No agency activity" message="Nothing from Booking for this period and filter." />
        )}
      </Paper>

      {tab === 'daily' && (
        <Paper sx={{ borderRadius: 3 }}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }} sx={{ p: 2 }}>
            <Typography fontWeight={800} sx={{ flex: 1 }}>Timeline</Typography>
            <TextField select size="small" label="Activity" value={type} onChange={(e) => setParam('type', e.target.value)} SelectProps={{ native: true }} sx={{ minWidth: 220 }}>
              {EVENT_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
            </TextField>
          </Stack>
          <TableContainer>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>Time</TableCell>
                  <TableCell>Agency</TableCell>
                  <TableCell>Activity</TableCell>
                  <TableCell>Details</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {(events?.rows ?? []).map((e) => {
                  const k = KIND_LABEL[e.kind] ?? { label: e.kind, color: 'default' as const };
                  const details = [
                    e.project, e.roomCode && `Unit ${e.roomCode}`, e.quotationNo, e.customerName,
                    e.discount ? `Discount ${formatMoney(e.discount)}` : null,
                    e.kind === 'booking' && e.price ? formatMoney(e.price) : null,
                    e.format,
                  ].filter(Boolean).join(' · ');
                  return (
                    <TableRow key={e.id} hover>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{formatDateTime(e.occurredAt)}</TableCell>
                      <TableCell>
                        {e.agency
                          ? <AgencyCell r={{ agencyName: e.agency.name, agencyCode: e.agency.code, matched: true }} />
                          : <AgencyCell r={{ agencyName: e.agencyRef || '—', agencyCode: null, matched: false }} />}
                        {e.byUser && <Typography variant="caption" color="text.secondary">by {e.byUser}</Typography>}
                      </TableCell>
                      <TableCell><Chip size="small" label={k.label} color={k.color} /></TableCell>
                      <TableCell><Typography variant="body2">{details || '—'}</Typography></TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TableContainer>
          {events && events.rows.length === 0 && <Typography color="text.secondary" sx={{ p: 2 }}>No activity in this period.</Typography>}
          {events?.truncated && <Typography variant="caption" color="text.secondary" sx={{ p: 2, display: 'block' }}>Showing the latest 200 — narrow the dates or pick an agency to see more.</Typography>}
        </Paper>
      )}
    </Box>
  );
}
