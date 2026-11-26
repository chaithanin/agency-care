import { readFileSync } from 'fs';
import { join } from 'path';
import { BOOKING_TABS, bookingTabForPath, pathForBookingTab } from '../../../web/src/utils/bookingTabs';

/**
 * Owner, 2026-11-20: "open Booking, Holding and Sold Deals again, make them one menu, take out
 * what is duplicated, call it Booking".
 *
 * Before: three entries, each in two menus (six lines, all hidden), three pages with three titles,
 * and the Sales menu's Holding entry pointed at a route that only the manager route tree had, so a
 * salesperson who clicked it would have landed nowhere. After: one entry per menu, one page with
 * three tabs, the tab is the path, and the two old addresses hand over to their tab.
 */
const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');
const LAYOUT = WEB('components', 'Layout.tsx');
const APP = WEB('App.tsx');
const HUB = WEB('pages', 'BookingHubPage.tsx');

const entryLines = LAYOUT.split('\n').filter((l) => /\{\s*to:\s*'/.test(l));

describe('one menu entry, named Booking', () => {
  it('is in both menus, once each, and not hidden', () => {
    const lines = entryLines.filter((l) => l.includes("to: '/bookings'"));
    expect(lines).toHaveLength(2);
    for (const l of lines) {
      expect(l).toContain("label: 'Booking'");
      expect(l).not.toContain('hidden');
    }
  });

  it('the two pages it absorbed have no entry of their own', () => {
    // Control: the same filter finds /bookings above, so an empty result here is not a bad filter.
    for (const to of ['/holdings', '/closed-deals']) {
      expect(entryLines.filter((l) => l.includes(`to: '${to}'`))).toHaveLength(0);
    }
  });
});

describe('the tab is the path', () => {
  it('each tab has its own path and reads back to itself', () => {
    expect(BOOKING_TABS).toEqual(['bookings', 'holding', 'sold']);
    for (const t of BOOKING_TABS) expect(bookingTabForPath(pathForBookingTab(t))).toBe(t);
    expect(new Set(BOOKING_TABS.map(pathForBookingTab)).size).toBe(3);
  });

  it('a trailing slash or an unknown sub-path is still a real tab, never a blank page', () => {
    expect(bookingTabForPath('/bookings/holding/')).toBe('holding');
    expect(bookingTabForPath('/bookings/whatever')).toBe('bookings');
    expect(bookingTabForPath('/bookings')).toBe('bookings');
  });

  it('every tab path is routed to the Booking page, outside the manager-only tree', () => {
    // Sales reach it too: the server already scopes holdings and sold deals to the caller.
    const shared = APP.slice(APP.indexOf('<Route path="/modern-dashboard"'));
    for (const t of BOOKING_TABS) {
      expect(shared).toContain(`<Route path="${pathForBookingTab(t)}" element={<BookingHubPage />} />`);
    }
  });

  it('each tab renders the page it always was, embedded under the one title', () => {
    expect(HUB).toContain("{tab === 'bookings' && <BookingPage embedded />}");
    // the board's holds sit above the register since 2026-11-26 (the register alone read 0)
    expect(HUB).toContain("{tab === 'holding' && <><BoardHoldingPanel /><HoldingUnitsPage embedded /></>}");
    expect(HUB).toContain("{tab === 'sold' && <ClosedDealsPage embedded />}");
  });
});

describe('old addresses keep working', () => {
  it('/holdings and /closed-deals hand over to their tab, with the old page behind ?legacy=1', () => {
    // Notifications already sent link to /holdings; a bookmark may hold either.
    expect(APP).toContain('<Route path="/holdings" element={<FoldedRoute to="/bookings/holding" legacy={<HoldingUnitsPage />} />} />');
    expect(APP).toContain('<Route path="/closed-deals" element={<FoldedRoute to="/bookings/sold" legacy={<ClosedDealsPage />} />} />');
  });

  it('/holdings is no longer a manager-only route that the Sales menu could not reach', () => {
    const managerTree = APP.slice(APP.indexOf('{isManager ? ('), APP.indexOf(') : ('));
    expect(managerTree).not.toContain('path="/holdings"');
  });

  it('the deal board sends a converted deal to the Sold Deals tab directly', () => {
    expect(WEB('pages', 'DealsPage.tsx')).toContain("navigate('/bookings/sold')");
  });
});

describe('what was duplicated is gone', () => {
  it('an embedded page does not print its own title', () => {
    expect(WEB('pages', 'BookingPage.tsx')).toContain('{!embedded && <Typography variant="h5" fontWeight={800}>Booking</Typography>}');
    expect(WEB('pages', 'HoldingUnitsPage.tsx')).toContain('{!embedded && <Typography variant="h5" fontWeight={800}>Holding Unit Information</Typography>}');
    expect(WEB('pages', 'ClosedDealsPage.tsx')).toContain('{!embedded && <Typography variant="h5" fontWeight={800} sx={{ mb: 2 }}>🏆 Sold Deals</Typography>}');
  });

  it('the fixed stage line that described stages no booking moves through is gone', () => {
    expect(WEB('pages', 'BookingPage.tsx')).not.toContain('>Available → Reserve → Booking → Deposit → Contract → Transfer → Completed<');
  });
});
