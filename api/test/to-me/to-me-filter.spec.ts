import { readFileSync } from 'fs';
import { join } from 'path';
import {
  KIND, KINDS, WHEN, emptyText, isKindChoice, isLate, isWhen, matchesSearch, mondayOf, onWhen, redCounts, rowDay, rowDayTag,
  shownRows, whenCaption, whenDays, type ToMeItem,
} from '../../../web/src/utils/toMe';

/**
 * To me's search and days (owner, 2027-01-02: "Please add here search filter for today tomorrow this
 * week this month. Also approval. Change word to be For approval"). His choices: the work's own day,
 * a search box too, "For approval" on the chip and every row. The server's days are in
 * to-me-days.spec.ts.
 */
const web = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');
const code = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

const row = (id: string, over: Partial<ToMeItem> = {}): ToMeItem => ({
  id, kind: 'approval', from: 'Content Planner', title: id, body: null, who: null,
  at: '2027-01-02T05:00:00.000Z', link: null, pending: true, ...over,
});
// Sunday 3 January 2027, noon in Bangkok (05:00 UTC). The week is Monday 28 Dec to Sunday 3 Jan.
const NOON = new Date('2027-01-03T05:00:00Z');
const onDays = (rows: ToMeItem[], when: Parameters<typeof onWhen>[1], now = NOON) => rows.filter((r) => onWhen(r, when, now)).map((r) => r.id);

describe('the days each choice covers, in Bangkok', () => {
  it('today, tomorrow, this week Monday to Sunday, this month', () => {
    expect(whenDays('today', NOON)).toEqual({ from: '2027-01-03', to: '2027-01-03' });
    expect(whenDays('tomorrow', NOON)).toEqual({ from: '2027-01-04', to: '2027-01-04' });
    expect(whenDays('week', NOON)).toEqual({ from: '2026-12-28', to: '2027-01-03' });
    expect(whenDays('month', NOON)).toEqual({ from: '2027-01-01', to: '2027-01-31' });
    expect(whenDays('any', NOON)).toBeNull();
  });

  it('around midnight: Bangkok\'s day, not UTC\'s (07:00 Thai is midnight UTC)', () => {
    const lastMinute = new Date('2027-01-03T16:59:59Z'); // Sunday 23:59:59 in Bangkok, Sunday in UTC too
    const firstMinute = new Date('2027-01-03T17:00:00Z'); // Monday 00:00 in Bangkok, still Sunday in UTC
    expect(whenDays('today', lastMinute)!.from).toBe('2027-01-03');
    expect(whenDays('today', firstMinute)!.from).toBe('2027-01-04');
    expect(whenDays('tomorrow', firstMinute)!.from).toBe('2027-01-05');
  });

  it('the week edge: Sunday 23:59 is still this week, Monday 00:00 starts the next', () => {
    expect(whenDays('week', new Date('2027-01-03T16:59:59Z'))).toEqual({ from: '2026-12-28', to: '2027-01-03' });
    expect(whenDays('week', new Date('2027-01-03T17:00:00Z'))).toEqual({ from: '2027-01-04', to: '2027-01-10' });
    // the same Monday the Content Planner's weeks start on (marketing-content.rules.ts weekStart)
    expect(['2026-12-28', '2026-12-31', '2027-01-03'].map(mondayOf)).toEqual(['2026-12-28', '2026-12-28', '2026-12-28']);
  });

  it('the month edge: 00:30 on 1 February in Bangkok is February, though UTC is still in January', () => {
    expect(whenDays('month', new Date('2027-01-31T17:30:00Z'))).toEqual({ from: '2027-02-01', to: '2027-02-28' });
    expect(whenDays('month', new Date('2027-01-31T16:30:00Z'))).toEqual({ from: '2027-01-01', to: '2027-01-31' });
  });
});

describe('each row is judged by the work\'s own day; without one, by the day it came in', () => {
  const publishTomorrow = row('content tomorrow', { day: '2027-01-04', at: '2027-01-03T04:00:00.000Z' });
  const mentionToday = row('mention today', { kind: 'mention', from: 'Bell', at: '2027-01-03T01:00:00.000Z' });
  // came in at 23:30 on 2 January in Bangkok: the 2nd, though that moment is also the 2nd in UTC
  const lateEvening = row('late evening', { kind: 'reply', from: 'Bell', at: '2027-01-02T16:30:00.000Z' });
  // came in at 00:30 on 3 January in Bangkok, which is still the 2nd in UTC
  const justAfterMidnight = row('after midnight', { kind: 'tag', from: 'Bell', at: '2027-01-02T17:30:00.000Z' });

  it('a content item that came in today but publishes tomorrow is tomorrow\'s, not today\'s', () => {
    expect(rowDay(publishTomorrow)).toBe('2027-01-04');
    expect(onDays([publishTomorrow], 'today')).toEqual([]);
    expect(onDays([publishTomorrow], 'tomorrow')).toEqual(['content tomorrow']);
  });

  it('a mention, tag or reply goes by the Bangkok day it came in', () => {
    expect(rowDay(lateEvening)).toBe('2027-01-02');
    expect(rowDay(justAfterMidnight)).toBe('2027-01-03');
    expect(onDays([mentionToday, lateEvening, justAfterMidnight], 'today')).toEqual(['mention today', 'after midnight']);
  });

  it('a day that is not a day is left for the day it came in', () => {
    expect(rowDay(row('x', { day: 'soon', at: '2027-01-03T01:00:00.000Z' }))).toBe('2027-01-03');
    expect(rowDay(row('x', { day: null, at: '2027-01-03T01:00:00.000Z' }))).toBe('2027-01-03');
  });

  it('this week and this month take every day in them', () => {
    // dealt with, so none of them is late (late work is below)
    const monday = row('monday', { day: '2026-12-28', pending: false });
    const nextMonday = row('next monday', { day: '2027-01-04', pending: false });
    const endOfMonth = row('31 jan', { day: '2027-01-31', pending: false });
    const february = row('1 feb', { day: '2027-02-01', pending: false });
    const all = [monday, nextMonday, endOfMonth, february];
    expect(onDays(all, 'week')).toEqual(['monday']);
    expect(onDays(all, 'month')).toEqual(['next monday', '31 jan']);
    expect(onDays(all, 'any')).toEqual(['monday', 'next monday', '31 jan', '1 feb']);
  });
});

describe('late work does not vanish when Today is picked', () => {
  const late = row('due 20 Dec', { day: '2026-12-20' });
  const yesterday = row('due yesterday', { day: '2027-01-02' });
  const done = row('due yesterday, done', { day: '2027-01-02', pending: false });
  // an unread mention from yesterday has no day of its own: it is old, not late
  const oldMention = row('old mention', { kind: 'mention', from: 'Bell', at: '2027-01-01T03:00:00.000Z' });

  it('its own day gone by and still waiting for you: late', () => {
    expect(isLate(late, '2027-01-03')).toBe(true);
    expect(isLate(yesterday, '2027-01-03')).toBe(true);
    expect(isLate(done, '2027-01-03')).toBe(false);
    expect(isLate(oldMention, '2027-01-03')).toBe(false);
    expect(isLate(row('today', { day: '2027-01-03' }), '2027-01-03')).toBe(false);
  });

  it('in Today, This week and This month; not in Tomorrow', () => {
    const all = [late, yesterday, done, oldMention];
    expect(onDays(all, 'today')).toEqual(['due 20 Dec', 'due yesterday']);
    // the mention came in on Friday 1 January: this week's and this month's by that day, never Today's
    expect(onDays(all, 'week')).toEqual(['due 20 Dec', 'due yesterday', 'due yesterday, done', 'old mention']);
    expect(onDays(all, 'month')).toEqual(['due 20 Dec', 'due yesterday', 'due yesterday, done', 'old mention']);
    expect(onDays(all, 'tomorrow')).toEqual([]);
  });

  it('and the list says so', () => {
    expect(WHEN.today.late && WHEN.week.late && WHEN.month.late).toBe(true);
    expect(WHEN.tomorrow.late || WHEN.any.late).toBe(false);
    expect(whenCaption('today', NOON)).toBe('Sun 3 Jan · late included');
    expect(whenCaption('tomorrow', NOON)).toBe('Mon 4 Jan');
    expect(whenCaption('week', NOON)).toBe('28 Dec – 3 Jan · late included');
    expect(whenCaption('month', NOON)).toBe('1 – 31 Jan · late included');
    expect(whenCaption('any', NOON)).toBe('Every day');
  });

  it('each row with a day of its own shows it on the right; a late one in red words', () => {
    expect(rowDayTag(late, '2027-01-03')).toEqual({ text: 'Late · 20 Dec', late: true });
    // the year only for a day more than half a year away
    expect(rowDayTag(row('t', { day: '2026-06-01' }), '2027-01-03')).toEqual({ text: 'Late · 1 Jun 2026', late: true });
    expect(rowDayTag(row('t', { day: '2027-12-24', pending: false }), '2027-01-03')).toEqual({ text: '24 Dec 2027', late: false });
    expect(rowDayTag(yesterday, '2027-01-03')).toEqual({ text: 'Late · 2 Jan', late: true });
    expect(rowDayTag(row('t', { day: '2027-01-03' }), '2027-01-03')).toEqual({ text: 'Today', late: false });
    expect(rowDayTag(row('t', { day: '2027-01-04' }), '2027-01-03')).toEqual({ text: 'Tomorrow', late: false });
    expect(rowDayTag(row('t', { day: '2027-01-09' }), '2027-01-03')).toEqual({ text: '9 Jan', late: false });
    expect(rowDayTag(oldMention, '2027-01-03')).toBeNull();
  });
});

describe('the search: title, project, person and where it comes from', () => {
  const story = row('content:c1', {
    title: 'Story – Marina Golden Bay · 3 Jan.', body: 'Marina Golden Bay', from: 'Content Planner',
    who: { name: 'Freya Singhanatsakul', userId: 'u-f' },
  });
  const leave = row('task:t1', { title: 'Leave: 2 days', from: 'Leave', who: { name: 'Anna K' } });
  const note = row('n:n1', { kind: 'reply', from: 'Bell', title: 'Thom wrote: on the visit', body: 'Thom: see the photos', who: { name: 'Thom' } });

  it('finds each field, whatever the case', () => {
    expect(matchesSearch(story, 'stories')).toBe(false);
    expect(matchesSearch(story, 'STORY')).toBe(true); // the title
    expect(matchesSearch(story, 'golden bay')).toBe(true); // the project
    expect(matchesSearch(story, 'freya')).toBe(true); // the person
    expect(matchesSearch(story, 'content planner')).toBe(true); // where it comes from
    expect(matchesSearch(leave, 'leave')).toBe(true);
    expect(matchesSearch(note, 'photos')).toBe(true); // a note's text
  });

  it('every word must be found, each anywhere in the row (utils/textMatch.ts)', () => {
    expect(matchesSearch(story, 'freya marina')).toBe(true);
    expect(matchesSearch(story, 'freya leave')).toBe(false);
    expect(matchesSearch(story, '   ')).toBe(true);
  });
});

describe('kind, date and search together; the chip counts follow the date and the search', () => {
  const rows: ToMeItem[] = [
    row('a1', { day: '2027-01-03', title: 'Stories – main pages · 6 · 3 Jan', who: { name: 'Freya' } }),
    row('a2', { day: '2027-01-04', title: 'Story – Marina Golden Bay · 3 Jan.', who: { name: 'Freya' } }),
    row('a3', { day: '2026-12-30', title: 'Leave: Anna', from: 'Leave' }),
    row('r1', { kind: 'request', title: 'A unit request', from: 'Unit request', at: '2027-01-03T02:00:00.000Z' }),
    row('m1', { kind: 'mention', from: 'Bell', title: 'Freya needs your answer', at: '2027-01-03T03:00:00.000Z' }),
    row('m2', { kind: 'mention', from: 'Bell', title: 'Opened already', at: '2027-01-03T03:00:00.000Z', pending: false }),
  ];

  it('everything, with no choice made', () => {
    expect(shownRows(rows, { kind: 'all', when: 'any', q: '' }, NOON)).toHaveLength(6);
    expect(redCounts(rows, { when: 'any', q: '' }, NOON)).toEqual({ all: 5, approval: 3, request: 1, mention: 1, tag: 0, reply: 0 });
  });

  it('Today: today\'s work, the late, and what came in today; the chips count only those', () => {
    const c = { kind: 'all' as const, when: 'today' as const, q: '' };
    expect(shownRows(rows, c, NOON).map((r) => r.id)).toEqual(['a1', 'a3', 'r1', 'm1', 'm2']);
    expect(redCounts(rows, c, NOON)).toEqual({ all: 4, approval: 2, request: 1, mention: 1, tag: 0, reply: 0 });
  });

  it('a search narrows the counts too; the kind chip only picks which rows are shown', () => {
    const c = { kind: 'approval' as const, when: 'any' as const, q: 'freya' };
    expect(shownRows(rows, c, NOON).map((r) => r.id)).toEqual(['a1', 'a2']);
    // the counts do not follow the kind chip: the other chips still say what the search finds there
    expect(redCounts(rows, c, NOON)).toEqual({ all: 3, approval: 2, request: 0, mention: 1, tag: 0, reply: 0 });
    expect(shownRows(rows, { kind: 'mention', when: 'tomorrow', q: 'freya' }, NOON)).toEqual([]);
    expect(redCounts(rows, { when: 'tomorrow', q: 'freya' }, NOON)).toEqual({ all: 1, approval: 1, request: 0, mention: 0, tag: 0, reply: 0 });
  });

  it('an empty list says why, and what to clear', () => {
    expect(emptyText({ kind: 'all', when: 'any', q: '' })).toBe('Nobody is waiting for you.');
    expect(emptyText({ kind: 'approval', when: 'any', q: '' })).toBe('Nothing waits for your approval.');
    expect(emptyText({ kind: 'all', when: 'tomorrow', q: '' })).toBe('Nothing for tomorrow.');
    expect(emptyText({ kind: 'approval', when: 'week', q: 'marina' })).toBe('Nothing in For approval matches “marina” for this week.');
    expect(emptyText({ kind: 'request', when: 'any', q: 'x' })).toBe('Nothing in Requests matches “x”.');
  });

  it('NEGATIVE: a kept choice that is no longer one is not used', () => {
    expect(isWhen('today')).toBe(true);
    expect(isWhen('yesterday')).toBe(false);
    expect(isKindChoice('approval')).toBe(true);
    expect(isKindChoice('approvals')).toBe(false);
  });
});

describe('"For approval" everywhere in the panel', () => {
  const tome = web('components', 'ToMe.tsx');

  it('the chip and every row', () => {
    expect(KIND.approval).toMatchObject({ label: 'For approval', many: 'For approval' });
    expect(KINDS.map((k) => k.many)).toEqual(['For approval', 'Requests', 'Mentions', 'Tags', 'Replies']);
    // the row's red label is the kind's label
    expect(tome).toContain('<Chip size="small" color={k.color} label={k.label}');
  });

  it('the To me button\'s words use the same names', () => {
    expect(tome).toContain("'To me - for approval, requests, mentions, tags and replies'");
  });

  it('NEGATIVE: the old words are gone from the panel', () => {
    for (const s of [code(tome), code(web('utils', 'toMe.ts'))]) {
      expect(s).not.toMatch(/'Approvals?'/);
      expect(s).not.toContain('and approvals for you');
    }
  });
});

describe('on screen', () => {
  const tome = web('components', 'ToMe.tsx');

  it('the kind, the date and the search stay with the page for Back and Forward', () => {
    expect(tome).toContain("usePageState<string>('toMe.kind', 'all')");
    expect(tome).toContain("usePageState<string>('toMe.when', 'any')");
    expect(tome).toContain("usePageState('toMe.q', '')");
  });

  it('phone first: the search box and the date choice share one row above the chips, the date never squeezed', () => {
    const bar = tome.slice(tome.indexOf('{/* search + the date choice'), tome.indexOf("[{ key: 'all' as const, many: 'All' }, ...KINDS]"));
    expect(bar).toMatch(/<Stack direction="row"[^>]*>\s*<Box sx=\{\{ flex: 1, minWidth: 0 \}\}>\s*<SearchField /);
    expect(bar).toContain('flexShrink: 0');
    expect(bar).toContain('{WHENS.map((w) => (');
    // what the choice covers, said under it, with a way back
    expect(bar).toContain('whenCaption(when, now)');
    expect(bar).toContain('onClick={clear}');
  });

  it('the chips count what the date and the search leave', () => {
    expect(tome).toContain('const reds = useMemo(() => redCounts(all, { when, q }, now), [all, when, q, now]);');
    expect(tome).toContain('const shown = (rows: ToMeItem[]) => shownRows(rows, choice, now);');
  });
});
