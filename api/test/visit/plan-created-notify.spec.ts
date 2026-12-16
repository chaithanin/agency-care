import 'reflect-metadata';
import { ForbiddenException, BadRequestException, ConflictException } from '@nestjs/common';
import {
  MAX_RECIPIENTS, cleanRecipients, dayRangeLabel, notifyWhom, planCreatedMessage, planKindLabel, readRecipients,
} from '../../src/plan-created/plan-created.rules';
import { PlanCreatedService } from '../../src/plan-created/plan-created.service';
import { VisitService } from '../../src/visit/visit.service';
import { AgencyMatrixService } from '../../src/agency-matrix/agency-matrix.service';
import { NOTIFICATIONS } from '../../src/notification-gate/registry';

/**
 * "A seller enters a plan" (manager, 2026-12-12): the people chosen in the Notification Center are
 * told — one message per save, never the person who entered it, nobody while the switch is off or
 * the list is empty, and nothing for the plans the system makes.
 */

const D = (s: string) => new Date(`${s}T00:00:00.000Z`);

// ── the rules ───────────────────────────────────────────────────────────────────────────────────

describe('the recipients list', () => {
  it('reads only a list of ids; anything else is nobody', () => {
    expect(readRecipients({ userIds: ['u2', 'u3', 'u2', '', 7] })).toEqual(['u2', 'u3']);
    for (const v of [null, undefined, 'u2', ['u2'], { userIds: 'u2' }, {}]) expect(readRecipients(v)).toEqual([]);
  });

  it('a save keeps only people who can sign in, and says when somebody cannot', () => {
    expect(cleanRecipients({ userIds: ['u2', 'u3', 'u2'] }, new Set(['u2', 'u3']))).toEqual({ userIds: ['u2', 'u3'] });
    expect(cleanRecipients({ userIds: ['u2', 'gone'] }, new Set(['u2']))).toEqual({ error: expect.stringMatching(/cannot sign in/) });
    expect(cleanRecipients({ userIds: [] }, new Set())).toEqual({ userIds: [] });
    expect(cleanRecipients({}, new Set())).toEqual({ error: expect.any(String) });
    const many = Array.from({ length: MAX_RECIPIENTS + 1 }, (_, i) => `u${i}`);
    expect(cleanRecipients({ userIds: many }, new Set(many))).toEqual({ error: expect.stringMatching(/at most/) });
  });

  it('never includes the person who entered the plan', () => {
    expect(notifyWhom(['u1', 'u2', 'u3', 'u2'], 'u1')).toEqual(['u2', 'u3']);
    expect(notifyWhom([], 'u1')).toEqual([]);
  });
});

describe('the words', () => {
  it('one plan: the seller, the agency, the day and the kind', () => {
    const m = planCreatedMessage({
      creatorName: 'Aleksei', via: 'matrix',
      plans: [{ id: 'p1', sellerName: 'Aleksei', agencyName: 'Trivedi Real Estate', planDate: D('2026-12-24'), actionType: 'call', workflowTemplate: 'call_appointment', plannedCommunicationType: 'call' }],
    })!;
    expect(m.title).toBe('New plan: Aleksei → Trivedi Real Estate, 24 Dec (Call Agency)');
    expect(m.body).toBe('Entered by Aleksei in the Agency Matrix.');
    expect(m.link).toBe('/visits/p1');
  });

  it('a plan entered for somebody else names both', () => {
    const m = planCreatedMessage({ creatorName: 'Nina', via: 'activity_plan', plans: [{ id: 'p1', sellerName: 'Aleksei', agencyName: 'ABC', planDate: '2026-12-24' }] })!;
    expect(m.title).toBe('New plan: Aleksei → ABC, 24 Dec (Visit)');
    expect(m.body).toBe('Entered by Nina.');
  });

  it('several plans in one save are ONE summary', () => {
    const plans = Array.from({ length: 12 }, (_, i) => ({ sellerName: 'Aleksei', agencyName: `Agency ${i % 5}`, planDate: D(`2026-12-${15 + (i % 5)}`), actionType: 'visit' }));
    const m = planCreatedMessage({ creatorName: 'Aleksei', via: 'bulk', plans })!;
    expect(m.title).toBe('Aleksei planned 12 visits for 15–19 Dec');
    expect(m.body).toBe('Agency 0, Agency 1, Agency 2 and 2 more. Entered by Aleksei as a bulk plan.');
    expect(m.link).toBe('/plans');
    const forOther = planCreatedMessage({ creatorName: 'Nina', via: 'bulk', plans })!;
    expect(forOther.title).toBe('Nina planned 12 visits for Aleksei, 15–19 Dec');
  });

  it('counts what was really written when the path says so', () => {
    const plans = [{ agencyName: 'A', planDate: '2026-12-15' }, { agencyName: 'B', planDate: '2026-12-15' }];
    expect(planCreatedMessage({ creatorName: 'Nina', via: 'bulk', plans, total: 0 })).toBeNull();
    expect(planCreatedMessage({ creatorName: 'Nina', via: 'bulk', plans, total: 1 })!.title).toMatch(/^New plan: Nina → A, 15 Dec/);
  });

  it('calls and texts among visits are "activities"', () => {
    const m = planCreatedMessage({ creatorName: 'Nina', via: 'bulk', plans: [
      { agencyName: 'A', planDate: '2026-12-15', actionType: 'visit' },
      { agencyName: 'B', planDate: '2026-12-16', actionType: 'call', workflowTemplate: 'call_appointment', plannedCommunicationType: 'text' },
    ] })!;
    expect(m.title).toBe('Nina planned 2 activities for 15–16 Dec');
  });

  it('day ranges', () => {
    expect(dayRangeLabel([D('2026-12-24')])).toBe('24 Dec');
    expect(dayRangeLabel([D('2026-12-19'), D('2026-12-15')])).toBe('15–19 Dec');
    expect(dayRangeLabel([D('2026-11-28'), D('2026-12-03')])).toBe('28 Nov – 3 Dec');
    expect(dayRangeLabel([D('2026-12-28'), D('2027-01-03')])).toBe('28 Dec 2026 – 3 Jan 2027');
  });

  it('kinds', () => {
    expect(planKindLabel({ workflowTemplate: 'routine_visit' })).toBe('We Visit the Agency Office');
    expect(planKindLabel({ actionType: 'call' })).toBe('Call');
    expect(planKindLabel({ actionType: 'visit' })).toBe('Visit');
    expect(planKindLabel({})).toBe('Visit');
  });

  it('is a switch on the Notification Center page, on by default, under Planning & Visits', () => {
    const def = NOTIFICATIONS.find((n) => n.key === 'plan_created');
    expect(def).toMatchObject({ section: 'Planning & Visits', kind: 'auto', defaultOn: true, channels: ['In-app'] });
  });
});

// ── the notifier ────────────────────────────────────────────────────────────────────────────────

function notifier(o: { recipients?: unknown; switchOn?: boolean; inactive?: string[]; failFor?: string[] } = {}) {
  const prisma = {
    $queryRawUnsafe: jest.fn().mockImplementation(async (sql: string) => (sql.includes('FROM "app_settings"')
      ? (o.recipients === undefined ? [] : [{ value: o.recipients, updated_at: new Date('2026-12-12T00:00:00Z'), updated_by_id: 'admin' }])
      : [{ updated_at: new Date('2026-12-12T01:00:00Z') }])),
    user: {
      findMany: jest.fn().mockImplementation(async ({ where }: any) => (where.id.in as string[]).filter((id) => !(o.inactive ?? []).includes(id)).map((id) => ({ id, name: `Name ${id}` }))),
      findUnique: jest.fn().mockResolvedValue({ name: 'From the database' }),
    },
    agency: { findMany: jest.fn().mockResolvedValue([{ id: 'ag1', name: 'Trivedi Real Estate' }]) },
    employee: { findMany: jest.fn().mockResolvedValue([{ id: 'e1', name: 'Aleksei' }]) },
  };
  const notify = {
    createInAppFor: jest.fn().mockImplementation(async (_k: string, uid: string) => {
      if ((o.failFor ?? []).includes(uid)) throw new Error('push down');
      return { id: `n-${uid}` };
    }),
  };
  const gate = { isOn: jest.fn().mockResolvedValue(o.switchOn ?? true) };
  const audit = { log: jest.fn().mockResolvedValue(undefined) };
  const svc = new PlanCreatedService(prisma as never, notify as never, gate as never, audit as never);
  return { svc, prisma, notify, gate, audit };
}

const ALEKSEI = { id: 'u1', name: 'Aleksei' };
const ONE = [{ id: 'p1', agencyId: 'ag1', employeeId: 'e1', planDate: D('2026-12-24'), actionType: 'visit' }];

describe('who is told', () => {
  it('each chosen person, once, through the plan_created switch', async () => {
    const { svc, notify } = notifier({ recipients: { userIds: ['u2', 'u3'] } });
    expect(await svc.planned(ALEKSEI, ONE, { via: 'activity_plan' })).toBe(2);
    expect(notify.createInAppFor).toHaveBeenCalledTimes(2);
    expect(notify.createInAppFor.mock.calls.map((c) => c[1])).toEqual(['u2', 'u3']);
    const [key, , title, body, type, link, push] = notify.createInAppFor.mock.calls[0];
    expect(key).toBe('plan_created');
    expect(title).toBe('🗓️ New plan: Aleksei → Trivedi Real Estate, 24 Dec (Visit)');
    expect(body).toBe('Entered by Aleksei.');
    expect([type, link]).toEqual(['plan_created', '/visits/p1']);
    expect(push).toEqual({ tag: 'plan_created-p1' });
  });

  it('switch off: nobody, and the list is not even read', async () => {
    const { svc, notify, prisma, gate } = notifier({ recipients: { userIds: ['u2'] }, switchOn: false });
    expect(await svc.planned(ALEKSEI, ONE, { via: 'matrix' })).toBe(0);
    expect(gate.isOn).toHaveBeenCalledWith('plan_created');
    expect(prisma.$queryRawUnsafe).not.toHaveBeenCalled();
    expect(notify.createInAppFor).not.toHaveBeenCalled();
  });

  it('empty list, or nothing saved yet: nobody', async () => {
    for (const recipients of [{ userIds: [] }, undefined]) {
      const { svc, notify } = notifier({ recipients });
      expect(await svc.planned(ALEKSEI, ONE, { via: 'activity_plan' })).toBe(0);
      expect(notify.createInAppFor).not.toHaveBeenCalled();
    }
  });

  it('the person who entered it is never told, even when chosen', async () => {
    const { svc, notify } = notifier({ recipients: { userIds: ['u1', 'u2'] } });
    expect(await svc.planned(ALEKSEI, ONE, { via: 'activity_plan' })).toBe(1);
    expect(notify.createInAppFor.mock.calls.map((c) => c[1])).toEqual(['u2']);
    const alone = notifier({ recipients: { userIds: ['u1'] } });
    expect(await alone.svc.planned(ALEKSEI, ONE, { via: 'activity_plan' })).toBe(0);
    expect(alone.notify.createInAppFor).not.toHaveBeenCalled();
  });

  it('somebody chosen who has left since is skipped', async () => {
    const { svc, notify } = notifier({ recipients: { userIds: ['u2', 'u3'] }, inactive: ['u3'] });
    expect(await svc.planned(ALEKSEI, ONE, { via: 'activity_plan' })).toBe(1);
    expect(notify.createInAppFor.mock.calls.map((c) => c[1])).toEqual(['u2']);
  });

  it('a bulk plan is ONE notification to each person, not one per plan', async () => {
    const { svc, notify } = notifier({ recipients: { userIds: ['u2', 'u3'] } });
    const twelve = Array.from({ length: 12 }, (_, i) => ({ agencyId: 'ag1', employeeId: 'e1', planDate: D(`2026-12-${15 + (i % 5)}`), actionType: 'visit' }));
    expect(await svc.planned(ALEKSEI, twelve, { via: 'bulk', total: 12 })).toBe(2);
    expect(notify.createInAppFor).toHaveBeenCalledTimes(2);
    expect(notify.createInAppFor.mock.calls[0][2]).toBe('🗓️ Aleksei planned 12 visits for 15–19 Dec');
    expect(notify.createInAppFor.mock.calls[0][5]).toBe('/plans');
  });

  it('no person (a scheduled job) or nothing written: nothing is sent', async () => {
    const { svc, notify } = notifier({ recipients: { userIds: ['u2'] } });
    expect(await svc.planned(null, ONE, { via: 'bulk' })).toBe(0);
    expect(await svc.planned(ALEKSEI, [], { via: 'bulk' })).toBe(0);
    expect(await svc.planned(ALEKSEI, ONE, { via: 'bulk', total: 0 })).toBe(0);
    expect(notify.createInAppFor).not.toHaveBeenCalled();
  });

  it('a failure never reaches the plan: one recipient failing still tells the others, and nothing throws', async () => {
    const { svc, notify } = notifier({ recipients: { userIds: ['u2', 'u3'] }, failFor: ['u2'] });
    expect(await svc.planned(ALEKSEI, ONE, { via: 'activity_plan' })).toBe(1);
    expect(notify.createInAppFor).toHaveBeenCalledTimes(2);
    const broken = notifier({ recipients: { userIds: ['u2'] } });
    broken.prisma.$queryRawUnsafe.mockRejectedValue(new Error('no app_settings table'));
    await expect(broken.svc.planned(ALEKSEI, ONE, { via: 'activity_plan' })).resolves.toBe(0);
  });
});

describe('the list on the Notification Center page', () => {
  const ADMIN = { id: 'admin', name: 'Admin', role: 'admin', activeRole: 'admin' } as any;
  const SALES = { id: 'u1', name: 'Aleksei', role: 'sales', activeRole: 'sales' } as any;

  it('only those who may switch notifications may change it', async () => {
    const { svc, prisma } = notifier({ recipients: { userIds: [] } });
    await expect(svc.save(SALES, { userIds: ['u2'] })).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.$queryRawUnsafe).not.toHaveBeenCalled();
  });

  it('saves people who can sign in, refuses anybody else, and records it in History', async () => {
    const { svc, prisma, audit } = notifier({ recipients: { userIds: [] }, inactive: ['gone'] });
    await expect(svc.save(ADMIN, { userIds: ['u2', 'gone'] })).rejects.toBeInstanceOf(BadRequestException);
    const out = await svc.save(ADMIN, { userIds: ['u2', 'u3'], version: '2026-12-12T00:00:00.000Z' });
    expect(out.userIds).toEqual(['u2', 'u3']);
    const write = prisma.$queryRawUnsafe.mock.calls.find((c) => String(c[0]).includes('INSERT INTO "app_settings"'))!;
    expect(write.slice(1)).toEqual(['plan_created_recipients', JSON.stringify({ userIds: ['u2', 'u3'] }), 'admin']);
    expect(audit.log).toHaveBeenCalledWith('admin', 'update', 'notification_setting', 'plan_created_recipients', expect.objectContaining({ changes: ['recipients'] }));
  });

  it('refuses a save over somebody else\'s newer one', async () => {
    const { svc } = notifier({ recipients: { userIds: [] } });
    await expect(svc.save(ADMIN, { userIds: [], version: 'default' })).rejects.toBeInstanceOf(ConflictException);
  });

  it('anyone inside may look; it says whether they may edit', async () => {
    const { svc } = notifier({ recipients: { userIds: ['u2'] } });
    expect(await svc.settings(SALES)).toMatchObject({ userIds: ['u2'], canEdit: false });
    expect(await svc.settings(ADMIN)).toMatchObject({ canEdit: true });
  });
});

// ── the paths that call it ──────────────────────────────────────────────────────────────────────

const MANAGER = { id: 'u-mgr', name: 'Nina', role: 'manager', activeRole: 'manager' } as any;

function visitPrisma() {
  return {
    agency: { findUnique: jest.fn().mockResolvedValue({ id: 'ag-1', name: 'Agency One' }) },
    employee: { findUnique: jest.fn().mockResolvedValue({ id: 'emp-1', name: 'Sales One', position: 'sales' }) },
    staffSchedule: { findMany: jest.fn().mockResolvedValue([]) },
    visitPlan: {
      create: jest.fn().mockImplementation(({ data }: any) => Promise.resolve({ id: 'vp-1', ...data })),
      createMany: jest.fn().mockImplementation(({ data }: any) => Promise.resolve({ count: data.length })),
      findMany: jest.fn().mockResolvedValue([]),
    },
    auditLog: { create: jest.fn().mockResolvedValue(undefined) },
  } as any;
}
function visitService(prisma: any, planned = jest.fn().mockResolvedValue(1)) {
  const svc = new VisitService(prisma, { get: (_k: string, d: any) => d } as any, {} as any, { emitChange: jest.fn() } as any, undefined, { planned } as any);
  return { svc, planned };
}
// a plan says its category since 2026-12-15 (visit/plan-category.rules.ts)
const BASE = { agencyId: 'ag-1', employeeId: 'emp-1', planDate: '2026-12-24', workflowTemplate: 'routine_visit' };

describe('VisitService: Activity Plan, My Day and Add Visit (createPlan) and bulk', () => {
  it('one plan: who entered it is stored, and one notice is asked for, after the write', async () => {
    const prisma = visitPrisma();
    const { svc, planned } = visitService(prisma);
    await svc.createPlan({ ...BASE } as any, MANAGER);
    expect(prisma.visitPlan.create.mock.calls[0][0].data.createdById).toBe('u-mgr');
    expect(planned).toHaveBeenCalledTimes(1);
    const [actor, plans, opts] = planned.mock.calls[0];
    expect(actor).toBe(MANAGER);
    expect(plans).toEqual([expect.objectContaining({ id: 'vp-1', agencyName: 'Agency One', employeeName: 'Sales One' })]);
    expect(opts).toEqual({ via: 'activity_plan' });
    expect(prisma.visitPlan.create.mock.invocationCallOrder[0]).toBeLessThan(planned.mock.invocationCallOrder[0]);
  });

  it('a repeating plan: every date carries the creator, and it is ONE notice', async () => {
    const prisma = visitPrisma();
    const { svc, planned } = visitService(prisma);
    await svc.createPlan({ ...BASE, isRecurring: true, recurringFreq: 'weekly', recurringUntil: '2027-01-07' } as any, MANAGER);
    expect(prisma.visitPlan.createMany.mock.calls[0][0].data.every((r: any) => r.createdById === 'u-mgr')).toBe(true);
    expect(planned).toHaveBeenCalledTimes(1);
    expect(planned.mock.calls[0][1]).toHaveLength(3);
    expect(planned.mock.calls[0][2]).toEqual({ via: 'activity_plan', total: 3 });
  });

  it('bulk (several agencies over several days): the creator on every row, ONE notice with what was made', async () => {
    const prisma = visitPrisma();
    const { svc, planned } = visitService(prisma);
    await svc.bulkCreate({
      agencyIds: [], employeeId: 'emp-1', planDate: '',
      items: [
        { agencyId: 'a1', planDate: '2026-12-15', workflowTemplate: 'routine_visit' },
        { agencyId: 'a2', planDate: '2026-12-16', workflowTemplate: 'routine_visit' },
        { agencyId: 'a3', planDate: '2026-12-16', workflowTemplate: 'call_appointment', plannedCommunicationType: 'text' },
      ],
    }, 'u-mgr', 'Nina');
    expect(prisma.visitPlan.createMany.mock.calls[0][0].data.every((r: any) => r.createdById === 'u-mgr')).toBe(true);
    expect(planned).toHaveBeenCalledTimes(1);
    expect(planned.mock.calls[0][0]).toEqual({ id: 'u-mgr', name: 'Nina' });
    expect(planned.mock.calls[0][1]).toHaveLength(3);
    expect(planned.mock.calls[0][2]).toEqual({ via: 'bulk', total: 3 });
  });

  // Changed 2026-12-15: the older one-day form has no category, so it is refused and nothing is
  // written or announced (it used to make the plans and send ONE notice). No screen sends it.
  it('bulk on one day (the older form, no category): refused, nothing written, no notice', async () => {
    const prisma = visitPrisma();
    const { svc, planned } = visitService(prisma);
    await expect(svc.bulkCreate({ agencyIds: ['a1', 'a2'], employeeId: 'emp-1', planDate: '2026-12-15' }, 'u-mgr', 'Nina'))
      .rejects.toThrow('Choose the category of the plan');
    expect(prisma.visitPlan.createMany).not.toHaveBeenCalled();
    expect(planned).not.toHaveBeenCalled();
  });

  it('the plan does not wait for the notice (a slow push never slows the save)', async () => {
    const prisma = visitPrisma();
    // never settles: if createPlan awaited it, this test would time out
    const { svc, planned } = visitService(prisma, jest.fn().mockReturnValue(new Promise(() => undefined)));
    await expect(svc.createPlan({ ...BASE } as any, MANAGER)).resolves.toMatchObject({ id: 'vp-1' });
    expect(planned).toHaveBeenCalledTimes(1);
  });

  it('a path with no notifier (the specs that build the service by hand) still writes the plan', async () => {
    const prisma = visitPrisma();
    const svc = new VisitService(prisma, { get: (_k: string, d: any) => d } as any, {} as any, { emitChange: jest.fn() } as any);
    await expect(svc.createPlan({ ...BASE } as any, MANAGER)).resolves.toMatchObject({ id: 'vp-1', createdById: 'u-mgr' });
  });
});

describe('Agency Matrix: a mark that makes a plan', () => {
  function matrix(existing: any | null, planned = jest.fn().mockResolvedValue(1)) {
    const prisma = {
      visitPlan: {
        findFirst: jest.fn().mockResolvedValue(existing),
        update: jest.fn().mockResolvedValue({}),
        create: jest.fn().mockResolvedValue({ id: 'vp-new' }),
      },
      visitCheckin: { findFirst: jest.fn().mockResolvedValue(null) },
    } as any;
    const visibility = { levelFor: jest.fn().mockResolvedValue('self') } as any;
    const svc = new AgencyMatrixService(prisma, {} as any, { emitChange: jest.fn() } as any, visibility, undefined, undefined, { planned } as any);
    const sync = (...args: any[]) => (svc as any).syncVisitPlan(...args) as Promise<string | null>;
    return { prisma, planned, sync };
  }
  const DATE = D('2026-12-24');
  const WHO = { id: 'u1', name: 'Aleksei' };

  it('a new plan (P included) records who saved the mark and is announced once', async () => {
    const { prisma, planned, sync } = matrix(null);
    await sync('ag-1', 'emp-1', DATE, 'plan', 'planned', { workflowTemplate: 'call_appointment', plannedCommunicationType: 'call', createdBy: WHO });
    expect(prisma.visitPlan.create.mock.calls[0][0].data.createdById).toBe('u1');
    expect(planned).toHaveBeenCalledTimes(1);
    expect(planned.mock.calls[0]).toEqual([WHO, [expect.objectContaining({
      id: 'vp-new', agencyId: 'ag-1', employeeId: 'emp-1', actionType: 'call', workflowTemplate: 'call_appointment', plannedCommunicationType: 'call',
    })], { via: 'matrix' }]);
  });

  it('a mark that only updates the day\'s plan announces nothing', async () => {
    const { planned, sync } = matrix({ id: 'vp-1', actionType: 'visit' });
    await sync('ag-1', 'emp-1', DATE, 'visit', 'done', { createdBy: WHO });
    expect(planned).not.toHaveBeenCalled();
  });

  it('without a person, nothing is announced and no creator is invented', async () => {
    const { prisma, planned, sync } = matrix(null);
    await sync('ag-1', 'emp-1', DATE, 'plan', 'planned', {});
    expect(prisma.visitPlan.create.mock.calls[0][0].data.createdById).toBeNull();
    expect(planned).not.toHaveBeenCalled();
  });
});
