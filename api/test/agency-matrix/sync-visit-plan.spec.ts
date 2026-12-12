import 'reflect-metadata';
import { AgencyMatrixService } from '../../src/agency-matrix/agency-matrix.service';

/**
 * #PHASE2x-matrix-sync-dedup regression test.
 *
 * Bug: syncVisitPlan() used to look up an existing VisitPlan by an EXACT actionType match.
 * Matrix only ever writes the 4 canonical short values (call/visit_us/bring_customer/other) or
 * 'visit' — but My Day / PlansPage write one of 17 free-text "Purpose of Visit" strings, or null
 * (Purpose is optional in My Day). An exact match on 'visit' never found those rows, so Matrix
 * silently created a SECOND VisitPlan instead of updating the original.
 *
 * Fix: matchByCanonicalActionType() broadens the 'visit' lookup to "actionType is null OR not one
 * of the other 3 canonical keywords" — mirroring visitActionToMatrix()'s own read-side fallback —
 * while leaving 'call'/'visit_us'/'bring_customer'/'other' as an exact match (those exact strings
 * are only ever written by Matrix itself, so broadening them would risk matching the wrong plan).
 *
 * Convention: instantiate the service with a mocked PrismaService (no DB), reach the private
 * method via (svc as any) — same pattern as test/deals/salesperson-or.spec.ts.
 */

function make(prisma: any): AgencyMatrixService {
  const storage = {} as any;
  const realtime = { emitChange: jest.fn() } as any;
  // Whose mark a seller may delete is asked of the shared visibility rule (2026-12-09); a plain
  // seller is 'self' there.
  const visibility = { levelFor: jest.fn().mockResolvedValue('self'), teamEmployeeIds: jest.fn().mockResolvedValue(null) } as any;
  return new AgencyMatrixService(prisma, storage, realtime, visibility);
}

const syncVisitPlan = (svc: AgencyMatrixService, ...args: any[]) => (svc as any).syncVisitPlan(...args) as Promise<void>;

function prismaWith(existing: any | null) {
  return {
    visitPlan: {
      findFirst: jest.fn().mockResolvedValue(existing),
      update: jest.fn().mockResolvedValue({}),
      create: jest.fn().mockResolvedValue({ id: 'vp-new' }),
    },
    visitCheckin: {
      findFirst: jest.fn().mockResolvedValue(null),
    },
  } as any;
}

const AGENCY = 'ag-1';
const EMP = 'emp-1';
const DATE = new Date('2026-08-14T00:00:00.000Z');

// #call-text-redesign — a "smart" Prisma mock that applies the syncVisitPlan lookup where-clause
// against a single stored plan, so a test can prove create-vs-reuse (not just assert the clause).
// Replicates matchByCanonicalActionType() semantics + the workflowTemplate scope + the planDate/
// cancelled filters exactly as the production query would.
function prismaSmart(existing: { actionType?: string | null; workflowTemplate?: string | null; status?: string; planDate?: Date; id?: string } | null) {
  return {
    visitPlan: {
      findFirst: jest.fn().mockImplementation(({ where }: any) => {
        if (!existing) return Promise.resolve(null);
        if (where.planDate && existing.planDate && where.planDate.getTime() !== existing.planDate.getTime()) return Promise.resolve(null);
        if (existing.status === 'cancelled') return Promise.resolve(null); // status: { not: 'cancelled' }
        let actionOk = false;
        if (where.actionType !== undefined) actionOk = where.actionType === (existing.actionType ?? null);
        else if (where.OR) {
          actionOk = where.OR.some((c: any) =>
            (c.actionType === null && (existing.actionType ?? null) === null) ||
            (c.actionType?.notIn && existing.actionType != null && !c.actionType.notIn.includes(existing.actionType)));
        }
        const wtOk = where.workflowTemplate === undefined || where.workflowTemplate === (existing.workflowTemplate ?? null);
        return Promise.resolve(actionOk && wtOk ? { id: existing.id ?? 'vp-existing', ...existing } : null);
      }),
      update: jest.fn().mockResolvedValue({}),
      create: jest.fn().mockResolvedValue({ id: 'vp-new' }),
    },
    visitCheckin: { findFirst: jest.fn().mockResolvedValue(null) },
  } as any;
}

describe('#call-text-redesign — different templates coexist on the same agency+employee+date', () => {
  const VA = { id: 'vp-va', actionType: 'visit', workflowTemplate: 'routine_visit', status: 'pending', planDate: DATE };
  const CT = { id: 'vp-ct', actionType: 'call', workflowTemplate: 'call_appointment', status: 'pending', planDate: DATE };

  it('existing Visit Agency + new Call / Text (same date) → a SECOND plan is created', async () => {
    const prisma = prismaSmart(VA);
    await syncVisitPlan(make(prisma), AGENCY, EMP, DATE, 'plan', 'planned', { workflowTemplate: 'call_appointment' });
    expect(prisma.visitPlan.create).toHaveBeenCalled();
    expect(prisma.visitPlan.update).not.toHaveBeenCalled();
  });

  it('existing Call / Text + new Visit Agency (same date) → a SECOND plan is created', async () => {
    const prisma = prismaSmart(CT);
    await syncVisitPlan(make(prisma), AGENCY, EMP, DATE, 'plan', 'planned', { workflowTemplate: 'routine_visit' });
    expect(prisma.visitPlan.create).toHaveBeenCalled();
    expect(prisma.visitPlan.update).not.toHaveBeenCalled();
  });

  it('existing Call / Text + another Call / Text (same date) → the existing plan is REUSED', async () => {
    const prisma = prismaSmart(CT);
    await syncVisitPlan(make(prisma), AGENCY, EMP, DATE, 'plan', 'planned', { workflowTemplate: 'call_appointment' });
    expect(prisma.visitPlan.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'vp-ct' } }));
    expect(prisma.visitPlan.create).not.toHaveBeenCalled();
  });

  it('existing Visit Agency + another Visit Agency (same date) → the existing plan is REUSED', async () => {
    const prisma = prismaSmart(VA);
    await syncVisitPlan(make(prisma), AGENCY, EMP, DATE, 'plan', 'planned', { workflowTemplate: 'routine_visit' });
    expect(prisma.visitPlan.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'vp-va' } }));
    expect(prisma.visitPlan.create).not.toHaveBeenCalled();
  });

  it('different date → a new plan is created even for the same template', async () => {
    const OTHER = new Date('2026-08-20T00:00:00.000Z');
    const prisma = prismaSmart(CT); // CT is on DATE, not OTHER
    await syncVisitPlan(make(prisma), AGENCY, EMP, OTHER, 'plan', 'planned', { workflowTemplate: 'call_appointment' });
    expect(prisma.visitPlan.create).toHaveBeenCalled();
    expect(prisma.visitPlan.update).not.toHaveBeenCalled();
  });
});

describe('#call-text-redesign — a cancelled Call / Text C mark cannot be deleted by Sales', () => {
  const SALES = { id: 'u-1', role: 'sales', activeRole: 'sales', name: 'Sales One' } as any;
  const MANAGER = { id: 'u-mgr', role: 'manager', activeRole: 'manager' } as any;
  function prismaForRemove(mark: any, backingCallTextPlan: any) {
    return {
      agencyActivityMark: { findUnique: jest.fn().mockResolvedValue(mark), delete: jest.fn().mockResolvedValue({}) },
      visitPlan: { findFirst: jest.fn().mockResolvedValue(backingCallTextPlan) },
      employee: { findUnique: jest.fn().mockResolvedValue({ id: 'emp-1', teamId: null, position: 'sales' }), findFirst: jest.fn().mockResolvedValue({ id: 'emp-1', teamId: null, position: 'sales' }) },
    } as any;
  }
  const removeMark = (svc: AgencyMatrixService, user: any, id: string) => (svc as any).removeMark(user, id) as Promise<any>;
  // future date so the same-day edit lock (ymd(date) < bkkToday) never trips regardless of the clock
  const cancelledCallMark = { id: 'mk-1', activityType: 'call', status: 'cancelled', agencyId: AGENCY, employeeId: 'emp-1', date: new Date('2099-01-01T00:00:00.000Z'), reason: 'agency unreachable' };

  it('Sales is blocked from deleting a cancelled Call / Text mark (backed by a call_appointment plan)', async () => {
    const prisma = prismaForRemove(cancelledCallMark, { id: 'vp-ct' });
    await expect(removeMark(make(prisma), SALES, 'mk-1')).rejects.toBeInstanceOf(Error);
    expect(prisma.agencyActivityMark.delete).not.toHaveBeenCalled();
  });

  it('a cancelled DIRECT call_followup mark (no backing Call/Text plan) is still deletable by its owner (call_followup unchanged)', async () => {
    const prisma = prismaForRemove(cancelledCallMark, null); // no call_appointment plan backs it
    await removeMark(make(prisma), SALES, 'mk-1');
    expect(prisma.agencyActivityMark.delete).toHaveBeenCalledWith({ where: { id: 'mk-1' } });
  });

  it('a manager may still delete a cancelled Call / Text mark', async () => {
    const prisma = prismaForRemove(cancelledCallMark, { id: 'vp-ct' });
    await removeMark(make(prisma), MANAGER, 'mk-1');
    expect(prisma.agencyActivityMark.delete).toHaveBeenCalledWith({ where: { id: 'mk-1' } });
  });
});

describe('AgencyMatrixService.syncVisitPlan — dedup fix', () => {
  it('Scenario 1: a My-Day-created plan with a free-text actionType is UPDATED, not duplicated, when Matrix syncs a "visit" mark', async () => {
    const existing = { id: 'vp-myday', actionType: 'Talk about how easy to close deal with us' };
    const prisma = prismaWith(existing);
    const svc = make(prisma);
    await syncVisitPlan(svc, AGENCY, EMP, DATE, 'visit', 'done', {});
    expect(prisma.visitPlan.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'vp-myday' } }));
    expect(prisma.visitPlan.create).not.toHaveBeenCalled();
  });

  it('Scenario 2: a PlansPage-created plan with a free-text actionType is UPDATED, not duplicated, when Matrix syncs a "plan" mark (maps to visit)', async () => {
    const existing = { id: 'vp-plans', actionType: 'Renew agency agreement' };
    const prisma = prismaWith(existing);
    const svc = make(prisma);
    await syncVisitPlan(svc, AGENCY, EMP, DATE, 'plan', 'done', {});
    expect(prisma.visitPlan.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'vp-plans' } }));
    expect(prisma.visitPlan.create).not.toHaveBeenCalled();
  });

  it('Scenario 3: a plan with actionType=null (My Day, Purpose left blank) is UPDATED, not duplicated', async () => {
    const existing = { id: 'vp-blank', actionType: null };
    const prisma = prismaWith(existing);
    const svc = make(prisma);
    await syncVisitPlan(svc, AGENCY, EMP, DATE, 'visit', 'done', {});
    expect(prisma.visitPlan.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'vp-blank' } }));
    expect(prisma.visitPlan.create).not.toHaveBeenCalled();

    // and directly confirm the lookup's where-clause actually includes the null branch —
    // Prisma's bare `notIn` does NOT match NULL by itself, so this is the part that matters
    const where = prisma.visitPlan.findFirst.mock.calls[0][0].where;
    expect(where.OR).toEqual(expect.arrayContaining([{ actionType: null }]));
  });

  it('Scenario 4: a cancelled plan is NOT resurrected — a fresh plan is created instead', async () => {
    // findFirst is mocked to resolve null here to simulate the status:{not:'cancelled'} filter
    // actually excluding the cancelled row at the DB level (this test runs against a mock, not a
    // live DB, so it verifies the *lookup itself asks for that exclusion*, not the DB's filtering).
    const prisma = prismaWith(null);
    const svc = make(prisma);
    await syncVisitPlan(svc, AGENCY, EMP, DATE, 'visit', 'done', {});
    const where = prisma.visitPlan.findFirst.mock.calls[0][0].where;
    expect(where.status).toEqual({ not: 'cancelled' });
    expect(prisma.visitPlan.create).toHaveBeenCalled();
  });

  it('Scenario 5: a same-day free-text "visit" plan is NOT matched/touched when Matrix syncs a "call" mark (exact match preserved)', async () => {
    const prisma = prismaWith(null); // no plan has the exact 'call' actionType
    const svc = make(prisma);
    await syncVisitPlan(svc, AGENCY, EMP, DATE, 'call', 'done', {});
    const where = prisma.visitPlan.findFirst.mock.calls[0][0].where;
    expect(where.actionType).toBe('call'); // still an exact match — not broadened
    expect(where.OR).toBeUndefined();
  });

  it('checked-in plans are never silently reverted to pending by a stray "planned" sync', async () => {
    const existing = { id: 'vp-checked-in', actionType: null };
    const prisma = prismaWith(existing);
    prisma.visitCheckin.findFirst.mockResolvedValue({ id: 'ci-1' });
    const svc = make(prisma);
    await syncVisitPlan(svc, AGENCY, EMP, DATE, 'visit', 'planned', {});
    expect(prisma.visitPlan.update).not.toHaveBeenCalled();
  });

  // #routine-visit-redesign §19 — an Unable-to-Check-in cancellation (VisitService/
  // VisitWorkflowService set status='cancelled' directly, independent of Matrix) must not
  // permanently block re-planning the same agency. This exercises the exact same lookup as
  // Scenario 4 above, framed explicitly around that new cancellation path.
  it('Scenario 6 (routine-visit-redesign): after an Unable-to-Check-in cancellation, a later Matrix "plan" save for the same agency/employee/date creates a fresh VisitPlan, not a resurrection', async () => {
    const prisma = prismaWith(null); // the cancelled row is correctly excluded by status:{not:'cancelled'}, so nothing matches
    const svc = make(prisma);
    await syncVisitPlan(svc, AGENCY, EMP, DATE, 'plan', 'done', {});
    const where = prisma.visitPlan.findFirst.mock.calls[0][0].where;
    expect(where.status).toEqual({ not: 'cancelled' });
    expect(prisma.visitPlan.create).toHaveBeenCalled();
  });

  // #routine-visit-redesign §3 — the data-loss bug: Matrix's selected Purpose values (comma-joined
  // in the mark payload) must now persist onto VisitPlan.purpose instead of being dropped.
  it('Purpose values are persisted onto VisitPlan.purpose on both create and update', async () => {
    const created = prismaWith(null);
    await syncVisitPlan(make(created), AGENCY, EMP, DATE, 'visit', 'done', { purpose: ['Renew Agency Agreement', 'Offer cash bonus to the agent'] });
    expect(created.visitPlan.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ purpose: ['Renew Agency Agreement', 'Offer cash bonus to the agent'] }),
    }));

    const existing = { id: 'vp-1', actionType: null };
    const updated = prismaWith(existing);
    await syncVisitPlan(make(updated), AGENCY, EMP, DATE, 'visit', 'done', { purpose: ['Invite VIP Promotion'] });
    expect(updated.visitPlan.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ purpose: ['Invite VIP Promotion'] }),
    }));
  });

  it('an empty/absent Purpose does not overwrite an existing plan\'s purpose with an empty array', async () => {
    const existing = { id: 'vp-1', actionType: null };
    const prisma = prismaWith(existing);
    await syncVisitPlan(make(prisma), AGENCY, EMP, DATE, 'visit', 'done', {});
    const data = prisma.visitPlan.update.mock.calls[0][0].data;
    expect(data.purpose).toBeUndefined();
  });

  // #visit-agency-redesign §3/§4 — the template chosen at the Matrix selector persists onto the
  // created VisitPlan, and syncVisitPlan returns the plan id so the UI can navigate into it.
  it('persists workflowTemplate on create and returns the new plan id', async () => {
    const prisma = prismaWith(null);
    const id = await (make(prisma) as any).syncVisitPlan(AGENCY, EMP, DATE, 'plan', 'planned', { workflowTemplate: 'routine_visit' });
    expect(prisma.visitPlan.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ workflowTemplate: 'routine_visit', status: 'pending' }),
    }));
    expect(id).toBe('vp-new');
  });

  // #visit-agency-redesign §13 — the `[matrix]` placeholder is gone: a blank note stays null.
  it('a blank note is stored as null, never the "[matrix]" placeholder', async () => {
    const prisma = prismaWith(null);
    await syncVisitPlan(make(prisma), AGENCY, EMP, DATE, 'plan', 'planned', {});
    const data = prisma.visitPlan.create.mock.calls[0][0].data;
    expect(data.note).toBeNull();
    expect(data.note).not.toBe('[matrix]');
  });

  it('does not overwrite an existing plan\'s template (template is set once, at creation)', async () => {
    const existing = { id: 'vp-1', actionType: null, workflowTemplate: 'routine_visit' };
    const prisma = prismaWith(existing);
    await syncVisitPlan(make(prisma), AGENCY, EMP, DATE, 'visit', 'done', { workflowTemplate: 'onboarding' });
    const data = prisma.visitPlan.update.mock.calls[0][0].data;
    expect(data.workflowTemplate).toBeUndefined();
  });

  // #visit-agency-redesign §1 — date is part of the planning identity.
  it('same agency + same date + existing plan → reuses (updates), does not create a second plan', async () => {
    const existing = { id: 'vp-same', actionType: null };
    const prisma = prismaWith(existing);
    const id = await (make(prisma) as any).syncVisitPlan(AGENCY, EMP, DATE, 'plan', 'planned', { workflowTemplate: 'routine_visit' });
    expect(prisma.visitPlan.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'vp-same' } }));
    expect(prisma.visitPlan.create).not.toHaveBeenCalled();
    expect(id).toBe('vp-same');
  });

  it('the lookup is scoped to the exact planDate (a plan on another date is never matched)', async () => {
    const prisma = prismaWith(null);
    await syncVisitPlan(make(prisma), AGENCY, EMP, DATE, 'plan', 'planned', { workflowTemplate: 'routine_visit' });
    const where = prisma.visitPlan.findFirst.mock.calls[0][0].where;
    expect(where.planDate).toBe(DATE);
    // no same-date match → a new plan is created for this date
    expect(prisma.visitPlan.create).toHaveBeenCalled();
  });

  // #call-text-redesign — a Call/Text plan (created from a 'plan' mark + workflowTemplate) must get
  // actionType='call' so it lands in the Matrix Call (C) column, not Visit (V).
  it('a Call/Text plan is created with actionType="call" (→ Matrix C column)', async () => {
    const prisma = prismaWith(null);
    await syncVisitPlan(make(prisma), AGENCY, EMP, DATE, 'plan', 'planned', { workflowTemplate: 'call_appointment' });
    expect(prisma.visitPlan.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ actionType: 'call', workflowTemplate: 'call_appointment' }),
    }));
  });

  // §15 — the Call/Text creation lookup is scoped to workflowTemplate='call_appointment', so it can
  // NEVER match/convert a direct-recorded call_followup plan (which also has actionType='call').
  it('a Call/Text creation lookup is scoped to its own template (never touches call_followup)', async () => {
    const prisma = prismaWith(null);
    await syncVisitPlan(make(prisma), AGENCY, EMP, DATE, 'plan', 'planned', { workflowTemplate: 'call_appointment' });
    const where = prisma.visitPlan.findFirst.mock.calls[0][0].where;
    expect(where.workflowTemplate).toBe('call_appointment');
  });

  it('a plain Matrix "call" mark (call_followup, no workflowTemplate) still maps to actionType="call" and is NOT template-scoped', async () => {
    const prisma = prismaWith(null);
    await syncVisitPlan(make(prisma), AGENCY, EMP, DATE, 'call', 'done', {});
    const where = prisma.visitPlan.findFirst.mock.calls[0][0].where;
    expect(where.actionType).toBe('call');
    expect(where.workflowTemplate).toBeUndefined(); // call_followup path unchanged
  });
});

describe('a report-only plan is finished by its report, never by the Matrix (2026-12-08)', () => {
  const REPORT_ONLY = { OR: [{ workflowTemplate: { notIn: ['new_customer_by_agency', 'old_customer', 'agency_visits_us', 'orientation', 'new_agency', 'agency_called_us', 'agency_texted_us'] } }, { workflowTemplate: null }] };

  it('a U mark on a day with an Agency Visit report joins that report and does not touch its status', async () => {
    const prisma = prismaWith(null);
    prisma.visitPlan.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'vp-report' });
    expect(await syncVisitPlan(make(prisma), AGENCY, EMP, DATE, 'visit_us', 'planned', {})).toBe('vp-report');
    expect(prisma.visitPlan.findFirst.mock.calls[0][0].where.AND).toEqual([REPORT_ONLY]);
    expect(prisma.visitPlan.findFirst.mock.calls[1][0].where.workflowTemplate).toEqual({ in: ['agency_visits_us'] });
    expect(prisma.visitPlan.update).not.toHaveBeenCalled();
    expect(prisma.visitPlan.create).not.toHaveBeenCalled();
  });

  it('clearing a cell and closing the plan of the day leave it alone', async () => {
    const prisma = {
      agencyActivityMark: { deleteMany: jest.fn(), updateMany: jest.fn() },
      visitPlan: { updateMany: jest.fn(), findFirst: jest.fn().mockResolvedValue(null) },
    } as any;
    const svc = make(prisma) as any;
    await svc.clearMatrixCell(AGENCY, EMP, DATE, 'visit');
    await svc.clearMatrixCell(AGENCY, EMP, DATE, 'visit_us');
    await svc.closePlanForDay(AGENCY, EMP, DATE, 'call');
    const wheres = [...prisma.visitPlan.updateMany.mock.calls, ...prisma.visitPlan.findFirst.mock.calls].map((c: any) => c[0].where.AND);
    expect(wheres).toEqual([[REPORT_ONLY], [REPORT_ONLY], [REPORT_ONLY]]);
  });
});
