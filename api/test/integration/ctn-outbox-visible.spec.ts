import 'reflect-metadata';
import { CtnOutboxService } from '../../src/integration/ctn-outbox.service';

/**
 * An event that gave up has to reach somebody who can act on it.
 *
 * The outbox has parked exhausted events as `dead_letter` since it was built, and its own header
 * called that "parked for an operator". There was no operator view: the status was written in one
 * place and read in none — no endpoint, no screen, no retry. An agency change that never reached
 * CTN sat in the table permanently, and the only record was the Cloud Run log.
 *
 * These tests drive the service with a fake Prisma, so they describe what it does rather than how
 * it is written.
 */

type Row = { id: string; status: string; attempts?: number; createdAt?: Date; lastError?: string | null };

function make(rows: Row[], opts: { admins?: { id: string }[] } = {}) {
  const updated: { ids: string[]; data: Record<string, unknown> }[] = [];
  const notified: { key: string; userId: string; title: string; body: string }[] = [];

  const prisma = {
    ctnOutbox: {
      groupBy: async () => {
        const by = new Map<string, number>();
        for (const r of rows) by.set(r.status, (by.get(r.status) ?? 0) + 1);
        return [...by].map(([status, n]) => ({ status, _count: { _all: n } }));
      },
      findFirst: async ({ where }: { where: { status: string } }) => {
        const m = rows
          .filter((r) => r.status === where.status)
          .sort((a, b) => (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0))[0];
        return m ? { createdAt: m.createdAt ?? new Date(0), lastError: m.lastError ?? null } : null;
      },
      findMany: async ({ where }: { where: { status?: string; id?: { in: string[] } } }) => {
        const picked = where.id?.in
          ? rows.filter((r) => where.id!.in.includes(r.id))
          : rows.filter((r) => r.status === where.status);
        return picked.map((r) => ({
          id: r.id,
          status: r.status,
          eventType: 'agency.updated',
          attempts: r.attempts ?? 8,
          lastError: r.lastError ?? 'HTTP 404',
          createdAt: r.createdAt ?? new Date(0),
          payload: { agencyId: `ag-${r.id}` },
        }));
      },
      updateMany: async ({ where, data }: { where: { id: { in: string[] } }; data: Record<string, unknown> }) => {
        updated.push({ ids: where.id.in, data });
        return { count: where.id.in.length };
      },
      update: async () => ({}),
    },
    user: { findMany: async () => opts.admins ?? [{ id: 'admin-1' }] },
  };

  const notify = {
    createInAppFor: async (key: string, userId: string, title: string, body: string) => {
      notified.push({ key, userId, title, body });
    },
  };

  const config = { outboundConfigured: true } as never;
  const service = new CtnOutboxService(prisma as never, config, notify as never);
  return { service, updated, notified };
}

describe('the queue can be looked at', () => {
  it('summarises what is waiting, retrying and given up', async () => {
    const { service } = make([
      { id: '1', status: 'pending' },
      { id: '2', status: 'failed' },
      { id: '3', status: 'dead_letter' },
      { id: '4', status: 'dead_letter' },
      { id: '5', status: 'processed' },
    ]);
    const q = await service.queueSummary();
    expect(q).toMatchObject({ pending: 1, failed: 1, deadLetter: 2, healthy: false });
  });

  it('lists the events that gave up, with the agency and the error', async () => {
    const { service } = make([{ id: 'x', status: 'dead_letter', lastError: 'HTTP 403' }]);
    const [row] = await service.listStuck();
    expect(row).toMatchObject({ id: 'x', agencyId: 'ag-x', lastError: 'HTTP 403' });
  });

  it('does not hand back the event payload', async () => {
    // an operator needs to know which change is stuck and why, not to read its body
    const { service } = make([{ id: 'x', status: 'dead_letter' }]);
    const [row] = await service.listStuck();
    expect(row).not.toHaveProperty('payload');
  });
});

describe('the queue can be acted on', () => {
  it('puts every stuck event back by default', async () => {
    const { service, updated } = make([
      { id: 'a', status: 'dead_letter' },
      { id: 'b', status: 'dead_letter' },
    ]);
    const r = await service.retry();
    expect(r).toEqual({ retried: 2, skipped: 0 });
    expect(updated[0].ids).toEqual(['a', 'b']);
    expect(updated[0].data).toMatchObject({ status: 'pending', attempts: 0 });
  });

  it('refuses to disturb an event that is still on its backoff', async () => {
    // asking for one is not an error: it is left alone and reported as skipped
    const { service, updated } = make([
      { id: 'stuck', status: 'dead_letter' },
      { id: 'backoff', status: 'failed' },
    ]);
    const r = await service.retry(['stuck', 'backoff']);
    expect(r).toEqual({ retried: 1, skipped: 1 });
    expect(updated[0].ids).toEqual(['stuck']);
  });

  it('writes nothing when there is nothing to retry', async () => {
    const { service, updated } = make([{ id: 'p', status: 'pending' }]);
    const r = await service.retry();
    expect(r).toEqual({ retried: 0, skipped: 0 });
    expect(updated).toEqual([]);
  });
});

describe('somebody is told when an event gives up', () => {
  it('tells the admins once for the whole sweep, not once per event', async () => {
    // an outage parks everything due at once; twenty identical alarms teach people to ignore one
    const { service, notified } = make([], { admins: [{ id: 'a1' }, { id: 'a2' }] });
    await (service as never as { announceStuck(n: number, r: string): Promise<void> })
      .announceStuck(12, 'HTTP 502');
    expect(notified).toHaveLength(2);
    expect(notified[0].body).toContain('12 agency changes');
  });

  it('asks the notification switch rather than sending raw', async () => {
    const { service, notified } = make([]);
    await (service as never as { announceStuck(n: number, r: string): Promise<void> })
      .announceStuck(1, 'HTTP 404');
    expect(notified[0].key).toBe('ctn_delivery_stuck');
  });

  it('does not fail the sweep when the alarm itself fails', async () => {
    const prisma = { user: { findMany: async () => { throw new Error('pool exhausted'); } } };
    const service = new CtnOutboxService(prisma as never, {} as never, {} as never);
    await expect(
      (service as never as { announceStuck(n: number, r: string): Promise<void> })
        .announceStuck(1, 'x'),
    ).resolves.toBeUndefined();
  });
});
