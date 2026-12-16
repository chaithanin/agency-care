import 'reflect-metadata';
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { ManagementService } from '../../src/management/management.service';
import { CustomerLeadService } from '../../src/customer-lead/customer-lead.service';
import { OfficeVisitService } from '../../src/office-visit/office-visit.service';

/**
 * P0 record-level permission tests.
 * Instantiate each service directly with a mocked PrismaService (no DB, no deploy).
 * Covers: manager bypass / owner allowed / cross-team denied, plus the
 * mandatory-report validation gate on Task.submit().
 */

const SALES = { id: 'u-sales', role: 'sales' } as any;      // non-manager
const MANAGER = { id: 'u-mgr', role: 'manager' } as any;     // full access

describe('ManagementService — Task record permissions', () => {
  function make(prisma: any) {
    return new ManagementService(prisma, { createInApp: jest.fn() } as any, { save: jest.fn() } as any);
  }
  // access to the private helper without widening the public surface
  const assertAccess = (svc: ManagementService, u: any, task: any, action: 'view' | 'act') =>
    (svc as any).assertTaskAccess(u, task, action);

  it('lets a Management user act on any task (bypass)', async () => {
    const svc = make({ employee: { findFirst: jest.fn() } });
    await expect(assertAccess(svc, MANAGER, { assigneeIds: ['e-other'] }, 'act')).resolves.toBeUndefined();
  });

  it('lets the assignee act on their own task', async () => {
    const prisma = { employee: { findFirst: jest.fn().mockResolvedValue({ id: 'e-sales' }) } };
    const svc = make(prisma);
    await expect(assertAccess(svc, SALES, { assigneeIds: ['e-sales'] }, 'act')).resolves.toBeUndefined();
  });

  it('denies a non-assignee acting on a task', async () => {
    const prisma = { employee: { findFirst: jest.fn().mockResolvedValue({ id: 'e-sales' }) } };
    const svc = make(prisma);
    await expect(assertAccess(svc, SALES, { assigneeIds: ['e-other'] }, 'act')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('lets the creator VIEW but not ACT on a task they do not own', async () => {
    const prisma = { employee: { findFirst: jest.fn().mockResolvedValue({ id: 'e-sales' }) } };
    const svc = make(prisma);
    const task = { assigneeIds: ['e-other'], createdById: SALES.id };
    await expect(assertAccess(svc, SALES, task, 'view')).resolves.toBeUndefined();
    await expect(assertAccess(svc, SALES, task, 'act')).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('ManagementService — submit() mandatory report gate', () => {
  const fullReport = {
    discussionSummary: 'discussed pricing',
    customerFeedback: 'positive',
    visitResult: 'follow-up scheduled',
    nextFollowUpDate: '2026-08-05',
    tags: ['interested'],
  };
  function make(task: any) {
    const prisma = {
      task: { findUnique: jest.fn().mockResolvedValue(task), update: jest.fn().mockResolvedValue({ ...task, status: 'submitted' }) },
      user: { findMany: jest.fn().mockResolvedValue([]) },
      employee: { findUnique: jest.fn().mockResolvedValue(null), findFirst: jest.fn() },
    };
    const svc = new ManagementService(prisma as any, { createInApp: jest.fn() } as any, { save: jest.fn() } as any);
    return { svc, prisma };
  }

  it('rejects submit when report fields are missing, listing them', async () => {
    const { svc, prisma } = make({ id: 't1', assignedToId: 'e-mgr', report: {} });
    await expect(svc.submit(MANAGER, 't1')).rejects.toBeInstanceOf(BadRequestException);
    await svc.submit(MANAGER, 't1').catch((e: any) => {
      expect(e.message).toContain('Discussion Summary');
      expect(e.message).toContain('at least 1 Tag');
    });
    expect(prisma.task.update).not.toHaveBeenCalled();
  });

  it('rejects submit when only one field is missing (no Tag)', async () => {
    const { svc } = make({ id: 't2', assignedToId: 'e-mgr', report: { ...fullReport, tags: [] } });
    await expect(svc.submit(MANAGER, 't2')).rejects.toThrow(/at least 1 Tag/);
  });

  it('allows submit when the report is complete', async () => {
    // complete includes its channel from 2026-12-15 (#29): test/management/task-channel-and-department.spec.ts
    const { svc, prisma } = make({ id: 't3', assignedToId: 'e-mgr', report: fullReport, channel: 'call' });
    await expect(svc.submit(MANAGER, 't3')).resolves.toMatchObject({ status: 'submitted' });
    expect(prisma.task.update).toHaveBeenCalledTimes(1);
  });
});

describe('ManagementService — auto next follow-up on approve', () => {
  const spawn = (svc: ManagementService, task: any) => (svc as any).spawnNextFollowUp(task, MANAGER);
  function make(existing: any = null) {
    const prisma = {
      task: { findFirst: jest.fn().mockResolvedValue(existing), create: jest.fn().mockResolvedValue({ id: 'new-task' }) },
      employee: { findUnique: jest.fn().mockResolvedValue(null) },
    };
    return { svc: new ManagementService(prisma as any, { createInApp: jest.fn() } as any, { save: jest.fn() } as any), prisma };
  }

  it('creates a follow-up task when the report has a next date', async () => {
    const { svc, prisma } = make();
    await spawn(svc, { id: 't', assignedToId: 'e1', title: 'Visit A', customerName: 'ACME', report: { nextFollowUpDate: '2026-08-10' } });
    expect(prisma.task.create).toHaveBeenCalledTimes(1);
    expect(prisma.task.create.mock.calls[0][0].data).toMatchObject({ tag: 'followup', assignedToId: 'e1' });
  });

  it('does nothing when no next follow-up date', async () => {
    const { svc, prisma } = make();
    await spawn(svc, { id: 't', assignedToId: 'e1', title: 'Visit A', report: {} });
    expect(prisma.task.create).not.toHaveBeenCalled();
  });

  it('is idempotent — skips when a matching open follow-up already exists', async () => {
    const { svc, prisma } = make({ id: 'dup' });
    await spawn(svc, { id: 't', assignedToId: 'e1', title: 'Visit A', report: { nextFollowUpDate: '2026-08-10' } });
    expect(prisma.task.create).not.toHaveBeenCalled();
  });
});

describe('CustomerLeadService — Lead record permissions', () => {
  const assertLead = (svc: CustomerLeadService, id: string, u: any) => (svc as any).assertLeadAccess(id, u);
  function make(prisma: any) {
    return new CustomerLeadService(prisma, {} as any, {} as any, {} as any, {} as any);
  }

  it('bypasses access checks for internal callers (no user)', async () => {
    const svc = make({ customerLead: { findUnique: jest.fn() }, employee: { findFirst: jest.fn() } });
    await expect(assertLead(svc, 'L1', undefined)).resolves.toBeUndefined();
  });

  it('lets a manager edit any lead', async () => {
    const svc = make({ customerLead: { findUnique: jest.fn() }, employee: { findFirst: jest.fn() } });
    await expect(assertLead(svc, 'L1', MANAGER)).resolves.toBeUndefined();
  });

  it('lets the direct owner edit their lead', async () => {
    const prisma = {
      customerLead: { findUnique: jest.fn().mockResolvedValue({ id: 'L1', ownerIds: ['e-sales'], teamId: null }) },
      employee: { findFirst: jest.fn().mockResolvedValue({ id: 'e-sales', teamId: 't1' }), findMany: jest.fn().mockResolvedValue([]) },
      team: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const svc = make(prisma);
    await expect(assertLead(svc, 'L1', SALES)).resolves.toBeUndefined();
  });

  // Owner, 2026-12-10: "only team leaders keep team access" (common/customer-sight.ts)
  it('refuses an ordinary teammate (same team as lead) since 2026-12-10', async () => {
    const prisma = {
      customerLead: { findUnique: jest.fn().mockResolvedValue({ id: 'L1', ownerIds: ['e-other'], teamId: 't1' }) },
      employee: { findFirst: jest.fn().mockResolvedValue({ id: 'e-sales', teamId: 't1' }), findMany: jest.fn().mockResolvedValue([]) },
      team: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const svc = make(prisma);
    await expect(assertLead(svc, 'L1', SALES)).rejects.toThrow();
  });

  it('lets the leader set on the team edit their team\'s lead', async () => {
    const prisma = {
      customerLead: { findUnique: jest.fn().mockResolvedValue({ id: 'L1', ownerIds: ['e-other'], teamId: 't1' }) },
      employee: {
        findFirst: jest.fn().mockResolvedValue({ id: 'e-lead', teamId: 't1' }),
        findUnique: jest.fn().mockResolvedValue({ teamId: 't1' }),
        findMany: jest.fn().mockResolvedValue([{ id: 'e-lead', userId: 'u-lead' }, { id: 'e-other', userId: 'u-other' }]),
      },
      team: { findMany: jest.fn().mockResolvedValue([{ id: 't1' }]) },
    };
    const svc = make(prisma);
    await expect(assertLead(svc, 'L1', SALES)).resolves.toBeUndefined();
  });

  it('denies a sales user from another team', async () => {
    const prisma = {
      customerLead: { findUnique: jest.fn().mockResolvedValue({ id: 'L1', ownerIds: ['e-other'], teamId: 't-owner' }) },
      employee: { findFirst: jest.fn().mockResolvedValue({ id: 'e-sales', teamId: 't-mine' }), findMany: jest.fn().mockResolvedValue([{ teamId: 't-owner' }]) },
      team: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const svc = make(prisma);
    await expect(assertLead(svc, 'L1', SALES)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('throws NotFound when the lead does not exist', async () => {
    const prisma = {
      customerLead: { findUnique: jest.fn().mockResolvedValue(null) },
      employee: { findFirst: jest.fn(), findMany: jest.fn() },
    };
    const svc = make(prisma);
    await expect(assertLead(svc, 'missing', SALES)).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('OfficeVisitService — Office visit record permissions', () => {
  const assertVisit = (svc: OfficeVisitService, row: any, userId: string, role: string) =>
    (svc as any).assertOfficeVisitAccess(row, userId, role);
  function make(prisma: any) {
    return new OfficeVisitService(prisma, {} as any, {} as any, {} as any);
  }

  it('lets an admin role access any visit', async () => {
    const svc = make({ employee: { findFirst: jest.fn() } });
    await expect(assertVisit(svc, { createdById: 'other' }, 'u-sales', 'manager')).resolves.toBeUndefined();
  });

  it('lets the creator access their own visit', async () => {
    const svc = make({ employee: { findFirst: jest.fn() } });
    await expect(assertVisit(svc, { createdById: 'u-sales' }, 'u-sales', 'sales')).resolves.toBeUndefined();
  });

  it('lets a support-manager position access others visits', async () => {
    const prisma = { employee: { findFirst: jest.fn().mockResolvedValue({ position: 'agency_support_manager' }) } };
    const svc = make(prisma);
    await expect(assertVisit(svc, { createdById: 'other' }, 'u-sales', 'sales')).resolves.toBeUndefined();
  });

  it('denies a plain sales user from another owner', async () => {
    const prisma = { employee: { findFirst: jest.fn().mockResolvedValue({ position: 'sales' }) } };
    const svc = make(prisma);
    await expect(assertVisit(svc, { createdById: 'other' }, 'u-sales', 'sales')).rejects.toBeInstanceOf(ForbiddenException);
  });
});
