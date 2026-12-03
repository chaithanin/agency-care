import 'reflect-metadata';
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { ApprovalsController } from '../../src/approvals/approvals.controller';
import { AgencyService } from '../../src/agency/agency.service';
import {
  AGENCY_APPROVER_ROLES, AGENCY_AWAITING_APPROVAL, assertAwaitingDecision, withoutApprovalStatus,
} from '../../src/agency/agency-approval.rules';
import { ROLES_KEY } from '../../src/auth/guards';
import { AgencyController } from '../../src/agency/agency.controller';

/**
 * The Agency tab of the Approval Center (2026-11-28).
 *
 * It looked for status `pending` while submitting sets `pending_approval`, so it listed nothing and
 * counted 0; it decided with a bare update that skipped the audit entry, onboarding and welcome,
 * and rejected to `rejected`, where the Agency Approvals page sends back to `draft`; and it let a
 * closer decide where the agency routes do not. A plain agency edit could also set the status.
 *
 * 2026-12-03 - a manager decides too. Asked for from the Agency Approvals page ("manager needs to
 * be able to approve it"), where a manager saw the queue and no buttons; confirmed before the
 * change because approving starts onboarding and writes to the agency. The one list both screens
 * read gained `manager`; a closer and a salesperson are still refused.
 */

type Row = Record<string, any>;
const as = (id: string, role: string, activeRole = role) => ({ user: { id, role, activeRole } });

function controller() {
  const db: Row = {
    leaveRequest: { findMany: jest.fn(async () => []), count: jest.fn(async () => 0) },
    purchaseRequest: { findMany: jest.fn(async () => []), count: jest.fn(async () => 0) },
    documentRecord: { findMany: jest.fn(async () => []), count: jest.fn(async () => 0) },
    expenseReport: { findMany: jest.fn(async () => []), count: jest.fn(async () => 0) },
    approvalRequest: { findMany: jest.fn(async () => []) },
    user: { findMany: jest.fn(async () => []) },
    agency: {
      findMany: jest.fn(async () => [{ id: 'ag1', name: 'Sea View Realty', createdAt: new Date(), addedBy: { name: 'Anna' } }]),
      count: jest.fn(async () => 3),
      update: jest.fn(),
    },
  };
  const agencies = {
    approveAgency: jest.fn(async (id: string) => ({ id, approvalStatus: 'approved' })),
    rejectAgency: jest.fn(async (id: string) => ({ id, approvalStatus: 'draft' })),
  };
  const ctl = new ApprovalsController(db as never, {} as never, {} as never, {} as never, agencies as never);
  return { ctl, db, agencies };
}

describe('the Approval Center lists what is actually waiting', () => {
  it('reads and counts pending_approval - the status submitting sets', async () => {
    const { ctl, db } = controller();
    const q = await ctl.queue(as('u-admin', 'admin') as never, 'agency');
    expect(db.agency.findMany.mock.calls[0][0].where).toEqual({ approvalStatus: 'pending_approval' });
    expect(q.items).toHaveLength(1);
    await ctl.stats();
    expect(db.agency.count.mock.calls[0][0].where).toEqual({ approvalStatus: 'pending_approval' });
    expect(AGENCY_AWAITING_APPROVAL).toBe('pending_approval');
  });

  it('shows agencies to the people who may decide on them, and not to a closer', async () => {
    for (const role of ['admin', 'super_admin', 'manager']) {
      const { ctl, db } = controller();
      await ctl.queue(as('u', role) as never);
      expect(db.agency.findMany).toHaveBeenCalled();
    }
    // a closer still sees the rest of the queue (PRs; leave is a manager's since 2026-12-01)
    const { ctl, db } = controller();
    await ctl.queue(as('u-closer', 'closer') as never);
    expect(db.agency.findMany).not.toHaveBeenCalled();
    expect(db.purchaseRequest.findMany).toHaveBeenCalled();
    // an administrator whose switcher says sales still sees them (either role decides)
    const second = controller();
    await second.ctl.queue(as('u-admin', 'admin', 'sales') as never, 'agency');
    expect(second.db.agency.findMany).toHaveBeenCalled();
  });
});

describe('a decision made in the Approval Center is the Agency Approvals decision', () => {
  it('approves through AgencyService, never with a bare update', async () => {
    const { ctl, db, agencies } = controller();
    await ctl.doAction(as('u-admin', 'admin') as never, 'agency', 'ag1', { action: 'approve' });
    expect(agencies.approveAgency).toHaveBeenCalledWith('ag1', 'u-admin');
    expect(db.agency.update).not.toHaveBeenCalled();
  });

  it('a rejection sends the agency back with the note as the reason', async () => {
    const { ctl, db, agencies } = controller();
    await ctl.doAction(as('u-admin', 'admin') as never, 'agency', 'ag1', { action: 'reject', note: 'Tax ID missing' });
    expect(agencies.rejectAgency).toHaveBeenCalledWith('ag1', 'u-admin', 'Tax ID missing');
    expect(db.agency.update).not.toHaveBeenCalled();
  });

  it('a manager approves and sends back, through the same service (2026-12-03)', async () => {
    const { ctl, db, agencies } = controller();
    await ctl.doAction(as('u-mgr', 'manager') as never, 'agency', 'ag1', { action: 'approve' });
    expect(agencies.approveAgency).toHaveBeenCalledWith('ag1', 'u-mgr');
    await ctl.doAction(as('u-mgr', 'manager') as never, 'agency', 'ag1', { action: 'reject', note: 'Wrong address' });
    expect(agencies.rejectAgency).toHaveBeenCalledWith('ag1', 'u-mgr', 'Wrong address');
    expect(db.agency.update).not.toHaveBeenCalled();
    // and a manager whose switcher sits at sales still decides - either role grants it
    const second = controller();
    await second.ctl.doAction(as('u-mgr', 'manager', 'sales') as never, 'agency', 'ag1', { action: 'approve' });
    expect(second.agencies.approveAgency).toHaveBeenCalledWith('ag1', 'u-mgr');
  });

  it('refuses a closer and a salesperson, and an action that is neither', async () => {
    for (const role of ['closer', 'sales']) {
      const { ctl, agencies } = controller();
      await expect(ctl.doAction(as('u', role) as never, 'agency', 'ag1', { action: 'approve' })).rejects.toBeInstanceOf(ForbiddenException);
      expect(agencies.approveAgency).not.toHaveBeenCalled();
    }
    const { ctl } = controller();
    await expect(ctl.doAction(as('u', 'admin') as never, 'agency', 'ag1', { action: 'maybe' as never })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('the agency routes read the same roles', () => {
    const proto = AgencyController.prototype as Row;
    expect(Reflect.getMetadata(ROLES_KEY, proto.approveAgency)).toEqual([...AGENCY_APPROVER_ROLES]);
    expect(Reflect.getMetadata(ROLES_KEY, proto.rejectAgency)).toEqual([...AGENCY_APPROVER_ROLES]);
    expect([...AGENCY_APPROVER_ROLES]).toEqual(['admin', 'super_admin', 'manager']);
    // NEGATIVE - the roles that only watch the queue are not in the list
    for (const role of ['closer', 'sales', 'hr', 'marketing', 'support']) {
      expect((AGENCY_APPROVER_ROLES as readonly string[]).includes(role)).toBe(false);
    }
  });
});

describe('only an agency that is waiting can be decided', () => {
  it('draft and pending_approval can; approved, active and an unset status cannot', () => {
    for (const s of ['draft', 'pending_approval']) expect(() => assertAwaitingDecision({ name: 'A', approvalStatus: s })).not.toThrow();
    for (const s of ['approved', 'active', 'rejected', null]) {
      expect(() => assertAwaitingDecision({ name: 'A', approvalStatus: s })).toThrow(BadRequestException);
    }
  });

  function service(agency: Row | null) {
    const prisma: Row = {
      agency: { findUnique: jest.fn(async () => agency), update: jest.fn(async ({ data }: Row) => ({ ...agency, ...data })) },
      auditLog: { create: jest.fn() },
    };
    const svc = Object.create(AgencyService.prototype) as Row;
    Object.assign(svc, { prisma, logger: { warn: jest.fn() }, sendWelcomeEmail: jest.fn(), sendFirstLineGreeting: jest.fn(), onboardingAuto: { autoStart: jest.fn(async () => undefined) } });
    return { svc, prisma };
  }

  it('a second approval of the same agency is refused - no second welcome, no second onboarding', async () => {
    const { svc, prisma } = service({ id: 'ag1', name: 'Sea View', approvalStatus: 'approved', assignments: [] });
    await expect(svc.approveAgency('ag1', 'u')).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.agency.update).not.toHaveBeenCalled();
    expect(svc.sendWelcomeEmail).not.toHaveBeenCalled();
    expect(svc.onboardingAuto.autoStart).not.toHaveBeenCalled();
  });

  it('a waiting agency is approved, audited and onboarded', async () => {
    const { svc, prisma } = service({ id: 'ag1', name: 'Sea View', approvalStatus: 'pending_approval', email: null, code: 'AG1', assignments: [] });
    await svc.approveAgency('ag1', 'u-admin');
    expect(prisma.agency.update.mock.calls[0][0].data).toEqual({ approvalStatus: 'approved', pipelineStage: 'onboarding' });
    expect(prisma.auditLog.create).toHaveBeenCalled();
    expect(svc.onboardingAuto.autoStart).toHaveBeenCalledWith('ag1', 'u-admin');
  });

  it('an unknown agency is a 404, not a 500', async () => {
    const { svc } = service(null);
    await expect(svc.approveAgency('nope', 'u')).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.rejectAgency('nope', 'u')).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('a plain create or edit cannot set the approval', () => {
  it('drops approvalStatus and keeps everything else', () => {
    expect(withoutApprovalStatus({ name: 'A', approvalStatus: 'approved', zone: 'North' })).toEqual({ name: 'A', zone: 'North' });
    expect(withoutApprovalStatus({ name: 'A' })).toEqual({ name: 'A' });
  });

  it('update() never writes it, and does not audit it as a change', async () => {
    const prisma: Row = {
      agency: { update: jest.fn(async ({ data }: Row) => ({ id: 'ag1', name: 'A', ...data })), findFirst: jest.fn() },
      auditLog: { create: jest.fn() },
    };
    const svc = Object.create(AgencyService.prototype) as Row;
    Object.assign(svc, {
      prisma,
      assertCanEditAgency: jest.fn(async () => undefined),
      get: jest.fn(async () => ({ id: 'ag1', name: 'A', approvalStatus: 'active' })),
      checkAgencyRate: jest.fn(() => null),
      coerceDates: jest.fn(),
      logAgencyRateChanges: jest.fn(async () => undefined),
      notifyCtn: jest.fn(),
    });
    await svc.update('ag1', { name: 'B', approvalStatus: 'approved' }, 'u-sales', { id: 'u-sales', role: 'sales' });
    expect(prisma.agency.update.mock.calls[0][0].data).not.toHaveProperty('approvalStatus');
    expect(prisma.agency.update.mock.calls[0][0].data.name).toBe('B');
    expect(prisma.auditLog.create.mock.calls[0][0].data.metadata.changes).toEqual(['name']);
  });
});
