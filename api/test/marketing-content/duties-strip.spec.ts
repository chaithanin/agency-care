import { BadRequestException } from '@nestjs/common';
import { readFileSync } from 'fs';
import { join } from 'path';
import { MarketingContentService } from '../../src/marketing-content/marketing-content.service';
import { MarketingContentController } from '../../src/marketing-content/marketing-content.controller';
import { addDays } from '../../src/marketing-content/marketing-content.rules';
import { STRIP_MAX_DAYS, stripDuties, stripRange } from '../../src/marketing-content/marketing-team.rules';
import { bangkok } from '../../src/social-center/social-plan.rules';
import {
  BOXES_IN_VIEW, PIECE_DAYS, READ_DAYS, addDay, centreLeft, daysFrom, goingOut, grow, inSpan, inView, isMonday, keepAround, keepLeft, monthLabel,
  monthOf, nearEnds, nextPiece, pieceFirst, pieceLast, pieceOf, readParts, snapLeft, spanDays, spanRange, startSpan, stripLoad,
} from '../../../web/src/pages/marketing/dutyStrip';
import { dayLoad, planOfDay } from '../../../web/src/pages/marketing/dutiesLook';
import type { Duty } from '../../../web/src/pages/marketing/contentPlanner';

/**
 * My duties' day strip slides (owner, 2027-01-02, a phone screenshot of Content Planner → My duties →
 * This week → List, the 7-day strip "Mon 28 … Sun 3" marked in red: "this place need to be slide from
 * right to left interactive slider from side to side for long time so we can see the past and future
 * if we slide it"). He chose "As far as you slide" (starts on today, more days load at either end, a
 * Today button) and "Duties + what goes out" (the duties bar, late in red, and a count of the cards
 * going out that day).
 */

const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');
const page = WEB('pages', 'marketing', 'ContentDuties.tsx');
const stripTsx = WEB('pages', 'marketing', 'ContentDayStrip.tsx');

const duty = (o: Partial<Duty> & { itemId: string }): Duty => ({
  title: o.itemId, status: 'draft', kind: 'write_copy', label: 'Write the copy', due: null, overdue: false, today: false, ...o,
});

// ── the server: the duties of any days ───────────────────────────────────────────────────────────

describe('the days a strip asks for', () => {
  it('none given: nothing, and the reply is as it was', () => {
    expect(stripRange(undefined, undefined)).toBeNull();
    expect(stripRange('', '')).toBeNull();
  });

  it('both must be days; one alone is refused', () => {
    expect(stripRange('2027-01-01', undefined)).toEqual({ error: expect.stringContaining('YYYY-MM-DD') });
    expect(stripRange(undefined, '2027-01-01')).toHaveProperty('error');
    expect(stripRange('2027-02-30', '2027-03-10')).toHaveProperty('error');
    expect(stripRange('tomorrow', '2027-03-10')).toHaveProperty('error');
    expect(stripRange('2027-1-5', '2027-03-10')).toHaveProperty('error');
  });

  it('backwards is turned round; longer than 120 days is cut at 120 from the first', () => {
    expect(stripRange('2027-02-01', '2027-01-01')).toEqual({ from: '2027-01-01', to: '2027-02-01' });
    expect(STRIP_MAX_DAYS).toBe(120);
    expect(stripRange('2027-01-01', '2027-12-31')).toEqual({ from: '2027-01-01', to: addDays('2027-01-01', 119) });
    expect(stripRange('2027-01-01', addDays('2027-01-01', 119))).toEqual({ from: '2027-01-01', to: '2027-04-30' });
  });

  it('each duty is on its own due day, a late one too (still late); undated and other days are not', () => {
    const list = [
      duty({ itemId: 'late', due: '2026-12-29', overdue: true }),
      duty({ itemId: 'b', due: '2027-01-05' }),
      duty({ itemId: 'a', due: '2027-01-02', today: true }),
      duty({ itemId: 'before', due: '2026-11-01', overdue: true }),
      duty({ itemId: 'after', due: '2027-03-01' }),
      duty({ itemId: 'nodate' }),
    ];
    const s = stripDuties(list as unknown as Parameters<typeof stripDuties>[0], { from: '2026-12-28', to: '2027-01-10' });
    expect(s).toMatchObject({ from: '2026-12-28', to: '2027-01-10' });
    expect(s.duties.map((d) => d.itemId)).toEqual(['late', 'a', 'b']);
    expect(s.duties[0]).toMatchObject({ due: '2026-12-29', overdue: true });
  });
});

// ── the service, against a small in-memory Prisma (as in content-team.spec.ts) ──────────────────

type Rec = Record<string, any>;
function matches(row: Rec, where: Rec | undefined): boolean {
  if (!where) return true;
  return Object.entries(where).every(([k, cond]) => {
    if (k === 'AND') return (cond as Rec[]).every((c) => matches(row, c));
    if (k === 'OR') return (cond as Rec[]).some((c) => matches(row, c));
    const v = row[k];
    if (cond === null) return v === null || v === undefined;
    if (cond instanceof Date) return v instanceof Date && v.getTime() === cond.getTime();
    if (typeof cond !== 'object' || Array.isArray(cond)) return v === cond;
    return Object.entries(cond as Rec).every(([op, x]) => {
      switch (op) {
        case 'in': return (x as unknown[]).includes(v);
        case 'notIn': return !(x as unknown[]).includes(v);
        case 'has': return Array.isArray(v) && v.includes(x);
        case 'hasSome': return Array.isArray(v) && (x as unknown[]).some((y) => v.includes(y));
        case 'not': return x === null ? v != null : v !== x;
        case 'gte': return v != null && v >= x;
        case 'lte': return v != null && v <= x;
        case 'contains': return typeof v === 'string' && v.toLowerCase().includes(String(x).toLowerCase());
        case 'mode': return true;
        default: return matches(v ?? {}, { [op]: x });
      }
    });
  });
}
let seq = 0;
function table(rows: Rec[] = []) {
  return {
    rows,
    findUnique: async ({ where }: Rec) => { const r = rows.find((x) => x.id === where.id); return r ? { ...r } : null; },
    findFirst: async ({ where }: Rec = {}) => { const r = rows.find((x) => matches(x, where)); return r ? { ...r } : null; },
    findMany: async (q: Rec = {}) => rows.filter((r) => matches(r, q.where)).map((r) => ({ ...r })),
    count: async ({ where }: Rec = {}) => rows.filter((r) => matches(r, where)).length,
    create: async ({ data }: Rec) => { const row = { id: `id${++seq}`, createdAt: new Date(), updatedAt: new Date(), version: 1, remindersSent: [], channels: [], ...data }; rows.push(row); return row; },
    update: async ({ where, data }: Rec) => { const r = rows.find((x) => x.id === where.id)!; Object.assign(r, data); return r; },
    updateMany: async () => ({ count: 0 }),
    groupBy: async () => [],
  };
}
const USERS = [
  { id: 'freya', name: 'Freya', role: 'marketing', additionalRoles: [], isActive: true, photoUrl: null, employee: null },
  { id: 'thom', name: 'Thom', role: 'marketing', additionalRoles: [], isActive: true, photoUrl: null, employee: null },
  { id: 'boss', name: 'Khun Boss', role: 'manager', additionalRoles: [], isActive: true, photoUrl: null, employee: null },
];
function setup() {
  const db: Rec = {
    marketingContentItem: table(), marketingContentPlan: table(), marketingApproval: table(), marketingContentStep: table(),
    marketingRoleHolder: table([{ id: 'h0', role: 'marketing_manager', userId: 'freya', fromAt: new Date('2026-12-31T02:00:00Z'), toAt: null }]),
    attachment: table(), taskComment: table(), auditLog: table(), user: table(USERS.map((u) => ({ ...u }))), employee: table(), masterData: table(), marketingBudget: table(),
  };
  db.$transaction = async (fn: (tx: Rec) => Promise<unknown>) => fn(db);
  const notif = { createInAppFor: jest.fn(async () => ({ id: 'n' })) };
  return { db, svc: new MarketingContentService(db as any, { log: jest.fn(async () => undefined) } as any, notif as any) };
}
const me = (id: string, role = 'marketing') => ({ id, name: USERS.find((u) => u.id === id)?.name ?? id, role, activeRole: role, additionalRoles: [], isImpersonated: false, email: '' }) as any;
const today = () => bangkok(Date.now()).day;

describe('the duties route with from and to', () => {
  it('without them the reply is exactly as before: no strip', async () => {
    const { svc } = setup();
    await svc.create(me('freya'), { title: 'Today', ownerId: 'thom', copyDueOn: today() });
    const d = await svc.duties(me('thom'), undefined, 'week');
    expect(d).not.toHaveProperty('strip');
    expect(Object.keys(d).sort()).toEqual(['canPick', 'dueToday', 'later', 'overdue', 'person', 'time', 'today', 'upcoming', 'window']);
    // and the old call with the range left out entirely
    expect(await svc.duties(me('thom'), undefined, 'week', undefined)).toEqual(d);
  });

  it('with them: the person\'s duties due on those days, late ones on their own day', async () => {
    const { svc } = setup();
    await svc.create(me('freya'), { title: 'Late', ownerId: 'thom', copyDueOn: addDays(today(), -10) });
    await svc.create(me('freya'), { title: 'Next month', ownerId: 'thom', copyDueOn: addDays(today(), 40) });
    await svc.create(me('freya'), { title: 'Far', ownerId: 'thom', copyDueOn: addDays(today(), 200) });
    await svc.create(me('freya'), { title: 'Not his', ownerId: 'freya', copyDueOn: addDays(today(), 3) });
    const d = await svc.duties(me('thom'), undefined, 'week', { from: addDays(today(), -30), to: addDays(today(), 60) });
    expect(d.strip!.duties.map((x: Rec) => x.title)).toEqual(['Late', 'Next month']);
    expect(d.strip!.duties[0]).toMatchObject({ due: addDays(today(), -10), overdue: true });
    // the time view is as it was: the late one listed apart, not on its day
    expect(d.time.list.map((x: Rec) => x.title)).toEqual(['Late']);
  });

  it('a range that is not days is refused in words; a long one is cut at 120 days', async () => {
    const { svc } = setup();
    await expect(svc.duties(me('thom'), undefined, 'week', { from: '2027-01-01' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.duties(me('thom'), undefined, 'week', { from: 'x', to: 'y' })).rejects.toThrow('YYYY-MM-DD');
    const d = await svc.duties(me('thom'), undefined, 'week', { from: '2027-01-01', to: '2028-01-01' });
    expect(d.strip).toMatchObject({ from: '2027-01-01', to: addDays('2027-01-01', 119) });
  });

  it('the controller passes from and to only when asked, and who for a group', () => {
    const svc = { duties: jest.fn() };
    const c = new MarketingContentController(svc as any);
    c.duties(me('thom'), { userId: 'thom', window: 'week' });
    expect(svc.duties).toHaveBeenLastCalledWith(expect.anything(), 'thom', 'week', undefined, undefined);
    c.duties(me('thom'), { userId: 'thom', from: '2027-01-01', to: '2027-01-28' });
    expect(svc.duties).toHaveBeenLastCalledWith(expect.anything(), 'thom', undefined, { from: '2027-01-01', to: '2027-01-28' }, undefined);
    // a value that is not text never reaches the service
    c.duties(me('thom'), { from: { gt: '2027' } as any });
    expect(svc.duties).toHaveBeenLastCalledWith(expect.anything(), undefined, undefined, undefined, undefined);
  });

  it('the items list, dated: only what goes out on those days - not every open item again', async () => {
    const { svc } = setup();
    const inside = await svc.create(me('freya'), { title: 'Goes out', ownerId: 'thom', publishAt: `${addDays(today(), 5)}T10:00` });
    await svc.create(me('freya'), { title: 'Later', ownerId: 'thom', publishAt: `${addDays(today(), 90)}T10:00` });
    await svc.create(me('freya'), { title: 'No day', ownerId: 'thom' });
    const range = { from: today(), to: addDays(today(), 27) };
    const all = await svc.list(me('freya'), range);
    expect(all.items.map((i: Rec) => i.title).sort()).toEqual(['Goes out', 'Later', 'No day']);
    const dated = await svc.list(me('freya'), { ...range, dated: '1' });
    expect(dated.items.map((i: Rec) => i.id)).toEqual([inside.id]);
  });
});

// ── the strip's days (web/src/pages/marketing/dutyStrip.ts) ─────────────────────────────────────

describe('the strip\'s days, four weeks at a time', () => {
  it('pieces are four weeks, Monday to Sunday, and every day is in exactly one', () => {
    expect(PIECE_DAYS).toBe(28);
    const p = pieceOf('2027-01-02');
    expect(isMonday(pieceFirst(p))).toBe(true);
    expect(new Date(`${pieceLast(p)}T00:00:00Z`).getUTCDay()).toBe(0);
    expect(pieceFirst(p) <= '2027-01-02' && '2027-01-02' <= pieceLast(p)).toBe(true);
    expect(pieceOf(pieceLast(p))).toBe(p);
    expect(pieceOf(addDay(pieceLast(p), 1))).toBe(p + 1);
    expect(daysFrom(pieceFirst(p), pieceFirst(p + 1))).toBe(28);
  });

  it('it starts on a day with weeks either side of it, and grows a piece at either end', () => {
    const s = startSpan('2027-01-02');
    const days = spanDays(s);
    expect(days).toHaveLength(84);
    const at = days.indexOf('2027-01-02');
    expect(at).toBeGreaterThanOrEqual(28);
    expect(days.length - 1 - at).toBeGreaterThanOrEqual(28);
    expect(isMonday(days[0])).toBe(true);
    expect(days.every((d, i) => i === 0 || daysFrom(days[i - 1], d) === 1)).toBe(true);
    const left = grow(s, 'left');
    expect(spanDays(left).slice(28)).toEqual(days);
    expect(spanRange(left).from).toBe(addDay(days[0], -28));
    expect(spanDays(grow(s, 'right')).slice(0, 84)).toEqual(days);
    expect(nextPiece(s, 'left')).toBe(s.first - 1);
    expect(nextPiece(s, 'right')).toBe(s.last + 1);
    expect(inSpan(s, '2027-01-02')).toBe(true);
    expect(inSpan(s, addDay(days[0], -1))).toBe(false);
    expect(inSpan(null, '2027-01-02')).toBe(false);
  });

  it('reads are cut to what each route takes', () => {
    expect(READ_DAYS.duties).toBeLessThanOrEqual(STRIP_MAX_DAYS);
    expect(READ_DAYS.planned).toBeLessThanOrEqual(63); // plannedDays reads at most from + 62
    const parts = readParts('2027-01-04', addDay('2027-01-04', 83), 56);
    expect(parts).toEqual([{ from: '2027-01-04', to: addDay('2027-01-04', 55) }, { from: addDay('2027-01-04', 56), to: addDay('2027-01-04', 83) }]);
    expect(readParts('2027-01-04', '2027-01-04', 56)).toEqual([{ from: '2027-01-04', to: '2027-01-04' }]);
  });

  it('after a change it reads again only around the screen, and the day pressed', () => {
    const s = { first: 10, last: 20 };
    const mid = pieceFirst(15);
    expect(keepAround(s, mid)).toEqual({ first: 14, last: 16 });
    expect(keepAround(s, pieceFirst(10))).toEqual({ first: 10, last: 11 });
    expect(keepAround(s, mid, pieceFirst(19))).toEqual({ first: 14, last: 19 });
    // a day pressed outside what is held does not stretch it
    expect(keepAround(s, mid, pieceFirst(40))).toEqual({ first: 14, last: 16 });
  });
});

describe('what each day\'s box shows', () => {
  it('its duties bar is dayLoad\'s, late ones on their day', () => {
    const list = [
      duty({ itemId: 'a', due: '2026-12-29', overdue: true, category: 'brand' }),
      duty({ itemId: 'b', due: '2026-12-29', category: 'promo' }),
      duty({ itemId: 'c', due: '2027-01-05', minutes: 60 }),
      duty({ itemId: 'x' }),
    ];
    const days = ['2026-12-29', '2027-01-01', '2027-01-05'];
    expect(stripLoad(list, days)).toEqual(dayLoad(list, days));
    expect(stripLoad(list, days)[0]).toMatchObject({ count: 2, late: 1 });
  });

  it('the cards going out each day are as many as the day pressed lists', () => {
    const item = (id: string, day: string | null, status = 'approved') => ({ id, title: id, status, publishDay: day, publishTime: null, category: 'brand', owner: null, designer: null, approver: null, tagged: [] });
    const items = [item('a', '2027-01-02'), item('b', '2027-01-02', 'published'), item('c', '2027-01-02', 'cancelled'), item('d', '2027-01-03'), item('e', null)];
    const planned = [{ planId: 'p', day: '2027-01-03', time: '10:00' }, { planId: 'q', day: '2027-01-04', time: '10:00' }];
    const out = goingOut(items, planned);
    expect(out.get('2027-01-02')).toEqual({ n: 2, went: 1 });
    expect(out.get('2027-01-03')).toEqual({ n: 2, went: 0 });
    expect(out.get('2027-01-04')).toEqual({ n: 1, went: 0 });
    for (const day of ['2027-01-02', '2027-01-03', '2027-01-04', '2027-01-05']) {
      const p = planOfDay(items, planned, day, 'nobody');
      expect(out.get(day)?.n ?? 0).toBe(p.out.length + p.planned.length);
    }
  });

  it('the month over it follows the days in view; each week starts on a Monday', () => {
    expect(monthOf('2027-01-02')).toBe('January 2027');
    expect(monthLabel('2026-12-28', '2027-01-03')).toBe('December 2026 · January 2027');
    expect(monthLabel('2027-01-04', '2027-01-10')).toBe('January 2027');
    expect(isMonday('2026-12-28')).toBe(true);
    expect(isMonday('2027-01-03')).toBe(false);
  });
});

describe('where the strip is scrolled', () => {
  const box = 50;
  const view = BOXES_IN_VIEW * box;
  const total = 84 * box;

  it('a day is put in the middle, the 4th of 7, as far as the strip goes', () => {
    expect(BOXES_IN_VIEW).toBe(7);
    expect(centreLeft(40, box, view, total)).toBe(37 * box);
    expect(centreLeft(1, box, view, total)).toBe(0);
    expect(centreLeft(83, box, view, total)).toBe(total - view);
  });

  it('the days on screen, and the ends coming near', () => {
    expect(inView(37 * box, view, box, 84)).toEqual({ first: 37, last: 43 });
    expect(inView(37 * box + 20, view, box, 84)).toEqual({ first: 37, last: 43 });
    expect(inView(37 * box + 30, view, box, 84)).toEqual({ first: 38, last: 44 });
    expect(nearEnds(37 * box, view, total)).toEqual({ left: false, right: false });
    expect(nearEnds(3 * box, view, total)).toEqual({ left: true, right: false });
    expect(nearEnds(total - view - 2 * box, view, total)).toEqual({ left: false, right: true });
  });

  it('days added on the left keep the same days on screen; taken off, the same', () => {
    const first = '2026-12-07';
    const added = addDay(first, -28);
    expect(keepLeft(2 * box, first, added, box)).toBe(30 * box);
    const trimmed = addDay(first, 28);
    expect(keepLeft(40 * box, first, trimmed, box)).toBe(12 * box);
    expect(keepLeft(123, first, first, box)).toBe(123);
  });

  it('after a drag or the wheel it settles on the nearest day', () => {
    expect(snapLeft(124, box)).toBe(100);
    expect(snapLeft(126, box)).toBe(150);
    expect(snapLeft(126, 0)).toBe(126);
  });
});

// ── the page ─────────────────────────────────────────────────────────────────────────────────────

describe('the strip on My duties', () => {
  it('replaces the week\'s seven fixed boxes; an older server still gets those seven', () => {
    expect(page).not.toContain('function WeekStrip');
    expect(page).not.toContain('<WeekStrip');
    expect(page).toContain("import { DayStrip, useDayStrip } from './ContentDayStrip';");
    expect(page).toContain("const stripOn = mode === 'duties' && look === 'list' && w?.kind === 'week';");
    expect(page).toContain('<DayStrip load={stripDays} out={stripOut} today={w.today} picked={picked} onPick={setPicked} cats={cats} reading={!sd}');
    expect(page).toContain("{strip.state === 'none' ? (");
    expect(page).toContain('weekLoad.length === 7 && <DayStrip load={weekLoad} out={weekOut}');
  });

  it('slides by touch, mouse drag and wheel, settling on a day; loads more at either end with a mark there', () => {
    expect(stripTsx).toContain("scrollSnapType: 'x mandatory'");
    expect(stripTsx).toContain("scrollSnapAlign: 'start'");
    expect(stripTsx).toContain("flex: `0 0 calc(100% / ${BOXES_IN_VIEW})`");
    expect(stripTsx).toContain("el.addEventListener('wheel', onWheel, { passive: false });");
    expect(stripTsx).toContain('el.setPointerCapture(e.pointerId);');
    // the scroll is heard on the strip itself, so a strip shown again (another person) still loads more
    expect(stripTsx).toContain('onScroll={onScroll} onPointerDown={onPointerDown}');
    expect(stripTsx).toContain('onClickCapture=');
    expect(stripTsx).toContain("for (const side of SIDES) if (ends[side] && !failed?.[side]) onMore(side);");
    expect(stripTsx).toContain('el.scrollLeft = keepLeft(el.scrollLeft, prevFirst.current, first, box);');
    expect(stripTsx).toContain("<CircularProgress size={18} aria-label={side === 'left' ? 'Loading earlier days' : 'Loading later days'} />");
    // the duties of those days, their cards (only what goes out on them) and the repeat plans' days
    expect(stripTsx).toContain("params: { ...whose, from: r.from, to: r.to }");
    expect(stripTsx).toContain("params: { from: r.from, to: r.to, dated: '1' }");
    expect(stripTsx).toContain("'/marketing-content/plans/days'");
    // no page-wide sideways scroll: only the strip scrolls
    expect(stripTsx).toContain("overflowX: 'auto', overflowY: 'hidden'");
    expect(stripTsx).toContain("overscrollBehaviorX: 'contain'");
  });

  it('each box: the duties bar, the date, what goes out, the hours; today marked, days gone by dimmer', () => {
    expect(stripTsx).toContain("outline: d.late ? '2px solid' : 'none', outlineColor: 'error.main'");
    expect(stripTsx).toContain('<CallMadeRoundedIcon sx={{ fontSize: 13 }} />');
    expect(stripTsx).toContain("hoursText(d.minutes).replace('≈ ', '')");
    expect(stripTsx).toContain("color: isToday ? 'primary.main' : 'text.primary'");
    expect(stripTsx).toContain('opacity: past && !chosen ? 0.8 : 1');
    expect(stripTsx).toContain("'&::before': { content: '\"\"'");
  });

  it('the month follows the view; Today shows when today is off screen and brings it back', () => {
    expect(stripTsx).toContain('monthLabel(days[onScreen.first], days[onScreen.last])');
    expect(stripTsx).toContain('{onToday && !reading && !todayShown && (');
    expect(stripTsx).toContain('>Today</Button>');
    expect(page).toContain('onToday={() => strip.jumpTo(w.today)}');
  });

  it('a day pressed shows that day - its duties and its plan - even outside this week; pressed again, the whole week', () => {
    expect(stripTsx).toContain('onClick={() => onPick(chosen ? null : d.day)} aria-pressed={chosen}');
    expect(page).toContain("{w.kind === 'week' && picked ? dayView(picked, dayDuties(picked), () => setPicked(null), 'Whole week')");
    expect(page).toContain('const dayDuties = (day: string) => (strip.has(day) ? stripList : list).filter((d) => d.due === day);');
    expect(page).toContain('sd && strip.has(day) ? { from: sd.from, to: sd.to, items: sd.items, planned: sd.planned } : undefined);');
    // the list under the strip with nothing pressed is still this week's
    expect(page).toContain('{list.map((d) => <DutyRow key={rowKey(d)} d={d} onOpen={onOpen} cats={cats} />)}');
  });

  it('the day pressed is page state: Back and Forward find it, with the week, look, person and view it was pressed in', () => {
    expect(page).toContain("usePageState<{ day: string; for: string } | null>('content.dutiesDay', null);");
    expect(page).toContain('const pickFor = `${shownWin}|${look}|${whoseKey}|${mode}`;');
    expect(page).not.toContain('useEffect(() => { setPicked(null); }');
    // it opens on the day pressed, else today
    expect(page).toContain('centre: picked ?? w?.today ?? null');
  });

  it('follows the search and the filters, as the seven boxes did', () => {
    expect(page).toContain('filterDuties(sd.duties, { q, stage, type, project, quick }');
  });
});
