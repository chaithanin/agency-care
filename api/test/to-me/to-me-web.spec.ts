import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * To me on screen (owner, 2027-01-02). "Both": a To me tab inside the bell AND a To me button beside
 * Activities, with the same list and the same red count; "red until it's dealt with".
 */
const web = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');
const code = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

describe('the bell has a To me tab', () => {
  const bell = web('components', 'NotificationCenter.tsx');

  it('beside All, with To me\'s red count, opening the same list', () => {
    expect(bell).toContain('<Tab value="all" label="All" />');
    expect(bell).toMatch(/<Tab value="toMe" label=\{<Badge badgeContent=\{toMe > 0 \? toMe : undefined\} color="error"/);
    expect(bell).toContain("{tab === 'toMe' ? (\n          <ToMeList onGo={onClose} />");
    // it opens on To me while something there is red
    expect(bell).toContain("setTab(toMe > 0 ? 'toMe' : 'all')");
  });

  it('the bell stays red while something waits for your approval or answer, read or not', () => {
    expect(bell).toContain('const red = unread + waiting;');
    expect(bell).toContain('<Badge badgeContent={red > 0 ? red : undefined} color="error" max={99}>');
  });

  it('its one-minute count carries To me\'s, so the To me buttons ask nothing themselves', () => {
    expect(bell).toContain('setToMeCount({ toMe: r.data?.toMe, waiting: r.data?.waiting });');
    const store = code(web('components', 'toMeCount.ts'));
    expect(store).not.toMatch(/api\.|setInterval|fetch\(/);
    const tome = code(web('components', 'ToMe.tsx'));
    expect(tome).not.toMatch(/setInterval|unread-count/);
    // the list reads /to-me once, when it is opened
    expect(tome.match(/api\.get</g)).toHaveLength(1);
    expect(tome).toContain("api.get<ToMeAnswer>('/to-me')");
  });

  it('marking read in All also refreshes To me (those rows may be its notes)', () => {
    expect(bell.match(/loadCount\(\);/g)!.length).toBeGreaterThanOrEqual(3);
  });
});

describe('a To me button beside Activities, for everybody', () => {
  it('in the top bar on every page, just before Activities', () => {
    const layout = web('components', 'Layout.tsx');
    expect(layout).toContain("import { ToMeButton } from './ToMe';");
    expect(layout).toMatch(/<ToMeButton \/>\s*\{\/\* Activities on every page[^\n]*\*\/\}\s*<ActivityHistoryButton \/>/);
  });

  it('in the page bar beside each page\'s Activities button; only Activities keeps the audit roles', () => {
    const drawer = web('components', 'ActivityHistoryDrawer.tsx');
    expect(drawer).toMatch(/export function PageHistoryButton\(\) \{[\s\S]{0,400}<ToMeButton inBar \/>\s*<PageActivitiesButton \/>/);
    // PageHistoryButton itself asks no role: the To me half is everybody's
    const page = drawer.slice(drawer.indexOf('export function PageHistoryButton()'), drawer.indexOf('function PageActivitiesButton()'));
    expect(page).not.toContain('AUDIT_ROLES');
    const acts = drawer.slice(drawer.indexOf('function PageActivitiesButton()'));
    expect(acts).toMatch(/^function PageActivitiesButton\(\) \{\s*const \{ user \} = useAuth\(\);[\s\S]{0,200}if \(!can\(user, AUDIT_ROLES\)\) return null;/);
  });

  it('the button shows the red count, labelled where there is room, icon only on a phone', () => {
    const tome = web('components', 'ToMe.tsx');
    expect(tome).toContain('const count = useToMeCount();');
    expect(tome).toContain('<Badge badgeContent={count > 0 ? count : undefined} color="error" max={99}>');
    expect(tome).toMatch(/labelled \? \(\s*<Button aria-label=\{aria\}/);
    expect(tome).toContain("useMediaQuery(theme.breakpoints.up(inBar ? 'sm' : 'lg'))");
  });
});

describe('the list', () => {
  const tome = web('components', 'ToMe.tsx');

  it('what waits for you first, then mentions, tags and replies, each saying how long it stays red', () => {
    expect(tome).toContain('<Heading text="Waiting for you" sub="Red until it is decided or answered" />');
    expect(tome).toContain('<Heading text="Mentions, tags and replies" sub="Red until you open it" />');
  });

  it('a filter per kind with its own red count: For approval, Requests, Mentions, Tags, Replies', () => {
    // the words and the order live in utils/toMe.ts (to-me-filter.spec.ts holds them); "For approval" since 2027-01-02
    const rules = web('utils', 'toMe.ts');
    for (const k of ['For approval', 'Requests', 'Mentions', 'Tags', 'Replies']) expect(rules).toContain(`many: '${k}'`);
    expect(tome).toContain("[{ key: 'all' as const, many: 'All' }, ...KINDS]");
    expect(tome).toContain('const n = reds[k.key];');
  });

  it('opening a note marks its bell row read; a waiting item stays red until it is decided', () => {
    expect(tome).toContain('if (it.noticeId && it.pending) {');
    expect(tome).toContain('await api.patch(`/notifications/my/${it.noticeId}/read`)');
    expect(tome).toContain('oneLessToMe();');
    expect(tome).toContain('if (it.link) navigate(it.link);');
  });

  it('each sender with their face (staff photos everywhere)', () => {
    expect(tome).toContain('<StaffName name={it.who.name} userId={it.who.userId} employeeId={it.who.employeeId} size={22} bold />');
  });
});
