import { readFileSync } from 'fs';
import { join } from 'path';
import { runInNewContext } from 'vm';
import {
  OPEN_PLAN_STATUSES, followUpFormOf, followUpMissing, isBlank, tomorrow, type FollowUpView,
} from '../../../web/src/utils/followUp';
import { LATER_CHOICES, addCall, mergeCalls, showCall, soundMsLeft, type RingCall } from '../../../web/src/utils/followUpRing';
import { LATER_MINUTES } from '../../src/seller-follow-up/follow-up-ring.rules';
import { LIVE_STATUSES } from '../../src/visit/visit-workflow.service';

/**
 * The follow-up at the end of every report, and its ring (owner, 2026-12-08: "the seller must choose a
 * follow-up date next day, otherwise it will not let them complete the report").
 */
const root = join(__dirname, '../../../web');
const web = (p: string) => readFileSync(join(root, 'src', p), 'utf8').replace(/\r\n/g, '\n');
const count = (text: string, part: string) => text.split(part).length - 1;

// 8 December in Bangkok, 01:30 at night: still the 7th in UTC
const NOW = new Date('2026-12-07T18:30:00Z');
const saved = (over: Partial<FollowUpView> = {}): FollowUpView => ({
  id: 'f1', action: 'call_again', label: 'Call Again', who: 'Siam', date: '2026-12-05', time: '14:30', state: 'pending',
  planId: 'p2', taskId: 't1', originType: 'visit_plan', originId: 'p1', ...over,
});

describe('the fields', () => {
  it('start with tomorrow in Bangkok and no time: the time has to be chosen', () => {
    expect(tomorrow(NOW)).toBe('2026-12-09');
    expect(followUpFormOf(null, true, NOW)).toEqual({ type: '', date: '2026-12-09', time: '' });
    expect(followUpMissing(followUpFormOf(null, true, NOW), null, true, NOW)).toEqual(['Next step', 'Follow-up time']);
  });

  it('today is too early; from tomorrow on, with a step and a time, nothing is missing', () => {
    const form = { type: 'visit_again', date: '2026-12-08', time: '09:00' };
    expect(followUpMissing(form, null, true, NOW)).toEqual(['Follow-up date (from tomorrow)']);
    expect(followUpMissing({ ...form, date: '2026-12-09' }, null, true, NOW)).toEqual([]);
  });

  it('a saved one may stay as it is after its day; changed, it has to be a new day', () => {
    const form = followUpFormOf(saved(), true, NOW);
    expect(form).toEqual({ type: 'call_again', date: '2026-12-05', time: '14:30' });
    expect(followUpMissing(form, saved(), true, NOW)).toEqual([]);
    expect(followUpMissing({ ...form, time: '15:00' }, saved(), true, NOW)).toEqual(['Follow-up date (from tomorrow)']);
  });

  it('a report finished before this rule is corrected without one; half a follow-up is not accepted', () => {
    const empty = followUpFormOf(null, false, NOW);
    expect(isBlank(empty)).toBe(true);
    expect(followUpMissing(empty, null, false, NOW)).toEqual([]);
    expect(followUpMissing({ ...empty, date: '2026-12-10' }, null, false, NOW)).toEqual(['Next step', 'Follow-up time']);
  });

  it('the page asks for it on the same activities as the server', () => {
    expect([...OPEN_PLAN_STATUSES].sort()).toEqual([...LIVE_STATUSES].sort());
  });
});

describe('every report form has them', () => {
  const page = web('pages/VisitDetailPage.tsx');

  it('each save of a report sends the follow-up, and waits until nothing is missing', () => {
    const saves = page.split(/api\.post\(`\/visits\/plans\/\$\{plan\.id\}\/report`/).slice(1);
    expect(saves.length).toBeGreaterThanOrEqual(4);
    for (const s of saves) expect(s.slice(0, 1500)).toContain('followUp: next.sent');
    // one more than the reports: "Unable to Call" has no report, and needs the follow-up all the same
    expect(count(page, '<FollowUpFields ')).toBe(saves.length + 1);
  });

  it('an office visit asks for the day and the time', () => {
    const dialog = web('components/OfficeVisitDialog.tsx');
    expect(dialog).toContain('nextVisitTime: nextVisitTime || undefined');
    expect(dialog).toContain('const followUpSet = followUpKept || (nextVisitDate > businessToday() && !!nextVisitTime);');
  });
});

describe('the ring', () => {
  const call = (id: string, seconds = 60): RingCall => ({ id, label: 'Call Again', who: 'Siam', time: '14:30', date: '2026-12-08', seconds, link: '/visits/p1' });

  it('the same follow-up ringing again takes its own place', () => {
    const first = addCall([], call('a'), 0);
    const again = addCall(addCall(first, call('b'), 1000), call('a'), 300_000);
    expect(again.map((c) => c.id)).toEqual(['a', 'b']);
    expect(soundMsLeft(again, 300_000)).toBe(60_000);
  });

  it('the sound ends by itself, the call stays on the screen', () => {
    const shown = [showCall(call('a'), 0)];
    expect(soundMsLeft(shown, 59_000)).toBe(1000);
    expect(soundMsLeft(shown, 61_000)).toBe(0);
    expect(soundMsLeft([], 0)).toBe(0);
  });

  it('answered on the phone, the computer lets go of it when it wakes up', () => {
    expect(mergeCalls([showCall(call('a'), 0)], [], 60_000)).toEqual([]);
    // the server only remembers the last five minutes: an older one was not answered, it was not heard
    expect(mergeCalls([showCall(call('a'), 0)], [], 600_000).map((c) => c.id)).toEqual(['a']);
    expect(mergeCalls([], [call('b', 12)], 5000)).toEqual([{ ...call('b', 12), soundUntil: 17_000, heardAt: 5000 }]);
  });

  it('"Later" offers what the server accepts', () => {
    expect(LATER_CHOICES.map((c) => c.minutes)).toEqual([...LATER_MINUTES]);
  });

  it('is on every page, and hears both the ring and the stop', () => {
    expect(count(web('components/Layout.tsx'), '<FollowUpRing />')).toBe(1);
    for (const e of ['ring', 'stop']) {
      expect(web('realtime/realtime.ts')).toContain(`socket.on('followup:${e}', (p: unknown) => dispatch('@followup:${e}', p));`);
      expect(web('components/FollowUpRing.tsx')).toContain(`'@followup:${e}'`);
    }
  });

  it('every comment rings, on a task as on a record; the follow-up is not shown twice', () => {
    const types = /RING_TYPES[^=]*= new Set\(\[([^\]]*)\]/.exec(web('components/NotificationToaster.tsx'))?.[1] ?? '';
    for (const t of ['record_chat', 'task_comment', 'task_remind', 'task_mention']) expect(types).toContain(`'${t}'`);
    expect(types).not.toContain('follow_up_ring');
  });
});

describe('the phone, while the app is closed (sw.js)', () => {
  /** The real file, run with a stand-in for the browser. Returns what a push shows. */
  const shown = async (data: unknown) => {
    const on: Record<string, (e: unknown) => void> = {};
    const showNotification = jest.fn(async () => undefined);
    const self = { addEventListener: (k: string, f: (e: unknown) => void) => { on[k] = f; }, registration: { showNotification }, skipWaiting: () => undefined, clients: {} };
    runInNewContext(readFileSync(join(root, 'public/sw.js'), 'utf8'), { self });
    let wait: unknown;
    on.push({ data: { json: () => data, text: () => '' }, waitUntil: (p: unknown) => { wait = p; } });
    await wait;
    const [title, options] = showNotification.mock.calls[0] as unknown as [string, { vibrate: number[]; tag?: string; requireInteraction: boolean; data: { link: string } }];
    return { title, ...options, ms: options.vibrate.reduce((a, b) => a + b, 0) };
  };

  it('a follow-up shakes it for about half a minute, a chat for a few seconds, the rest as before', async () => {
    const ring = await shown({ title: 'Call Again', ring: 'call', tag: 'follow-up-f1', link: '/visits/p1' });
    expect(ring).toMatchObject({ title: 'Call Again', tag: 'follow-up-f1', requireInteraction: true, data: { link: '/visits/p1' } });
    expect(ring.ms).toBeGreaterThanOrEqual(25_000);
    const bell = await shown({ title: 'Chat', ring: 'bell' });
    expect(bell.ms).toBeGreaterThan(2000);
    expect(bell.ms).toBeLessThan(5000);
    expect(Array.from((await shown({ title: 'News' })).vibrate)).toEqual([200, 100, 200, 100, 200]);
  });
});
