import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * Press a day, or a position, to add work there (owner, 2027-01-01): "Make this interactive easily to
 * add new task: if I click in the day of the month it will open for me to add task or plan for the
 * active plans", and the same for a position on the Team tab. The owner chose "A small menu": new
 * content, a new repeat plan, and the work of the active repeat plans there, each form filled in.
 * Read as source: the page has no browser tests.
 */
const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');
const calendar = WEB('components', 'MonthCalendar.tsx');
const menu = WEB('pages', 'marketing', 'AddWorkMenu.tsx');
const page = WEB('pages', 'marketing', 'ContentPlannerPage.tsx');
const team = WEB('pages', 'marketing', 'ContentTeam.tsx');
const planDialog = WEB('pages', 'marketing', 'ContentPlanDialog.tsx');
const itemDialog = WEB('pages', 'marketing', 'ContentItemDialog.tsx');
const helpers = WEB('pages', 'marketing', 'contentPlanner.ts');

describe('the small menu works with a finger', () => {
  it('is a sheet from the bottom on a phone and a small menu beside the press on a larger screen', () => {
    expect(menu).toContain("useMediaQuery(theme.breakpoints.down('md'))");
    expect(menu).toContain('<Drawer anchor="bottom"');
    expect(menu).toContain('<Popover');
  });
  it('has rows a finger can hit, and says why a row cannot be used', () => {
    expect(menu).toContain('minHeight: 48');
    expect(menu).toContain('secondary={a.disabled}');
  });
  it('closes before it opens what was chosen, so a form is never under the menu', () => {
    expect(menu).toContain('const run = (f: () => void) => () => { onClose(); f(); };');
  });
});

describe('a calendar day', () => {
  it('opens from anywhere on the cell but its chips and "+N", and from its number with the keyboard', () => {
    expect(calendar).toContain('onDayClick?: (day: string, el: HTMLElement) => void;');
    expect(calendar).toContain(`closest('button, a, [role="button"]')`);
    expect(calendar).toContain('aria-label={`${DAY_WORDS(day)}: ${dayActionLabel ?? \'open\'}`}');
  });
  it('offers new content and a new repeat plan on that day, and what goes out that day, the repeat plans\' first', () => {
    expect(page).toContain('onDayClick={(day, el) => setDayMenu({ day, el })}');
    expect(page).toContain("label: 'New content on this day'");
    expect(page).toContain("label: 'New repeat plan from this day'");
    expect(page).toContain('items.filter((it) => it.publishDay === day)');
    expect(page).toContain('Number(!a.planId) - Number(!b.planId)');
    expect(page).toContain('planned.filter((d) => d.day === day)');
  });
  it('fills the day in: the content goes out that day; the plan starts that day, on its weekday and day of the month', () => {
    expect(page).toContain('onNewItem({ publishAt: `${day}T10:00` })');
    expect(page).toContain('onNewPlan(planSeedOfDay(day))');
    expect(helpers).toContain("return { startsOn: day, repeat: 'weekly', weekdays: [new Date(`${day}T00:00:00Z`).getUTCDay()], monthDay: String(Number(day.slice(8))) };");
  });
  it('on a phone the whole day is one place for a finger: its bars open the day too', () => {
    expect(page).toContain('onItemClick={phone ? undefined :');
    expect(page).toContain('onDayClick={(day, el) => setDayMenu({ day, el })}');
    // its bars are drawn, not chips with a "+N" of their own, and nothing scrolls to a list under the calendar
    expect(page).toContain('renderDay={renderDay}');
    expect(page).not.toContain('onMore=');
  });
  it('does not start a repeat plan on a day gone by', () => {
    expect(page).toContain("disabled: past ? 'A repeat plan starts today or later' : undefined");
  });
  it('opens a plan where it was pressed, not on another tab', () => {
    expect(page).toContain('onPlan={openPlan}');
    expect(page).not.toContain("setView('plans')");
  });
});

describe('a position on the Team tab', () => {
  it('opens from a press on its card, not on Set, history or its figures, and from its own + button', () => {
    expect(team).toContain(`if (!(e.target as HTMLElement).closest('button, a, [role="button"]')) setRoleMenu({ role: r.role, el: e.currentTarget });`);
    expect(team).toContain('aria-label={`Add work for ${r.label}`}');
  });
  it('offers new content and a new repeat plan for it, and its active repeat plans', () => {
    expect(team).toContain("label: 'New content for this position'");
    expect(team).toContain("label: 'New repeat plan for this position'");
    expect(team).toContain('(plans ?? []).filter((p) => p.active && !!p.section && (codes.includes(p.section) || (designsOn.includes(p.section) && !!p.designerId)))');
  });
  it('fills in its first type of work (the form can change it) and its person as the server would route it', () => {
    expect(team).toContain('onNewItem(first ? sectionSeed(meta, first) : {})');
    expect(helpers).toContain("if (route?.as === 'write') return { section, ownerId: route.userId };");
    expect(helpers).toContain("if (route?.as === 'design') return { section, designerId: route.userId };");
  });
});

describe('both forms open filled in', () => {
  it('a repeat plan takes what it starts with, a saved plan never', () => {
    expect(planDialog).toContain('seed?: Partial<Form>;');
    expect(planDialog).toContain('useState<Form>(() => ({ ...formOf(plan, meId), ...(plan ? {} : seed) }))');
  });
  it('a new item takes it, and a second one filled in differently opens fresh', () => {
    expect(page).toContain("seed={open.id ? undefined : open.seed}");
    expect(page).toContain('key={open.id ?? `new:${JSON.stringify(open.seed ?? {})}`}');
    expect(itemDialog).toContain('useState<Form>(() => formOf(null, meId, seed))');
  });
});
