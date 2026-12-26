import { useEffect, useState } from 'react';
import {
  Alert, Box, Button, Chip, Dialog, DialogContent, DialogTitle, IconButton, LinearProgress, Paper, Stack, Tooltip, Typography,
} from '@mui/material';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import LaunchRoundedIcon from '@mui/icons-material/LaunchRounded';
import RequestQuoteRoundedIcon from '@mui/icons-material/RequestQuoteRounded';
import { api, errMsg } from '../api/client';
import { usePageState } from '../hooks/usePageState';
import LoadError from './LoadError';
import RecordActions from './RecordActions';
import SearchField from './SearchField';
import { formatDate, formatDateTime } from '../utils/format';
import { textMatches } from '../utils/textMatch';

/**
 * Quotations issued in Booking for a period (owner, 2026-11-26): which agency or customer, which
 * seller, which room — and from each one, the room in Booking (where a quotation is printed and the
 * room is booked), the agency's profile, or a task.
 *
 * Read from Booking through Agency Care (`GET /integrations/booking/quotations`); see
 * api/src/integrations/booking/booking-quotations.rules.ts for why "print again" opens the room.
 */
interface QuotationRow {
  quotationNo: string; createdAt: string; date: string | null; expireDate: string | null;
  project: string; unit: string; quota: string | null; status: string;
  agencyRef: string | null; agencyId: string | null; agencyName: string | null;
  customer: string | null; seller: string | null; createdBy: string | null; bookingUrl: string;
}
interface Resp { connected: boolean; error?: string; truncated?: boolean; customerNames: boolean; rows: QuotationRow[] }

function Row({ label, value }: { label: string; value?: React.ReactNode }) {
  if (value === undefined || value === null || value === '') return null;
  return (
    <Box sx={{ display: 'grid', gridTemplateColumns: '120px 1fr', gap: 1, py: 0.5, borderTop: '1px solid', borderColor: 'divider' }}>
      <Typography variant="caption" color="text.secondary">{label}</Typography>
      <Typography component="div" variant="body2">{value}</Typography>
    </Box>
  );
}

export default function BookingQuotationsPanel({ from, to, period, agencyId }: { from: string; to: string; period: string; agencyId?: string }) {
  const [data, setData] = useState<Resp | null>(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  // the quotation opened is a step of the history: Back closes it (owner, 2026-12-26: "if we click click and then want to go back send us to the back page we been"). Only its number is kept.
  const [selNo, setSelNo] = usePageState<string | null>('bookingQuotations.open', null, { step: true });
  const setSel = (q: QuotationRow | null) => setSelNo(q?.quotationNo ?? null);

  useEffect(() => {
    let alive = true;
    setData(null); setError('');
    api.get<Resp>('/integrations/booking/quotations', { params: agencyId ? { from, to, agencyId } : { from, to } })
      .then((r) => { if (alive) setData(r.data); })
      .catch((e) => { if (alive) setError(errMsg(e)); });
    return () => { alive = false; };
  }, [from, to, agencyId, retry]);

  const [query, setQuery] = usePageState('bookingQuotations.q', '');
  const all = data?.rows ?? [];
  const sel = selNo ? all.find((q) => q.quotationNo === selNo) ?? null : null;
  const rows = all.filter((q) => textMatches([
    formatDate(q.createdAt), q.quotationNo, q.agencyName ?? q.agencyRef, q.customer, q.seller, q.project, q.unit, q.status,
  ], query));
  const cols = '1fr 1.1fr 1.3fr 1.3fr 1.1fr .8fr .9fr';
  return (
    <Paper variant="outlined" sx={{ borderRadius: 2, overflow: 'hidden' }}>
      <Stack direction="row" alignItems="center" gap={1} sx={{ px: 2.25, pt: 1.75, pb: 1.5, borderBottom: '1px solid', borderColor: 'divider' }}>
        <RequestQuoteRoundedIcon color="primary" fontSize="small" />
        <Box sx={{ flex: 1 }}>
          <Typography sx={{ fontSize: 13, fontWeight: 700 }}>Quotations issued — from Booking</Typography>
          <Typography sx={{ fontSize: 11, color: 'text.secondary', mt: 0.4 }}>
            {period} · which agency or customer, which seller, which room · click a row to open it
          </Typography>
        </Box>
        {data?.connected && !data.error && <Chip size="small" label={`${all.length} quotation${all.length === 1 ? '' : 's'}`} />}
      </Stack>
      {!data && !error && <LinearProgress />}
      {error && <Box sx={{ p: 2 }}><LoadError what="the quotations" error={error} compact onRetry={() => setRetry((n) => n + 1)} /></Box>}
      {data && !data.connected && (
        <Alert severity="info" sx={{ m: 2 }}>
          Booking is not connected yet. An administrator creates an API key in Booking → Integrations
          (scope <b>read:quotations</b>, and <b>read:quotations:pii</b> for customer names) and saves it as
          the Agency Care secret <b>agency-booking-api-key</b>.
        </Alert>
      )}
      {data?.error && <Alert severity="warning" sx={{ m: 2 }}>Could not read the quotations: {data.error}.</Alert>}
      {all.length > 1 && (
        <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap" sx={{ px: 2.25, py: 1 }}>
          <SearchField value={query} onChange={setQuery} placeholder="Search agency, customer, seller or room" width="min(320px, 100%)" />
          {query.trim() && <Typography variant="body2" color="text.secondary" role="status">{rows.length} of {all.length}</Typography>}
        </Stack>
      )}
      {data?.connected && !data.error && (rows.length === 0 ? (
        <Typography sx={{ fontSize: 12, color: 'text.secondary', p: 2.25 }}>{all.length ? `No quotation matches “${query}”.` : `No quotation was issued in Booking ${period}.`}</Typography>
      ) : (
        <Box sx={{ overflowX: 'auto' }}>
          <Box sx={{ display: 'grid', gridTemplateColumns: cols, minWidth: 900 }}>
            {['Date', 'Quotation', 'Agency', 'Customer', 'Seller', 'Room', 'Status'].map((c) => (
              <Box key={c} sx={{ bgcolor: 'primary.main', color: '#fff', fontSize: 10.5, fontWeight: 700, px: 1.25, py: 1.1 }}>{c}</Box>
            ))}
            {rows.map((q) => {
              const cell = { fontSize: 11.5, px: 1.25, py: 1.1, borderBottom: '1px solid', borderColor: 'divider', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', cursor: 'pointer' } as const;
              const open = () => setSel(q);
              const agency = q.agencyName ?? q.agencyRef ?? '—';
              return [
                <Box key={`${q.quotationNo}-d`} sx={cell} onClick={open}>{formatDate(q.createdAt)}</Box>,
                <Box key={`${q.quotationNo}-n`} sx={{ ...cell, fontFamily: 'ui-monospace,Menlo,monospace' }} onClick={open} title={q.quotationNo}>{q.quotationNo}</Box>,
                <Box key={`${q.quotationNo}-a`} sx={cell} onClick={open} title={agency}>{agency}</Box>,
                <Box key={`${q.quotationNo}-c`} sx={cell} onClick={open} title={q.customer ?? ''}>{q.customer ?? (data.customerNames ? '—' : 'not shared')}</Box>,
                <Box key={`${q.quotationNo}-s`} sx={cell} onClick={open} title={q.seller ?? ''}>{q.seller ?? '—'}</Box>,
                <Box key={`${q.quotationNo}-r`} sx={cell} onClick={open} title={`${q.project} ${q.unit}`}>{q.unit}</Box>,
                <Box key={`${q.quotationNo}-st`} sx={cell} onClick={open}>{q.status}</Box>,
              ];
            })}
          </Box>
          {data.truncated && <Typography sx={{ fontSize: 11, color: 'warning.main', p: 1.25 }}>Only the most recent 5,000 quotations were read — narrow the dates to see all of them.</Typography>}
        </Box>
      ))}

      {sel && (
        <Dialog open onClose={() => setSel(null)} maxWidth="sm" fullWidth>
          <DialogTitle sx={{ pr: 6 }}>
            <Typography sx={{ fontWeight: 700, fontSize: 16 }}>Quotation {sel.quotationNo}</Typography>
            <Typography variant="caption" color="text.secondary">{sel.status} · issued {formatDateTime(sel.createdAt)}</Typography>
            <Tooltip title="Close"><IconButton onClick={() => setSel(null)} aria-label="Close" sx={{ position: 'absolute', right: 8, top: 8 }}><CloseRoundedIcon /></IconButton></Tooltip>
          </DialogTitle>
          <DialogContent dividers>
            <Row label="Project" value={sel.project} />
            <Row label="Room" value={sel.unit} />
            <Row label="Quota" value={sel.quota} />
            <Row label="Agency" value={sel.agencyName ?? sel.agencyRef ?? undefined} />
            <Row label="Customer" value={sel.customer ?? (data?.customerNames ? undefined : 'Not shared by Booking (needs read:quotations:pii)')} />
            <Row label="Seller" value={sel.seller} />
            <Row label="Quotation date" value={sel.date} />
            <Row label="Expires" value={sel.expireDate} />
            <Row label="Made by" value={sel.createdBy} />
            {sel.agencyRef && !sel.agencyId && (
              <Alert severity="info" sx={{ mt: 1 }}>“{sel.agencyRef}” in Booking matches no agency code or name in Agency Care.</Alert>
            )}
            <Stack spacing={1.25} sx={{ mt: 1.5 }}>
              {/* Booking prints a quotation and books a room from the room itself — this opens it there */}
              <Button variant="contained" startIcon={<LaunchRoundedIcon />} href={sel.bookingUrl} target="_blank" rel="noopener noreferrer">
                Open the room in Booking — print a quotation or book it
              </Button>
              <RecordActions r={{ agencyId: sel.agencyId, agencyName: sel.agencyName, customerName: sel.customer }} />
            </Stack>
          </DialogContent>
        </Dialog>
      )}
    </Paper>
  );
}
