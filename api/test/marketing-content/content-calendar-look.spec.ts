import { readFileSync } from 'fs';
import { join } from 'path';
import { MAKING, dayBars, monthPieces, monthTally, stageOf, tallyOf, type DayThing } from '../../../web/src/pages/marketing/calendarLook';

/**
 * The Content Planner's calendar as colour bars with counts and the month's work by where it stands
 * (owner, 2027-01-02: "Since you already uploaded the content topics you need to show it nicely
 * professionally here in the Callander so we can see the work status and waht is in the plan. Now
 * there is nothing to see on the Callander"; their choice: "Colour bars with counts").
 */
const web = (f: string) => readFileSync(join(__dirname, '../../../web/src', f), 'utf8');
const page = web('pages/marketing/ContentPlannerPage.tsx');
const calendar = web('components/MonthCalendar.tsx');
const daySheet = web('pages/marketing/DayPlanSheet.tsx');
const dayPlan = web('pages/marketing/dayPlan.ts');

const thing = (category: string | null, over: Partial<DayThing> = {}): DayThing => ({ category, status: 'draft', planned: false, late: false, ...over });

describe('a day: one bar a category, with how many', () => {
  it('counts each category once, the most first, with the planned, late and published among them', () => {
    const bars = dayBars([
      ...Array.from({ length: 11 }, () => thing('stories', { planned: true, status: null })),
      thing('posts', { status: 'published' }), thing('posts', { status: 'approved', late: true }),
      thing('gmb', { status: 'cancelled' }),
      thing(null),
    ]);
    expect(bars).toEqual([
      { category: 'stories', n: 11, planned: 11, late: 0, published: 0 },
      { category: 'posts', n: 2, planned: 0, late: 1, published: 1 },
      { category: '', n: 1, planned: 0, late: 0, published: 0 },
    ]);
  });

  it('an empty day has no bars', () => {
    expect(dayBars([])).toEqual([]);
  });
});

describe('the month: its work by where it stands', () => {
  const items = [
    { status: 'draft' as const, publishDay: '2027-01-05', late: true },
    { status: 'changes_asked' as const, publishDay: '2027-01-06', late: false },
    { status: 'waiting_approval' as const, publishDay: '2027-01-07', late: false },
    { status: 'approved' as const, publishDay: '2027-01-08', late: false },
    { status: 'published' as const, publishDay: '2027-01-09', late: false },
    { status: 'cancelled' as const, publishDay: '2027-01-09', late: false },
    { status: 'draft' as const, publishDay: '2027-02-01', late: false }, // next month
    { status: 'draft' as const, publishDay: null, late: false }, // no day yet: listed above the calendar
  ];
  it('each piece once in its stage; late counted over them; other months and cancelled left out', () => {
    const t = monthTally(items, [{ day: '2027-01-20' }, { day: '2027-01-21' }, { day: '2027-02-02' }], '2027-01-01', '2027-01-31');
    expect(t).toEqual({ total: 7, planned: 2, making: 2, approval: 1, approved: 1, published: 1, late: 1 });
    expect(t.planned + t.making + t.approval + t.approved + t.published).toBe(t.total);
  });
  it('being made is written, designed or sent back', () => {
    expect([...MAKING]).toEqual(['draft', 'copy_ready', 'design_ready', 'changes_asked']);
  });
  it('each figure is the length of the list it opens', () => {
    const planned = [{ day: '2027-01-20', planId: 'p1' }, { day: '2027-02-02', planId: 'p2' }];
    const p = monthPieces(items, planned, '2027-01-01', '2027-01-31');
    const t = tallyOf(p);
    expect(p.planned.map((d) => d.planId)).toEqual(['p1']);
    expect(p.making.map((i) => i.publishDay)).toEqual(['2027-01-05', '2027-01-06']);
    expect(p.late.map((i) => i.publishDay)).toEqual(['2027-01-05']);
    for (const k of ['planned', 'making', 'approval', 'approved', 'published', 'late'] as const) expect(t[k]).toBe(p[k].length);
    expect(stageOf('cancelled')).toBeNull();
    expect(stageOf('copy_ready')).toBe('making');
  });
});

describe('on the page', () => {
  it('the calendar draws each day as its bars, and the month status sits above the budget', () => {
    expect(page).toContain('renderDay={renderDay}');
    expect(page).toContain('<DayBars bars={dayBars(');
    expect(page.indexOf('<MonthStatus tally={tally} month={month} onClick=')).toBeGreaterThan(0);
    expect(page.indexOf('<MonthStatus tally={tally} month={month} onClick=')).toBeLessThan(page.indexOf('Budget · {MONTH_LABEL(month)}'));
    for (const stage of ["label: 'Planned'", "label: 'Being made'", "label: 'Waiting approval'", "label: 'Approved'", "label: 'Published'"]) expect(page).toContain(stage);
  });
  it('each month figure opens the pieces it counts (every dashboard figure opens its data, 2026-11-10)', () => {
    expect(page).toContain('function MonthStatus({ tally, month, onClick }');
    expect(page).toContain("onClick={(e) => onClick(s.key, e.currentTarget)}");
    expect(page).toContain("onClick={(e) => onClick('late', e.currentTarget)}");
    expect(page).toContain(': pieces[open].map(({ it }) => {');
    expect(page).toContain('const tally = useMemo(() => tallyOf(pieces), [pieces]);');
  });
  it('no list of the whole month under the calendar: a day opens when its date is pressed (owner, 2027-01-02)', () => {
    expect(page).not.toContain('>Day by day<');
    expect(page).not.toContain('content-day-');
    expect(page).not.toContain("'Due days in the list below'");
    expect(page).toContain("'Due days: tap a day'");
    expect(page).toContain('onDayClick={(day) => setSheet({ day })}');
  });
  it("the day's sheet has what goes out, the plans' days, and the copy and design due that day", () => {
    // the day's list (owner, 2027-01-02): the calendar's own due entries are what it lists as due
    expect(page).toContain('items={items} planned={planned} due={all} categories={categories}');
    expect(dayPlan).toContain("if (it.publishDay !== day || it.status === 'cancelled') continue;");
    expect(dayPlan).toContain('if (d.day !== day) continue;');
    expect(dayPlan).toContain("if (m.date !== day || (m.kind !== 'copy' && m.kind !== 'design')) continue;");
    expect(daySheet).toContain('onClick={() => onOpen(row.item.id)}');
    expect(daySheet).toContain("const goes = row.goesOut ? `Goes out ${longDay(row.goesOut)}` : 'No day to go out yet';");
    expect(daySheet).toContain('name="Due this day"');
  });
  it('the shared calendar keeps its chips for every other page', () => {
    expect(calendar).toContain('renderDay?: (day: string, list: CalendarItem[]) => ReactNode;');
    expect(calendar).toContain('{renderDay ? renderDay(day, list) : <Stack spacing={0.25} sx={{ mt: 0.25 }}>');
  });
});
