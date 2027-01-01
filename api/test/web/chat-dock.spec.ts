import * as fs from 'fs';
import * as path from 'path';
import {
  EMPTY_DOCK, MAX_ENTRIES, MAX_OPEN, STORAGE_PREFIX, closeChat, createReadMarker, dockLayout, dockTitle,
  loadDock, maxWindowsForWidth, minimizeChat, openChat, parseDock, pruneMissing, saveDock, serializeDock,
  type DockState, type KeyValueStore,
} from '../../../web/src/utils/chatDock';

/**
 * The floating chat dock (owner, 2026-11-18: "make it possible to click and pop it out as a balloon
 * on the screen, for computer screens only").
 *
 * The rules that can go wrong without anybody seeing it are tested as plain functions: which
 * conversation is a window and which a balloon, the cap of three, what is remembered in the
 * browser, and marking read exactly once whether the /chat page or a floating window asks. The
 * wiring - mounted once, computers only, the same read endpoint - is asserted by reading the source.
 */

const repo = (...p: string[]) => path.join(__dirname, '..', '..', '..', ...p);
const read = (...p: string[]) => fs.readFileSync(repo(...p), 'utf8');
const ids = (s: DockState) => s.entries.map((e) => `${e.id}${e.minimized ? '-' : '+'}`);
const openAll = (...list: string[]) => list.reduce((s, id) => openChat(s, id), EMPTY_DOCK);

describe('popping conversations out', () => {
  it('a popped-out conversation is the newest open window', () => {
    expect(ids(openAll('a', 'b'))).toEqual(['b+', 'a+']);
  });

  it('popping out one already there moves it to the front instead of adding it twice', () => {
    expect(ids(openChat(openAll('a', 'b'), 'a'))).toEqual(['a+', 'b+']);
  });

  it('popping out the newest open window again changes nothing', () => {
    const s = openAll('a', 'b');
    expect(openChat(s, 'b')).toBe(s);
  });

  it(`a fourth window collapses the OLDEST one to a balloon (cap ${MAX_OPEN})`, () => {
    expect(MAX_OPEN).toBe(3);
    expect(ids(openAll('a', 'b', 'c', 'd'))).toEqual(['d+', 'c+', 'b+', 'a-']);
  });

  it('reopening a balloon makes it a window and collapses the then-oldest one', () => {
    const s = openChat(openAll('a', 'b', 'c', 'd'), 'a');
    expect(ids(s)).toEqual(['a+', 'd+', 'c+', 'b-']);
  });

  it('minimising keeps its place; minimising twice, or something not docked, is a no-op', () => {
    const s = minimizeChat(openAll('a', 'b', 'c'), 'b');
    expect(ids(s)).toEqual(['c+', 'b-', 'a+']);
    expect(minimizeChat(s, 'b')).toBe(s);
    expect(minimizeChat(s, 'zzz')).toBe(s);
  });

  it('closing takes it off the screen; closing something not there is a no-op', () => {
    const s = openAll('a', 'b');
    expect(ids(closeChat(s, 'a'))).toEqual(['b+']);
    expect(closeChat(s, 'nope')).toBe(s);
  });

  it('an id that is not a conversation id is ignored', () => {
    expect(openChat(EMPTY_DOCK, '')).toBe(EMPTY_DOCK);
    expect(openChat(EMPTY_DOCK, '../../etc')).toBe(EMPTY_DOCK);
  });

  it(`at most ${MAX_ENTRIES} in all - the oldest balloon goes, never an open window`, () => {
    const many = Array.from({ length: MAX_ENTRIES + 3 }, (_, i) => `c${i}`);
    const s = openAll(...many);
    expect(s.entries).toHaveLength(MAX_ENTRIES);
    expect(s.entries.filter((e) => !e.minimized).map((e) => e.id)).toEqual(['c10', 'c9', 'c8']);
    expect(s.entries.map((e) => e.id)).not.toContain('c0');
  });
});

describe('conversations the person is no longer in', () => {
  const s = openAll('a', 'b', 'c');

  it('are dropped when the conversation list is complete', () => {
    expect(ids(pruneMissing(s, ['a', 'c'], true))).toEqual(['c+', 'a+']);
  });

  it('are kept when the list is a full page - an older conversation is not a missing one', () => {
    expect(pruneMissing(s, ['a'], false)).toBe(s);
  });

  it('nothing missing returns the same state (no re-render, no write)', () => {
    expect(pruneMissing(s, ['a', 'b', 'c', 'x'], true)).toBe(s);
  });
});

describe('what is drawn', () => {
  it('the newest open conversations are windows, the rest balloons', () => {
    const s = minimizeChat(openAll('a', 'b', 'c'), 'a');
    const { windows, balloons } = dockLayout(s, 3);
    expect(windows.map((e) => e.id)).toEqual(['c', 'b']);
    expect(balloons.map((e) => e.id)).toEqual(['a']);
  });

  it('a narrow screen shows fewer windows without forgetting they are open', () => {
    const s = openAll('a', 'b', 'c');
    const { windows, balloons } = dockLayout(s, 1);
    expect(windows.map((e) => e.id)).toEqual(['c']);
    expect(balloons.map((e) => e.id)).toEqual(['b', 'a']);
    expect(s.entries.every((e) => !e.minimized)).toBe(true);
  });

  it('never more than three windows, whatever the width says', () => {
    expect(dockLayout(openAll('a', 'b', 'c'), 10).windows).toHaveLength(3);
  });

  it('how many windows fit a screen', () => {
    expect(maxWindowsForWidth(900)).toBe(1);
    expect(maxWindowsForWidth(1280)).toBe(2);
    expect(maxWindowsForWidth(1920)).toBe(3);
    expect(maxWindowsForWidth(Number.NaN)).toBe(1);
  });
});

describe('remembered in this browser', () => {
  const fakeStore = () => {
    const m = new Map<string, string>();
    const store: KeyValueStore = {
      getItem: (k) => (m.has(k) ? m.get(k)! : null),
      setItem: (k, v) => { m.set(k, String(v)); },
      removeItem: (k) => { m.delete(k); },
    };
    return { m, store };
  };
  const throwing: KeyValueStore = {
    getItem: () => { throw new Error('SecurityError'); },
    setItem: () => { throw new Error('QuotaExceededError'); },
    removeItem: () => { throw new Error('SecurityError'); },
  };

  it('round-trips which chats are popped out and which are minimised', () => {
    const s = minimizeChat(openAll('a', 'b'), 'a');
    expect(parseDock(serializeDock(s))).toEqual(s);
  });

  it('stores conversation ids and a flag - nothing anybody wrote', () => {
    const raw = serializeDock(openAll('a1', 'b2'));
    expect(JSON.parse(raw)).toEqual({ v: 1, e: [['b2', 0], ['a1', 0]] });
  });

  it('garbage, an unknown version or a tampered value reads as an empty dock', () => {
    expect(parseDock('not json')).toEqual(EMPTY_DOCK);
    expect(parseDock(JSON.stringify({ v: 2, e: [['a', 0]] }))).toEqual(EMPTY_DOCK);
    expect(parseDock(JSON.stringify({ v: 1, e: 'x' }))).toEqual(EMPTY_DOCK);
    expect(parseDock(null)).toEqual(EMPTY_DOCK);
    expect(ids(parseDock(JSON.stringify({ v: 1, e: [['a', 0], ['a', 1], ['<script>', 0], [42, 0], 'x'] })))).toEqual(['a+']);
  });

  it('a stored value with too many open windows is capped on the way in', () => {
    const raw = JSON.stringify({ v: 1, e: [['a', 0], ['b', 0], ['c', 0], ['d', 0]] });
    expect(ids(parseDock(raw))).toEqual(['a+', 'b+', 'c+', 'd-']);
  });

  it('is kept per signed-in person, and an empty dock leaves nothing behind', () => {
    const { m, store } = fakeStore();
    saveDock(store, 'u1', openAll('a'));
    expect(loadDock(store, 'u2')).toEqual(EMPTY_DOCK);
    expect(ids(loadDock(store, 'u1'))).toEqual(['a+']);
    expect([...m.keys()]).toEqual([`${STORAGE_PREFIX}u1`]);
    saveDock(store, 'u1', EMPTY_DOCK);
    expect(m.size).toBe(0);
  });

  it('a blocked or missing storage never throws - the dock just is not remembered', () => {
    expect(() => saveDock(throwing, 'u1', openAll('a'))).not.toThrow();
    expect(loadDock(throwing, 'u1')).toEqual(EMPTY_DOCK);
    expect(loadDock(null, 'u1')).toEqual(EMPTY_DOCK);
    expect(() => saveDock(null, 'u1', openAll('a'))).not.toThrow();
  });
});

describe('marking read, once', () => {
  const setup = () => {
    const calls: [string, string | undefined][] = [];
    let fail = false;
    const marker = createReadMarker(async (c, m) => {
      calls.push([c, m]);
      if (fail) throw new Error('offline');
    });
    return { calls, marker, setFail: (v: boolean) => { fail = v; } };
  };

  it('the page and a window showing the same message post it once between them', async () => {
    const { calls, marker } = setup();
    expect(await marker.mark('c1', 'm2', '2026-11-18T10:00:00Z')).toBe(true); // the /chat page
    expect(await marker.mark('c1', 'm2', '2026-11-18T10:00:00Z')).toBe(false); // the floating window
    expect(calls).toEqual([['c1', 'm2']]);
  });

  it('marking read is itself a "chat changed" - reloading after it does not post again (no loop)', async () => {
    const { calls, marker } = setup();
    for (let i = 0; i < 5; i += 1) await marker.mark('c1', 'm2', '2026-11-18T10:00:00Z');
    expect(calls).toHaveLength(1);
  });

  it('a newer message is marked', async () => {
    const { calls, marker } = setup();
    await marker.mark('c1', 'm2', '2026-11-18T10:00:00Z');
    await marker.mark('c1', 'm3', '2026-11-18T10:05:00Z');
    expect(calls.map((c) => c[1])).toEqual(['m2', 'm3']);
  });

  it('never backwards - a search that ends on an older message does not un-read the newer ones', async () => {
    const { calls, marker } = setup();
    await marker.mark('c1', 'm3', '2026-11-18T10:05:00Z');
    expect(await marker.mark('c1', 'm1', '2026-11-18T09:00:00Z')).toBe(false);
    expect(calls).toHaveLength(1);
  });

  it('a failed mark is tried again next time', async () => {
    const { calls, marker, setFail } = setup();
    setFail(true);
    await expect(marker.mark('c1', 'm2', '2026-11-18T10:00:00Z')).rejects.toThrow('offline');
    setFail(false);
    expect(await marker.mark('c1', 'm2', '2026-11-18T10:00:00Z')).toBe(true);
    expect(calls).toHaveLength(2);
  });

  it('an empty conversation is marked once', async () => {
    const { calls, marker } = setup();
    await marker.mark('c1');
    await marker.mark('c1');
    expect(calls).toEqual([['c1', undefined]]);
  });

  it('conversations are independent, and reset (sign-out) forgets everything', async () => {
    const { calls, marker } = setup();
    await marker.mark('c1', 'm1', '2026-11-18T10:00:00Z');
    await marker.mark('c2', 'm1', '2026-11-18T10:00:00Z');
    marker.reset();
    await marker.mark('c1', 'm1', '2026-11-18T10:00:00Z');
    expect(calls).toHaveLength(3);
  });
});

describe('the title a window and a balloon carry', () => {
  const me = { id: 'me', name: 'Me' };
  const ann = { id: 'ann', name: 'Ann', photoUrl: '/p/ann.jpg' };

  it('a direct conversation is the other person', () => {
    expect(dockTitle({ id: 'c', type: 'DIRECT', members: [me, ann] }, 'me')).toBe('Ann');
  });

  it('a group is its title, or "Group chat"', () => {
    expect(dockTitle({ id: 'c', type: 'GROUP', title: 'Sales', members: [me, ann] }, 'me')).toBe('Sales');
    expect(dockTitle({ id: 'c', type: 'GROUP', members: [] }, 'me')).toBe('Group chat');
  });

  it('before the list has loaded it is simply "Chat"', () => {
    expect(dockTitle(null, 'me')).toBe('Chat');
  });
});

describe('the wiring', () => {
  const layout = read('web', 'src', 'components', 'Layout.tsx');
  const dock = read('web', 'src', 'components', 'ChatDock.tsx');
  const store = read('web', 'src', 'components', 'chatDockStore.ts');
  const chatApi = read('web', 'src', 'api', 'chat.ts');
  const page = read('web', 'src', 'pages', 'ChatPage.tsx');

  it('is mounted once, in the Layout, so popped-out chats survive moving between pages', () => {
    expect(layout).toMatch(/import ChatDock from '\.\/ChatDock';/);
    expect([...layout.matchAll(/<ChatDock \/>/g)]).toHaveLength(1);
    expect(page).not.toMatch(/<ChatDock/);
  });

  it('computers only: below md it renders nothing, with the breakpoint the Layout uses', () => {
    expect(layout).toMatch(/useMediaQuery\(theme\.breakpoints\.up\('md'\)\)/);
    expect(store).toMatch(/useMediaQuery\(theme\.breakpoints\.up\('md'\)\)/);
    expect(dock).toMatch(/if \(!available \|\| !userId\) return null;/);
  });

  it('the Pop out buttons follow the same rule - both of them', () => {
    expect(page).toMatch(/const canPopOut = useChatDockAvailable\(\);/);
    expect([...page.matchAll(/\{canPopOut && \(/g)]).toHaveLength(2);
    expect([...page.matchAll(/chatDock\.open\((c|active)\.id\)/g)]).toHaveLength(2);
  });

  it('a window marks read through the same endpoint and body the page uses', () => {
    expect(chatApi).toMatch(/api\.post\(`\/chat\/conversations\/\$\{conversationId\}\/read`, \{ lastReadMessageId \}\)/);
    expect(dock).toMatch(/await markConversationRead\(id, last\?\.id, last\?\.createdAt\)/);
    expect(page).toMatch(/await markConversationRead\(selectedId, last\?\.id, last\?\.createdAt\)/);
    // nobody posts the read cursor around the shared marker
    expect(dock).not.toMatch(/\/read`/);
    expect(page).not.toMatch(/\/read`/);
  });

  it('messages load the way the page loads them, and updates come through the same realtime hook', () => {
    expect(chatApi).toMatch(/api\.get\(`\/chat\/conversations\/\$\{conversationId\}\/messages`/);
    expect(dock).toMatch(/fetchMessages\(id\)/);
    expect(dock).toMatch(/useRealtime\('chat'/);
    expect(dock).toMatch(/useRealtime\('@chat:typing'/);
  });

  it('a window is text only and posts multipart like the page; files go to the full chat', () => {
    expect(chatApi).toMatch(/form\.append\('body', text\)/);
    expect(chatApi).toMatch(/form\.append\('clientRequestId', crypto\.randomUUID\(\)\)/);
    expect(dock).not.toMatch(/form\.append\('file'/);
  });

  it('sits below every dialog, drawer and menu', () => {
    expect(dock).toMatch(/zIndex: theme\.zIndex\.appBar \+ 1/);
  });

  it('leaves the bottom-right corner to the page’s own action button', () => {
    // on the phone page bar at the bottom of the screen since 2026-12-30 (pageBar/PageBar.tsx); the
    // variable is 0px on a computer, so there it is at the very bottom as before
    expect(dock).toContain("right: DOCK_RIGHT_MARGIN, bottom: 'var(--page-bar-bottom-h, 0px)'");
  });

  it('Esc closes a focused window; every control says what it does', () => {
    expect(dock).toMatch(/if \(e\.key === 'Escape'\) \{ e\.stopPropagation\(\); chatDock\.close\(id\); \}/);
    for (const label of ['Minimise chat with', 'in the full chat page', 'Close chat with', 'Open chat with', 'Send message']) {
      expect(dock).toContain(label);
    }
  });

  it('touches the browser storage only through the guarded helpers', () => {
    expect(dock).not.toMatch(/localStorage/);
    expect(store).toMatch(/try \{ return typeof window !== 'undefined' \? window\.localStorage : null; \} catch \{ return null; \}/);
  });

  it('English only', () => {
    for (const src of [dock, store, chatApi, read('web', 'src', 'utils', 'chatDock.ts')]) {
      expect(src).not.toMatch(/[฀-๿]/);
    }
  });
});
