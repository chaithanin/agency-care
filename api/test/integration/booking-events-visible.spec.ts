import 'reflect-metadata';
import { BookingWebhookService, type BookingEventPayload } from '../../src/integrations/booking/booking-webhook.service';

/**
 * A unit sale Booking reports has to reach an agency, or somebody has to be told it did not.
 *
 * Booking posts a webhook for every unit status change, and a sale moves the selling agency's
 * figures: units sold, recent sales, score, projects, last sale date. The agency arrives as the name
 * or code Booking holds; when that matches nobody here the event is parked as `unmatched` and the
 * sale is credited to no agency at all.
 *
 * The repair path was complete on the server — a status endpoint, a list, reprocess-one and
 * reprocess-all — and no line of `web/src` ever called any of it. The only trace of an uncredited
 * sale was a row in a table nobody could open.
 *
 * These tests drive the service with a fake Prisma, so they describe what it does rather than how
 * it is written.
 */

type Row = {
  id: string;
  status: string;
  agencyRef?: string | null;
  fromStatus?: string;
  toStatus?: string;
  note?: string | null;
  occurredAt?: Date;
};

function make(rows: Row[], opts: { agency?: { id: string; totalUnitsSold?: number } | null; admins?: { id: string }[] } = {}) {
  const store = new Map<string, Record<string, unknown>>();
  for (const r of rows) {
    store.set(r.id, {
      type: 'booking.status_changed',
      project: 'The Peak',
      roomCode: 'A-1201',
      quota: null,
      price: null,
      saleName: null,
      bookingRef: null,
      agencyId: null,
      note: null,
      occurredAt: new Date('2026-10-20T03:00:00Z'),
      receivedAt: new Date('2026-10-20T03:00:01Z'),
      payload: { byUser: null },
      fromStatus: 'Available',
      toStatus: 'Booked',
      ...r,
    });
  }
  const transactions: unknown[][] = [];
  const notified: { key: string; userId: string; title: string; body: string; link?: string }[] = [];

  const all = () => [...store.entries()].map(([id, v]) => ({ id, ...v })) as (Record<string, unknown> & { id: string; status: string })[];

  /** Honours `select` the way Prisma does — a column left out is genuinely absent. */
  const project = <T extends Record<string, unknown>>(row: T, select?: Record<string, boolean>) => {
    if (!select) return row;
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(select)) if (select[k]) out[k] = row[k];
    return out as T;
  };

  const prisma = {
    bookingEvent: {
      findUnique: async ({ where }: { where: { id: string } }) => {
        const r = store.get(where.id);
        return r ? { id: where.id, ...r } : null;
      },
      findUniqueOrThrow: async ({ where }: { where: { id: string } }) => {
        const r = store.get(where.id);
        if (!r) throw new Error(`no row ${where.id}`);
        return { id: where.id, ...r };
      },
      findFirst: async (args?: { where?: { status?: string }; select?: Record<string, boolean> }) => {
        const found = args?.where
          ? all().find((r) => r.status === args.where!.status)
          : all().sort((a, b) => +(b.receivedAt as Date) - +(a.receivedAt as Date))[0];
        return found ? project(found, args?.select) : null;
      },
      findMany: async ({ where, select }: { where: { status?: { in: string[] }; id?: { in: string[] } }; select?: Record<string, boolean> }) => (
        (where.id?.in
          ? all().filter((r) => where.id!.in.includes(r.id))
          : all().filter((r) => where.status!.in.includes(r.status))
        ).map((r) => project(r, select))
      ),
      groupBy: async () => {
        const by = new Map<string, number>();
        for (const r of all()) by.set(r.status, (by.get(r.status) ?? 0) + 1);
        return [...by].map(([status, n]) => ({ status, _count: { _all: n } }));
      },
      count: async () => 0,
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        Object.assign(store.get(where.id)!, data);
        return { op: 'bookingEvent.update', id: where.id };
      },
    },
    agency: {
      findFirst: async () => opts.agency ?? null,
      // matchAgency goes through the batch matcher since 2026-11-26 (one rule for the webhook and the
      // quotation report): it asks for candidates by code/name, then loads the winner by id. The fake
      // answers "the agency, under the code that was asked for" — the same outcome findFirst gave.
      findMany: async ({ where }: { where: { OR: { code?: { in: string[] } }[] } }) =>
        opts.agency ? [{ ...opts.agency, name: 'Fake agency', code: where.OR[0].code!.in[0], status: 'active' }] : [],
      findUnique: async () => opts.agency ?? null,
      update: async () => ({ op: 'agency.update' }),
    },
    auditLog: { create: async () => ({ op: 'auditLog.create' }) },
    user: { findMany: async () => opts.admins ?? [{ id: 'admin-1' }] },
    $transaction: async (ops: Promise<unknown>[]) => {
      const done = await Promise.all(ops);
      transactions.push(done);
      return done;
    },
  };

  const score = { calcScore: async () => undefined };
  const config = { get: () => 'a-secret' };
  const notify = {
    createInAppFor: async (key: string, userId: string, title: string, body: string, _type: string, link?: string) => {
      notified.push({ key, userId, title, body, link });
    },
  };

  const service = new BookingWebhookService(
    prisma as never, score as never, config as never, notify as never,
    // agencies' own activity in Booking (2026-12-21): not what these tests are about
    {} as never, {} as never, { emitChange: () => undefined } as never,
  );
  return { service, store, transactions, notified };
}

describe('the uncredited sales can be looked at', () => {
  it('summarises what has been credited and what is waiting on a person', async () => {
    const { service } = make([
      { id: '1', status: 'processed' },
      { id: '2', status: 'unmatched' },
      { id: '3', status: 'failed' },
      { id: '4', status: 'ignored' },
    ]);
    const q = await service.summary();
    expect(q).toMatchObject({ processed: 1, unmatched: 1, failed: 1, ignored: 1, needsAttention: 2, healthy: false });
  });

  it('lists them with the agency name Booking sent, which is what has to be corrected', async () => {
    const { service } = make([{ id: 'x', status: 'unmatched', agencyRef: 'Baan Dee Co', note: 'no agency with code/name "Baan Dee Co"' }]);
    const [row] = await service.listAttention();
    expect(row).toMatchObject({ id: 'x', agencyRef: 'Baan Dee Co', note: 'no agency with code/name "Baan Dee Co"' });
  });

  it('does not hand back the event payload', async () => {
    const { service } = make([{ id: 'x', status: 'unmatched' }]);
    const [row] = await service.listAttention();
    expect(row).not.toHaveProperty('payload');
  });

  it('leaves out the events that are already settled', async () => {
    const { service } = make([
      { id: 'ok', status: 'processed' },
      { id: 'moot', status: 'ignored' },
      { id: 'stuck', status: 'unmatched' },
    ]);
    expect((await service.listAttention()).map((r) => r.id)).toEqual(['stuck']);
  });
});

describe('the uncredited sales can be acted on', () => {
  it('credits them once the agency register matches', async () => {
    const { service, store } = make(
      [{ id: 'a', status: 'unmatched', agencyRef: 'AG-1' }],
      { agency: { id: 'ag-1', totalUnitsSold: 4 } },
    );
    const r = await service.reprocessUnmatched();
    expect(r).toMatchObject({ scanned: 1, processed: 1, skipped: 0 });
    expect(store.get('a')!.status).toBe('processed');
  });

  it('reports that nothing changed when the name still matches nobody', async () => {
    // pressing it before correcting the register is the common case, and it must not read as success
    const { service } = make([{ id: 'a', status: 'unmatched', agencyRef: 'AG-1' }], { agency: null });
    expect(await service.reprocessUnmatched()).toMatchObject({ scanned: 1, processed: 0 });
  });

  it('does not touch an event that is already settled', async () => {
    const { service } = make([{ id: 'done', status: 'processed' }, { id: 'stuck', status: 'unmatched' }]);
    const r = await service.reprocessUnmatched(['done', 'stuck']);
    expect(r).toMatchObject({ scanned: 1, skipped: 1 });
  });

  it('marks the event credited in the same transaction as the agency figures', async () => {
    // written afterwards, a failure in between left the row `received` with the unit already
    // counted, so processing it again counted the same sale twice
    const { service, transactions } = make(
      [{ id: 'a', status: 'unmatched', agencyRef: 'AG-1' }],
      { agency: { id: 'ag-1', totalUnitsSold: 0 } },
    );
    await service.reprocessUnmatched();
    expect(transactions).toHaveLength(1);
    expect(transactions[0]).toContainEqual({ op: 'bookingEvent.update', id: 'a' });
    expect(transactions[0]).toContainEqual({ op: 'agency.update' });
  });
});

describe('an event whose first attempt died is not lost', () => {
  it('processes a row left at received instead of calling it a duplicate', async () => {
    // Booking retries on a 500; the row already exists, so reporting "duplicate" and stopping is
    // how an event used to be orphaned for good
    const { service, store } = make(
      [{ id: 'half', status: 'received', agencyRef: 'AG-1' }],
      { agency: { id: 'ag-1', totalUnitsSold: 2 } },
    );
    const r = await service.handle({ id: 'half', type: 'booking.status_changed' } as BookingEventPayload);
    expect(r).toMatchObject({ duplicate: true, status: 'processed', agencyId: 'ag-1' });
    expect(store.get('half')!.status).toBe('processed');
  });

  it('still reports a genuinely settled duplicate without reprocessing it', async () => {
    const { service, transactions } = make([{ id: 'done', status: 'processed' }]);
    const r = await service.handle({ id: 'done', type: 'booking.status_changed' } as BookingEventPayload);
    expect(r).toMatchObject({ duplicate: true, status: 'processed' });
    expect(transactions).toHaveLength(0);
  });

  it('counts an unfinished row as waiting on a person', async () => {
    const { service } = make([{ id: 'half', status: 'received' }]);
    const q = await service.summary();
    expect(q.received).toBe(1);
    expect(q.healthy).toBe(false);
  });
});

describe('somebody is told without having to look', () => {
  it('tells the admins once a day while any sale is uncredited', async () => {
    const { service, notified } = make(
      [{ id: 'a', status: 'unmatched' }, { id: 'b', status: 'unmatched' }],
      { admins: [{ id: 'a1' }, { id: 'a2' }] },
    );
    await service.announceUnmatched();
    expect(notified).toHaveLength(2);
    expect(notified[0].body).toContain('2 booking events');
  });

  it('says nothing while every sale has an agency', async () => {
    const { service, notified } = make([{ id: 'a', status: 'processed' }, { id: 'b', status: 'ignored' }]);
    expect(await service.announceUnmatched()).toBe(0);
    expect(notified).toEqual([]);
  });

  it('asks the notification switch rather than sending raw', async () => {
    const { service, notified } = make([{ id: 'a', status: 'unmatched' }]);
    await service.announceUnmatched();
    expect(notified[0].key).toBe('booking_event_unmatched');
  });

  it('links to the page that can fix it', async () => {
    const { service, notified } = make([{ id: 'a', status: 'unmatched' }]);
    await service.announceUnmatched();
    expect(notified[0].link).toBe('/booking-events');
  });
});
