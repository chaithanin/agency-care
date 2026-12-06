import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  NOTIFICATIONS_PAGE, forgetBriefReturn, groupTarget, isBriefReturn, itemTarget, rememberBriefReturn,
  type Store,
} from '../../../web/src/utils/dailyBrief';

/**
 * "Please kindly fix that when we have the opening message if we click on the data the data should
 * open for us, and if we go back it take us to here — not when we press is not clickable."
 * (owner, 2026-12-06, with a screenshot of the Good morning popup.)
 *
 * A row of the popup was clickable only when its group held exactly ONE notification. Most groups
 * hold several ("New lead created ×6", "task(s) more than a day late ×5"), so most of the popup was
 * text that did nothing. And opening a row closed the popup for good: Back went to the page but the
 * popup was gone.
 */

const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');

function memStore(): Store & { data: Record<string, string> } {
  const data: Record<string, string> = {};
  return { data, get: (k) => (k in data ? data[k] : null), set: (k, v) => { data[k] = v; } };
}

describe('every row has somewhere to go', () => {
  it('one notification opens its own page', () => {
    expect(groupTarget([{ link: '/tasks/42' }])).toBe('/tasks/42');
  });

  it('several that all point at one page open that page', () => {
    // The overdue reminders all carry /tasks?status=overdue — one click, straight there.
    const overdue = Array.from({ length: 5 }, () => ({ link: '/tasks?status=overdue' }));
    expect(groupTarget(overdue)).toBe('/tasks?status=overdue');
  });

  it('several going to different places unfold instead (null), so each can be opened', () => {
    expect(groupTarget([{ link: '/customers/a' }, { link: '/customers/b' }])).toBeNull();
  });

  it('a notification with no link is not a dead end: it opens the full list', () => {
    expect(itemTarget({})).toBe(NOTIFICATIONS_PAGE);
    expect(itemTarget({ link: '' })).toBe(NOTIFICATIONS_PAGE);
    expect(itemTarget({ link: '   ' })).toBe(NOTIFICATIONS_PAGE);
    expect(itemTarget({ link: null })).toBe(NOTIFICATIONS_PAGE);
    expect(groupTarget([{}])).toBe(NOTIFICATIONS_PAGE);
    expect(groupTarget([{}, {}])).toBe(NOTIFICATIONS_PAGE);
  });

  it('the list page is a real route', () => {
    expect(WEB('App.tsx')).toContain('<Route path="/notifications"');
  });
});

describe('the popup itself', () => {
  const dialog = WEB('components', 'DailyBriefDialog.tsx');

  it('no row is disabled any more', () => {
    expect(dialog).not.toContain('disabled={!link}');
    expect(dialog).not.toContain("'&.Mui-disabled'");
  });

  it('a group opens its page or unfolds', () => {
    expect(dialog).toContain('const target = groupTarget(g.items);');
    expect(dialog).toContain('onClick={() => (target ? onOpenItem(target) : setOpenKey(isOpen ? null : g.key))}');
  });

  it('each notification in an unfolded group opens its own page', () => {
    expect(dialog).toContain('onClick={() => onOpenItem(itemTarget(n))}');
  });

  it('says so', () => {
    expect(dialog).toContain('Tap any row to open it; Back brings you here.');
  });
});

describe('Back comes back to the popup', () => {
  const entry = { key: 'k7', path: '/dashboard' };

  it('the entry the popup sat on is recognised', () => {
    const s = memStore();
    rememberBriefReturn(entry, s);
    expect(isBriefReturn(entry, s)).toBe(true);
  });

  it('a different history entry is not', () => {
    const s = memStore();
    rememberBriefReturn(entry, s);
    expect(isBriefReturn({ key: 'k8', path: '/dashboard' }, s)).toBe(false);
  });

  it('a fresh page load has the key "default" too — the address must match as well', () => {
    const s = memStore();
    rememberBriefReturn({ key: 'default', path: '/dashboard' }, s);
    expect(isBriefReturn({ key: 'default', path: '/tasks' }, s)).toBe(false);
  });

  it('closing the popup on purpose forgets it, so Back after "Got it" just goes back', () => {
    const s = memStore();
    rememberBriefReturn(entry, s);
    forgetBriefReturn(s);
    expect(isBriefReturn(entry, s)).toBe(false);
  });

  it('nothing remembered, or garbage in storage, is simply "no"', () => {
    expect(isBriefReturn(entry, memStore())).toBe(false);
    const s = memStore();
    s.set('agency-daily-brief-return', '{not json');
    expect(isBriefReturn(entry, s)).toBe(false);
  });

  it('it lives in session storage — this tab only — and survives storage that throws', () => {
    const src = WEB('utils', 'dailyBrief.ts');
    const store = /export const sessionStore[\s\S]*?\n};/.exec(src)?.[0] ?? '';
    expect(store).toContain('try { return sessionStorage.getItem(key); } catch { return null; }');
    expect(store).toContain('try { sessionStorage.setItem(key, value); } catch');
  });

  describe('wired into the banner', () => {
    const banner = WEB('components', 'PushBanner.tsx');

    it('remembers where the popup was before leaving it', () => {
      expect(banner).toContain('onOpenItem={(link) => { rememberBriefReturn(here); setBriefOpen(false); navigate(link); }}');
    });

    it('forgets it when the popup is closed', () => {
      expect(banner).toContain('onClose={() => { forgetBriefReturn(); setBriefOpen(false); }}');
    });

    it('reopens on that history entry, once the list is in, and only with something to show', () => {
      expect(banner).toContain('if (!loaded || !isBriefReturn(here)) return;');
      expect(banner).toContain('if (items.length > 0 || needsLineLink) setBriefOpen(true);');
      expect(banner).toContain('}, [location.key, loaded]);');
    });

    it('the history entry is react-router\'s key plus the address', () => {
      expect(banner).toContain('const here = { key: location.key, path: `${location.pathname}${location.search}` };');
    });
  });
});
