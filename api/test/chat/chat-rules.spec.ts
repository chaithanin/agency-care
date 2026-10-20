import * as fs from 'fs';
import * as path from 'path';
import {
  BEGINNING_OF_TIME, CHAT_MESSAGE_NOTIFICATION, MAX_BODY, MAX_GROUP_MEMBERS, MIN_GROUP_MEMBERS,
  messageBody, notificationBody, planGroupMembers, searchTerm, shouldNotify,
  unreadByConversation, unreadWindows, withinDeleteWindow,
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
    expect(service).toMatch(/if \(!n\) return;/);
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

  it('only a group admin changes who is in a group, and anyone may leave', () => {
    const start = service.indexOf('async removeMember(');
    const body = service.slice(start, service.indexOf('\n  async ', start));
    expect(body).toMatch(/actor\.role !== 'GROUP_ADMIN' && actorId !== memberId/);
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
