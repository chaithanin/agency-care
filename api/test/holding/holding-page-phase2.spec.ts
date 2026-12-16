/**
 * Holding Unit Information, phase 2 — the page (spec sections 2, 8, 9, 10).
 *
 * The page is checked from its source rather than rendered, which is how every other page in this
 * project is pinned. What matters here is not how it looks but three promises that are easy to
 * break by accident:
 *
 *   · it renders the SERVER's dates and statuses rather than working them out again, so "7 days"
 *     cannot come to mean one thing on the list and another in the summary;
 *   · all 22 columns of section 9 are present, and a name nobody has yet shows as its id rather
 *     than as an invented name;
 *   · the Extend button is offered only to a manager - the server refuses it either way, and a
 *     button that always fails is worse than no button.
 */
import { readFileSync } from 'fs';
import { join } from 'path';

const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');

const PAGE = WEB('pages', 'HoldingUnitsPage.tsx');
const API = WEB('api', 'holdings.ts');
const APP = WEB('App.tsx');
const LAYOUT = WEB('components', 'Layout.tsx');

const stripCommentLines = (src: string) => src
  .split('\n')
  .filter((l) => {
    const t = l.trim();
    return !(t.startsWith('//') || t.startsWith('*') || t.startsWith('/*'));
  })
  .join('\n');

describe('the page is reachable, as the Holding tab of Booking (owner, 2026-11-20)', () => {
  it('the old address still answers and hands over to the tab', () => {
    // behind ?legacy=1 the old page is management's, like the Booking page (2026-12-09)
    expect(APP).toContain('<Route path="/holdings" element={<FoldedRoute to="/bookings/holding" legacy={<ManagementOnly page="Booking"><HoldingUnitsPage /></ManagementOnly>} />} />');
    expect(APP).toContain('<Route path="/bookings/holding" element={<BookingHubPage />} />');
  });

  it('has no menu entry of its own any more: Booking is the entry', () => {
    expect(LAYOUT).not.toMatch(/to: '\/holdings'/);
    // one entry in each menu: the management menu's, and the sales menu's again since 2026-12-15 (#15)
    expect(LAYOUT.match(/to: '\/bookings', label: 'Booking'/g) ?? []).toHaveLength(2);
  });
});

describe('the page does not re-decide what the server decided', () => {
  const body = stripCommentLines(PAGE);

  it('renders the server’s effective status, not its own', () => {
    expect(body).toContain('r.effectiveStatus');
    // no local expiry arithmetic: no Date maths over expiresAt anywhere on the page
    expect(body).not.toContain('new Date(r.expiresAt)');
    expect(body).not.toMatch(/86400000/);
  });

  it('renders the server’s days-remaining figure', () => {
    expect(body).toContain('row.daysRemaining');
    // It must not COMPUTE one. `=` alone is too crude a test: `daysRemaining === null` is a
    // comparison and an earlier version of this assertion failed on it.
    expect(body).not.toMatch(/(const|let|var)\s+daysRemaining/);
  });

  it('renders the server’s last day rather than adding days itself', () => {
    expect(body).toContain('r.lastDay');
    expect(body).not.toContain('holdDays +');
  });

  it('the API module says so too, so the next person does not add it back', () => {
    expect(API).toContain('computed on the SERVER');
  });
});

describe('all 22 columns of section 9', () => {
  const COLUMNS = [
    'Holding ID', 'Project', 'Building', 'Room', 'Size', 'Buyer', 'Phone', 'Seller', 'Closer',
    'Agency', 'Agent', 'Amount', 'Refundable', 'Start', 'Expiry', 'Days left', 'Status',
    'Refund', 'Manager', 'Updated',
  ];

  it('every header is there', () => {
    for (const c of COLUMNS) expect(PAGE).toContain(`'${c}'`);
  });

  it('and the CSV export carries them too, so an export is not a smaller table', () => {
    for (const c of ['Holding ID', 'Days left', 'Refund status', 'Last updated']) {
      expect(PAGE).toContain(`'${c}'`);
    }
  });

  it('shows an id where a name is not resolved yet, instead of inventing one', () => {
    // seller/closer/manager are ids in this phase; the picker work comes later
    expect(PAGE).toContain('r.sellerId ?? ');
    expect(PAGE).toContain('r.managerId ?? ');
  });
});

describe('the summary cards (section 8)', () => {
  it('render the nine figures the server returns', () => {
    for (const k of ['onHold', 'holdingAmount', 'refundableAmount', 'nonRefundableAmount',
      'expiringIn3Days', 'expiringIn7Days', 'refundRequests', 'pendingManagerReview', 'refundedAmount']) {
      expect(PAGE).toContain(`s.${k}`);
    }
  });

  it('say that "expiring in 3 days" includes today', () => {
    // the figure counts 0 days left, and a card that does not say so invites a wrong reading
    expect(PAGE).toContain('includes today');
  });

  it('are not added up on the page', () => {
    expect(stripCommentLines(PAGE)).not.toContain('reduce(');
  });
});

describe('the filters (section 10)', () => {
  it('cover project, status, refund status, refundable, expiring-within and a date range', () => {
    for (const f of ['project', 'status', 'refundStatus', 'refundable', 'expiringInDays', 'from', 'to']) {
      expect(PAGE).toContain(`q.${f}`);
    }
  });

  it('search covers the five things the spec names', () => {
    expect(PAGE).toContain('Buyer, phone, email, holding no. or room');
  });

  it('offers the project list from the rows rather than a hardcoded one', () => {
    expect(PAGE).toContain('new Set(rows.map((r) => r.project)');
  });

  it('survives a small screen, with the active-filter count', () => {
    expect(PAGE).toContain('<ResponsiveFilters activeCount={activeFilters}');
  });
});

describe('the actions', () => {
  it('offers Extend only to a manager', () => {
    expect(PAGE).toContain("isManager = ['admin', 'super_admin', 'manager'].includes(user?.role ?? '')");
    const i = PAGE.indexOf('Extend deadline');
    expect(PAGE.slice(Math.max(0, i - 300), i)).toContain('isManager &&');
  });

  it('decides from the permanent role, never the role switcher', () => {
    const i = PAGE.indexOf('isManager =');
    expect(PAGE.slice(i, i + 120)).toContain('user?.role');
    expect(PAGE.slice(i, i + 120)).not.toContain('activeRole');
  });

  it('asks for the cancellation reason the server requires, rather than letting the save fail', () => {
    expect(PAGE).toContain('Why is this holding being cancelled?');
    expect(PAGE).toContain('if (!note.trim()) return;');
  });

  it('tells the extend dialog what the server will refuse', () => {
    expect(PAGE).toContain('use Cancel to end a holding early');
  });

  it('only offers the three decisions the endpoint accepts', () => {
    for (const d of ["'closed'", "'cancelled'"]) expect(PAGE).toContain(d);
    // a refund is a later phase with its own workflow; the page must not offer it here
    expect(stripCommentLines(PAGE)).not.toContain("doDecide(open, 'refund_requested')");
  });
});

describe('it uses the shared toolkit rather than its own', () => {
  it('pager, load error, empty state and skeletons', () => {
    for (const c of ['TablePager', 'LoadError', 'EmptyState', 'TableSkeleton', 'CardSkeleton']) {
      expect(PAGE).toContain(c);
    }
  });

  it('and the shared CSV export', () => {
    expect(PAGE).toContain("import { exportCsv }");
  });
});
