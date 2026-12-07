import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { BroadcastController } from '../../src/broadcast/broadcast.controller';
import { BroadcastScheduler } from '../../src/broadcast/broadcast.scheduler';
import { BroadcastService, SENDABLE } from '../../src/broadcast/broadcast.service';
import { LineContactService } from '../../src/line-contact/line-contact.service';

/**
 * Who an announcement reaches, and when (2026-12-07).
 *
 * The wizard asked for an audience, counted it and saved it, and the sender then ignored it: the
 * row said recipientType 'all', which means all staff. A promotion for customers would have gone to
 * every colleague and to no customer. And nothing ever moved an announcement out of draft, so a
 * scheduled one did not go out and one that asked for approval could not be approved.
 */
const uid = (n: number) => `U${String(n).padStart(32, '0')}`;

const STAFF = [
  { id: 'e1', lineUserId: uid(1) }, { id: 'e2', lineUserId: uid(2) }, { id: 'e3', lineUserId: 'typed by hand' },
];

function world(row: Record<string, unknown>, opts: { role?: string; audience?: any[] } = {}) {
  const b: any = {
    id: 'b1', title: 'New phase', type: 'news', priority: 'normal', content: 'Hello', imageUrl: null, buttons: null,
    status: 'draft', recipientType: 'audience', recipientIds: [], recipientFilter: null, audienceType: 'customer',
    audienceFilter: {}, includeUnclassified: false, scheduleType: 'immediate', scheduledAt: null, approvalRequired: false,
    approvedById: null, createdById: 'author', lastRunAt: null, sentCount: 0, failedCount: 0, ...row,
  };
  const sent: { to: string[]; messages: any[] }[] = [];
  const logs: any[] = [];
  const rows: any[] = [];
  const db: any = {
    broadcast: {
      findUniqueOrThrow: jest.fn(async () => ({ ...b })),
      findUnique: jest.fn(async () => ({ ...b })),
      update: jest.fn(async ({ data }: any) => Object.assign(b, data) && { ...b }),
      updateMany: jest.fn(async ({ where, data }: any) => {
        const ok = where.status.in.includes(b.status) && (!('lastRunAt' in where) || where.lastRunAt === b.lastRunAt);
        if (ok) Object.assign(b, data);
        return { count: ok ? 1 : 0 };
      }),
      findMany: jest.fn(async () => []),
    },
    broadcastLog: { create: jest.fn(async ({ data }: any) => { logs.push(data); return data; }) },
    broadcastRecipient: { createMany: jest.fn(async ({ data }: any) => { rows.push(...data); return { count: data.length }; }) },
    user: { findMany: jest.fn(async ({ where }: any) => (where.id.in.includes('author') ? [{ role: opts.role ?? 'admin' }] : [])) },
    employee: {
      findMany: jest.fn(async () => STAFF), count: jest.fn(async () => STAFF.length),
    },
  };
  const contacts = new LineContactService(db, {} as never, {} as never);
  jest.spyOn(contacts, 'findAudience').mockImplementation(async () => {
    const list = opts.audience ?? [{ employeeId: null, lineContactId: 'c1', lineUserId: uid(9), matchedRoles: ['customer'] }];
    return { total: list.length, byType: {}, contacts: list } as never;
  });
  const svc = new BroadcastService(db, { get: () => 'token' } as never, { channelOn: async () => true } as never, contacts);
  global.fetch = jest.fn(async (_url: any, init: any) => { sent.push(JSON.parse(init.body)); return { ok: true, text: async () => '' } as never; }) as never;
  const ctl = new BroadcastController(db, svc, {} as never, { log: jest.fn() } as never);
  return { b, db, svc, ctl, sent, logs, rows, contacts };
}

const everybody = (w: ReturnType<typeof world>) => w.sent.flatMap((s) => s.to);

describe('an announcement goes to the audience it was written for', () => {
  it('customers chosen: the customer gets it and no colleague does', async () => {
    const w = world({});
    const r: any = await w.svc.sendBroadcast('b1', 'author');
    expect(everybody(w)).toEqual([uid(9)]);
    expect(r.sentCount).toBe(1);
    expect(w.b.status).toBe('sent');
    expect(w.db.employee.findMany).not.toHaveBeenCalled();
  });

  it("'all' on an older row still means all staff, and a bad LINE id does not lose the rest", async () => {
    const w = world({ recipientType: 'all', audienceType: 'all' });
    const r: any = await w.svc.sendBroadcast('b1', 'author');
    expect(everybody(w).sort()).toEqual([uid(1), uid(2)]);
    expect(r).toMatchObject({ sentCount: 2, failedCount: 1 });
    expect(w.contacts.findAudience).not.toHaveBeenCalled();
  });

  it('an older row that says all staff AND customers is refused, not guessed', async () => {
    const w = world({ recipientType: 'all', audienceType: 'customer' });
    await expect(w.svc.sendBroadcast('b1', 'author')).rejects.toThrow(/not clear who/);
    expect(w.sent).toHaveLength(0);
    expect(w.b.status).toBe('draft');
  });

  it('a person who may not write to customers is refused when it is sent, whatever was saved', async () => {
    const w = world({}, { role: 'closer' });
    await expect(w.svc.sendBroadcast('b1', 'author')).rejects.toBeInstanceOf(ForbiddenException);
    expect(w.sent).toHaveLength(0);
  });

  it('and when it is saved', () => {
    const w = world({});
    const save = (role: string, audienceType: string, type = 'news') => () =>
      w.svc.assertAudience({ role }, { recipientType: 'audience', audienceType, type });
    expect(save('closer', 'customer')).toThrow(ForbiddenException);
    expect(save('manager', 'customer')).not.toThrow();
    expect(save('closer', 'sales')).not.toThrow();
  });

  it('two sends at once: one goes out', async () => {
    const w = world({});
    const r = await Promise.allSettled([w.svc.sendBroadcast('b1', 'author'), w.svc.sendBroadcast('b1', 'author')]);
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect(everybody(w)).toEqual([uid(9)]);
  });

  it('the text goes with the picture', async () => {
    const w = world({ imageUrl: 'https://example.com/a.jpg' });
    await w.svc.sendBroadcast('b1', 'author');
    const types = w.sent[0].messages.map((m: any) => m.type);
    expect(types).toContain('image');
    expect(types.length).toBeGreaterThan(1);
  });

  it('a group nobody knows, or nobody chosen, is never everybody', () => {
    const w = world({});
    expect(() => w.svc.buildEmployeeWhere('somebody', [])).toThrow(BadRequestException);
    expect(() => w.svc.buildEmployeeWhere('individual', [])).toThrow(BadRequestException);
    expect(w.svc.buildEmployeeWhere('executive', [])).not.toEqual({});
  });
});

describe('approval and schedule move an announcement on', () => {
  const tomorrow = () => new Date(Date.now() + 86_400_000);

  it('asks for approval: waits for an approver, and cannot be sent before', async () => {
    const w = world({ approvalRequired: true });
    await expect(w.ctl.send('b1', 'author')).rejects.toThrow(/approval first/);
    await w.ctl.submit('b1', 'author');
    expect(w.b.status).toBe('pending_approval');
    expect(SENDABLE).not.toContain('pending_approval');
    await expect(w.ctl.send('b1', 'author')).rejects.toBeInstanceOf(BadRequestException);
    await w.ctl.approve('b1', 'boss');
    expect(w.b).toMatchObject({ status: 'approved', approvedById: 'boss' });
    await w.ctl.send('b1', 'author');
    expect(everybody(w)).toEqual([uid(9)]);
  });

  it('a date to come, no approval: scheduled, and nothing is sent now', async () => {
    const w = world({ scheduleType: 'scheduled', scheduledAt: tomorrow() });
    await w.ctl.submit('b1', 'author');
    expect(w.b.status).toBe('scheduled');
    expect(w.sent).toHaveLength(0);
  });

  it('a time already past is refused: it would go out at once', async () => {
    const w = world({ scheduleType: 'scheduled', scheduledAt: new Date(Date.now() - 60_000) });
    await expect(w.ctl.submit('b1', 'author')).rejects.toThrow(/still to come/);
    expect(w.b.status).toBe('draft');
  });

  it('an edit takes it back to draft, without the approval it had', async () => {
    const w = world({ status: 'approved', approvalRequired: true, approvedById: 'boss' });
    await w.ctl.update('b1', { content: 'Something else' } as never, 'author', { id: 'author', role: 'admin' } as never);
    expect(w.b).toMatchObject({ status: 'draft', approvedById: null, content: 'Something else' });
  });

  it('one already sent cannot be approved back to life', async () => {
    const w = world({ status: 'sent' });
    await expect(w.ctl.approve('b1', 'boss')).rejects.toThrow(/Nothing to approve/);
    expect(w.b.status).toBe('sent');
  });

  describe('every day at 08:30', () => {
    const at = (hhmm: string, day = '2026-12-07') => new Date(`${day}T${hhmm}:00+07:00`);
    const run = async (now: Date, updatedAt: Date, lastRunAt: Date | null = null) => {
      const send = jest.fn(async () => ({}));
      const db: any = {
        broadcast: {
          findMany: jest.fn(async ({ where }: any) => (where.scheduleType === 'recurring'
            ? [{ id: 'b1', title: 'Daily', createdById: 'author', recurringFreq: 'daily', recurringDay: null, recurringTime: '08:30', lastRunAt, updatedAt }] : [])),
        },
      };
      jest.useFakeTimers({ now });
      try { await new BroadcastScheduler(db, { lineOn: async () => true, sendBroadcast: send } as never).tick(); } finally { jest.useRealTimers(); }
      return send.mock.calls.length;
    };

    it('scheduled in the afternoon: not sent that afternoon', async () => {
      expect(await run(at('15:01'), at('15:00'))).toBe(0);
    });
    it('sent the next morning', async () => {
      expect(await run(at('08:30', '2026-12-08'), at('15:00'))).toBe(1);
    });
    it('scheduled before 08:30: sent the same day', async () => {
      expect(await run(at('08:30'), at('07:00'))).toBe(1);
    });
    it('once a day', async () => {
      expect(await run(at('09:00'), at('08:30'), at('08:30'))).toBe(0);
    });
  });
});

describe('people who linked LINE themselves are part of their group', () => {
  /** `classified` is what the contact query answers; `known` is the contact each linked person may have. */
  const audience = (opts: { classified?: any[]; known?: any[] }) => {
    const db: any = {
      lineContact: {
        findMany: jest.fn(async ({ where }: any) => (where.OR ? opts.classified ?? [] : opts.known ?? [])),
        count: jest.fn(async () => 0),
      },
      employee: { findMany: jest.fn(async () => [{ id: 'e1', name: 'Ann', lineUserId: uid(1) }, { id: 'e2', name: 'Bee', lineUserId: uid(2) }, { id: 'e3', name: 'Cat', lineUserId: 'typed by hand' }]) },
      agency: { findMany: jest.fn(async () => [{ id: 'a1', name: 'Siam', lineUserId: uid(5) }]) },
    };
    return { db, svc: new LineContactService(db, {} as never) };
  };

  it('Sales: linked staff, without the hand-typed id', async () => {
    const { svc, db } = audience({});
    const r = await svc.findAudience({ audienceType: 'sales' });
    expect(r.contacts.map((c) => c.employeeId)).toEqual(['e1', 'e2']);
    expect(db.employee.findMany.mock.calls[0][0].where.isActive).toBe(true);
    expect(db.agency.findMany).not.toHaveBeenCalled();
  });

  it('Customers: no colleague and no agency', async () => {
    const customer = { id: 'c9', lineUserId: uid(9), displayName: 'Dee', pictureUrl: null, roles: [{ contactType: 'customer' }] };
    const { svc, db } = audience({ classified: [customer] });
    const r = await svc.findAudience({ audienceType: 'customer' });
    expect(r.contacts.map((c) => c.lineUserId)).toEqual([uid(9)]);
    expect(db.employee.findMany).not.toHaveBeenCalled();
    expect(db.agency.findMany).not.toHaveBeenCalled();
  });

  it('found both ways: one message, not two', async () => {
    const ann = { id: 'c1', lineUserId: uid(1), displayName: 'Ann', pictureUrl: null, roles: [{ contactType: 'sales' }] };
    const { svc } = audience({ classified: [ann], known: [{ ...ann, status: 'active' }] });
    const r = await svc.findAudience({ audienceType: 'sales' });
    expect(r.contacts.map((c) => c.lineUserId)).toEqual([uid(1), uid(2)]);
    expect(r.contacts[0]).toMatchObject({ lineContactId: 'c1', employeeId: 'e1', matchedRoles: ['sales'] });
  });

  it('somebody who blocked the bot stays out', async () => {
    const { svc } = audience({ known: [{ id: 'c1', lineUserId: uid(1), status: 'blocked', displayName: 'Ann', pictureUrl: null }] });
    expect((await svc.findAudience({ audienceType: 'sales' })).contacts.map((c) => c.employeeId)).toEqual(['e2']);
  });

  it('a chosen agency: that agency only, and no staff', async () => {
    const { svc, db } = audience({});
    const r = await svc.findAudience({ audienceType: 'custom', audienceFilter: { agencyId: 'a1' } });
    expect(r.contacts.map((c) => c.lineUserId)).toEqual([uid(5)]);
    expect(db.agency.findMany.mock.calls[0][0].where).toMatchObject({ id: 'a1' });
    expect(db.employee.findMany).not.toHaveBeenCalled();
  });
});
