import { readFileSync } from 'fs';
import { join } from 'path';
import { HomeService } from '../../src/home/home.service';
import { matches } from '../management/where';

/**
 * Owner, 2026-12-05: "in every activities please make that if we can click and open the activities
 * of the task the activity open and we can communicate with the persons about this activity".
 *
 * An entry in Activity history (the drawer on every page, and the full audit log) now opens the
 * activity: what changed, the record it was on, and a conversation. A comment tells the person who
 * did it AND everybody already in that conversation, so it can go back and forth; the notification
 * opens the same activity on Home.
 */

const repo = (...p: string[]) => join(__dirname, '..', '..', '..', ...p);
const read = (...p: string[]) => readFileSync(repo(...p), 'utf8');

// Who reads the item is limited to their sight (owner, 2026-12-10 — common/customer-sight.ts): Boss is a
// manager and opens anything; Nick is a seller, and the change is his own, so he opens it too.
const BOSS = { id: 'u-boss', name: 'Boss', role: 'manager' } as never;
const NICK = { id: 'u-nick', name: 'Nick', role: 'sales' } as never;
const ROW = { id: 'a1', userId: 'u-nick', action: 'update', entity: 'agency', entityId: 'ag1', metadata: {}, createdAt: new Date(), user: { name: 'Nick' } };

function make(earlier: { feedId: string; userId: string }[]) {
  const told: { userId: string; title: string; link: string }[] = [];
  let asked: any = null;
  const none = { findFirst: async () => null, findUnique: async () => null, findMany: async () => [] };
  const prisma = {
    auditLog: {
      findUnique: async (a: any) => (a.select
        ? { userId: 'u-nick' } // the owner: who did it
        : ROW),
      findFirst: async (a: any) => (matches(ROW, a.where) ? { id: ROW.id } : null),
    },
    // a seller's sight is read from these; Nick has no customers, agencies or deals of his own
    employee: none, team: none, booking: none, customerLead: none,
    feedComment: {
      create: async (a: any) => ({ id: 'c-new', ...a.data }),
      findMany: async (a: any) => {
        asked = a;
        const skip: string[] = a.where.userId.notIn;
        return [...new Set(earlier.filter((c) => c.feedId === a.where.feedId && !skip.includes(c.userId)).map((c) => c.userId))]
          .map((userId) => ({ userId }));
      },
    },
    agency: { ...none, findUnique: async () => null },
  };
  const notif = {
    createInAppFor: async (_k: string, userId: string, title: string, _b: string, _t: string, link: string) => {
      told.push({ userId, title, link }); return { id: 'n' };
    },
  };
  const svc = new HomeService(prisma as never, notif as never, { emitChange: () => undefined } as never);
  return { svc, told, asked: () => asked };
}

describe('a comment on an activity reaches the people in its conversation', () => {
  it('the first comment tells the person who did it, with a link Home opens', async () => {
    const t = make([]);
    const r = await t.svc.addFeedComment(BOSS, 'au-a1', 'Why was this changed?');
    expect(r).toEqual({ id: 'c-new', notified: true, others: 0 });
    expect(t.told).toEqual([{ userId: 'u-nick', title: 'New comment on your activity', link: '/home?feed=au-a1' }]);
  });

  it('their answer goes back to whoever asked - before, the owner\'s reply told nobody', async () => {
    const t = make([{ feedId: 'au-a1', userId: 'u-boss' }]);
    const r = await t.svc.addFeedComment(NICK, 'au-a1', 'The agency asked for it');
    expect(r).toEqual({ id: 'c-new', notified: false, others: 1 });
    expect(t.told).toEqual([{ userId: 'u-boss', title: 'New reply on an activity you commented on', link: '/home?feed=au-a1' }]);
  });

  it('NEGATIVE - nobody hears their own comment twice, and the owner is not told twice', async () => {
    const t = make([{ feedId: 'au-a1', userId: 'u-boss' }, { feedId: 'au-a1', userId: 'u-nick' }, { feedId: 'au-a1', userId: 'u-ann' }]);
    await t.svc.addFeedComment(BOSS, 'au-a1', 'Thanks');
    expect(t.told.map((x) => x.userId)).toEqual(['u-nick', 'u-ann']);
    expect(t.asked().where.userId.notIn).toEqual(['u-boss', 'u-nick']);
    expect(t.asked().distinct).toEqual(['userId']);
  });

  it('NEGATIVE - another activity\'s conversation is not told', async () => {
    const t = make([{ feedId: 'au-other', userId: 'u-ann' }]);
    await t.svc.addFeedComment(BOSS, 'au-a1', 'Hello');
    expect(t.told.map((x) => x.userId)).toEqual(['u-nick']);
  });
});

describe('on screen', () => {
  it('a history entry opens the activity, with the record and the conversation', () => {
    const d = read('web', 'src', 'components', 'ActivityHistoryDrawer.tsx');
    expect(d).toContain('onClick={() => setOpened(r)}');
    expect(d).toContain("feedId={opened ? `au-${opened.id}` : null}");
    // with the deal's board (2026-12-08): an online deal opens on the Online Pipeline
    expect(d).toContain('fallbackLink={opened ? linkOf(opened.entity, opened.entityId, opened.pipeline) : null}');
    // the inline link still goes straight to the record, without also opening the entry
    expect(d).toContain('onClick={(e) => { e.stopPropagation(); leave(); }}');
  });

  it('so does a row of the full audit log', () => {
    const a = read('web', 'src', 'pages', 'AuditPage.tsx');
    expect(a).toContain('onClick={() => setOpened(log)}');
    expect(a).toContain("feedId={opened ? `au-${opened.id}` : null}");
  });

  it('the dialog opens the record from either map, and says who was told', () => {
    const f = read('web', 'src', 'components', 'FeedDetailDialog.tsx');
    expect(f).toContain('const openTo = data?.link || fallbackLink || null;');
    expect(f).toContain('Open the record');
    expect(f).toContain("in this conversation` : '';");
  });

  it('Home opens the activity a notification links to, and forgets it on close', () => {
    const h = read('web', 'src', 'pages', 'HomePage.tsx');
    expect(h).toContain("const feedParam = params.get('feed');");
    // opened where it is, adding no step of the history (back-forward-everywhere.spec.ts)
    expect(h).toContain('useEffect(() => { if (feedParam) setFeedDetailHere(feedParam); }, [feedParam, setFeedDetailHere]);');
    expect(h).toContain("next.delete('feed'); setParams(next, { replace: true });");
  });

  it('NEGATIVE - the link is /home, because / redirects by role and drops the query', () => {
    const svc = read('api', 'src', 'home', 'home.service.ts');
    expect(svc).toContain('const link = `/home?feed=${encodeURIComponent(feedId)}`;');
    expect(svc).not.toContain('`/?feed=');
    expect(read('web', 'src', 'App.tsx')).toContain('<Route path="/home" element={<HomePage />} />');
  });
});
