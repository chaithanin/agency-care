import * as fs from 'fs';
import * as path from 'path';
import {
  BEGINNING_OF_TIME, CHAT_MESSAGE_NOTIFICATION, DELETE_WINDOW_MS, EDIT_WINDOW_MS, MAX_BODY,
  MAX_GROUP_MEMBERS, MIN_GROUP_MEMBERS, TYPING_TTL_MS,
  isInternal, orderContacts,
  messageBody, notificationBody, planGroupMembers, planMemberRemoval, planMute, searchTerm,
  shouldNotify, unreadByConversation, unreadTotal, unreadWindows, withinDeleteWindow, withinEditWindow,
} from '../../src/chat/chat.rules';
import { NOTIFICATIONS, SECTIONS } from '../../src/notification-gate/registry';

/**
 * Internal employee chat.
 *
 * The three things checked hardest here are the three that were wrong when the branch was brought
 * up to date with production: the unread count was never computed, the notification went round the
 * switch every other notification answers to, and "search history" only searched the conversation
 * already open.
 */
const SRC = path.join(__dirname, '..', '..', 'src', 'chat');
const service = fs.readFileSync(path.join(SRC, 'chat.service.ts'), 'utf8');
const controller = fs.readFileSync(path.join(SRC, 'chat.controller.ts'), 'utf8');

describe('unread means a message somebody else sent that you have not seen', () => {
  it('a member who has never opened the conversation has read nothing', () => {
    // NOT "now" — joining a conversation must not silently mark everything in it as read
    const [w] = unreadWindows([{ conversationId: 'c1', lastReadAt: null }]);
    expect(w.after).toEqual(BEGINNING_OF_TIME);
  });

  it('a member who has read carries their own cutoff', () => {
    const when = new Date('2026-10-20T03:00:00Z');
    const [w] = unreadWindows([{ conversationId: 'c1', lastReadAt: when }]);
    expect(w.after).toEqual(when);
  });

  it('every member gets their own window, because every member read at a different time', () => {
    const ws = unreadWindows([
      { conversationId: 'a', lastReadAt: new Date('2026-10-01') },
      { conversationId: 'b', lastReadAt: null },
    ]);
    expect(ws.map((w) => w.conversationId)).toEqual(['a', 'b']);
    expect(ws[0].after).not.toEqual(ws[1].after);
  });

  it('a conversation with nothing unread is simply absent from the counts', () => {
    const m = unreadByConversation([{ conversationId: 'a', _count: { _all: 3 } }]);
    expect(m.get('a')).toBe(3);
    expect(m.get('b')).toBeUndefined();
  });

  it('the list reports 0, never undefined — the bug this replaced', () => {
    expect(service).toContain("unreadCount: unread.get(m.conversationId) ?? 0");
    expect(service).not.toMatch(/unreadCount:\s*m\.lastReadAt[\s\S]{0,40}undefined/);
  });

  it('your own message is not news to you', () => {
    expect(service).toMatch(/senderId: \{ not: userId \}/);
  });

  it('counts the whole list in one query, not one query per conversation', () => {
    // a hundred conversations would otherwise be a hundred round trips
    expect(service).toMatch(/groupBy\(\{\s*\n?\s*by: \['conversationId'\]/);
  });
});

describe('the message notification answers to a switch', () => {
  it('is registered, so an administrator can see and turn it off', () => {
    const def = NOTIFICATIONS.find((n) => n.key === CHAT_MESSAGE_NOTIFICATION);
    expect(def).toBeDefined();
    expect(def!.kind).toBe('auto');
    expect(SECTIONS).toContain(def!.section);
  });

  it('stays inside Agency Care — no LINE, no email', () => {
    // a private message between two colleagues has no business being forwarded to a chat app
    const def = NOTIFICATIONS.find((n) => n.key === CHAT_MESSAGE_NOTIFICATION)!;
    expect(def.channels).toEqual(['In-app']);
  });

  it('is sent through the keyed call, never by writing the table directly', () => {
    expect(service).toMatch(/this\.notifications\.createInAppFor\(/);
    expect(service).not.toMatch(/inAppNotification\.create\(/);
  });

  it('says nothing when the switch is off', () => {
    // the keyed call returns before writing or popping anything while the switch is off; the toast is
    // popped by createInApp alone (2027-01-02: the second notify:new sent here showed every line twice,
    // and beeped outside ringing hours)
    const notif = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'notification', 'notification.service.ts'), 'utf8');
    expect(notif).toMatch(/async createInAppFor\([^)]*\) \{\s*if \(!\(await this\.switchOn\(key\)\)\) return null;/);
    expect(service).not.toContain("'notify:new'");
  });

  it('a muted conversation is the member’s own decision, separate from the switch', () => {
    const now = new Date('2026-10-20T00:00:00Z');
    const later = new Date('2026-10-21T00:00:00Z');
    const base = { userId: 'u2', notificationEnabled: true, mutedUntil: null as Date | null };
    expect(shouldNotify(base, 'u1', now)).toBe(true);
    expect(shouldNotify({ ...base, mutedUntil: later }, 'u1', now)).toBe(false);
    expect(shouldNotify({ ...base, notificationEnabled: false }, 'u1', now)).toBe(false);
  });

  it('a mute that has run out stops muting', () => {
    const now = new Date('2026-10-20T00:00:00Z');
    const earlier = new Date('2026-10-19T00:00:00Z');
    expect(shouldNotify({ userId: 'u2', notificationEnabled: true, mutedUntil: earlier }, 'u1', now)).toBe(true);
  });

  it('the sender is never told about their own message', () => {
    expect(shouldNotify({ userId: 'u1', notificationEnabled: true, mutedUntil: null }, 'u1')).toBe(false);
  });

  it('a file with no words still reads as something', () => {
    expect(notificationBody(null, 'floorplan.pdf')).toBe('File: floorplan.pdf');
    expect(notificationBody(null)).toBe('File: attachment');
    expect(notificationBody('hello')).toBe('hello');
  });
});

describe('searching history', () => {
  it('a blank or one-character term is no search at all', () => {
    // an empty `contains` matches every row, which is how a search box becomes a table scan
    expect(searchTerm('')).toBeNull();
    expect(searchTerm('  ')).toBeNull();
    expect(searchTerm('a')).toBeNull();
    expect(searchTerm(undefined)).toBeNull();
    expect(searchTerm(42)).toBeNull();
  });

  it('a real term is trimmed and bounded', () => {
    expect(searchTerm('  deposit  ')).toBe('deposit');
    expect(searchTerm('x'.repeat(500))!.length).toBe(120);
  });

  it('searches every conversation the person belongs to, not only the open one', () => {
    expect(service).toMatch(/async searchMessages\(/);
    expect(controller).toMatch(/@Get\('search'\)/);
  });

  it('the search can only reach conversations the person is currently in', () => {
    const fn = service.slice(service.indexOf('async searchMessages('));
    const scoped = fn.slice(0, fn.indexOf('async sendMessage('));
    expect(scoped).toMatch(/chatMember\.findMany/);
    expect(scoped).toMatch(/userId, leftAt: null/);
    expect(scoped).toMatch(/conversationId: \{ in: ids \}/);
  });

  it('deleted messages are not searchable', () => {
    const fn = service.slice(service.indexOf('async searchMessages('));
    expect(fn.slice(0, fn.indexOf('async sendMessage('))).toContain('deletedAt: null');
  });
});

describe('who may be in a group', () => {
  it('needs the creator and two others — two people is a direct message', () => {
    const r = planGroupMembers('me', ['a']);
    expect(r.ok).toBe(false);
    expect((r as { error: string }).error).toMatch(/direct message/);
  });

  it('includes the creator without being told to', () => {
    const r = planGroupMembers('me', ['a', 'b']);
    expect((r as { ids: string[] }).ids).toEqual(['me', 'a', 'b']);
  });

  it('does not count the same person twice', () => {
    const r = planGroupMembers('me', ['a', 'a', 'b', 'me']);
    expect((r as { ids: string[] }).ids).toEqual(['me', 'a', 'b']);
  });

  it('has a ceiling, and says what it is', () => {
    const many = Array.from({ length: MAX_GROUP_MEMBERS + 5 }, (_, i) => `u${i}`);
    const r = planGroupMembers('me', many);
    expect(r.ok).toBe(false);
    expect((r as { error: string }).error).toContain(String(MAX_GROUP_MEMBERS));
  });

  it('survives rubbish in the body', () => {
    expect(planGroupMembers('me', 'a').ok).toBe(false);
    expect(planGroupMembers('me', [1, null, 'a', 'b']).ok).toBe(true);
  });

  it('the minimum is three and that is what the message describes', () => {
    expect(MIN_GROUP_MEMBERS).toBe(3);
  });
});

describe('a message, and taking it back', () => {
  it('empty text is nothing, not an empty message', () => {
    expect(messageBody('   ')).toBeNull();
    expect(messageBody(undefined)).toBeNull();
    expect(messageBody(' hi ')).toBe('hi');
  });

  it('is bounded, so one paste cannot fill the table', () => {
    expect(messageBody('x'.repeat(MAX_BODY + 1000))!.length).toBe(MAX_BODY);
  });

  it('can be taken back for fifteen minutes and not after', () => {
    const sent = new Date('2026-10-20T10:00:00Z');
    expect(withinDeleteWindow(sent, new Date('2026-10-20T10:14:59Z'))).toBe(true);
    expect(withinDeleteWindow(sent, new Date('2026-10-20T10:15:01Z'))).toBe(false);
  });

  it('is soft-deleted, so the conversation keeps its shape', () => {
    expect(service).toMatch(/deletedAt: new Date\(\), body: null/);
  });
});

describe('a group is never left without an admin', () => {
  const base = {
    actorId: 'admin1', actorRole: 'GROUP_ADMIN', targetId: 'member1', targetRole: 'MEMBER',
    isGroup: true, remainingAdmins: 1, remainingMembers: 4,
  };

  it('an admin removes an ordinary member', () => {
    expect(planMemberRemoval(base)).toEqual({ ok: true, leaving: false });
  });

  it('anybody may leave by themselves', () => {
    expect(planMemberRemoval({ ...base, actorId: 'member1', actorRole: 'MEMBER' }))
      .toEqual({ ok: true, leaving: true });
  });

  it('an ordinary member cannot remove somebody else', () => {
    const r = planMemberRemoval({ ...base, actorId: 'member2', actorRole: 'MEMBER' });
    expect(r.ok).toBe(false);
    expect((r as { error: string }).error).toMatch(/Only a group admin/);
  });

  it('the last admin cannot leave, and is told how to', () => {
    // a group with no admin can never be changed again, and no screen can repair it
    const r = planMemberRemoval({
      ...base, actorId: 'admin1', targetId: 'admin1', targetRole: 'GROUP_ADMIN', remainingAdmins: 0,
    });
    expect(r.ok).toBe(false);
    expect((r as { error: string }).error).toMatch(/make somebody else an admin before you leave/);
  });

  it('nor can the last admin be removed by anybody else', () => {
    const r = planMemberRemoval({
      ...base, actorId: 'admin2', targetId: 'admin1', targetRole: 'GROUP_ADMIN', remainingAdmins: 0,
    });
    expect(r.ok).toBe(false);
    expect((r as { error: string }).error).toMatch(/make somebody else an admin first/);
  });

  it('the last person out may be an admin — an empty group needs nobody to run it', () => {
    expect(planMemberRemoval({
      ...base, actorId: 'admin1', targetId: 'admin1', targetRole: 'GROUP_ADMIN',
      remainingAdmins: 0, remainingMembers: 0,
    })).toEqual({ ok: true, leaving: true });
  });

  it('a second admin makes the first free to go', () => {
    expect(planMemberRemoval({
      ...base, actorId: 'admin1', targetId: 'admin1', targetRole: 'GROUP_ADMIN', remainingAdmins: 1,
    })).toEqual({ ok: true, leaving: true });
  });

  it('nobody is removed from a direct conversation', () => {
    const r = planMemberRemoval({ ...base, isGroup: false });
    expect(r.ok).toBe(false);
    expect((r as { error: string }).error).toMatch(/exactly two people/);
  });

  it('there is a way to hand over, or the rule above is a dead end', () => {
    expect(service).toMatch(/async setMemberRole\(/);
    // and the same dead end reached the other way: demoting the only admin
    expect(service).toMatch(/A group needs at least one admin/);
  });
});

describe('muting a conversation is the member’s own decision', () => {
  const now = new Date('2026-10-20T00:00:00Z');

  it('mute with no end date switches your notifications off for it', () => {
    expect(planMute({}, now)).toEqual({ ok: true, data: { mutedUntil: null, notificationEnabled: false } });
  });

  it('unmuting clears both halves, so a stale date cannot mute you again', () => {
    expect(planMute({ notificationEnabled: true }, now))
      .toEqual({ ok: true, data: { mutedUntil: null, notificationEnabled: true } });
  });

  it('mute until a time', () => {
    const until = new Date('2026-10-20T09:00:00Z');
    expect(planMute({ mutedUntil: until.toISOString() }, now))
      .toEqual({ ok: true, data: { mutedUntil: until, notificationEnabled: true } });
  });

  it('refuses a time that has already passed', () => {
    const r = planMute({ mutedUntil: '2026-10-19T00:00:00Z' }, now);
    expect(r.ok).toBe(false);
    expect((r as { error: string }).error).toMatch(/in the future/);
  });

  it('refuses rubbish instead of storing an invalid date', () => {
    expect(planMute({ mutedUntil: 'tomorrow-ish' }, now).ok).toBe(false);
  });

  it('has a ceiling — "muted for ever" is the no-end-date option, not the year 9999', () => {
    expect(planMute({ mutedUntil: '2099-01-01T00:00:00Z' }, now).ok).toBe(false);
  });
});

describe('editing your own message', () => {
  it('has the same window as deleting it — a typo and a regret are one decision', () => {
    expect(EDIT_WINDOW_MS).toBe(DELETE_WINDOW_MS);
    const sent = new Date('2026-10-20T10:00:00Z');
    expect(withinEditWindow(sent, new Date('2026-10-20T10:14:59Z'))).toBe(true);
    expect(withinEditWindow(sent, new Date('2026-10-20T10:15:01Z'))).toBe(false);
  });

  it('cannot be used to empty a message — that is what deleting is for', () => {
    expect(service).toMatch(/A message cannot be emptied/);
  });

  it('is only ever your own', () => {
    const start = service.indexOf('async editMessage(');
    const body = service.slice(start, service.indexOf('\n  async ', start));
    expect(body).toMatch(/message\.senderId !== userId/);
    expect(body).toMatch(/requireMember\(/);
  });

  it('shows that it changed rather than changing silently', () => {
    const start = service.indexOf('async editMessage(');
    expect(service.slice(start, service.indexOf('\n  async ', start))).toMatch(/updatedAt: new Date\(\)/);
  });
});

describe('typing and presence', () => {
  it('typing is a signal, never a stored fact', () => {
    const start = service.indexOf('async typing(');
    const body = service.slice(start, service.indexOf('\n  async ', start));
    expect(body).toMatch(/emitToUser\(m\.userId, 'chat:typing'/);
    expect(body).not.toMatch(/\.update\(|\.create\(/); // nothing is written down
  });

  it('a typing signal is forgotten on a timer, so a closed browser cannot type for ever', () => {
    expect(TYPING_TTL_MS).toBeGreaterThan(0);
    expect(service).toMatch(/ttl: TYPING_TTL_MS/);
  });

  it('typing only reaches people in that conversation', () => {
    const start = service.indexOf('async typing(');
    const body = service.slice(start, service.indexOf('\n  async ', start));
    expect(body).toMatch(/requireMember\(/);
    expect(body).toMatch(/userId: \{ not: userId \}/);
  });

  it('presence is only about people you already share a conversation with', () => {
    const start = service.indexOf('async presence(');
    const body = service.slice(start, service.indexOf('\n  private async ', start));
    expect(body).toMatch(/conversationId: \{ in: ids \}/);
    expect(body).toMatch(/onlineAmong\(/);
  });

  it('is online-now only — a stored last-seen is a business decision, not a field', () => {
    expect(service).toMatch(/A stored "last seen"/);
    expect(service).toMatch(/deliberately not here/);
    expect(service).not.toMatch(/lastSeenAt/);
  });

  it('the gateway counts sockets, so a second device does not look like going offline', () => {
    const gateway = fs.readFileSync(
      path.join(__dirname, '..', '..', 'src', 'realtime', 'realtime.gateway.ts'), 'utf8');
    expect(gateway).toMatch(/handleDisconnect/);
    expect(gateway).toMatch(/\(this\.sockets\.get\(id\) \?\? 1\) - 1/);
  });
});

describe('the unread badge on the navigation entry', () => {
  it('adds up what the list already counts', () => {
    expect(unreadTotal([{ _count: { _all: 3 } }, { _count: { _all: 4 } }])).toBe(7);
    expect(unreadTotal([])).toBe(0);
  });

  it('has an endpoint of its own, so the sidebar does not load every conversation', () => {
    expect(controller).toMatch(/@Get\('unread'\)/);
  });
});

describe('the tables announce themselves at startup', () => {
  it('logs the same "ready" wording the deploy check counts', () => {
    // a startup step that finishes silently is a step nobody can confirm ran
    expect(service).toMatch(/Internal employee chat tables ready/);
  });
});

describe('this is the staff chat, so an agency account is not in it', () => {
  it('an agency account is external; everybody else is staff', () => {
    expect(isInternal('agency_user')).toBe(false);
    for (const r of ['manager', 'super_admin', 'admin', 'closer', 'sales', 'hr', 'marketing', 'staff', 'read_only']) {
      expect(isInternal(r)).toBe(true);
    }
  });

  it('a role nobody has thought of yet is staff, not an outsider', () => {
    // the failure of forgetting to list a new role is a colleague who cannot be messaged,
    // which somebody reports — not an outsider who can read the staff directory, which nobody does
    expect(isInternal('some_future_role')).toBe(true);
    expect(isInternal(null)).toBe(true);
  });

  it('one definition feeds the directory, the search and both membership checks', () => {
    // four places could each have been written with `isActive: true` alone
    expect(service).toMatch(/private readonly internalStaff = \{ isActive: true, role: \{ notIn: EXTERNAL_ROLES/);
    expect([...service.matchAll(/\.\.\.this\.internalStaff/g)]).toHaveLength(4);
  });

  it('an agency account cannot open the chat at all', () => {
    const start = service.indexOf('private async requireActiveUser(');
    const body = service.slice(start, service.indexOf('\n  /**', start + 10));
    expect(body).toMatch(/if \(!isInternal\(user\.role\)\)/);
  });
});

describe('the contact list the chat opens on', () => {
  const people = [
    { id: 'b', name: 'Bee', email: 'b@x.com' },
    { id: 'a', name: 'Ann', email: 'a@x.com' },
    { id: 'c', name: 'Cal', email: 'c@x.com' },
  ];

  it('puts whoever is connected first', () => {
    // the person you can reach now is a different proposition from the one who reads it tomorrow
    const r = orderContacts(people, new Set(['c']));
    expect(r.online.map((p) => p.name)).toEqual(['Cal']);
    expect(r.offline.map((p) => p.name)).toEqual(['Ann', 'Bee']);
  });

  it('sorts each group by name, so the list does not reshuffle as people connect', () => {
    const r = orderContacts(people, new Set(['a', 'b']));
    expect(r.online.map((p) => p.name)).toEqual(['Ann', 'Bee']);
  });

  it('marks each row, so the screen does not have to infer it from which list it is in', () => {
    const r = orderContacts(people, new Set(['a']));
    expect(r.online[0].online).toBe(true);
    expect(r.offline[0].online).toBe(false);
  });

  it('loses nobody', () => {
    const r = orderContacts(people, new Set(['a']));
    expect(r.online.length + r.offline.length).toBe(people.length);
  });

  it('is served by its own endpoint', () => {
    expect(controller).toMatch(/@Get\('contacts'\)/);
  });
});

describe('starting a one-to-one chat is possible from the screen', () => {
  const page = fs.readFileSync(
    path.join(__dirname, '..', '..', '..', 'web', 'src', 'pages', 'ChatPage.tsx'), 'utf8');

  /**
   * The bug this guards: the only box bound to the people search lived inside the group builder,
   * while the list of people you could click to start a direct chat rendered only when NOT in
   * group mode. Two conditions that cannot both be true — so there was no way to start a direct
   * conversation at all, on a screen whose search box said "Search conversations or employees".
   */
  it('the people list is not gated on a box that only exists in group mode', () => {
    expect(page).not.toMatch(/!groupMode && peopleQuery\.length > 1/);
  });

  it('the main search box is what finds colleagues', () => {
    expect(page).toMatch(/const matchingPeople = useMemo/);
    expect(page).toMatch(/matchingPeople\.length > 0/);
  });

  it('clicking one opens the conversation', () => {
    expect(page).toMatch(/matchingPeople\.map\(\(p\) => \([\s\S]{0,200}startDirect\(p\)/);
  });

  it('the first screen is the contact list, not an instruction to search', () => {
    expect(page).toMatch(/Who you can talk to/);
    expect(page).not.toMatch(/Choose a conversation or search for a colleague/);
  });

  /**
   * And it has to be reachable on a phone, which is where it was not.
   *
   * The two panes sit in one flex row. The left one takes the whole width while no conversation is
   * open; the right one had no `xs` rule at all, so on a phone it was handed `flex: 1` of nothing
   * and rendered into zero pixels — taking the entire contact list with it. On the device most
   * people carry, the chat opened on an empty list with nowhere to go.
   */
  it('the contact list is written once and used in both panes', () => {
    expect(page).toMatch(/const contactList = \(/);
    expect([...page.matchAll(/\{contactList\}/g)].length).toBe(2);
  });

  it('on a phone it lives in the pane that has the width', () => {
    expect(page).toMatch(/display: \{ xs: 'flex', md: 'none' \}[\s\S]{0,200}\{contactList\}/);
  });

  it('the empty right-hand pane is not shown on a phone at all', () => {
    // it has no room there, and an invisible pane that takes the width is how this happened.
    // `aiAsked` joined the condition on 2026-10-27: the assistant opens in this pane too, so on a
    // phone it must bring the pane with it. The rule is unchanged — the pane appears only when it
    // has something to show.
    expect(page).toMatch(/display: \{ xs: \(selectedId \|\| aiAsked\) \? 'flex' : 'none', md: 'flex' \}/);
  });

  /**
   * And the contact list has to still be there when you get there.
   *
   * Loading the list used to open the first conversation in it, so from the day somebody had one
   * chat, /chat jumped straight into that chat and the contact list — the only place to start a
   * NEW conversation — could never be seen again. The owner reported "no way to search for
   * people" the day after starting their first conversation, which is exactly when it began.
   */
  it('loading the list does not open a conversation', () => {
    expect(page).not.toMatch(/if \(!selectedId && data\.length\) setSelectedId/);
  });

  it('the URL is what says which conversation is open', () => {
    // so Back on a phone works - it cleared the selection and the next load put it straight back
    expect(page).toMatch(/useEffect\(\(\) => \{ setSelectedId\(params\.conversationId \?\? null\); \}, \[params\.conversationId\]\)/);
  });

  /**
   * Faces. The contact list had them from the start; the chat itself did not — the conversation
   * row, the conversation header and every message bubble drew initials, and a message said who
   * sent it in small grey text above the box. In a group that is unreadable at a glance.
   */
  it('a direct conversation shows the other person, not a letter', () => {
    expect(page).toMatch(/const peerOf = \(c: Conversation\)/);
    expect([...page.matchAll(/peerOf\((c|active)\)\?\.photoUrl/g)].length).toBe(2); // the row and the header
  });

  it('a message carries its sender’s face', () => {
    expect(page).toMatch(/src=\{m\.sender\.photoUrl \?\? undefined\}/);
  });

  it('only on the other person’s messages — yours are the ones on the right', () => {
    const start = page.indexOf('const mine = m.senderId === user?.id');
    const bubble = page.slice(start, start + 1400);
    expect(bubble).toMatch(/\{!mine && \([\s\S]{0,160}m\.sender\.photoUrl/);
  });

  it('a search hit shows who said it', () => {
    expect(page).toMatch(/src=\{h\.sender\?\.photoUrl \?\? undefined\}/);
  });

  /**
   * Managing a group, from the screen.
   *
   * Adding a member, removing one, handing over admin and leaving all worked in the API from the
   * day they were written and none of them had a control. A group could be created and then never
   * changed — and the rule that the last admin may not leave had no way out on screen, because the
   * way out is making somebody else an admin and nothing offered it.
   */
  it('the group members drawer exists and is reachable from the conversation', () => {
    expect(page).toMatch(/setMembersOpen\(true\)/);
    expect(page).toMatch(/<Drawer anchor="right" open=\{membersOpen/);
  });

  it('every endpoint that manages a group has a control', () => {
    expect(page).toMatch(/api\.post\(`\/chat\/conversations\/\$\{selectedId\}\/members`/);
    expect(page).toMatch(/api\.delete\(`\/chat\/conversations\/\$\{selectedId\}\/members\/\$\{member\.id\}`/);
    expect(page).toMatch(/api\.patch\(`\/chat\/conversations\/\$\{selectedId\}\/members\/\$\{memberId\}\/role`/);
  });

  it('only a group admin is offered the controls that change the group', () => {
    expect(page).toMatch(/const iAmGroupAdmin = .*active\.myRole === 'GROUP_ADMIN'/);
    expect(page).toMatch(/\{iAmGroupAdmin && !isMe &&/);      // hand over admin
    expect(page).toMatch(/\{iAmGroupAdmin && <>/);            // add somebody
  });

  it('anybody may leave, which is not the same control as removing somebody', () => {
    expect(page).toMatch(/\(iAmGroupAdmin \|\| isMe\) &&/);
    expect(page).toMatch(/leaving \? 'Leave this group\?'/);
  });

  it('leaving closes the conversation instead of leaving you looking at one you are not in', () => {
    expect(page).toMatch(/if \(leaving\) \{ setMembersOpen\(false\); setSelectedId\(null\); navigate\('\/chat'\); \}/);
  });

  it('the roles come with the members, or the screen cannot tell who runs the group', () => {
    expect(service).toMatch(/members: m\.conversation\.members\.map\(\(x\) => \(\{ \.\.\.x\.user, role: x\.role \}\)\)/);
    expect(service).toMatch(/myRole: m\.role/);
  });

  it('somebody already in the group is not offered to be added again', () => {
    expect(page).toMatch(/const inside = new Set\(active\.members\.map/);
  });

  it('the search box says what it searches', () => {
    // the old one named conversations and employees, and searched neither
    expect(page).toMatch(/placeholder="Search people or messages"/);
    expect(page).not.toMatch(/placeholder="Search conversations or employees"/);
  });
});

describe('nothing reaches a conversation without membership', () => {
  /**
   * The cross-user / cross-group rule the specification asks for. `requireMember` throws unless the
   * caller is a current member of that conversation, so the test is that every method which takes a
   * conversation or a message calls it — a new method that forgets is the whole failure mode.
   */
  const MUST_CHECK = [
    'getMessages', 'sendMessage', 'markRead', 'addMembers', 'removeMember',
    'deleteMessage', 'getAttachment',
  ];

  for (const name of MUST_CHECK) {
    it(`${name} asks whether you are a member`, () => {
      const start = service.indexOf(`async ${name}(`);
      expect(start).toBeGreaterThan(-1);
      const next = service.indexOf('\n  async ', start + 10);
      const body = service.slice(start, next === -1 ? undefined : next);
      expect(body).toMatch(/requireMember\(/);
    });
  }

  it('an attachment is reached through its message, so the same rule covers files', () => {
    const start = service.indexOf('async getAttachment(');
    const body = service.slice(start);
    expect(body).toMatch(/requireMember\(userId, attachment\.message\.conversationId\)/);
  });

  it('membership means CURRENT membership — somebody who left loses their access', () => {
    const start = service.indexOf('private async requireMember(');
    const body = service.slice(start, service.indexOf('\n  async ', start));
    expect(body).toContain('leftAt: null');
    expect(body).toContain('archivedAt: null');
  });

  it('who may remove whom is decided in one place, against what would be left', () => {
    const start = service.indexOf('async removeMember(');
    const body = service.slice(start, service.indexOf('\n  async ', start));
    expect(body).toMatch(/planMemberRemoval\(\{/);
    expect(body).toMatch(/remainingAdmins:/);
  });

  it('a direct conversation cannot have people added to it', () => {
    const start = service.indexOf('async addMembers(');
    const body = service.slice(start, service.indexOf('\n  async ', start));
    expect(body).toMatch(/conversation\.type !== 'GROUP'/);
  });

  it('only the sender deletes their own message', () => {
    expect(service).toMatch(/message\.senderId !== userId/);
  });

  it('the account has to still be active', () => {
    const start = service.indexOf('private async requireActiveUser(');
    expect(service.slice(start, start + 400)).toContain('isActive: true');
  });
});
