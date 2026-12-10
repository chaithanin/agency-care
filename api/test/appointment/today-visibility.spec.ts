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

/*
 * ── 2026-12-10: the ladder became the customer sight ──────────────────────────
 *
 * Owner: "every seller can only see this customer and agency list, only if we add him to deals he
 * can see and join activities". The levels now come from common/customer-sight.ts through
 * appointment/appointment-access.ts: management sees every appointment; the leader SET ON a team
 * (Team.leaderId) sees that team's — the closer role alone no longer does; everybody else their
 * own, plus the appointments of their customers and agencies. The gallery branch still stays open
 * at every level, as a slot whose customer is blanked when it is not theirs.
 */

type Captured = { where?: Record<string, unknown> };
type Who = 'manager' | 'lead' | 'seller' | 'closer';

function serviceFor(who: Who) {
  const calls: Captured[] = [];
  const leads = who === 'lead';
  const prisma = {
    appointment: {
      findMany: jest.fn((args: Captured) => { calls.push(args); return Promise.resolve([]); }),
      count: jest.fn((args: Captured) => { calls.push(args); return Promise.resolve(0); }),
    },
    appointmentEvent: { findMany: jest.fn().mockResolvedValue([]) },
    user: { findMany: jest.fn().mockResolvedValue([]) },
    employee: {
      findUnique: jest.fn().mockResolvedValue(null),
      findFirst: jest.fn().mockResolvedValue({ id: 'e-me', teamId: 't1', position: who === 'closer' ? 'closer' : 'sales' }),
      findMany: jest.fn().mockResolvedValue([{ id: 'e-me', userId: 'u-me' }, { id: 'e-mate', userId: 'u-mate' }]),
    },
    team: { findMany: jest.fn().mockResolvedValue(leads ? [{ id: 't1' }] : []) },
    booking: { findMany: jest.fn().mockResolvedValue([]) },
    agency: { findMany: jest.fn().mockResolvedValue([]) },
    customerLead: { findMany: jest.fn().mockResolvedValue([]) },
  };

  const svc = new GalleryAppointmentService(
    prisma as unknown as PrismaService, null as never, null as never, null as never, null as never,
  );
  const role = who === 'manager' ? 'manager' : who === 'closer' ? 'closer' : 'sales';
  const user = { id: 'u-me', role, activeRole: role } as unknown as RequestUser;
  return { svc, calls, prisma, user };
}

/** The OR-clause the main query was given, or null when it was given none. */
const orOf = (c: Captured[]): Record<string, unknown>[] | null =>
  (c[0]?.where as { OR?: Record<string, unknown>[] })?.OR ?? null;

const hasBranch = (or: Record<string, unknown>[] | null, key: string) =>
  !!or?.some((b) => Object.prototype.hasOwnProperty.call(b, key));

describe('Dashboard Today — who sees what', () => {
  it('NEVER drops a gallery slot: it stays listed at every level', async () => {
    // Salespeople could see gallery appointments; the slot must stay on their Dashboard (blanked
    // when the customer is not theirs). If a later edit drops this branch, that is a removal
    // nobody requested.
    for (const who of ['lead', 'seller', 'closer'] as const) {
      const { svc, calls, user } = serviceFor(who);
      await svc.today(user);
      expect(hasBranch(orOf(calls), 'meetingMode')).toBe(true);
    }
  });

  it('management is given NO restriction at all, not an OR over everybody', async () => {
    // A manager seeing everything must not be expressed as a list of every user id in the
    // business: it would be slower, and it would silently shrink the day somebody is added.
    const { svc, calls, user, prisma } = serviceFor('manager');
    await svc.today(user);
    expect(orOf(calls)).toBeNull();
    expect(prisma.booking.findMany).not.toHaveBeenCalled(); // nothing read to decide it
  });

  it('the leader set on a team sees that team\'s appointments', async () => {
    const { svc, calls, user } = serviceFor('lead');
    await svc.today(user);
    const or = orOf(calls);
    for (const key of ['saleId', 'closerId', 'createdById', 'coSaleIds', 'participantIds']) {
      expect(hasBranch(or, key)).toBe(true);
    }
    expect(JSON.stringify(or)).toContain('u-mate');
  });

  it('a seller sees their own only', async () => {
    const { svc, calls, user } = serviceFor('seller');
    await svc.today(user);
    const or = orOf(calls);
    expect(JSON.stringify(or)).toContain('u-me');
    expect(JSON.stringify(or)).not.toContain('u-mate');
  });

  it('the closer ROLE alone no longer opens the team it belongs to', async () => {
    // Before 2026-12-10 a closer by role or position saw their team here. Now only the leader set
    // on the team does — a team exists in this fixture, and the closer is not its leader.
    const { svc, calls, user } = serviceFor('closer');
    await svc.today(user);
    const or = orOf(calls);
    expect(or).not.toBeNull();
    expect(JSON.stringify(or)).toContain('u-me');
    expect(JSON.stringify(or)).not.toContain('u-mate');
  });

  it('CONTROL — the sight is actually consulted, so these are not all the same query', async () => {
    const lead = serviceFor('lead');
    await lead.svc.today(lead.user);
    expect(lead.prisma.team.findMany).toHaveBeenCalled();
    const manager = serviceFor('manager');
    await manager.svc.today(manager.user);
    expect(manager.prisma.team.findMany).not.toHaveBeenCalled(); // no team lookup when unrestricted
  });

  it('CONTROL — the day window and the deleted filter survived the change', async () => {
    // Easy to lose while rewriting the where-clause, and both are silent when lost: a missing
    // apptDate shows every appointment ever, a missing deletedAt resurrects deleted ones.
    const { svc, calls, user } = serviceFor('seller');
    await svc.today(user);
    const where = calls[0]?.where as Record<string, unknown>;
    expect(where.deletedAt).toBeNull();
    expect(where.apptDate).toBeDefined();
  });

  it('CONTROL — the same scoping reaches the 30-day block, so the two cannot disagree', async () => {
    const { svc, calls, user } = serviceFor('seller');
    await svc.stats(user, {});
    expect(hasBranch(orOf(calls), 'meetingMode')).toBe(true);
    expect(JSON.stringify(orOf(calls))).toContain('u-me');
  });
});
