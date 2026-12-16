import { useLocation, useNavigate } from 'react-router-dom';
import { Box, Button, Stack, Tab, Tabs, Typography } from '@mui/material';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import BookingPage from './BookingPage';
import HoldingUnitsPage from './HoldingUnitsPage';
import ClosedDealsPage from './ClosedDealsPage';
import BoardHoldingPanel from '../components/BoardHoldingPanel';
import { BOOKING_SYSTEM_URL, BOOKING_TABS, BookingTab, pathForBookingTab, bookingTabForPath } from '../utils/bookingTabs';
import { PageHistoryButton } from '../components/ActivityHistoryDrawer';
import { ManagementOnly } from '../auth/managementAccess';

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
 *
 * What each tab holds (owner, 2026-12-09: "clarify issue of booking and sold deals its sounds like
 * same meaning"). The first tab was called Bookings and listed every deal at every stage — Open,
 * the follow-ups, Holding / Reservation, Missed, Closed, Cancelled — so it read like a second Sold
 * Deals. The names now say what is in them, and the line under the tabs says it in a sentence.
 */
const LABEL: Record<BookingTab, string> = {
  bookings: 'All Deals',
  holding: 'On Hold',
  sold: 'Sold',
};
const MEANING: Record<BookingTab, string> = {
  bookings: 'Every deal from the start date, at every stage from Open to Closed or Cancelled. Newest first, by booking date.',
  holding: 'Units on hold for a customer right now, then the holding register with its deposits and refunds.',
  sold: 'Deals won (Closed). Lost or cancelled ones are under Outcome. Newest first, by the day the deal closed.',
};

export default function BookingHubPage() {
  const loc = useLocation();
  const navigate = useNavigate();
  const tab = bookingTabForPath(loc.pathname);

  return (
    <ManagementOnly page="Booking" orSalesTeam elsewhere="Your own deals, holds and sales are on the Leads board.">
      <Box sx={{ p: { xs: 1.5, md: 3 } }}>
        <Stack direction="row" alignItems="center" justifyContent="space-between" gap={1}>
          <Typography variant="h5" fontWeight={800}>Booking</Typography>
          <Stack direction="row" alignItems="center" gap={1}>
            {/* The booking and quotation system, one click away (owner, 2026-12-15). */}
            <Button variant="contained" size="large" endIcon={<OpenInNewIcon />}
              href={BOOKING_SYSTEM_URL} target="_blank" rel="noopener noreferrer">
              Booking System
            </Button>
            <PageHistoryButton />
          </Stack>
        </Stack>
        <Typography variant="body2" color="text.secondary" mb={1}>
          All deals by stage, units on hold, and deals sold.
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
        <Typography variant="body2" color="text.secondary" sx={{ mt: -1, mb: 2 }}>{MEANING[tab]}</Typography>
        {tab === 'bookings' && <BookingPage embedded />}
        {/* the board's holds first — the register below is deposits and refunds, and nobody fills it (2026-11-26) */}
        {tab === 'holding' && <><BoardHoldingPanel /><HoldingUnitsPage embedded /></>}
        {tab === 'sold' && <ClosedDealsPage embedded />}
      </Box>
    </ManagementOnly>
  );
}
