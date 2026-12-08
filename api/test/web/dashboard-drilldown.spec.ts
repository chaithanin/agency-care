import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';

/**
 * Every figure on a dashboard can open the data behind it — measured, and only ever improving
 * (owner, 2026-11-10: "ทำให้แดชบอร์ดนี้เป็นแบบโต้ตอบได้ โดยแดชบอร์ดทุกตัวในระบบจะต้องมีคุณสมบัตินี้").
 *
 * ── Why this is a ratchet and not an equality ───────────────────────────────
 *
 * "Every dashboard" sounds like eight pages. It is not. Sweeping `web/src` for the figure-card
 * family — `*Card`, `Kpi*`, `Metric*`, `Tile`, `Figure`, `Stat*` — finds **55 components across
 * about twenty files**, because there is no shared stat card: each page grew its own. That is also
 * why the property could not be stated anywhere before this change; there was no one place to
 * state it in, so `components/DrillDown.tsx` is now that place.
 *
 * Wiring all of them in one change would mean inventing a destination for each, and a figure that
 * opens a list showing a DIFFERENT number than the figure is worse than a figure that does not
 * open: the reader cannot tell which of the two is lying and both look official. Each destination
 * is a decision about what that number means, so they land in batches as they are decided.
 *
 * A ratchet makes that honest. The count may fall and may never rise, so the work is measurable
 * and a new dashboard cannot quietly add another dead figure.
 *
 * NOTE: the sweep deliberately over-matches. `StatusChip`, `CardSkeleton`, `SettingCard` and
 * friends are not figures and will never take a destination — they sit in the remainder forever
 * and that is fine, because the number that matters is the DIRECTION of travel, not zero.
 */

const WEB = join(__dirname, '..', '..', '..', 'web', 'src');

const FAMILY = /^(?:export )?function ([A-Za-z]*(?:Card|Kpi|Metric|Tile|Figure|Stat)[A-Za-z]*)\(([\s\S]{0,600}?)\)\s*\{/gm;

/** Does this component take somewhere to go? `to` for a route, `onClick` to filter in place. */
const takesDestination = (props: string) => /\bto\??\s*[,:}]|onClick/.test(props);

function tsxFiles(dir = WEB, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) tsxFiles(full, out);
    else if (name.endsWith('.tsx')) out.push(full);
  }
  return out;
}

function sweep() {
  const wired: string[] = [];
  const dead: string[] = [];
  for (const file of tsxFiles()) {
    const rel = file.slice(WEB.length + 1).replace(/\\/g, '/');
    const src = readFileSync(file, 'utf8');
    for (const m of src.matchAll(FAMILY)) {
      (takesDestination(m[2]) ? wired : dead).push(`${rel}:${m[1]}`);
    }
  }
  return { wired, dead };
}

/**
 * Measured 2026-11-10, straight after the first four were wired. May fall, may never rise.
 *
 * Falling means a figure learned where its rows live. Rising means somebody drew a new number
 * that cannot be opened — which is the thing the owner asked to stop happening.
 */
const DEAD_CEILING = 44; // 47 → 46 leads registration → 45 incomplete deals → 44 pending reports

/** Wired on purpose and must stay wired. A floor, not the whole list. */
const MUST_STAY_WIRED = [
  'components/DashboardAppointments.tsx:Figure',   // Today block, filters the table under it (#305)
  'pages/KpiPage.tsx:MetricCard',
  'pages/SalesDashboardTab.tsx:KpiCard',
  'pages/AssessmentDashboardPage.tsx:Tile',
  'pages/OmnichannelOverviewPage.tsx:Metric',
  // Batch 1: drives the filter that was already on the page, so the list cannot disagree with it.
  'pages/LeadsRegistrationReportPage.tsx:Kpi',
  // Batch 1: "Sellers affected" is data.sellers.length and the table below renders data.sellers.
  'pages/IncompleteDealsPage.tsx:Tile',
  // Group B, first one built: the figure and its rows are now one service call.
  'pages/VisitSummaryReportPage.tsx:Kpi',
  // The other half of the Today card. Filters the table under it rather than linking to /plans,
  // which initialises its own range to today MINUS TWO DAYS and ignores ?from=/?to= — so the link
  // would have opened roughly three times the rows the figure counted.
  'components/DashboardTodayVisits.tsx:VisitFigure',
  'pages/AgencySalesPage.tsx:Stat',                // every tile opens the agency table it totals
  // Dashboard -> Seller Performance (2026-12-03): each "done / planned" cell opens the plans it
  // counts and AGENCY opens the agencies assigned - test/dashboard/seller-performance-drill.spec.ts.
  'pages/DashboardPage.tsx:DrillFigure',
  // Manager Report (2026-12-06): each headline opens its section below, or the Holding board.
  // In the shared blocks since 2026-12-08, used by the Seller Report as well.
  'components/reportBlocks.tsx:BigTile',
];

describe('dashboard figures can open the data behind them', () => {
  const { wired, dead } = sweep();

  it('CONTROL — the sweep is looking at the whole app, not at nothing', () => {
    // Every assertion below passes trivially if this collapses.
    expect(wired.length + dead.length).toBeGreaterThan(40);
    expect(tsxFiles().length).toBeGreaterThan(100);
  });

  it('CONTROL — and it is not matching everything, so "wired" means something', () => {
    // If `takesDestination` were always true the ratchet would read 0 and prove nothing.
    expect(dead.length).toBeGreaterThan(0);
    expect(wired.length).toBeGreaterThan(0);
  });

  it('the figures wired so far are still wired', () => {
    // Listed, not counted: a count sends the reader back to work out which one broke.
    expect(MUST_STAY_WIRED.filter((f) => !wired.includes(f))).toEqual([]);
  });

  it('the number of figures with nowhere to go only ever falls', () => {
    // If this fails because the number went UP, a new figure was drawn with no destination.
    // If it fails because it went DOWN, lower DEAD_CEILING in this file — that is the point.
    expect(dead.length).toBeLessThanOrEqual(DEAD_CEILING);
  });

  it('the shared primitive exists and refuses to fake an affordance', () => {
    // A control that highlights on hover and then does nothing reads as a broken page, so
    // DrillDown renders the figure untouched when it has no destination.
    const src = readFileSync(join(WEB, 'components', 'DrillDown.tsx'), 'utf8');
    expect(src).toContain('if (!to && !onClick) return <>{children}</>');
    expect(src).toContain('aria-label');
  });
});
