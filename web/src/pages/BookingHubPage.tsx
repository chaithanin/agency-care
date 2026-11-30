import { useLocation, useNavigate } from 'react-router-dom';
import { Box, Stack, Tab, Tabs, Typography } from '@mui/material';
import BookingPage from './BookingPage';
import HoldingUnitsPage from './HoldingUnitsPage';
import ClosedDealsPage from './ClosedDealsPage';
import BoardHoldingPanel from '../components/BoardHoldingPanel';
import { BOOKING_TABS, BookingTab, pathForBookingTab, bookingTabForPath } from '../utils/bookingTabs';
import { PageHistoryButton } from '../components/ActivityHistoryDrawer';

/**
 * Booking (owner, 2026-11-20): "open Booking, Holding and Sold Deals again, make them one menu,
 * take out what is duplicated, call it Booking".
 *
 * One menu entry, one page, three tabs. The tab is the URL (`/bookings`, `/bookings/holding`,
 * `/bookings/sold`), so a tab can be bookmarked or linked, and each page keeps its own query
 * string (`/bookings?unit=…` from the Price List still pre-fills the unit). The old addresses
 * /holdings and /closed-deals still answer and hand over to their tab — see App.tsx.
 *
 * Each tab is the page it always was, minus its own title: this page owns the one title.
 */
const LABEL: Record<BookingTab, string> = {
  bookings: 'Bookings',
  holding: 'Holding',
  sold: 'Sold Deals',
};

export default function BookingHubPage() {
  const loc = useLocation();
  const navigate = useNavigate();
  const tab = bookingTabForPath(loc.pathname);

  return (
    <Box sx={{ p: { xs: 1.5, md: 3 } }}>
      <Stack direction="row" alignItems="center" justifyContent="space-between" gap={1}>
        <Typography variant="h5" fontWeight={800}>Booking</Typography>
        <PageHistoryButton />
      </Stack>
      <Typography variant="body2" color="text.secondary" mb={1}>
        Bookings by stage, units on hold, and deals sold.
      </Typography>
      <Tabs
        value={tab}
        onChange={(_, v: BookingTab) => navigate(pathForBookingTab(v))}
        variant="scrollable"
        allowScrollButtonsMobile
        sx={{ mb: 2, borderBottom: 1, borderColor: 'divider' }}
      >
        {BOOKING_TABS.map((t) => <Tab key={t} value={t} label={LABEL[t]} />)}
      </Tabs>
      {tab === 'bookings' && <BookingPage embedded />}
      {/* the board's holds first — the register below is deposits and refunds, and nobody fills it (2026-11-26) */}
      {tab === 'holding' && <><BoardHoldingPanel /><HoldingUnitsPage embedded /></>}
      {tab === 'sold' && <ClosedDealsPage embedded />}
    </Box>
  );
}
