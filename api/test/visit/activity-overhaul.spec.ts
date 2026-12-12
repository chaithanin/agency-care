import 'reflect-metadata';
import { resolveMentions } from '../../src/help-request/help-request.service';
import { pipelineOf, officeKindOf } from '../../src/office-visit/visit-records.service';
import { ensureNextPlan } from '../../src/visit/next-plan';
import { AgencyOnboardingService } from '../../src/agency-onboarding/agency-onboarding.service';

describe('resolveMentions', () => {
  const users = [{ id: 'u1', name: 'Ann' }, { id: 'u2', name: 'Annabel Lee' }, { id: 'u3', name: 'Somchai' }];
  it('tags by @name at a word boundary — "@Ann" never tags Annabel', () => {
    expect(resolveMentions('please look @Ann thanks', users)).toEqual(['u1']);
    expect(resolveMentions('cc @Annabel Lee', users)).toEqual(['u2']);
  });
  it('merges picker ids with typed names and ignores unknown ids', () => {
    expect(resolveMentions('@Somchai ok', users, ['u1', 'ghost']).sort()).toEqual(['u1', 'u3']);
  });
  it('returns nothing for plain text', () => {
    expect(resolveMentions('no tags here', users)).toEqual([]);
  });
});

describe('pipelineOf', () => {
  const today = new Date('2026-12-12T03:00:00Z');
  it('a plan for a later day is planned; due or overdue and unfinished is pending', () => {
    expect(pipelineOf('visit_plan', 'pending', new Date('2026-12-20'), today)).toBe('planned');
    expect(pipelineOf('visit_plan', 'pending', new Date('2026-12-12'), today)).toBe('pending');
    expect(pipelineOf('visit_plan', 'confirmed', new Date('2026-12-01'), today)).toBe('pending');
  });
  it('done is completed; cancelled / postponed / rescheduled are cancelled-or-moved', () => {
    expect(pipelineOf('visit_plan', 'done', new Date('2026-12-01'), today)).toBe('completed');
    for (const s of ['cancelled', 'postponed', 'rescheduled']) expect(pipelineOf('visit_plan', s, new Date('2026-12-20'), today)).toBe('cancelled');
  });
  it('an office visit is completed once its report is complete, otherwise pending', () => {
    expect(pipelineOf('office_visit', 'completed', today, today)).toBe('completed');
    expect(pipelineOf('office_visit', 'checked_in', today, today)).toBe('pending');
  });
});

describe('officeKindOf', () => {
  it('derives a kind for office visits written before kinds existed, from the entry type', () => {
    expect(officeKindOf({ purpose: 'old_customer,buy_condo' })).toBe('walk_in_customer');
    expect(officeKindOf({ purpose: 'new_agency' })).toBe('new_agency');
    expect(officeKindOf({ purpose: 'agency_appointment' })).toBe('agency_visits_us');
    expect(officeKindOf({ purpose: 'online' })).toBeNull();
    expect(officeKindOf({ activityKind: 'orientation', purpose: 'online' })).toBe('orientation');
  });
});

describe('ensureNextPlan — the next-plan date schedules the follow-up and links it', () => {
  const plan = { id: 'p1', agencyId: 'a1', employeeId: 'e1', activityKind: 'agency_called_us', workflowTemplate: 'call_appointment' };
  function db(existing: any = null) {
    return {
      visitPlan: {
        findFirst: jest.fn().mockResolvedValue(existing),
        create: jest.fn().mockResolvedValue({ id: 'next1' }),
        update: jest.fn().mockResolvedValue({}),
      },
    } as any;
  }
  it('creates a linked follow-up of the right kind', async () => {
    const d = db();
    const out = await ensureNextPlan(d, plan, 'call_again', new Date('2026-12-20'));
    expect(out).toEqual({ id: 'next1', created: true });
    expect(d.visitPlan.create.mock.calls[0][0].data).toMatchObject({
      previousPlanId: 'p1', activityKind: 'call_agency', workflowTemplate: 'call_appointment', agencyId: 'a1', employeeId: 'e1',
    });
  });
  it('is idempotent — saving again moves the SAME follow-up instead of duplicating it', async () => {
    const d = db({ id: 'next1', status: 'pending' });
    const out = await ensureNextPlan(d, plan, 'visit_again', new Date('2026-12-22'));
    expect(out).toEqual({ id: 'next1', created: false });
    expect(d.visitPlan.create).not.toHaveBeenCalled();
    expect(d.visitPlan.update.mock.calls[0][0].data).toMatchObject({ activityKind: 'visit_agency_office', workflowTemplate: 'routine_visit' });
  });
  it('leaves a follow-up that was already carried out alone', async () => {
    const d = db({ id: 'next1', status: 'done' });
    await ensureNextPlan(d, plan, 'call_again', new Date('2026-12-30'));
    expect(d.visitPlan.update).not.toHaveBeenCalled();
  });
  it('does nothing without a date', async () => {
    const d = db();
    expect(await ensureNextPlan(d, plan, 'call_again', null)).toBeNull();
    expect(d.visitPlan.create).not.toHaveBeenCalled();
  });
});

describe('ensureNewAgency — idempotent New Agency automation', () => {
  const actor = { userId: 'u1', employeeId: 'e1', role: 'sales' } as any;
  function make(over: any = {}) {
    const prisma: any = {
      agency: {
        findFirst: jest.fn().mockResolvedValue(null),
        findUnique: jest.fn().mockResolvedValue({ id: 'ag-new', name: 'Blue Sky Realty', phone: '0812345678' }),
        create: jest.fn().mockResolvedValue({ id: 'ag-new', name: 'Blue Sky Realty', phone: '0812345678' }),
        update: jest.fn().mockResolvedValue({}),
      },
      agencyOnboardingPhase: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({ id: 'ob1', employeeId: null }),
        update: jest.fn().mockResolvedValue({}),
      },
      visitPlan: { findFirst: jest.fn().mockResolvedValue(null), create: jest.fn().mockResolvedValue({ id: 'plan1' }) },
      auditLog: { create: jest.fn().mockResolvedValue({}) },
      ...over,
    };
    const audit = { log: jest.fn().mockResolvedValue(undefined) } as any;
    return { svc: new AgencyOnboardingService(prisma, audit), prisma, audit };
  }

  it('creates the agency, starts onboarding, assigns the seller and plans the onboarding visit', async () => {
    const { svc, prisma } = make();
    const out = await svc.ensureNewAgency(actor, { name: '  Blue   Sky Realty ', phone: '081-234-5678', sellerEmployeeId: 'e1' });
    expect(out).toMatchObject({ agencyId: 'ag-new', agencyCreated: true, onboardingStarted: true, planId: 'plan1' });
    expect(prisma.agency.create.mock.calls[0][0].data).toMatchObject({ name: 'Blue Sky Realty', phone: '081-234-5678', isNewAgency: true, pipelineStage: 'onboarding' });
    expect(prisma.agencyOnboardingPhase.create).toHaveBeenCalled();
    expect(prisma.visitPlan.create.mock.calls[0][0].data).toMatchObject({ activityKind: 'new_agency', agencyId: 'ag-new', employeeId: 'e1' });
  });

  it('matches an existing agency by phone instead of creating a duplicate', async () => {
    const found = { id: 'ag-old', name: 'Blue Sky Realty Co.', phone: '0812345678' };
    const { svc, prisma } = make();
    prisma.agency.findFirst.mockResolvedValueOnce(found);
    prisma.agencyOnboardingPhase.findUnique.mockResolvedValue({ id: 'ob0', employeeId: 'e9' });
    prisma.visitPlan.findFirst.mockResolvedValue({ id: 'plan-open' });
    const out = await svc.ensureNewAgency(actor, { name: 'Blue Sky', phone: '081 234 5678', sellerEmployeeId: 'e1' });
    expect(prisma.agency.create).not.toHaveBeenCalled();
    expect(prisma.agencyOnboardingPhase.create).not.toHaveBeenCalled();
    expect(prisma.visitPlan.create).not.toHaveBeenCalled();
    expect(out).toMatchObject({ agencyId: 'ag-old', agencyCreated: false, onboardingStarted: false, planId: 'plan-open' });
  });

  it('refuses an empty name', async () => {
    await expect(make().svc.ensureNewAgency(actor, { name: '   ' })).rejects.toThrow(/agency name/);
  });
});
