import * as fs from 'fs';
import * as path from 'path';

/**
 * Two more things reported 2026-10-26.
 *
 * · The Visit Plans table showed a Status chip and nothing else, so a plan two days late and one
 *   from June both read "Pending". The tile above it, "Overdue Follow-up: 1272", counts customer
 *   LEADS whose next follow-up has passed — not plans — which is how a figure in the thousands came
 *   to sit over a table of 28 plans.
 *
 * · The agency popup opened from the Matrix listed contact, status and profile, and none of the
 *   three things somebody opens it for: the tags, how many units the agency has sold, and how often
 *   we have been there this month.
 */
const api = (...p: string[]) => path.join(__dirname, '..', '..', 'src', ...p);
const web = (...p: string[]) => path.join(__dirname, '..', '..', '..', 'web', 'src', ...p);

const RULE = fs.readFileSync(api('common', 'overdue-plan.ts'), 'utf8');
const VISIT = fs.readFileSync(api('visit', 'visit.service.ts'), 'utf8');
const AUTOMATION = fs.readFileSync(api('automation', 'automation.service.ts'), 'utf8');
const AGENCY = fs.readFileSync(api('agency', 'agency.service.ts'), 'utf8');
const PLANS = fs.readFileSync(web('pages', 'PlansPage.tsx'), 'utf8');
const DIALOG = fs.readFileSync(web('components', 'AgencyInfoDialog.tsx'), 'utf8');

describe('a late plan says how late', () => {
  it('the server works it out, so the rows and the tile cannot drift apart', () => {
    expect(VISIT).toMatch(/import \{ overdueDays \} from '\.\.\/common\/overdue-plan'/);
    expect(VISIT).toMatch(/overdueDays: overdueDays\(r, now\)/);
  });

  it('and the row shows it beside the status chip', () => {
    expect(PLANS).toMatch(/\{!!p\.overdueDays && \(/);
    expect(PLANS).toMatch(/day\{p\.overdueDays === 1 \? '' : 's'\} overdue/);
  });

  it('a settled plan is never late, however old', () => {
    expect(RULE).toMatch(/export const SETTLED_PLAN_STATUS = \['done', 'cancelled'\]/);
  });
});

describe('the tile over the table counts what it says', () => {
  it('the lead counter is named for the leads it counts', () => {
    expect(PLANS).toMatch(/'Overdue Lead Follow-up'/);
    expect(PLANS).not.toMatch(/\['Overdue Follow-up',/);
  });

  it('and the plans get a counter of their own', () => {
    expect(PLANS).toMatch(/'Overdue Plans'/);
    expect(AUTOMATION).toMatch(/overduePlans/);
  });

  it('which uses the same rule as the per-row age, not a second definition', () => {
    expect(AUTOMATION).toMatch(/SETTLED_PLAN_STATUS/);
    expect(AUTOMATION).toMatch(/visitPlan\.count\(/);
  });

  it('the old lead count is unchanged — it was never wrong, only mislabelled', () => {
    // Moved to the Bangkok-day rule (owner, 2026-11-19): `nextFollowUpAt` is a timestamp, so "before
    // today" is before the instant today began in Bangkok — `businessDayStart(today)` — not UTC
    // midnight. Still the same count of customer leads; only the edge of "today" moved.
    expect(AUTOMATION).toMatch(/leadWhere\(\{ nextFollowUpAt: \{ lt: businessDayStart\(today\) \} \}\)/);
  });
});

describe('the agency popup shows what it is opened for', () => {
  it('how many units the agency has sold', () => {
    expect(DIALOG).toMatch(/label="Total units sold"/);
  });

  it('how often we have been there this month', () => {
    expect(DIALOG).toMatch(/label="Visits this month"/);
    expect(AGENCY).toMatch(/const visitsThisMonth = await this\.prisma\.visitPlan\.count\(/);
  });

  it('counted within the current calendar month, from the visits we made (keyed as a visit, 2026-12-27)', () => {
    const at = AGENCY.indexOf('const monthStart');
    expect(at).toBeGreaterThan(-1);
    const block = AGENCY.slice(at, at + 600);
    expect(block).toMatch(/\.\.\.physicalVisitWhere\(\)/);
    expect(block).toMatch(/planDate: \{ gte: monthStart, lt: nextMonth \}/);
  });

  it('and actually returned, not merely counted', () => {
    // counting it and then returning the bare agency is the same as not counting it
    // (with each seller's seat since 2026-12-22: main seller and co-seller)
    expect(AGENCY).toMatch(/return \{ \.\.\.agency, assignments: withSeats\(agency\.assignments\), visitsThisMonth \};/);
  });

  it('and its tags, read the way the agency list reads them', () => {
    expect(DIALOG).toMatch(/const tagList: string\[\] = String\(data\?\.tags \?\? ''\)\.split\(','\)/);
    expect(DIALOG).toMatch(/minWidth: 118, flexShrink: 0 \}\}>Tags</);
  });

  it('a count that could not be worked out is left out rather than shown as 0', () => {
    // "0 visits" and "we could not count" are different answers
    expect(DIALOG).toMatch(/typeof data\.visitsThisMonth === 'number' \? data\.visitsThisMonth : undefined/);
  });
});
