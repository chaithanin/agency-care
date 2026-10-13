import { readFileSync } from 'fs';
import { join } from 'path';
import { openBriefForToday } from '../../../web/src/utils/dailyBrief';

/**
 * Tell people their notifications are going nowhere (2026-10-13).
 *
 * Eight staff were found holding no LINE id at all - Kate, Nicky, Jason, Win, Aida, Ploy, Osman and
 * the test account - so every LINE message the system sends them is discarded, and nothing on
 * screen ever said so. `/line-connection` has existed all along and links in one tap; what was
 * missing was anybody being told to go there.
 *
 * ── The part that is easy to get backwards ────────────────────────────────────
 *
 * The brief used to open only when there were unread notifications:
 *
 *     if (briefDecided || !user?.id || !items.length) return;
 *
 * Somebody whose notifications are not reaching them is exactly the person most likely to have an
 * empty list - so the people who most needed the prompt were the least likely to be shown it. The
 * condition is now "unread items OR an unlinked account", and it waits for a `loaded` flag so an
 * empty list before the first fetch is not mistaken for an answer.
 */

const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');
const banner = () => WEB('components', 'PushBanner.tsx');

const store = () => {
  const m = new Map<string, string>();
  return { get: (k: string) => m.get(k) ?? null, set: (k: string, v: string) => { m.set(k, v); } };
};

describe('the brief opens for somebody with nothing waiting but no LINE', () => {
  it('"something to show" is now items OR the link prompt', () => {
    expect(banner()).toContain('const hasSomething = items.length > 0 || needsLineLink;');
  });

  it('the old items-only guard is gone', () => {
    expect(banner()).not.toContain("if (briefDecided || !user?.id || !items.length) return;");
  });

  it('it waits for a real fetch before deciding', () => {
    // An empty list before the first load is not an answer; deciding on it would suppress the
    // brief for the whole day on every first paint.
    expect(banner()).toContain('const [loaded, setLoaded] = useState(false);');
    expect(banner()).toContain('setLoaded(true);');
    expect(banner()).toContain("if (briefDecided || !user?.id || !loaded) return;");
  });

  it('the once-a-day rule still governs it', () => {
    // The prompt must not become a nag: the same gate as before decides whether it opens at all.
    const s = store();
    expect(openBriefForToday('u1', true, new Date('2026-10-13T03:00:00Z'), s)).toBe(true);
    expect(openBriefForToday('u1', true, new Date('2026-10-13T09:00:00Z'), s)).toBe(false);
  });

  it('and nothing at all still opens nothing', () => {
    expect(openBriefForToday('u1', false, new Date('2026-10-13T03:00:00Z'), store())).toBe(false);
  });
});

describe('who is asked, and who is not', () => {
  it('only somebody with an employee record', () => {
    // An account with no employee has nothing to link; asking it to would be noise it can never
    // clear.
    expect(banner()).toContain('const needsLineLink = !!user?.employee?.id && !user.employee.lineUserId;');
  });

  it('it stops the moment they link', () => {
    // Driven by the live /auth/me value, so it disappears on the next load after linking rather
    // than needing anything to be dismissed or remembered.
    expect(banner()).toContain('!user.employee.lineUserId');
  });

  it('the client type carries the field the server already sends', () => {
    const ctx = WEB('auth', 'AuthContext.tsx');
    expect(ctx).toContain('lineUserId?: string | null');
  });
});

describe('the prompt itself', () => {
  const src = banner();

  it('goes to the page that already does the linking', () => {
    // /line-connection exists and is routed; this builds no second linking flow.
    expect(src).toContain("link: '/line-connection',");
  });

  it('says what is actually wrong, not just that something is', () => {
    expect(src).toContain('reminders and alerts are not reaching you on LINE');
  });

  it('is listed first', () => {
    // It is the reason the rest of the list may never have reached them.
    expect(src).toContain('return [prompt, ...groups];');
  });

  it('is a warning, not an emergency', () => {
    // 'error' would count towards the dialog's urgent tally and sit beside real escalations.
    expect(src).toContain("severity: 'warning',");
  });

  it('the count in the header includes it', () => {
    // Otherwise somebody with no notifications reads "0 items waiting" above a row telling them
    // to do something.
    expect(src).toContain('total={items.length + (needsLineLink ? 1 : 0)}');
  });
});

describe('it does not leak into the banner', () => {
  it('the banner below still lists only real notifications', () => {
    // The banner can acknowledge and clear; a synthetic row there would be acknowledgeable and
    // would vanish without anything having been fixed.
    const src = banner();
    expect(src).toContain('groups={briefGroups}');
    expect(src).toContain('const shown = expanded ? groups : groups.slice(0, MAX_COLLAPSED);');
    expect(src).not.toContain('briefGroups.slice(0, MAX_COLLAPSED)');
  });
});
