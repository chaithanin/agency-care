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
  // Management only from 2026-12-09 ("restriction sales team cannot enter this page only managment");
  // open to the sales team again since 2026-12-15 (#15), each to the deals they are on.
  it('is once in the management menu and once in the sales menu, shown to whoever the page lets in', () => {
    const lines = entryLines.filter((l) => l.includes("to: '/bookings'"));
    expect(lines).toHaveLength(2);
    for (const l of lines) {
      expect(l).toContain("label: 'Booking'");
      expect(l).not.toContain('adminOnly');
      expect(l).toContain('hidden: !seesBookings(user)');
    }
    const salesNav = LAYOUT.slice(LAYOUT.indexOf('const salesNav'));
    expect(salesNav.slice(0, salesNav.indexOf('];'))).toContain("to: '/bookings'");
    // the same people the page lets in: management or the sales team
    // (the rule lives in roleAccess.ts, plain TypeScript; managementAccess.tsx re-exports it)
    const rule = WEB('auth', 'roleAccess.ts');
    expect(rule).toContain("export const SALES_TEAM_ROLES = ['closer', 'sales', 'staff', 'read_only'] as const;");
    expect(rule).toContain('return can(user, ADMIN_ROLES) || can(user, SALES_TEAM_ROLES);');
    expect(WEB('auth', 'managementAccess.tsx')).toContain("export { SALES_TEAM_ROLES, seesBookings } from './roleAccess';");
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
    // Outside it because a closer is in that tree and is not management here: the page guards
    // itself with ManagementOnly, so anybody else who follows a link is told why.
    const shared = APP.slice(APP.indexOf('<Route path="/modern-dashboard"'));
    for (const t of BOOKING_TABS) {
      expect(shared).toContain(`<Route path="${pathForBookingTab(t)}" element={<BookingHubPage />} />`);
    }
  });

  it('the page lets management and the sales team in, and tells anybody else why not', () => {
    expect(HUB).toContain('<ManagementOnly page="Booking" orSalesTeam');
    const guard = WEB('auth', 'managementAccess.tsx');
    expect(guard).toContain('if (can(user, ADMIN_ROLES)) return <>{children}</>;');
    expect(guard).toContain('if (orSalesTeam && can(user, SALES_TEAM_ROLES)) return <>{children}</>;');
  });

  it('the All Deals tab offers its writes to management only (#15)', () => {
    const page = WEB('pages', 'BookingPage.tsx');
    expect(page).toContain('const manage = useIsManagement();');
    expect(page).toContain("{manage && <Button variant=\"contained\" startIcon={<Add />} onClick={openNew}>New Booking</Button>}");
    expect(page).toContain('{manage && (\n                    <Stack direction="row" spacing={0.5} sx={{ mt: 1 }}>');
    expect(page).toContain('{manage && <TableCell>');
    // and the customer opens their profile
    expect(page).toContain('navigate(`/customers/${b.leadId}`)');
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
    // The old pages behind ?legacy=1 are management's too.
    expect(APP).toContain('<Route path="/holdings" element={<FoldedRoute to="/bookings/holding" legacy={<ManagementOnly page="Booking"><HoldingUnitsPage /></ManagementOnly>} />} />');
    expect(APP).toContain('<Route path="/closed-deals" element={<FoldedRoute to="/bookings/sold" legacy={<ManagementOnly page="Booking"><ClosedDealsPage /></ManagementOnly>} />} />');
  });

  it('/holdings is no longer a manager-only route that the Sales menu could not reach', () => {
    const managerTree = APP.slice(APP.indexOf('{isManager ? ('), APP.indexOf(') : ('));
    expect(managerTree).not.toContain('path="/holdings"');
  });

  it('the deal board sends a converted deal to the Sold tab directly — when management converted it', () => {
    const deals = WEB('pages', 'DealsPage.tsx');
    expect(deals).toContain("navigate('/bookings/sold')");
    expect(deals).toContain("onViewSoldDeal={canSendBooking ? () => { setConvertOpen(false); navigate('/bookings/sold'); } : undefined}");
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
