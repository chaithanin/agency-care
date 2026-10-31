import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { Logger } from '@nestjs/common';
import { WorkflowScheduler } from '../../src/automation/automation.scheduler';
import {
  ESCALATION_DAYS, alreadyEscalatedLevel, daysOverdue, describeOverdue, nextEscalation,
  overdueByThreshold, thresholdReached,
} from '../../src/automation/followup-escalation.rules';

/**
 * The overdue follow-up escalation had never escalated anything.
 *
 * It tested `days === 1 / 3 / 5 / 7`, so a lead overdue by two days, or nine, or four hundred,
 * matched nothing. Fourteen consecutive mornings in production:
 *
 *     2026-10-31  escalateOverdue: 1272 overdue, 0 escalations sent
 *     ...
 *     2026-10-18  escalateOverdue: 1036 overdue, 0 escalations sent
 *
 * The switch is ON — the job returns before that log line when it is off, so the lines are
 * themselves the proof — the query returned over a thousand rows, and the loop sent nothing.
 *
 * Two things are being pinned here. One is the obvious half: a lead past a threshold must be
 * escalated. The other matters just as much and is easier to get wrong — it must happen ONCE. A
 * version of this fix that escalated 1272 leads every morning would be the same feature broken the
 * other way, because nobody reads 1272 notifications and the signal is gone either way.
 */

const DAY = 86_400_000;
const TODAY = new Date('2026-11-02T00:00:00.000Z');
const overdueBy = (days: number) => new Date(TODAY.getTime() - days * DAY);

function harness(leads: any[], opts: { managers?: number; ownerHasUser?: boolean } = {}) {
  const { managers = 2, ownerHasUser = true } = opts;
  const updates: { id: string; days: number }[] = [];
  const sent: { to: string; title: string; type: string; leadId: string }[] = [];
  const timeline: string[] = [];
  const logs: string[] = [];

  const prisma = {
    customerLead: {
      findMany: jest.fn().mockResolvedValue(leads),
      update: jest.fn(async ({ where, data }: any) => {
        updates.push({ id: where.id, days: data.followupEscalatedDays });
        return {};
      }),
    },
    employee: {
      findMany: jest.fn(async ({ where }: any) => (ownerHasUser
        ? (where.id.in as string[]).map((id) => ({ id, userId: `user-of-${id}` }))
        : [])),
    },
    user: {
      findMany: jest.fn().mockResolvedValue(
        Array.from({ length: managers }, (_, i) => ({ id: `mgr-${i + 1}` })),
      ),
    },
  };
  const notify = {
    createInApp: jest.fn(async (to: string, title: string, _body: string, type: string, link: string) => {
      sent.push({ to, title, type, leadId: String(link).replace('/customers/', '') });
    }),
  };
  const wf = { addTimeline: jest.fn(async (_k: string, id: string) => { timeline.push(id); }) };
  const gate = { isOn: jest.fn().mockResolvedValue(true) };

  const sch = new WorkflowScheduler(prisma as never, notify as never, wf as never, gate as never);
  // `day(0)` is the server's midnight; pinning it keeps the arithmetic, and the test, deterministic.
  (sch as any).day = (offset = 0) => new Date(TODAY.getTime() + offset * DAY);
  jest.spyOn(Logger.prototype, 'log').mockImplementation((m: unknown) => { logs.push(String(m)); });

  return { sch, prisma, notify, sent, updates, timeline, logs };
}

const lead = (o: Partial<{ id: string; days: number; already: number | null; escalatedFor: Date | null }> = {}) => {
  const due = overdueBy(o.days ?? 1);
  return {
    id: o.id ?? 'lead-1',
    name: 'Khun Somchai',
    ownerIds: ['emp-1'],
    nextFollowUpAt: due,
    followupEscalatedDays: o.already ?? null,
    // by default the recorded level belongs to THIS follow-up date, which is the ordinary case
    followupEscalatedFor: o.escalatedFor !== undefined ? o.escalatedFor : (o.already == null ? null : due),
  };
};

afterEach(() => jest.restoreAllMocks());

describe('the production case', () => {
  it('a lead overdue nine days is escalated — this is the one that never was', async () => {
    const h = harness([lead({ days: 9 })]);
    await h.sch.escalateOverdue();
    expect(h.sent.map((s) => s.type)).toEqual(['need_review', 'need_review']); // both managers
    expect(h.timeline).toEqual(['lead-1']);
    expect(h.updates).toEqual([{ id: 'lead-1', days: 7 }]);
  });

  it('and so is one overdue two days, four days, six days — the days equality skipped entirely', async () => {
    for (const [days, expected] of [[2, 1], [4, 3], [6, 5], [400, 7]] as const) {
      const h = harness([lead({ days })]);
      await h.sch.escalateOverdue();
      expect(h.updates).toEqual([{ id: 'lead-1', days: expected }]);
      expect(h.sent.length).toBeGreaterThan(0);
    }
  });

  it('a lead not yet overdue by a whole day is left alone', async () => {
    const h = harness([lead({ days: 0 })]);
    await h.sch.escalateOverdue();
    expect(h.sent).toEqual([]);
    expect(h.updates).toEqual([]);
  });
});

describe('once per threshold, and once only', () => {
  it('the same lead on the same morning twice escalates once', async () => {
    const h = harness([lead({ days: 9 })]);
    await h.sch.escalateOverdue();
    const after = h.updates.length;
    // the second run sees what the first one wrote
    const h2 = harness([lead({ days: 9, already: 7 })]);
    await h2.sch.escalateOverdue();
    expect(after).toBe(1);
    expect(h2.sent).toEqual([]);
    expect(h2.updates).toEqual([]);
  });

  it('a lead parked past seven days stays quiet for ever, however long it sits', async () => {
    for (const days of [8, 30, 365, 4000]) {
      const h = harness([lead({ days, already: 7 })]);
      await h.sch.escalateOverdue();
      expect(h.sent).toEqual([]);
    }
  });

  it('but it climbs: 1 then 3 then 5 then 7, one notification each', async () => {
    const seen: number[] = [];
    let already: number | null = null;
    for (const days of [1, 2, 3, 4, 5, 6, 7, 8, 9]) {
      const h = harness([lead({ days, already })]);
      await h.sch.escalateOverdue();
      if (h.updates.length) { seen.push(h.updates[0].days); already = h.updates[0].days; }
    }
    expect(seen).toEqual([1, 3, 5, 7]);
  });

  it('BUT A RESCHEDULED FOLLOW-UP STARTS AGAIN AT ONE DAY', async () => {
    // The hole in my first version: the level was stored alone, so a lead escalated at 7 and then
    // given a new follow-up date came back with `7` still recorded and was silent for ever — the
    // same bug, one layer quieter. The level is stored with the date it belongs to instead.
    const h = harness([lead({ days: 1, already: 7, escalatedFor: overdueBy(400) })]);
    await h.sch.escalateOverdue();
    expect(h.updates).toEqual([{ id: 'lead-1', days: 1 }]);
    expect(h.sent).toHaveLength(1);
  });

  it('and the level is written together with the date it refers to', async () => {
    const h = harness([lead({ days: 5 })]);
    await h.sch.escalateOverdue();
    expect(h.prisma.customerLead.update).toHaveBeenCalledWith(expect.objectContaining({
      data: { followupEscalatedDays: 5, followupEscalatedFor: overdueBy(5) },
    }));
  });

  it('THE BACKLOG: 1272 leads already marked send nothing at all', async () => {
    const many = Array.from({ length: 1272 }, (_, i) => lead({ id: `lead-${i}`, days: 300 + i, already: 7 }));
    const h = harness(many);
    await h.sch.escalateOverdue();
    expect(h.sent).toEqual([]);
    expect(h.notify.createInApp).not.toHaveBeenCalled();
  });
});

describe('who is told', () => {
  it('1 and 3 days go to the owner only', async () => {
    for (const days of [1, 3]) {
      const h = harness([lead({ days })]);
      await h.sch.escalateOverdue();
      expect(h.sent.map((s) => s.to)).toEqual(['user-of-emp-1']);
      expect(h.sent[0].type).toBe('followup_overdue');
    }
  });

  it('5 days goes to every manager', async () => {
    const h = harness([lead({ days: 5 })], { managers: 3 });
    await h.sch.escalateOverdue();
    expect(h.sent.map((s) => s.to)).toEqual(['mgr-1', 'mgr-2', 'mgr-3']);
    expect(h.sent.every((s) => s.type === 'followup_overdue_mgr')).toBe(true);
  });

  it('7 days writes the timeline once and tells every manager', async () => {
    const h = harness([lead({ days: 7 })], { managers: 2 });
    await h.sch.escalateOverdue();
    expect(h.timeline).toEqual(['lead-1']);
    expect(h.sent).toHaveLength(2);
  });
});

describe('nothing is marked done that was not delivered', () => {
  it('an owner with no user account: not sent, and NOT recorded, so it fires once the account exists', async () => {
    const h = harness([lead({ days: 2 })], { ownerHasUser: false });
    await h.sch.escalateOverdue();
    expect(h.sent).toEqual([]);
    // the important half: recording it here would silence this lead's 1-day escalation for ever
    expect(h.updates).toEqual([]);
    expect(h.logs[0]).toContain('1 with nobody to notify');
  });

  it('no managers at all: the 7-day review is not marked either', async () => {
    const h = harness([lead({ days: 9 })], { managers: 0 });
    await h.sch.escalateOverdue();
    expect(h.sent).toEqual([]);
    expect(h.updates).toEqual([]);
  });
});

describe('the log says enough to explain a zero', () => {
  it('it reports the distribution, not just a count and a zero', async () => {
    const h = harness([
      lead({ id: 'a', days: 0 }),
      lead({ id: 'b', days: 2, already: 1 }),
      lead({ id: 'c', days: 6, already: 5 }),
      lead({ id: 'd', days: 900, already: 7 }),
    ]);
    await h.sch.escalateOverdue();
    const line = h.logs.find((l) => l.startsWith('escalateOverdue:')) as string;
    expect(line).toContain('4 overdue');
    expect(line).toContain('none:1');
    expect(line).toContain('7d+:1');
    expect(line).toContain('0 escalated');
    // "1272 overdue, 0 escalations sent" took fourteen days to notice because it explained nothing.
    expect(line).toContain('already escalated or not yet due');
  });
});

describe('the switch still comes first', () => {
  it('off means no query at all, not a query with nothing sent', async () => {
    const h = harness([lead({ days: 9 })]);
    (h.sch as any).gate = { isOn: jest.fn().mockResolvedValue(false) };
    await h.sch.escalateOverdue();
    expect(h.prisma.customerLead.findMany).not.toHaveBeenCalled();
    expect(h.sent).toEqual([]);
  });
});

describe('the rules on their own', () => {
  it('the thresholds are the four the notification registry promises the owner', () => {
    expect([...ESCALATION_DAYS]).toEqual([1, 3, 5, 7]);
  });

  it('thresholdReached is monotonic and never skips a step', () => {
    const steps: number[] = [];
    for (let d = 0; d <= 40; d++) steps.push(thresholdReached(d));
    expect(steps.slice(0, 8)).toEqual([0, 1, 1, 3, 3, 5, 5, 7]);
    for (let i = 1; i < steps.length; i++) expect(steps[i]).toBeGreaterThanOrEqual(steps[i - 1]);
  });

  it('every day from 1 to 500 reaches some threshold — no day falls through', () => {
    for (let d = 1; d <= 500; d++) expect(thresholdReached(d)).toBeGreaterThan(0);
  });

  it('nextEscalation returns each threshold exactly once as the days climb', () => {
    let already: number | null = null;
    const fired: number[] = [];
    for (let d = 0; d <= 60; d++) {
      const next = nextEscalation(d, already);
      if (next !== null) { fired.push(next); already = next; }
    }
    expect(fired).toEqual([1, 3, 5, 7]);
  });

  it('alreadyEscalatedLevel ignores a level recorded against another date', () => {
    const due = overdueBy(3);
    expect(alreadyEscalatedLevel({ nextFollowUpAt: due, followupEscalatedDays: 3, followupEscalatedFor: due })).toBe(3);
    expect(alreadyEscalatedLevel({ nextFollowUpAt: due, followupEscalatedDays: 7, followupEscalatedFor: overdueBy(99) })).toBeNull();
    expect(alreadyEscalatedLevel({ nextFollowUpAt: due, followupEscalatedDays: 7, followupEscalatedFor: null })).toBeNull();
    expect(alreadyEscalatedLevel({ nextFollowUpAt: due, followupEscalatedDays: null, followupEscalatedFor: due })).toBeNull();
    // an ISO string from a raw query reads the same as a Date
    expect(alreadyEscalatedLevel({
      nextFollowUpAt: due.toISOString(), followupEscalatedDays: 5, followupEscalatedFor: due.toISOString(),
    })).toBe(5);
    // and an unreadable date is not silently treated as a match
    expect(alreadyEscalatedLevel({
      nextFollowUpAt: 'not a date', followupEscalatedDays: 5, followupEscalatedFor: 'not a date',
    })).toBeNull();
  });

  it('daysOverdue floors, so part of a day is not a day', () => {
    expect(daysOverdue(new Date(TODAY.getTime() - 23 * 3600_000), TODAY)).toBe(0);
    expect(daysOverdue(new Date(TODAY.getTime() - 25 * 3600_000), TODAY)).toBe(1);
  });

  it('an unreadable date is 0, not NaN — NaN compares false and would hide the lead silently', () => {
    expect(daysOverdue(new Date('not a date'), TODAY)).toBe(0);
    expect(nextEscalation(daysOverdue(new Date('not a date'), TODAY), null)).toBeNull();
  });

  it('the distribution adds up to the number of leads', () => {
    const days = [0, 1, 2, 3, 4, 5, 6, 7, 8, 100];
    const total = Object.values(overdueByThreshold(days)).reduce((a, b) => a + b, 0);
    expect(total).toBe(days.length);
    expect(describeOverdue(days)).toContain('7d+:2'); // 8 and 100
  });
});

describe('the equality cannot come back', () => {
  const raw = readFileSync(join(__dirname, '..', '..', 'src', 'automation', 'automation.scheduler.ts'), 'utf8');
  // Comments stripped, because the first version of this guard failed on the comment that EXPLAINS
  // the bug. A guard that forbids naming the thing it forbids is a guard nobody can document around.
  const code = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  const EQUALITY = /days\s*===\s*[0-9]/;

  it('the scheduler does not compare days to a threshold with ===', () => {
    // `days === 5` is the whole bug, and it reads like a deliberate choice rather than a mistake,
    // so it is the kind of line somebody restores while "simplifying".
    expect(code).not.toMatch(EQUALITY);
  });

  it('and that pattern does match the line that was there — a guard matching nothing proves nothing', () => {
    expect(EQUALITY.test('      if ((days === 1 || days === 3) && uid) {')).toBe(true);
    // and it still sees it in code even when a comment nearby mentions it
    expect(EQUALITY.test(code + '\nif (days === 5) {}')).toBe(true);
  });

  it('the job reads what was already escalated, rather than deciding from the date alone', () => {
    expect(code).toMatch(/followupEscalatedDays/);
    expect(code).toMatch(/nextEscalation\(/);
  });
});
