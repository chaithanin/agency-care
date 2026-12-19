import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Alert, Box, Button, Chip, Paper, Stack, Tab, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Tabs,
  TextField, Typography,
} from '@mui/material';
import InsightsRoundedIcon from '@mui/icons-material/InsightsRounded';
import DownloadRoundedIcon from '@mui/icons-material/DownloadRounded';
import { api, errMsg } from '../api/client';
import { useRealtime } from '../realtime/realtime';
import { formatDateTime, formatMoney } from '../utils/format';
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
}
interface Totals extends Omit<ActivityRow, 'key' | 'agencyId' | 'agencyCode' | 'agencyName' | 'matched' | 'firstLoginAt' | 'lastLoginAt' | 'lastActivityAt'> {
  agencies: number;
}
interface Summary { from?: string; to?: string; month?: string; rows: ActivityRow[]; totals: Totals }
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

function AgencyCell({ r }: { r: Pick<ActivityRow, 'agencyName' | 'agencyCode' | 'matched'> }) {
  return (
    <>
      <Typography variant="body2" fontWeight={700}>{r.agencyName}</Typography>
      <Stack direction="row" spacing={0.5} alignItems="center">
        {r.agencyCode && <Typography variant="caption" color="text.secondary">{r.agencyCode}</Typography>}
        {!r.matched && <Chip size="small" variant="outlined" color="warning" label="Not matched" />}
      </Stack>
    </>
  );
}

/**
 * Agency activity from Booking (AC-04, AC-06, AC-07): what each agency did for a day or a date
 * range — logins, price list downloads, quotations, discount requests and bookings — plus the
 * monthly per-agency report with CSV export. Dates are Bangkok days.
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

  const rows = summary?.rows ?? [];
  const totals = summary?.totals;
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
                <TableCell align="right">Quotations issued</TableCell>
                <TableCell align="right">Quotations downloaded</TableCell>
                <TableCell align="right">Discount requests</TableCell>
                {tab === 'monthly' && <TableCell>Discount outcome</TableCell>}
                <TableCell align="right">Bookings</TableCell>
                {tab === 'daily' && <TableCell>Last activity</TableCell>}
              </TableRow>
            </TableHead>
            <TableBody>
              {loading && !summary ? <TableSkeleton rows={5} cols={8} /> : rows.map((r) => (
                <TableRow key={r.key} hover sx={{ cursor: r.agencyId && !agencyId ? 'pointer' : undefined }} onClick={() => !agencyId && pickAgency(r)}>
                  <TableCell><AgencyCell r={r} /></TableCell>
                  <TableCell align="right">{r.logins}</TableCell>
                  {tab === 'daily' && <TableCell sx={{ whiteSpace: 'nowrap' }}>{r.logins ? `${bangkokTime(r.firstLoginAt)} – ${bangkokTime(r.lastLoginAt)}` : '—'}</TableCell>}
                  <TableCell align="right">{r.priceListDownloads}</TableCell>
                  <TableCell align="right">{r.quotationsIssued}</TableCell>
                  <TableCell align="right">{r.quotationsDownloaded}</TableCell>
                  <TableCell align="right">{r.discountRequests}</TableCell>
                  {tab === 'monthly' && (
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>
                      <Typography variant="caption">
                        {r.discount.approved} approved · {r.discount.adjusted} adjusted · {r.discount.rejected} rejected · {r.discount.pending} pending
                      </Typography>
                    </TableCell>
                  )}
                  <TableCell align="right"><b>{r.bookings}</b></TableCell>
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
