/**
 * The three tabs of the Booking page and where each lives (owner, 2026-11-20). The tab IS the
 * path, so the menu highlight (`/bookings` and anything under it) and bookmarks both work, and
 * each tab keeps its own query string.
 */
export const BOOKING_TABS = ['bookings', 'holding', 'sold'] as const;
export type BookingTab = (typeof BOOKING_TABS)[number];

const PATH: Record<BookingTab, string> = {
  bookings: '/bookings',
  holding: '/bookings/holding',
  sold: '/bookings/sold',
};

export function pathForBookingTab(tab: BookingTab): string {
  return PATH[tab];
}

/** Anything not recognised is the Bookings tab, never a blank page. */
export function bookingTabForPath(pathname: string): BookingTab {
  const path = pathname.replace(/\/+$/, '');
  if (path === PATH.holding) return 'holding';
  if (path === PATH.sold) return 'sold';
  return 'bookings';
}
