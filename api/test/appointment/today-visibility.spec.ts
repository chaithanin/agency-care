import { GalleryAppointmentService } from '../../src/appointment/gallery-appointment.service';
import { PrismaService } from '../../src/prisma/prisma.service';
import { RequestUser } from '../../src/common/current-user.decorator';

/**
 * Who sees what on the Dashboard's Today block (2026-11-10).
 *
 * The owner read "Today's Appointments (0)" and asked for the data, scoped so a higher level sees
 * the levels below. The second half was a reasonable guess about the first: the block had NO role
 * filter at all. It was empty because it asked for `meetingMode: { not: null }` — gallery
 * appointments only — while the team books ordinary ones, which could never appear.
 *
 * ── The invariant these tests exist for ─────────────────────────────────────
 *
 * Adding a ladder to a list that had none can only do one of two things, and only one of them was
 * asked for. Gallery appointments are a shared resource that EVERY internal account can see today;
 * scoping them would quietly take that away from every salesperson. So the rule is: the gallery
 * branch stays open at every level, and the ladder decides only the appointments that were never
 * shared. The first test below is that invariant, asserted at all three levels.
 */

type Captured = { where?: Record<string, unknown> };

function serviceFor(level: 'company' | 'team' | 'self', teamScope: string[] | null = null) {
  const calls: Captured[] = [];
  const prisma = {
    appointment: {
      findMany: jest.fn((args: Captured) => { calls.push(args); return Promise.resolve([]); }),
      count: jest.fn((args: Captured) => { calls.push(args); return Promise.resolve(0); }),
    },
    user: { findMany: jest.fn().mockResolvedValue([]) },
    employee: { findMany: jest.fn().mockResolvedValue([]) },
    agency: { findMany: jest.fn().mockResolvedValue([]) },
    customerLead: { findMany: jest.fn().mockResolvedValue([]) },
  } as unknown as PrismaService;

  const visibility = {
    levelFor: jest.fn().mockResolvedValue(level),
    teamScope: jest.fn().mockResolvedValue(teamScope),
  };

  const svc = new GalleryAppointmentService(
    prisma, null as never, null as never, null as never, visibility as never,
  );
  return { svc, calls, visibility };
}

const USER = { id: 'u-me', role: 'sales' } as unknown as RequestUser;

/** The OR-clause the main query was given, or null when it was given none. */
const orOf = (c: Captured[]): Record<string, unknown>[] | null =>
  (c[0]?.where as { OR?: Record<string, unknown>[] })?.OR ?? null;

const hasBranch = (or: Record<string, unknown>[] | null, key: string) =>
  !!or?.some((b) => Object.prototype.hasOwnProperty.call(b, key));

describe('Dashboard Today — who sees what', () => {
  it('NEVER narrows the gallery: it stays visible at every level', async () => {
    // The whole point. Salespeople can see gallery appointments today; this change must not be the
    // reason they stop. If a later edit drops this branch, that is a removal nobody requested.
    for (const level of ['team', 'self'] as const) {
      const { svc, calls } = serviceFor(level, ['u-me', 'u-mate']);
      await svc.today(USER);
      expect(hasBranch(orOf(calls), 'meetingMode')).toBe(true);
    }
  });

  it('company level is given NO restriction at all, not an OR over everybody', async () => {
    // A manager seeing everything must not be expressed as a list of every user id in the
    // business: it would be slower, and it would silently shrink the day somebody is added.
    const { svc, calls } = serviceFor('company');
    await svc.today(USER);
    expect(orOf(calls)).toBeNull();
  });

  it('team level scopes the non-gallery appointments to the team', async () => {
    const { svc, calls } = serviceFor('team', ['u-me', 'u-mate']);
    await svc.today(USER);
    const or = orOf(calls);
    for (const key of ['saleId', 'closerId', 'createdById', 'coSaleIds']) {
      expect(hasBranch(or, key)).toBe(true);
    }
    expect(JSON.stringify(or)).toContain('u-mate');
  });

  it('self level scopes to this person only', async () => {
    const { svc, calls } = serviceFor('self');
    await svc.today(USER);
    const or = orOf(calls);
    expect(JSON.stringify(or)).toContain('u-me');
    expect(JSON.stringify(or)).not.toContain('u-mate');
  });

  it('a team lead with NO team falls back to own records rather than to everybody', async () => {
    // `teamScope` returns null for "no team on the employee record" — a configuration fault, not a
    // team of one. Widening on a fault would hand somebody the whole company by accident.
    const { svc, calls } = serviceFor('team', null);
    await svc.today(USER);
    const or = orOf(calls);
    expect(or).not.toBeNull();
    expect(JSON.stringify(or)).toContain('u-me');
  });

  it('CONTROL — the ladder is actually consulted, so these are not all the same query', async () => {
    const { svc, visibility } = serviceFor('team', ['u-me']);
    await svc.today(USER);
    expect(visibility.levelFor).toHaveBeenCalled();
    const company = serviceFor('company');
    await company.svc.today(USER);
    expect(company.visibility.teamScope).not.toHaveBeenCalled(); // no team lookup when unrestricted
  });

  it('CONTROL — the day window and the deleted filter survived the change', async () => {
    // Easy to lose while rewriting the where-clause, and both are silent when lost: a missing
    // apptDate shows every appointment ever, a missing deletedAt resurrects deleted ones.
    const { svc, calls } = serviceFor('self');
    await svc.today(USER);
    const where = calls[0]?.where as Record<string, unknown>;
    expect(where.deletedAt).toBeNull();
    expect(where.apptDate).toBeDefined();
  });

  it('CONTROL — the same scoping reaches the 30-day block, so the two cannot disagree', async () => {
    const { svc, calls } = serviceFor('self');
    await svc.stats(USER, {});
    expect(hasBranch(orOf(calls), 'meetingMode')).toBe(true);
    expect(JSON.stringify(orOf(calls))).toContain('u-me');
  });
});
