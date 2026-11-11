import 'reflect-metadata';
import { ReminderService } from '../../src/notifications/reminder.service';

/**
 * An appointment reminder that was never delivered used to be recorded as sent (2026-11-11).
 *
 * `appointmentReminders` (every 15 minutes, 1 day / 2 hours / 30 minutes before) sent through
 * `LineService.pushSmart`, which returns a boolean. The result was discarded — `.catch(() => {})`
 * only covers a throw — and then `reminder_*_sent` was written UNCONDITIONALLY. The flags are
 * one-way, so the reminder was never attempted again.
 *
 * During the LINE quota outage in early November (146 `monthly limit` rejections in 7 days) every
 * reminder in that window was marked sent and silently lost. Nothing was written to
 * `notification_logs` either, so the LINE Checker's own sending report — the page whose job is to
 * answer "did the LINE messages go out?" — could not show them, because no row existed.
 *
 * ── What is pinned here, and why each one can fail silently ────────────────
 *
 *   1. A failed push does NOT set the flag. This is the defect itself; it is invisible from every
 *      screen, because a lost reminder and a delivered one look identical afterwards.
 *   2. A row reaches notification_logs either way, with the reason on the failure. Without it the
 *      only record is a container log line, which nobody reading the app can see.
 *   3. `recipientId` is an EMPLOYEE id. The appointment carries Users, the FK points at Employee
 *      and is required — the same trap as `Task.assignedToId`. A user id there would throw, and
 *      `@CatchCron()` would swallow it, so the whole run would stop and send NOTHING.
 *   4. Nobody to send to still sets the flag. Otherwise the appointment is re-selected every 15
 *      minutes for the whole window and a log row is written each time, for a person who has no
 *      LINE account to reach.
 *   5. One person who is both the sale and the closer is sent to ONCE. A duplicate spends the
 *      quota that ran out in the first place.
 */

type Push = { lineUserId: string; ok: boolean };
type LogRow = { notifType: string; channel: string; recipientId: string; role: string; status: string; errorMsg?: string; sentAt?: Date };

function make(opts: {
  /** The appointment's sale / closer, as the include returns them. */
  sale?: { role: string; employee: { id: string; lineUserId: string | null } | null } | null;
  closer?: { role: string; employee: { id: string; lineUserId: string | null } | null } | null;
  /** Which pushes succeed, by LINE user id. Anything not listed fails. */
  succeed?: string[];
  /** Make the push throw instead of returning false. */
  throwOn?: string[];
}) {
  const pushes: Push[] = [];
  const logs: LogRow[] = [];
  const updates: { id: string; data: Record<string, unknown> }[] = [];
  const lines: string[] = [];
  const takenErrors: string[] = [];

  // One appointment, 1 day out, so only the first window selects it.
  const appt = {
    id: 'a1',
    startTime: new Date('2026-11-12T03:00:00.000Z'),
    apptDate: new Date('2026-11-12T00:00:00.000Z'),
    customerName: null,
    meetingRoom: null,
    agency: { name: 'Blue Ocean Property' },
    sale: opts.sale ?? null,
    closer: opts.closer ?? null,
  };

  const prisma = {
    notificationSetting: { findUnique: async () => ({ isEnabled: true }) },
    appointment: {
      findMany: async ({ where }: { where: Record<string, unknown> }) => (
        // Only the 1-day window asks for reminder1dSent; the other two select nothing, which keeps
        // the counts in each test about one send rather than three.
        'reminder1dSent' in where ? [appt] : []
      ),
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        updates.push({ id: where.id, data });
        return appt;
      },
    },
    notificationLog: {
      create: async ({ data }: { data: LogRow }) => { logs.push(data); return data; },
    },
  };

  const line = {
    pushSmart: async (lineUserId: string) => {
      if (opts.throwOn?.includes(lineUserId)) throw new Error('socket hang up');
      const ok = !!opts.succeed?.includes(lineUserId);
      pushes.push({ lineUserId, ok });
      return ok;
    },
    takeLastError: (lineUserId: string) => {
      takenErrors.push(lineUserId);
      return 'HTTP 429 {"message":"You have reached your monthly limit."} — LINE OA monthly push quota is likely exhausted';
    },
  };

  const service = new ReminderService(prisma as never, line as never, {} as never, {} as never, { channelOn: async () => true } as never);
  (service as unknown as { logger: unknown }).logger = {
    log: (t: string) => lines.push(t), warn: (t: string) => lines.push(t), debug: () => {}, error: () => {},
  };
  return { service, pushes, logs, updates, lines, takenErrors };
}

const SALE = { role: 'sales', employee: { id: 'emp-sale', lineUserId: 'U-sale' } };
const CLOSER = { role: 'closer', employee: { id: 'emp-closer', lineUserId: 'U-closer' } };

describe('CONTROL — the harness really drives the job', () => {
  it('a reminder that succeeds is sent, logged and marked', async () => {
    const h = make({ sale: SALE, succeed: ['U-sale'] });
    await h.service.appointmentReminders();
    expect(h.pushes).toEqual([{ lineUserId: 'U-sale', ok: true }]);
    expect(h.updates).toEqual([{ id: 'a1', data: { reminder1dSent: true } }]);
    expect(h.logs).toHaveLength(1);
    expect(h.logs[0].status).toBe('sent');
  });

  it('and the message is the appointment`s, not a fixture of the test`s', async () => {
    const h = make({ sale: SALE, succeed: ['U-sale'] });
    await h.service.appointmentReminders();
    expect((h.logs[0] as unknown as { messageBody: string }).messageBody).toContain('Blue Ocean Property');
  });
});

describe('a push that failed does not mark the reminder as sent', () => {
  it('the flag is left alone when the only recipient fails', async () => {
    const h = make({ sale: SALE, succeed: [] });
    await h.service.appointmentReminders();
    expect(h.pushes).toEqual([{ lineUserId: 'U-sale', ok: false }]);
    // THE defect: this used to be [{ id: 'a1', data: { reminder1dSent: true } }].
    expect(h.updates).toEqual([]);
  });

  it('and it says so in the log, so the run is not silent', async () => {
    const h = make({ sale: SALE, succeed: [] });
    await h.service.appointmentReminders();
    expect(h.lines.join('\n')).toMatch(/all 1 push\(es\) failed/);
  });

  it('a throw counts as a failure too, not as a send', async () => {
    // `.catch(() => false)`, not `.catch(() => {})` — `{}` is undefined, which is falsy by luck
    // rather than by intent, and would have been read as "delivered" by a `!== false` test.
    const h = make({ sale: SALE, throwOn: ['U-sale'] });
    await h.service.appointmentReminders();
    expect(h.updates).toEqual([]);
    expect(h.logs[0].status).toBe('failed');
  });

  it('one recipient succeeding is enough to close the reminder', async () => {
    // The alternative — requiring every recipient — would retry the whole thing for the sake of a
    // colleague who has no LINE account, and re-send to the person who already has it.
    const h = make({ sale: SALE, closer: CLOSER, succeed: ['U-closer'] });
    await h.service.appointmentReminders();
    expect(h.updates).toEqual([{ id: 'a1', data: { reminder1dSent: true } }]);
    expect(h.logs.map((l) => l.status).sort()).toEqual(['failed', 'sent']);
  });
});

describe('the failure is readable afterwards, not only in the container log', () => {
  it('a row is written for each recipient, either way', async () => {
    const h = make({ sale: SALE, closer: CLOSER, succeed: ['U-sale'] });
    await h.service.appointmentReminders();
    expect(h.logs).toHaveLength(2);
    expect(h.logs.every((l) => l.channel === 'line')).toBe(true);
    expect(h.logs.map((l) => l.notifType)).toEqual(['appointment_reminder_1d', 'appointment_reminder_1d']);
  });

  it('the failure carries the reason LINE gave', async () => {
    const h = make({ sale: SALE, succeed: [] });
    await h.service.appointmentReminders();
    expect(h.logs[0].errorMsg).toContain('monthly limit');
    expect(h.takenErrors).toEqual(['U-sale']); // read through takeLastError, so it cannot go stale
  });

  it('and a success carries no reason and a time', async () => {
    const h = make({ sale: SALE, succeed: ['U-sale'] });
    await h.service.appointmentReminders();
    expect(h.logs[0].errorMsg).toBeUndefined();
    expect(h.logs[0].sentAt).toBeInstanceOf(Date);
  });

  it('while a failure has NO sent time — a time on a failed row reads as delivered', async () => {
    // Caught by mutation: setting `sentAt` unconditionally left every other assertion passing,
    // and the LINE report shows `sentAt ?? createdAt` as the moment it went out. A failed row
    // carrying a send time is the same lie this whole change is about, one column over.
    const h = make({ sale: SALE, succeed: [] });
    await h.service.appointmentReminders();
    expect(h.logs[0].status).toBe('failed');
    expect(h.logs[0].sentAt).toBeUndefined();
  });

  it('recipientId is the EMPLOYEE id, never the user`s', async () => {
    // notification_logs.recipient is a required FK to Employee. A user id throws, @CatchCron
    // swallows it, and the whole run stops having sent nothing.
    const h = make({ sale: SALE, closer: CLOSER, succeed: ['U-sale'] });
    await h.service.appointmentReminders();
    expect(h.logs.map((l) => l.recipientId).sort()).toEqual(['emp-closer', 'emp-sale']);
  });

  it('and the role recorded is the recipient`s own', async () => {
    const h = make({ sale: SALE, closer: CLOSER, succeed: [] });
    await h.service.appointmentReminders();
    const byId = new Map(h.logs.map((l) => [l.recipientId, l.role]));
    expect(byId.get('emp-sale')).toBe('sales');
    expect(byId.get('emp-closer')).toBe('closer');
  });
});

describe('nobody to send to is a finished reminder, not a failed one', () => {
  it('no linked LINE account at all still closes it', async () => {
    // Otherwise this appointment is re-selected every 15 minutes for the whole 2-hour window.
    const h = make({ sale: { role: 'sales', employee: { id: 'emp-sale', lineUserId: null } } });
    await h.service.appointmentReminders();
    expect(h.pushes).toEqual([]);
    expect(h.logs).toEqual([]);
    expect(h.updates).toEqual([{ id: 'a1', data: { reminder1dSent: true } }]);
  });

  it('and so does an appointment with no sale and no closer', async () => {
    const h = make({});
    await h.service.appointmentReminders();
    expect(h.updates).toEqual([{ id: 'a1', data: { reminder1dSent: true } }]);
  });
});

describe('one person is sent to once', () => {
  it('the same employee as sale AND closer gets a single reminder', async () => {
    const same = { role: 'closer', employee: { id: 'emp-both', lineUserId: 'U-both' } };
    const h = make({ sale: same, closer: same, succeed: ['U-both'] });
    await h.service.appointmentReminders();
    expect(h.pushes).toHaveLength(1);
    expect(h.logs).toHaveLength(1);
  });

  it('CONTROL — two different people still get two', async () => {
    const h = make({ sale: SALE, closer: CLOSER, succeed: ['U-sale', 'U-closer'] });
    await h.service.appointmentReminders();
    expect(h.pushes).toHaveLength(2);
    expect(h.logs).toHaveLength(2);
  });
});

describe('the master switch still comes first', () => {
  it('nothing is sent, logged or marked when the notification is off', async () => {
    const h = make({ sale: SALE, succeed: ['U-sale'] });
    // notifEnabled reads this row; `isEnabled: false` is an administrator turning it off.
    (h.service as unknown as { prisma: { notificationSetting: { findUnique: () => Promise<unknown> } } })
      .prisma.notificationSetting.findUnique = async () => ({ isEnabled: false });
    await h.service.appointmentReminders();
    expect(h.pushes).toEqual([]);
    expect(h.logs).toEqual([]);
    expect(h.updates).toEqual([]);
  });
});
