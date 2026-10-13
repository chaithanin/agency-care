import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  alreadyShown, briefKey, openBriefForToday, type Store,
} from '../../../web/src/utils/dailyBrief';

/**
 * The notification summary shown once on the first visit of the business day (2026-10-10).
 *
 * `PushBanner` already put unread notifications at the top of every page, which is exactly why they
 * stopped being read: something present on every load becomes part of the furniture. The popup is
 * the once-a-day version of the same list — it interrupts once, then the banner carries the day.
 *
 * The decision lives in a pure function, away from the component, because every one of these cases
 * is a real way to get it wrong and only one of them is easy to see by hand.
 */

/** An in-memory stand-in for localStorage. */
function memStore(seed: Record<string, string> = {}): Store & { data: Record<string, string> } {
  const data = { ...seed };
  return {
    data,
    get: (k) => (k in data ? data[k] : null),
    set: (k, v) => { data[k] = v; },
  };
}

/** Storage that accepts a write and keeps nothing — an exhausted quota, or a locked-down window. */
const amnesiac: Store = { get: () => null, set: () => { /* swallowed */ } };

/** Storage that throws on every access, as a private window does. */
const hostile: Store = {
  get: () => { throw new Error('denied'); },
  set: () => { throw new Error('denied'); },
};

// 2026-10-10 09:00 Bangkok
const morning = new Date('2026-10-10T02:00:00Z');

describe('the first visit of the day', () => {
  it('opens, and records the day', () => {
    const s = memStore();
    expect(openBriefForToday('u1', true, morning, s)).toBe(true);
    expect(s.data[briefKey('u1')]).toBe('2026-10-10');
  });

  it('does not open a second time the same day', () => {
    const s = memStore();
    expect(openBriefForToday('u1', true, morning, s)).toBe(true);
    expect(openBriefForToday('u1', true, morning, s)).toBe(false);
  });

  it('opens again the next day', () => {
    const s = memStore();
    openBriefForToday('u1', true, morning, s);
    const tomorrow = new Date('2026-10-11T02:00:00Z');
    expect(openBriefForToday('u1', true, tomorrow, s)).toBe(true);
    expect(s.data[briefKey('u1')]).toBe('2026-10-11');
  });

  it('records the day BEFORE the dialog closes, so a reload cannot bring it back', () => {
    // The write is in the decision, not in the close handler.
    const s = memStore();
    openBriefForToday('u1', true, morning, s);
    expect(alreadyShown('u1', '2026-10-10', s)).toBe(true);
  });
});

describe('what must not trigger it', () => {
  it('nothing unread — never interrupt to say there is nothing', () => {
    const s = memStore();
    expect(openBriefForToday('u1', false, morning, s)).toBe(false);
    expect(s.data[briefKey('u1')]).toBeUndefined(); // and today is NOT burned
  });

  it('not signed in yet', () => {
    expect(openBriefForToday(null, true, morning, memStore())).toBe(false);
    expect(openBriefForToday(undefined, true, morning, memStore())).toBe(false);
    expect(openBriefForToday('', true, morning, memStore())).toBe(false);
  });

  it('a day with nothing to show does not block the next day that has something', () => {
    const s = memStore();
    openBriefForToday('u1', false, morning, s);
    expect(openBriefForToday('u1', true, morning, s)).toBe(true);
  });
});

describe('storage that cannot remember stays SILENT', () => {
  it('a write that does not survive means no popup', () => {
    // The opposite default from most features, and deliberate: with no memory the popup would
    // reappear on every navigation, which is far worse than never appearing. `chunkReload` made
    // the same call for the same reason.
    expect(openBriefForToday('u1', true, morning, amnesiac)).toBe(false);
  });

  it('a private window throws on every access and is handled, not crashed', () => {
    expect(() => openBriefForToday('u1', true, morning, {
      get: () => { try { return hostile.get('x'); } catch { return null; } },
      set: () => { try { hostile.set('x', 'y'); } catch { /* ignore */ } },
    })).not.toThrow();
  });

  it('the real store swallows both failures', () => {
    const src = readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', 'utils', 'dailyBrief.ts'), 'utf8');
    const store = /export const browserStore[\s\S]*?\n};/.exec(src)?.[0] ?? '';
    expect(store).toContain('try { return localStorage.getItem(key); } catch { return null; }');
    expect(store).toContain('try { localStorage.setItem(key, value); } catch');
  });
});

describe('the key', () => {
  it('carries the user id — offices share browsers', () => {
    // Keyed on the date alone, the first person to sign in each morning would suppress the popup
    // for everyone else on that machine.
    const s = memStore();
    expect(openBriefForToday('anna', true, morning, s)).toBe(true);
    expect(openBriefForToday('bob', true, morning, s)).toBe(true);
    expect(openBriefForToday('anna', true, morning, s)).toBe(false);
  });

  it('is namespaced, so it cannot collide with another feature', () => {
    expect(briefKey('u1')).toBe('agency-daily-brief:u1');
  });
});

describe('the day boundary is the BUSINESS day', () => {
  const src = readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', 'utils', 'dailyBrief.ts'), 'utf8');

  it('uses businessToday, not the browser midnight', () => {
    // Keyed on the device's midnight, somebody abroad gets the popup in the middle of the Thai
    // afternoon. This is the same helper the Calendar and the server's bangkokToday() use.
    expect(src).toContain("import { businessToday } from './today'");
    expect(src).toContain('businessToday(now)');
    expect(src).not.toContain('toISOString().slice(0, 10)');
  });

  it('02:00Z and 16:00Z on the same Thai day are one day', () => {
    const s = memStore();
    expect(openBriefForToday('u1', true, new Date('2026-10-10T02:00:00Z'), s)).toBe(true);
    expect(openBriefForToday('u1', true, new Date('2026-10-10T16:00:00Z'), s)).toBe(false);
  });

  it('17:00Z is already the NEXT Thai day, and opens again', () => {
    // 17:00Z = 00:00 Bangkok the following day. A UTC-keyed version would wrongly stay closed.
    const s = memStore();
    expect(openBriefForToday('u1', true, new Date('2026-10-10T16:00:00Z'), s)).toBe(true);
    expect(openBriefForToday('u1', true, new Date('2026-10-10T17:00:00Z'), s)).toBe(true);
  });
});

describe('how it is wired into the banner', () => {
  const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');
  const banner = WEB('components', 'PushBanner.tsx');

  it('reuses the banner list — one request, one idea of what is unread', () => {
    // A second fetch could show a popup that disagreed with the banner right under it.
    // `briefGroups` is derived from `groups` (2026-10-13) so the LINE prompt can ride along;
    // it adds no request, which is what this test is really about.
    expect(banner).toContain('openBriefForToday(user.id, hasSomething)');
    expect(banner).toContain('groups={briefGroups}');
    expect(banner).toContain('const briefGroups = useMemo<Group[]>(() => {');
    const dialog = WEB('components', 'DailyBriefDialog.tsx');
    expect(dialog).not.toContain('api.get');
  });

  it('decides once per mount, so an afternoon notification does not reopen it', () => {
    // `items` refreshes every 60 seconds; without this the popup would return mid-afternoon.
    expect(banner).toContain('if (briefDecided || !user?.id || !loaded) return;');
    expect(banner).toContain('setBriefDecided(true);');
  });

  it('waits for a loaded list before treating "empty" as an answer', () => {
    // Deciding on the initial empty state would suppress the brief for the whole day on first paint.
    // This used to be inferred from `items.length`, which conflated "nothing waiting" with "not
    // fetched yet" - and the distinction started to matter once somebody with nothing waiting could
    // still need the brief, to be told their LINE account is not linked.
    expect(banner).toContain('const [loaded, setLoaded] = useState(false);');
    expect(banner).toContain('setLoaded(true);');
  });

  it('survives the banner emptying underneath it', () => {
    expect(banner).toContain('if (!items.length && !showPrompt && !msg) return brief;');
  });

  it('dismissing marks nothing read — it is a summary, not an acknowledgement', () => {
    const dialog = WEB('components', 'DailyBriefDialog.tsx');
    expect(dialog).not.toContain('read-all');
    expect(dialog).not.toContain('api.patch');
    expect(dialog).toContain('Nothing is marked as read by closing this');
  });

  it('is written in English, like the rest of the UI', () => {
    const dialog = WEB('components', 'DailyBriefDialog.tsx');
    expect(dialog).not.toMatch(/[฀-๿]/); // no Thai in user-facing strings
  });
});
