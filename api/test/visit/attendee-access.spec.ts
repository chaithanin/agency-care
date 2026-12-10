import 'reflect-metadata';
import { ForbiddenException } from '@nestjs/common';
import { VisitService } from '../../src/visit/visit.service';

/**
 * What attending somebody else's visit lets you do (owner, 2026-10-05).
 *
 * The owner asked for a visit attended by two people to appear in both their reports. That has a
 * consequence worth being deliberate about: the visit now shows up in a salesperson's own list even
 * though it belongs to someone else, so refusing to open it would be worse than never listing it.
 *
 * So attending grants READING. It does not grant writing the report — that stays with the
 * salesperson whose visit it is. Both halves are pinned here, because the looser half was added for
 * usability and the tighter half is the one that keeps a report honest about who wrote it.
 */
const SALES = (id: string) => ({ id, role: 'sales', activeRole: 'sales' }) as never;
const MGR = { id: 'u-mgr', role: 'manager', activeRole: 'manager' } as never;

function svc(plan: Record<string, unknown>, employeeForUser: Record<string, unknown> | null) {
  const db: any = {
    visitPlan: { findUnique: jest.fn().mockResolvedValue(plan) },
    employee: {
      findFirst: jest.fn().mockResolvedValue(employeeForUser),
      findUnique: jest.fn().mockResolvedValue(employeeForUser),
    },
    visitReport: { upsert: jest.fn().mockResolvedValue({ id: 'r1' }) },
    visitAttendee: { deleteMany: jest.fn().mockResolvedValue({}), createMany: jest.fn().mockResolvedValue({}) },
    // Team.leaderId — read by the shared customer sight when a team lead opens a team member's plan
    // (2026-12-10). Nobody in these tests leads a team.
    team: { findMany: jest.fn().mockResolvedValue([]) },
  };
  return {
    s: new VisitService(db as never, {} as never, {} as never, {} as never),
    db,
  };
}

const plan = (over: Record<string, unknown> = {}) => ({
  id: 'vp1', employeeId: 'e-anna', status: 'done',
  attendees: [{ employeeId: 'e-mgr' }],
  workflowTemplate: null,
  ...over,
});

describe('opening a visit you attended', () => {
  it('the salesperson who owns it can open it', async () => {
    const { s } = svc(plan(), { id: 'e-anna' });
    await expect(s.getPlan(SALES('u-anna'), 'vp1')).resolves.toMatchObject({ id: 'vp1' });
  });

  it('someone recorded as attending can open it', async () => {
    // Without this the visit appears in their report and then refuses to open.
    const { s } = svc(plan(), { id: 'e-mgr' });
    await expect(s.getPlan(SALES('u-mgr'), 'vp1')).resolves.toMatchObject({ id: 'vp1' });
  });

  it('a salesperson who neither owns nor attended is still refused', async () => {
    const { s } = svc(plan(), { id: 'e-bob' });
    await expect(s.getPlan(SALES('u-bob'), 'vp1')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('a visit with nobody else recorded behaves exactly as before', async () => {
    const { s } = svc(plan({ attendees: [] }), { id: 'e-bob' });
    await expect(s.getPlan(SALES('u-bob'), 'vp1')).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('writing the report of a visit you attended', () => {
  const report = { purposes: [], summary: 'x', conversation: 'y' } as never;

  it('the salesperson who owns it writes it', async () => {
    const { s, db } = svc(plan(), { id: 'e-anna' });
    await expect(s.submitReport(SALES('u-anna'), 'vp1', report)).resolves.toBeDefined();
    expect(db.visitReport.upsert).toHaveBeenCalled();
  });

  it('someone who only attended is refused, and nothing is written', async () => {
    const { s, db } = svc(plan(), { id: 'e-mgr' });
    await expect(s.submitReport(SALES('u-mgr'), 'vp1', report)).rejects.toBeInstanceOf(ForbiddenException);
    expect(db.visitReport.upsert).not.toHaveBeenCalled();
  });

  it('management was never scoped here and still is not', async () => {
    const { s } = svc(plan(), { id: 'e-anna' });
    await expect(s.submitReport(MGR, 'vp1', report)).resolves.toBeDefined();
  });
});

describe('saving who attended', () => {
  const base = { purposes: [], summary: 'x', conversation: 'y' };

  it('replaces the whole set, because the form submits who was there rather than a diff', async () => {
    const { s, db } = svc(plan(), { id: 'e-anna' });
    await s.submitReport(SALES('u-anna'), 'vp1', { ...base, attendees: [{ employeeId: 'e-mgr' }] } as never);
    expect(db.visitAttendee.deleteMany).toHaveBeenCalledWith({ where: { visitPlanId: 'vp1' } });
    expect(db.visitAttendee.createMany).toHaveBeenCalledWith(expect.objectContaining({
      data: [expect.objectContaining({ visitPlanId: 'vp1', employeeId: 'e-mgr' })],
    }));
  });

  it('an empty list means nobody else was there, and clears it', async () => {
    const { s, db } = svc(plan(), { id: 'e-anna' });
    await s.submitReport(SALES('u-anna'), 'vp1', { ...base, attendees: [] } as never);
    expect(db.visitAttendee.deleteMany).toHaveBeenCalled();
    expect(db.visitAttendee.createMany).not.toHaveBeenCalled();
  });

  it('leaving the field out does NOT clear a list somebody filled in', async () => {
    // A caller that knows nothing about attendees must not wipe them by saving a report.
    const { s, db } = svc(plan(), { id: 'e-anna' });
    await s.submitReport(SALES('u-anna'), 'vp1', base as never);
    expect(db.visitAttendee.deleteMany).not.toHaveBeenCalled();
  });

  it('never stores the plan owner as one of the attendees', async () => {
    const { s, db } = svc(plan(), { id: 'e-anna' });
    await s.submitReport(SALES('u-anna'), 'vp1', { ...base, attendees: [{ employeeId: 'e-anna' }, { employeeId: 'e-mgr' }] } as never);
    const rows = db.visitAttendee.createMany.mock.calls[0][0].data;
    expect(rows.map((r: { employeeId: string }) => r.employeeId)).toEqual(['e-mgr']);
  });
});
