import { useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Chip, LinearProgress, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead,
  TableRow, TextField, Typography,
} from '@mui/material';
import ApartmentRoundedIcon from '@mui/icons-material/ApartmentRounded';
import { api, errMsg } from '../../api/client';
import LoadError from '../LoadError';
import BookingQuotationsPanel from '../BookingQuotationsPanel';
import StaffName from '../StaffName';
import { formatDate, formatMoney } from '../../utils/format';
import { usePageState } from '../../hooks/usePageState';
import { businessDaysAgo, businessToday } from '../../utils/today';

/**
 * The agency's side of the Booking system (owner, 2026-11-26: "connect it to booking system that we
 * can see how many quotation we have with them and how many units they sold for us").
 *
 *  - **Units sold** — rooms Booking reported as sold through this agency (the webhook's events, net
 *    of any sale reversed later), beside the running total kept on the agency. Two numbers that
 *    should agree; shown together so a difference is visible instead of hidden.
 *  - **Quotations** — issued in Booking and credited to this agency, for a date range.
 *
 * Both are read-only. The server answers for admins, closers and managers; the tab is shown to them.
 */
interface SoldUnit {
  eventId: string; project: string; roomCode: string; soldAt: string; quota: string | null;
  price: number | null; saleName: string | null; bookingRef: string | null;
}
interface Sales { units: SoldUnit[]; byProject: Record<string, number>; totalUnitsSold: number | null; lastSaleDate: string | null }

export default function AgencyBookingTab({ agencyId }: { agencyId: string }) {
  const [sales, setSales] = useState<Sales | null>(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [project, setProject] = usePageState<string | null>('agencyBooking.project', null);
  const [from, setFrom] = usePageState('agencyBooking.from', () => businessDaysAgo(365));
  const [to, setTo] = usePageState('agencyBooking.to', () => businessToday());

  useEffect(() => {
    let alive = true;
    setSales(null); setError('');
    api.get<Sales>('/integrations/booking/agency-sales', { params: { agencyId } })
      .then((r) => { if (alive) setSales(r.data); })
      .catch((e) => { if (alive) setError(errMsg(e)); });
    return () => { alive = false; };
  }, [agencyId, retry]);

  const projects = useMemo(
    () => Object.entries(sales?.byProject ?? {}).sort((a, b) => b[1] - a[1]),
    [sales],
  );
  const shown = (sales?.units ?? []).filter((u) => !project || u.project === project);
  const rangeOk = !!from && !!to && from <= to;

  return (
    <Stack spacing={2}>
      <Paper variant="outlined" sx={{ borderRadius: 2, overflow: 'hidden' }}>
        <Stack direction="row" alignItems="center" gap={1} sx={{ px: 2.25, pt: 1.75, pb: 1.5, borderBottom: '1px solid', borderColor: 'divider' }}>
          <ApartmentRoundedIcon color="success" fontSize="small" />
          <Box sx={{ flex: 1 }}>
            <Typography sx={{ fontSize: 13, fontWeight: 700 }}>Units sold for us — from Booking</Typography>
            <Typography sx={{ fontSize: 11, color: 'text.secondary', mt: 0.4 }}>
              Rooms Booking marked as booked through this agency, less any sale reversed later
            </Typography>
          </Box>
          {sales && <Chip size="small" color="success" label={`${sales.units.length} unit${sales.units.length === 1 ? '' : 's'}`} />}
        </Stack>
        {!sales && !error && <LinearProgress />}
        {error && <Box sx={{ p: 2 }}><LoadError what="the units sold" error={error} compact onRetry={() => setRetry((n) => n + 1)} /></Box>}
        {sales && (
          <Box sx={{ p: 2 }}>
            {sales.totalUnitsSold != null && sales.totalUnitsSold !== sales.units.length && (
              <Alert severity="info" sx={{ mb: 1.5 }}>
                The agency's running total says <b>{sales.totalUnitsSold}</b> unit(s); Booking's events list
                <b> {sales.units.length}</b>. The total also counts sales recorded before Booking reported
                them to Agency Care, or entered by hand.
              </Alert>
            )}
            {projects.length > 0 && (
              <Stack direction="row" gap={0.75} flexWrap="wrap" mb={1.5}>
                <Chip size="small" label={`All projects · ${sales.units.length}`} onClick={() => setProject(null)}
                  color={!project ? 'primary' : 'default'} variant={!project ? 'filled' : 'outlined'} />
                {projects.map(([p, n]) => (
                  <Chip key={p} size="small" label={`${p} · ${n}`} onClick={() => setProject(p)}
                    color={project === p ? 'primary' : 'default'} variant={project === p ? 'filled' : 'outlined'} />
                ))}
              </Stack>
            )}
            {!shown.length ? (
              <Typography variant="body2" color="text.secondary">
                Booking has not reported a sale through this agency.
              </Typography>
            ) : (
              <TableContainer sx={{ overflowX: 'auto', maxHeight: 420 }}>
                <Table size="small" stickyHeader>
                  <TableHead>
                    <TableRow sx={{ '& th': { fontWeight: 700, bgcolor: 'background.paper', whiteSpace: 'nowrap' } }}>
                      <TableCell>Sold on</TableCell><TableCell>Project</TableCell><TableCell>Room</TableCell>
                      <TableCell>Quota</TableCell><TableCell align="right">Price</TableCell><TableCell>Seller</TableCell>
                      <TableCell>Booking ref</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {shown.map((u) => (
                      <TableRow key={u.eventId} hover>
                        <TableCell sx={{ whiteSpace: 'nowrap' }}>{formatDate(u.soldAt)}</TableCell>
                        <TableCell>{u.project}</TableCell>
                        <TableCell sx={{ fontFamily: 'ui-monospace,Menlo,monospace' }}>{u.roomCode}</TableCell>
                        <TableCell>{u.quota || '—'}</TableCell>
                        <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{u.price ? formatMoney(u.price) : '—'}</TableCell>
                        {/* Booking sends the seller's name only: the face is found by that name */}
                        <TableCell><StaffName name={u.saleName} /></TableCell>
                        <TableCell>{u.bookingRef || '—'}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            )}
          </Box>
        )}
      </Paper>

      <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap">
        <Typography variant="caption" color="text.secondary" fontWeight={700}>QUOTATIONS FROM</Typography>
        <TextField size="small" type="date" value={from} onChange={(e) => setFrom(e.target.value)} InputLabelProps={{ shrink: true }} />
        <Typography variant="caption" color="text.secondary">to</Typography>
        <TextField size="small" type="date" value={to} onChange={(e) => setTo(e.target.value)} InputLabelProps={{ shrink: true }}
          error={!rangeOk} helperText={!rangeOk ? 'From must be on or before To' : undefined} />
      </Stack>
      {rangeOk && (
        <BookingQuotationsPanel agencyId={agencyId} from={from} to={to} period={`${formatDate(from)} – ${formatDate(to)}`} />
      )}
    </Stack>
  );
}
