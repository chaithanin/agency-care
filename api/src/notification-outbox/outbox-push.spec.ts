/**
 * The outbox rings the phone only for a message that asks for it (`push`) - sales support requests.
 * Every other event stays bell + LINE + email, exactly as before.
 */
import { OutboxService } from './outbox.service';

function make(opts: { pushOn?: boolean; claimed?: number; system?: boolean } = {}) {
  const created: any[] = [];
  const prisma: any = {
    $executeRawUnsafe: jest.fn(async (sql: string) => (sql.startsWith('INSERT') ? opts.claimed ?? 1 : 1)),
    notificationUserPref: { findUnique: jest.fn().mockResolvedValue(null) },
    notificationRoleDefault: { findUnique: jest.fn().mockResolvedValue(null) },
    notificationEvent: { findUnique: jest.fn().mockResolvedValue({ defaultSystem: opts.system ?? true, defaultLine: false, defaultEmail: false }) },
    user: { findUnique: jest.fn().mockResolvedValue({ role: 'sales', email: null, employee: { lineUserId: null } }) },
    inAppNotification: { create: jest.fn(async ({ data }: any) => { created.push(data); return { id: 'n1', ...data }; }) },
  };
  const gate: any = { isOn: jest.fn().mockResolvedValue(true), channelOn: jest.fn().mockResolvedValue(true) };
  const realtime: any = { emitToUser: jest.fn() };
  const push: any = { sendToUser: jest.fn().mockResolvedValue({ sent: 1 }) };
  const svc = new OutboxService(prisma, {} as never, {} as never, gate, undefined as never, realtime, opts.pushOn === false ? undefined : push);
  return { svc, push, created, realtime };
}

const msg = { eventKey: 'sales_support_request', targetUserId: 'u1', refId: 'r1', title: 'T', body: 'B', link: '/advertising?tab=team&request=r1' };
const flush = () => new Promise((r) => setImmediate(r));

describe('outbox phone push', () => {
  it('a message that asks for it rings the phone with title, body, link, a replacing tag and requireInteraction', async () => {
    const { svc, push, created } = make();
    await svc.notify({ ...msg, live: true, push: { ring: 'call', tag: 'sales-support-r1' } });
    await flush();
    expect(created).toHaveLength(1);
    expect(push.sendToUser).toHaveBeenCalledWith('u1', { title: 'T', body: 'B', link: msg.link, tag: 'sales-support-r1', requireInteraction: true, ring: 'call' });
  });

  it('without `push` nothing is pushed - every existing event is unchanged', async () => {
    const { svc, push } = make();
    await svc.notify({ ...msg, eventKey: 'agency_discount_requested', live: true });
    await flush();
    expect(push.sendToUser).not.toHaveBeenCalled();
  });

  it('a duplicate (already claimed) is neither written nor pushed again', async () => {
    const { svc, push, created } = make({ claimed: 0 });
    expect(await svc.notify({ ...msg, push: { ring: 'bell', tag: 't' } })).toMatchObject({ deduped: true });
    await flush();
    expect(created).toHaveLength(0);
    expect(push.sendToUser).not.toHaveBeenCalled();
  });

  it('a person who has the In-app channel off for this event is not pushed', async () => {
    const { svc, push } = make({ system: false });
    await svc.notify({ ...msg, push: { ring: 'call', tag: 't' } });
    await flush();
    expect(push.sendToUser).not.toHaveBeenCalled();
  });

  it('a push that fails never fails the notification; and no push service wired is fine', async () => {
    const a = make();
    a.push.sendToUser.mockRejectedValueOnce(new Error('410 gone'));
    await expect(a.svc.notify({ ...msg, push: { ring: 'call', tag: 't' } })).resolves.toMatchObject({ deduped: false });
    await flush();
    const b = make({ pushOn: false });
    await expect(b.svc.notify({ ...msg, push: { ring: 'call', tag: 't' } })).resolves.toMatchObject({ deduped: false });
  });
});
