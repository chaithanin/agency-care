import { VisitRecordsService } from './visit-records.service';

const D = (s: string) => new Date(`${s}T00:00:00.000Z`);

const MANAGER = { id: 'm1', name: 'Manager', role: 'manager', activeRole: 'manager' } as never;
const SALES = { id: 'u1', name: 'John Smith', role: 'sales', activeRole: 'sales', employeeId: 'e1' } as never;

function prismaMock(over: Record<string, any> = {}) {
  const base: any = {
    officeVisit: { findMany: jest.fn().mockResolvedValue([]), findFirst: jest.fn().mockResolvedValue(null) },
    visitPlan: { findMany: jest.fn().mockResolvedValue([]) },
    visitCheckin: { findFirst: jest.fn().mockResolvedValue(null) },
    agency: { findUnique: jest.fn().mockResolvedValue(null), findMany: jest.fn().mockResolvedValue([]) },
    agencyStaff: { findMany: jest.fn().mockResolvedValue([]) },
    user: { findMany: jest.fn().mockResolvedValue([]), findUnique: jest.fn().mockResolvedValue(null) },
    employee: { findMany: jest.fn().mockResolvedValue([]), findUnique: jest.fn().mockResolvedValue(null) },
    project: { findMany: jest.fn().mockResolvedValue([]) },
  };
  return Object.assign(base, over);
}

describe('the combined visit list', () => {
  const visit = {
    id: 'v1', visitNo: 'OV-1', visitAt: D('2026-09-17'), visitType: 'agency_visit', status: 'completed',
    saleId: 'u1', saleIds: ['u1'], createdById: 'u1', agencyId: 'ag1', agencyStaffId: null,
    customerName: 'Somchai', projectId: 'p1', unitNo: null, note: 'Promotion talk', feedback: 'Interested',
    nextAction: 'Send price list', nextVisitDate: D('2026-09-24'), discussionTopics: ['Promotion'],
    photos: [{ path: 'visit-photos/1.jpg', name: '1.jpg' }, { path: 'visit-photos/2.jpg' }], bookingId: null,
    deletedAt: null,
  };

  it('reads office visits and folds planned visits in beside them, newest first', async () => {
    const db = prismaMock();
    db.officeVisit.findMany.mockResolvedValue([visit]);
    db.visitPlan.findMany.mockResolvedValue([
      { id: 'p9', agencyId: 'ag1', employeeId: 'e1', planDate: D('2026-09-20'), status: 'pending', note: 'Routine', purpose: ['Routine visit'] },
    ]);
    db.agency.findMany.mockResolvedValue([{ id: 'ag1', name: 'ABC Property' }]);
    db.user.findMany.mockResolvedValue([{ id: 'u1', name: 'John Smith' }]);
    db.employee.findMany.mockResolvedValue([{ id: 'e1', name: 'Sarah Lee' }]);
    db.project.findMany.mockResolvedValue([{ id: 'p1', name: 'Marina Golden Bay' }]);

    const out = await new VisitRecordsService(db).list(MANAGER, {});

    expect(out.rows.map((r) => r.source)).toEqual(['visit_plan', 'office_visit']);
    expect(out.counts).toMatchObject({ total: 2, logged: 1, planned: 1, withPhotos: 1 });
    expect(out.rows[1]).toMatchObject({
      visitTypeLabel: 'Agency Visit', agencyName: 'ABC Property', projectName: 'Marina Golden Bay',
      by: 'John Smith', photoCount: 2,
    });
  });

  it('labels a visit written before this phase as "Not set" rather than guessing its type', async () => {
    const db = prismaMock();
    db.officeVisit.findMany.mockResolvedValue([{ ...visit, visitType: null }]);
    const out = await new VisitRecordsService(db).list(MANAGER, { includePlanned: 'false' });
    expect(out.rows[0].visitTypeLabel).toBe('Not set');
  });

  it('never asks visit_plans for a type or project filter it cannot answer', async () => {
    const db = prismaMock();
    await new VisitRecordsService(db).list(MANAGER, { visitType: 'site_visit' });
    expect(db.visitPlan.findMany).not.toHaveBeenCalled();
  });

  it('shows a salesperson only their own visits, and a manager everything', async () => {
    const db = prismaMock();
    await new VisitRecordsService(db).list(SALES, {});
    expect(db.officeVisit.findMany.mock.calls[0][0].where.OR).toEqual([
      { saleId: 'u1' }, { saleIds: { has: 'u1' } }, { createdById: 'u1' },
    ]);
    // their planned visits are their own too
    expect(db.visitPlan.findMany.mock.calls[0][0].where).toMatchObject({ OR: [{ employeeId: 'e1' }, { participantEmployeeIds: { has: 'e1' } }] });

    const db2 = prismaMock();
    await new VisitRecordsService(db2).list(MANAGER, {});
    expect(db2.officeVisit.findMany.mock.calls[0][0].where.OR).toBeUndefined();
  });

  it('is closed to agency accounts', async () => {
    const agencyUser = { id: 'a1', name: 'Agency', role: 'agency_user', activeRole: 'agency_user' } as never;
    await expect(new VisitRecordsService(prismaMock()).list(agencyUser, {})).rejects.toThrow(/agency accounts/);
  });

  it('only ever reads — the list writes nothing', async () => {
    const db = prismaMock();
    await new VisitRecordsService(db).list(MANAGER, {});
    for (const model of ['officeVisit', 'visitPlan'] as const) {
      expect(Object.keys(db[model])).not.toContain('update');
      expect(Object.keys(db[model])).not.toContain('create');
    }
  });
});

describe('Last Visit', () => {
  it('is the newest of the office visits and the check-ins, with who and what', async () => {
    const db = prismaMock();
    db.officeVisit.findFirst.mockResolvedValue({
      id: 'v1', visitAt: D('2026-09-10'), saleId: 'u1', saleIds: ['u1'], createdById: 'u1',
      note: 'Promotion talk', feedback: 'Sea view interest', result: null, nextAction: 'Send price list',
      nextVisitDate: D('2026-09-24'), discussionTopics: ['Marina Golden Bay promotion'],
    });
    db.visitCheckin.findFirst.mockResolvedValue({ id: 'c1', checkinAt: D('2026-09-17'), employeeId: 'e1', visitPlanId: 'p1' });
    db.user.findUnique.mockResolvedValue({ name: 'John Smith' });
    db.employee.findUnique.mockResolvedValue({ name: 'Sarah Lee' });

    const out = await new VisitRecordsService(db).lastVisit('ag1');

    expect(out.lastVisit).toMatchObject({ source: 'checkin', by: 'Sarah Lee' });
    expect(out.computed).toBe(true);
  });

  it('uses the date recorded before the system only when nothing has been logged, and says so', async () => {
    const db = prismaMock();
    db.agency.findUnique.mockResolvedValue({ lastVisitAt: D('2025-01-01') });
    const out = await new VisitRecordsService(db).lastVisit('ag1');
    expect(out.lastVisit).toMatchObject({ source: 'recorded_before_the_system' });
  });

  it('returns nothing rather than a guess when the agency has never been visited', async () => {
    const out = await new VisitRecordsService(prismaMock()).lastVisit('ag1');
    expect(out.lastVisit).toBeNull();
  });
});
