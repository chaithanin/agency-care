import { useNavigate } from 'react-router-dom';
import { Alert, Box, Button, Chip, Link, Stack, Typography } from '@mui/material';
import OpenInNewRoundedIcon from '@mui/icons-material/OpenInNewRounded';
import DrillDown from '../DrillDown';
import StaffName from '../StaffName';
import { RowsTable, Section, Grid, num } from '../reportBlocks';
import { formatDate, formatDateTime, formatMoney } from '../../utils/format';

/** One room: api/src/work-ledger/room-sales.rules.ts `RoomRow`. */
export type RoomState = 'sold' | 'cancelled' | 'reserved' | 'on_hold' | 'reservation_cancelled' | 'hold_released';
export interface RoomRow {
  id: string; state: RoomState; date: string | null; project: string; room: string; size: number | null; type: string | null; value: number | null;
  /** The seller's account when the name is one of our people; the closer only when our deal names one. */
  userId: string | null; seller: string; closerUserId: string | null; closer: string | null;
  agencyId: string | null; agency: string | null; customer: string | null; number: string | null;
  source: 'mango' | 'booking' | 'board'; bookingId: string | null; url: string | null;
  /** The same customer's contract was cancelled and made again. */
  again: boolean; units: number;
}
export interface UnitTotal { units: number; value: number }
export interface RoomSalesData {
  source: 'mango' | 'agency_care'; mangoSyncedAt: string | null;
  booking: { connected: boolean; error: string | null; readAt: string | null };
  sold: UnitTotal; cancelled: UnitTotal; putOnHold: UnitTotal; reserved: UnitTotal; givenUp: UnitTotal;
  now: { onHold: UnitTotal; reserved: UnitTotal; rows: RoomRow[] };
  rows: RoomRow[]; latest: RoomRow[];
}

const STATE: Record<RoomState, { label: string; color: 'success' | 'error' | 'warning' | 'primary' | 'default' }> = {
  sold: { label: 'Sold', color: 'success' },
  cancelled: { label: 'Sale cancelled', color: 'error' },
  reserved: { label: 'Reserved', color: 'primary' },
  on_hold: { label: 'On hold', color: 'warning' },
  reservation_cancelled: { label: 'Reservation cancelled', color: 'error' },
  hold_released: { label: 'Hold released', color: 'default' },
};
const SOURCE = { mango: 'Mango', booking: 'Booking', board: 'Deal board' } as const;

/** The list a figure opens. The two "now" lists are how the rooms stand today, whatever the dates are. */
export type RoomList = 'sold' | 'cancelled' | 'reserved' | 'on_hold' | 'given_up' | 'now_hold' | 'now_reserved';
const LISTS: { key: RoomList; label: string; states: RoomState[]; now?: boolean; tone: string; total: (s: RoomSalesData) => UnitTotal; booking?: boolean }[] = [
  { key: 'sold', label: 'Sold', states: ['sold'], tone: '#16a34a', total: (s) => s.sold },
  { key: 'cancelled', label: 'Sales cancelled', states: ['cancelled'], tone: '#dc2626', total: (s) => s.cancelled },
  { key: 'reserved', label: 'New reservations', states: ['reserved'], tone: '#2563eb', total: (s) => s.reserved, booking: true },
  { key: 'on_hold', label: 'Put on hold', states: ['on_hold'], tone: '#ca8a04', total: (s) => s.putOnHold, booking: true },
  { key: 'given_up', label: 'Reservations and holds cancelled', states: ['reservation_cancelled', 'hold_released'], tone: '#dc2626', total: (s) => s.givenUp, booking: true },
  { key: 'now_hold', label: 'On hold now', states: ['on_hold'], now: true, tone: '#ca8a04', total: (s) => s.now.onHold, booking: true },
  { key: 'now_reserved', label: 'Reserved now', states: ['reserved'], now: true, tone: '#2563eb', total: (s) => s.now.reserved, booking: true },
];

/** Booking answered, so its zero is a real zero. */
export const bookingRead = (s: RoomSalesData) => s.booking.connected && !s.booking.error;

const sizeText = (n: number | null) => (n ? `${n.toLocaleString('en-US')} sq.m.` : '—');

/**
 * The seller and the closer of a room, each with their face and a word saying which is which
 * (2026-12-10). Mango and Booking name no closer, so it is known only from our own deal for the room.
 */
function SellerAndCloser({ r }: { r: RoomRow }) {
  const who = (role: string, name: string | null, userId: string | null) => (
    <Box>
      <Typography sx={{ fontSize: 11, fontWeight: 700, color: 'text.secondary', textTransform: 'uppercase', letterSpacing: 0.4 }}>{role}</Typography>
      {name ? <StaffName name={name} userId={userId} size={26} /> : <Typography variant="body2" color="text.disabled">Not recorded</Typography>}
    </Box>
  );
  return (
    <Stack spacing={0.75} sx={{ minWidth: 150 }}>
      {who('Seller', r.seller || null, r.userId)}
      {who('Closer', r.closer, r.closerUserId)}
    </Stack>
  );
}

/**
 * Which rooms were sold, reserved, held and given up, by which seller, with the room's size and price
 * (2026-12-08). Sales come from Mango and the rest from Booking, so nobody has to move a deal on the
 * board first. A source that could not be read is said, and its figures are left out rather than shown as 0.
 */
export default function RoomSales({ sales, hint, rangeText, list, onList }: {
  sales: RoomSalesData; hint?: string; rangeText: string; list: RoomList | null; onList: (l: RoomList | null) => void;
}) {
  const nav = useNavigate();
  const booking = bookingRead(sales);
  const figures = LISTS.filter((l) => booking || !l.booking);
  const on = figures.find((l) => l.key === list) ?? null;
  const rows = on ? (on.now ? sales.now.rows : sales.rows).filter((r) => on.states.includes(r.state)) : sales.rows;
  const quiet = !sales.sold.units && sales.latest.length > 0 && (!on || on.key === 'sold');

  const open = (r: RoomRow) => {
    if (r.bookingId) nav(`/deals?open=${r.bookingId}`);
    else if (r.url) window.open(r.url, '_blank', 'noopener');
    else nav('/bookings/sold');
  };
  const table = (shown: RoomRow[], empty: string) => (
    <RowsTable rows={shown} empty={empty} onRow={open} cards={[4, 8]}
      search={{
        placeholder: 'Search project, room, seller, closer, agency or customer',
        fields: (r) => [r.project, r.room, r.seller, r.closer, r.agency, r.customer, r.number, r.type, STATE[r.state].label, SOURCE[r.source], r.date && formatDate(r.date)],
      }}
      cols={[
        { label: 'Date', render: (r) => (r.date ? formatDate(r.date) : '—'), w: 110 },
        { label: 'What happened', render: (r) => (
          <>
            <Chip size="small" color={STATE[r.state].color} label={STATE[r.state].label} sx={{ fontWeight: 700 }} />
            {r.again && <Typography variant="body2" color="text.secondary">{r.state === 'cancelled' ? 'The same customer booked this room again' : 'Made again after a cancellation'}</Typography>}
          </>
        ) },
        { label: 'Seller · closer', render: (r) => <SellerAndCloser r={r} /> },
        { label: 'Project', render: (r) => r.project },
        { label: 'Room', render: (r) => <>{r.room}{r.units > 1 && ` (${r.units} units)`}{r.type && <Typography variant="body2" color="text.secondary">{r.type}</Typography>}</> },
        { label: 'Size', align: 'right', render: (r) => <Box component="span" sx={{ whiteSpace: 'nowrap' }}>{sizeText(r.size)}</Box> },
        { label: 'Price', align: 'right', render: (r) => <Box component="span" sx={{ whiteSpace: 'nowrap' }}>{r.value ? formatMoney(r.value) : '—'}</Box> },
        { label: 'Agency · customer', render: (r) => (
          <>
            {r.agencyId ? <Link component="button" sx={{ textAlign: 'left' }} onClick={(e) => { e.stopPropagation(); nav(`/agencies/${r.agencyId}`); }}>{r.agency || 'Agency'}</Link> : r.agency}
            {r.customer && <Typography variant="body2" color="text.secondary">{r.customer}</Typography>}
            {!r.agency && !r.customer && '—'}
          </>
        ) },
        { label: 'From', render: (r) => <>{SOURCE[r.source]}{r.number && <Typography variant="body2" color="text.secondary">{r.number}</Typography>}</> },
      ]} />
  );

  return (
    <Section id="mr-sales" title="Units sold, reserved, on hold and cancelled" hint={hint}
      right={<Button size="small" endIcon={<OpenInNewRoundedIcon />} onClick={() => nav('/bookings/sold')}>Sold Deals</Button>}>
      {!booking && (
        <Alert severity="warning" sx={{ mb: 1.5 }}>
          {sales.booking.connected ? 'Booking could not be read' : 'Booking is not connected'}, so the rooms reserved, on hold and given up are not shown here. The deals on our own board are in the next section.
        </Alert>
      )}
      <Grid min={145}>
        {figures.map((l) => {
          const t = l.total(sales);
          return (
            <DrillDown key={l.key} onClick={t.units ? () => onList(list === l.key ? null : l.key) : undefined} active={list === l.key} label={`Show ${l.label}`}>
              <Box sx={{ p: 1.5, height: '100%', borderRadius: 1.5, bgcolor: 'action.hover', border: '1px solid', borderColor: 'divider' }}>
                <Typography sx={{ fontSize: 30, fontWeight: 800, lineHeight: 1.1, color: t.units ? l.tone : 'text.primary' }}>{num(t.units)}</Typography>
                <Typography sx={{ fontSize: 15, fontWeight: 700 }}>{l.label}</Typography>
                <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>{t.value ? formatMoney(t.value) : t.units ? 'No price recorded' : l.now ? 'Today' : '—'}</Typography>
              </Box>
            </DrillDown>
          );
        })}
      </Grid>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
        {sales.source === 'mango' ? `Sales from Mango${sales.mangoSyncedAt ? `, read ${formatDateTime(sales.mangoSyncedAt)}` : ''}.` : 'Mango is not connected: sales come from the deal board.'}
        {booking && sales.booking.readAt ? ` Rooms from Booking, read ${formatDateTime(sales.booking.readAt)}.` : ''}
      </Typography>
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 2, mb: 1 }}>
        <Typography sx={{ fontWeight: 800, fontSize: 17 }}>{on ? `${on.label}${on.now ? '' : ` · ${rangeText}`}` : `Which rooms · ${rangeText}`}</Typography>
        {on && <Chip size="small" label="Show all" onDelete={() => onList(null)} onClick={() => onList(null)} />}
      </Stack>
      <Box key={on?.key ?? 'all'}>{table(rows, on && !on.now ? `${on.label}: none in these dates.` : 'No room was sold, reserved, held or cancelled in these dates.')}</Box>
      {quiet && (
        <Box sx={{ mt: 2 }}>
          <Typography sx={{ fontWeight: 800, fontSize: 17 }}>The last rooms sold before these dates</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>They are not in the figures above.</Typography>
          {table(sales.latest, '')}
        </Box>
      )}
    </Section>
  );
}
