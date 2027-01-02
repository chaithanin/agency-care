import 'reflect-metadata';
import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import {
  LEGEND, ONB_VIEWS, VIEW_STORE_KEY, agendaDays, entryChipLabel, entryColor, entrySummary, filterParams, lateEntries,
  mondayOf, onbViewOf, rememberView, shiftDay, shownEntries, storedView, weekDays, type OnbCalEntry,
} from '../../../web/src/components/onboarding/onboardingViews';

/**
 * The Onboarding page's view switch (owner, 2026-12-31: "Please add option to see as Callander view
 * or pipline view of agency onboarding pipline view So we can easely see the information"): Cards
 * (as it was), Pipeline (New Acquisition's board itself) and Calendar, left of Checklist topics where the
 * owner drew two boxes. The server half is test/agency-onboarding/onboarding-views.spec.ts.
 */

const WEB = join(__dirname, '../../../web/src');
const read = (...p: string[]) => readFileSync(join(WEB, ...p), 'utf8');

function memoryStore(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, m };
}

describe('the view switch', () => {
  it('Cards, Pipeline, Calendar - Cards first, the page as it was', () => {
    expect(ONB_VIEWS).toEqual(['cards', 'pipeline', 'calendar']);
  });

  it('this device keeps the view picked last; a new visit opens it', () => {
    const store = memoryStore();
    expect(storedView(store)).toBe('cards');
    rememberView('calendar', store);
    expect(store.m.get(VIEW_STORE_KEY)).toBe('calendar');
    expect(storedView(store)).toBe('calendar');
  });

  it('anything else stored, or a storage that throws, opens Cards', () => {
    expect(storedView(memoryStore({ [VIEW_STORE_KEY]: 'kanban' }))).toBe('cards');
    expect(storedView({ getItem: () => { throw new Error('blocked'); } })).toBe('cards');
    expect(() => rememberView('pipeline', { setItem: () => { throw new Error('full'); } })).not.toThrow();
    expect(onbViewOf('pipeline')).toBe('pipeline');
    expect(onbViewOf(undefined)).toBeNull();
  });

  const dash = read('components', 'onboarding', 'OnboardingDashboard.tsx');

  it('is the page\'s state, in the address, so Back from an onboarding returns to the view it was opened from', () => {
    expect(dash).toContain("usePageState<OnbView>('onboarding.view', () => storedView(), { url: 'view' })");
    expect(dash).toContain('rememberView(view)');
  });

  it('stands left of Checklist topics, where the owner drew it, and is kept out of translation', () => {
    const toggle = dash.indexOf('<ToggleButtonGroup');
    expect(toggle).toBeGreaterThan(-1);
    expect(toggle).toBeLessThan(dash.indexOf('Checklist topics\n'));
    expect(dash.slice(toggle, dash.indexOf('</ToggleButtonGroup>'))).toMatch(/translate="no"[\s\S]*translate="no"/);
  });

  it('each view is drawn with the page\'s filters: search, Status, Phase, Active from/to', () => {
    expect(dash).toContain('filterParams({ q, status, phase, from, to })');
    expect(dash).toContain('<NewAgencyPipeline embed={{ params: viewParams, onOpen }} />');
    expect(dash).toContain('<OnboardingCalendarView params={viewParams} onOpen={onOpen} />');
  });

  it('sends only the filters that are set', () => {
    expect(filterParams({ q: '  sea ', status: '', phase: '3', from: '2026-12-01', to: undefined })).toEqual({ q: 'sea', phase: '3', from: '2026-12-01' });
    expect(filterParams({})).toEqual({});
  });
});

describe('the Pipeline view is New Acquisition\'s board itself, embedded (owner, 2027-01-02)', () => {
  const dashboard = read('components', 'onboarding', 'OnboardingDashboard.tsx');
  const acq = read('components', 'onboarding', 'NewAgencyPipeline.tsx');
  const acquisitionPage = read('pages', 'NewAcquisitionPage.tsx');
  const body = acq.slice(acq.indexOf('export default function NewAgencyPipeline('), acq.indexOf('export function PipelineBoard('));

  it('the Onboarding page draws the one component; no wrapper or copy of it is left', () => {
    expect(dashboard).toContain("import NewAgencyPipeline from './NewAgencyPipeline';");
    expect(existsSync(join(WEB, 'components', 'onboarding', 'OnboardingPipelineView.tsx'))).toBe(false);
    // New Acquisition draws it with no embed, as it always did
    expect(acquisitionPage).toContain('<NewAgencyPipeline />');
    expect(acq).toContain('export default function NewAgencyPipeline({ embed }: { embed?: PipelineEmbed } = {})');
  });

  it('keeps the board\'s title, counts, board/table switch and Refresh in both places', () => {
    for (const bit of [
      '<Typography variant="h5" fontWeight={700}>New Agency Pipeline</Typography>',
      'label={`${data.total} agenc${data.total === 1 ? \'y\' : \'ies\'}`}',
      'label={`${attention} waiting on somebody`}',
      '<ToggleButton value="kanban" aria-label="Kanban view">',
      '<ToggleButton value="list" aria-label="Table view">',
      'aria-label="Refresh"',
    ]) {
      expect(body).toContain(bit);
      // drawn whatever `embed` is: not inside the embedded-only or New-Acquisition-only parts
      const at = body.indexOf(bit);
      expect(at).toBeLessThan(body.indexOf('{embed ? ('));
    }
  });

  it('one filter bar: the Onboarding page\'s drives the board; the board\'s Search, Seller and Added since are not drawn there', () => {
    const own = body.slice(body.indexOf('{!embed && ('), body.indexOf('{loading && <LinearProgress'));
    for (const box of ['label="Search agency or seller"', '<TextField {...p} label="Seller" />', 'label="Added since"']) expect(own).toContain(box);
    expect(body).toContain("? { ...JSON.parse(pageQuery), mode: 'onboarding' }");
    expect(body).toContain(': { since: since || undefined, q: q.trim() || undefined, sellerId: seller?.id || undefined },');
    expect(body).toContain('const pageQuery = embed ? JSON.stringify(embed.params) : \'\';');
    // no seller list is fetched for a box that is not there
    expect(body).toContain('if (embedded) return; // no Seller box on the Onboarding page');
  });

  it('its board/table switch does not take the Onboarding page\'s `view` from the address', () => {
    expect(body).toContain("usePageState<'kanban' | 'list'>(embedded ? 'onboarding.pipe.layout' : 'acq.view', 'kanban', { url: embedded ? 'layout' : 'view' })");
  });

  it('Not started and its Start onboarding button are on the embedded board too', () => {
    expect(body).toContain('<PipelineBoard columns={columns} onOpen={open} onStart={data.can.start ? start : undefined} starting={starting}');
    expect(acq).toContain("{col.key === NOT_STARTED && notStartedNote ? notStartedNote : 'Empty'}");
    expect(body).toContain("notStartedNote={hidden ? 'Not shown while a Status or Phase is picked' : undefined}");
  });

  it('a press opens the onboarding on the Onboarding page (Back returns to the board), or the agency when it has none', () => {
    expect(body).toContain('? embed.onOpen(agencyId)');
    expect(body).toContain(": navigate(`/onboarding?agency=${encodeURIComponent(agencyId)}`, { state: { fromList: true } }));");
    expect(body).toContain("const open = (c: PipeCard) => (c.kind === 'onboarding' ? openOnboarding(c.agencyId) : openAgency(c.agencyId));");
  });
});

// ── the calendar ─────────────────────────────────────────────────────────────

const entry = (over: Partial<OnbCalEntry>): OnbCalEntry => ({
  id: 'x', kind: 'follow_up', day: '2026-12-28', label: 'Follow-up', late: false, agencyId: 'A1', agencyName: 'Sea View',
  agencyCode: 'AG1', status: 'in_progress', phase: 2, employeeId: 'e1', employeeName: 'Ann', ...over,
});

describe('the calendar\'s colours and legend', () => {
  it('a late follow-up is red; the legend says so', () => {
    expect(entryColor(entry({ late: true }))).toBe('error');
    expect(entryColor(entry({}))).toBe('warning');
    expect(LEGEND.find((l) => l.key === 'late')).toMatchObject({ label: 'Late follow-up', color: 'error' });
  });

  it('one colour per kind, each in the legend', () => {
    expect(LEGEND.map((l) => l.key)).toEqual(['follow_up', 'late', 'started', 'phase_done', 'completed']);
    for (const kind of ['follow_up', 'started', 'phase_done', 'completed'] as const) {
      expect(entryColor(entry({ kind }))).toBe(LEGEND.find((l) => l.key === kind)!.color);
    }
  });

  it('a day of the month says which phase, a start or a completion before the agency\'s name', () => {
    expect(entryChipLabel(entry({ kind: 'phase_done', donePhase: 3 }))).toBe('P3 · Sea View');
    expect(entryChipLabel(entry({ kind: 'started' }))).toBe('Start · Sea View');
    expect(entryChipLabel(entry({ kind: 'completed' }))).toBe('Done · Sea View');
    expect(entryChipLabel(entry({}))).toBe('Sea View');
    // late says so in words too: the dark theme's red and its follow-up orange are one colour
    expect(entryChipLabel(entry({ late: true }))).toBe('Late · Sea View');
    expect(entrySummary(entry({ late: true, activityType: 'Call' }))).toBe('Late follow-up (after a Call) · Seller: Ann');
  });

  it('the legend switches kinds off and on; Late follow-up switches the red ones', () => {
    const all = [entry({ id: 'f' }), entry({ id: 'l', late: true }), entry({ id: 's', kind: 'started' })];
    expect(shownEntries(all, []).map((e) => e.id)).toEqual(['f', 'l', 's']);
    expect(shownEntries(all, ['follow_up']).map((e) => e.id)).toEqual(['l', 's']);
    expect(shownEntries(all, ['late']).map((e) => e.id)).toEqual(['f', 's']);
  });

  it('the late list leads with the most overdue', () => {
    const list = lateEntries([entry({ id: 'b', late: true, day: '2026-12-20' }), entry({ id: 'n' }), entry({ id: 'a', late: true, day: '2026-11-02' })]);
    expect(list.map((e) => e.id)).toEqual(['a', 'b']);
  });
});

describe('the calendar\'s days', () => {
  it('a week starts on Monday', () => {
    expect(mondayOf('2026-12-31')).toBe('2026-12-28');
    expect(mondayOf('2026-12-28')).toBe('2026-12-28');
    expect(mondayOf('2027-01-03')).toBe('2026-12-28');
    expect(weekDays('2026-12-28')).toEqual(['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03']);
    expect(shiftDay('2026-12-28', -7)).toBe('2026-12-21');
  });

  it('a phone lists the month\'s days that have entries, in order', () => {
    const days = agendaDays([entry({ id: '2', day: '2026-12-30' }), entry({ id: '1', day: '2026-12-02' }), entry({ id: 'n', day: '2027-01-02' }), entry({ id: '3', day: '2026-12-30' })], '2026-12');
    expect(days.map((d) => [d.day, d.entries.map((e) => e.id)])).toEqual([['2026-12-02', ['1']], ['2026-12-30', ['2', '3']]]);
  });
});

describe('the calendar view', () => {
  const cal = read('components', 'onboarding', 'OnboardingCalendarView.tsx');

  it('reads the calendar through the page\'s filters', () => {
    expect(cal).toContain("api.get<OnbCalData>('/agency-onboarding/calendar', { params: JSON.parse(query) })");
  });

  it('reuses the shared month calendar, with a week and a phone list beside it (no new library)', () => {
    expect(cal).toContain("import MonthCalendar, { type CalendarItem } from '../MonthCalendar';");
    expect(cal).toContain('<WeekView');
    expect(cal).toMatch(/phone \? \(/);
    const pkg = readFileSync(join(WEB, '..', 'package.json'), 'utf8');
    expect(pkg).not.toMatch(/fullcalendar|react-big-calendar/);
  });

  it('a press opens the onboarding; the day\'s list and the late / no-date lists are steps, so Back returns to them', () => {
    expect(cal).toContain("usePageState<string | null>('onboarding.cal.day', null, { step: true })");
    expect(cal).toContain("usePageState<CalList | null>('onboarding.cal.list', null, { step: true })");
    expect(cal).toContain('onOpen(e.agencyId)');
    expect(cal).toContain('No follow-up date · ${noFollowUp.length}');
  });

  it('the month, the week and the mode are remembered on Back', () => {
    expect(cal).toContain("usePageState<'month' | 'week'>('onboarding.cal.mode', 'month')");
    expect(cal).toContain("usePageState('onboarding.cal.month', () => businessMonth())");
    expect(cal).toContain("usePageState('onboarding.cal.week', () => mondayOf(businessToday()))");
  });
});
