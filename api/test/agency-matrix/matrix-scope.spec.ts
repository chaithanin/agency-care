import 'reflect-metadata';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { AgencyMatrixService } from '../../src/agency-matrix/agency-matrix.service';
import {
  HISTORY_MAX_DAYS, MatrixScope, NO_EMPLOYEE_MESSAGE, PlanEvidence, RecordedActivity,
  historyMatches, historyWords, inMatrixScope, matrixTarget, unplannedActivityIds,
} from '../../src/agency-matrix/agency-matrix.rules';
import { NO_TEAM_MESSAGE, NOT_ALLOWED_MESSAGE, NOT_YOUR_TEAM_MESSAGE } from '../../src/common/work-visibility';

/**
 * Agency Matrix (owner, 2026-12-09): "we need to restric seller can see only his schedual plan not
 * other seller plan", plus the header's "activities without a plan" and the history search.
 *
 * The rules are held to the letter first; then the service is driven through the paths that used to
 * leak — a seller with no employee record writing into somebody else's matrix, a closer writing for
 * anybody, a closer rewriting a past day, and an appointment cancelled by whoever sent its id.
 */

const company: MatrixScope = { level: 'company', me: 'emp-mgr', team: null };
const seller: MatrixScope = { level: 'self', me: 'emp-1', team: null };
const orphan: MatrixScope = { level: 'self', me: null, team: null };
const closer: MatrixScope = { level: 'team', me: 'emp-c', team: ['emp-c', 'emp-1', 'emp-2'] };
const loneCloser: MatrixScope = { level: 'team', me: 'emp-c', team: null };

describe('whose matrix — matrixTarget', () => {
  it('management may name anybody, and gets their own (or a default) when naming nobody', () => {
    expect(matrixTarget(company, 'emp-9')).toEqual({ employeeId: 'emp-9' });
    expect(matrixTarget(company)).toEqual({ employeeId: 'emp-mgr' });
    expect(matrixTarget({ ...company, me: null })).toEqual({ pickDefault: true });
  });

  it('a seller gets their own matrix and is refused anybody else, by name', () => {
    expect(matrixTarget(seller)).toEqual({ employeeId: 'emp-1' });
    expect(matrixTarget(seller, 'emp-1')).toEqual({ employeeId: 'emp-1' });
    expect(matrixTarget(seller, 'emp-2')).toEqual({ refused: NOT_ALLOWED_MESSAGE });
  });

  it('a login with no employee record is refused, never handed the id it sent (the old write leak)', () => {
    expect(matrixTarget(orphan, 'emp-2')).toEqual({ refused: NO_EMPLOYEE_MESSAGE });
    expect(matrixTarget(orphan)).toEqual({ refused: NO_EMPLOYEE_MESSAGE });
  });

  it('a closer may name their team and nobody else; with no team, only themselves', () => {
    expect(matrixTarget(closer, 'emp-2')).toEqual({ employeeId: 'emp-2' });
    expect(matrixTarget(closer)).toEqual({ employeeId: 'emp-c' });
    expect(matrixTarget(closer, 'emp-9')).toEqual({ refused: NOT_YOUR_TEAM_MESSAGE });
    expect(matrixTarget(loneCloser, 'emp-c')).toEqual({ employeeId: 'emp-c' });
    expect(matrixTarget(loneCloser, 'emp-1')).toEqual({ refused: NO_TEAM_MESSAGE });
  });

  it('a blank request is no request', () => {
    expect(matrixTarget(seller, '   ')).toEqual({ employeeId: 'emp-1' });
  });
});

describe('whose rows — inMatrixScope', () => {
  it('management touches anything', () => {
    expect(inMatrixScope(company, ['emp-9'])).toBe(true);
  });
  it('a seller only their own; a closer their team; nobody with no employee', () => {
    expect(inMatrixScope(seller, ['emp-1'])).toBe(true);
    expect(inMatrixScope(seller, ['emp-2'])).toBe(false);
    expect(inMatrixScope(closer, ['emp-2'])).toBe(true);
    expect(inMatrixScope(closer, ['emp-9'])).toBe(false);
    expect(inMatrixScope(loneCloser, ['emp-c'])).toBe(true);
    expect(inMatrixScope(loneCloser, ['emp-1'])).toBe(false);
    expect(inMatrixScope(orphan, ['emp-1', null])).toBe(false);
  });
  it('any one owner in scope is enough (an appointment has a seller, a closer and a creator)', () => {
    expect(inMatrixScope(seller, [null, 'emp-7', 'emp-1'])).toBe(true);
  });
});

describe('done without a plan — unplannedActivityIds', () => {
  const at = (iso: string) => new Date(iso);
  const act = (o: Partial<RecordedActivity> = {}): RecordedActivity => ({
    id: 'c1', agencyId: 'ag-1', date: '2026-12-09', activityType: 'call', status: 'done',
    createdAt: at('2026-12-09T05:00:00Z'), createdDay: '2026-12-09', fromAppointment: false, ...o,
  });
  const plan = (o: Partial<PlanEvidence> = {}): PlanEvidence => ({
    agencyId: 'ag-1', date: '2026-12-09', createdAt: at('2026-12-09T02:00:00Z'), ...o,
  });

  it('flags a done activity with no plan at all', () => {
    expect([...unplannedActivityIds([act()], [])]).toEqual(['c1']);
  });

  it('does not flag one planned BEFORE it', () => {
    expect(unplannedActivityIds([act()], [plan()]).size).toBe(0);
  });

  it('still flags it when the only plan was made AFTER it — the mirror syncVisitPlan writes, or a cover-up', () => {
    expect([...unplannedActivityIds([act()], [plan({ createdAt: at('2026-12-09T05:00:01Z') })])]).toEqual(['c1']);
  });

  it('a plan for another agency or another day does not count', () => {
    const plans = [plan({ agencyId: 'ag-2' }), plan({ date: '2026-12-08' })];
    expect([...unplannedActivityIds([act()], plans)]).toEqual(['c1']);
  });

  it('never flags what an appointment ticked: the appointment was the plan', () => {
    expect(unplannedActivityIds([act({ fromAppointment: true })], []).size).toBe(0);
  });

  it('never flags a P cell, or anything not done', () => {
    const rows = [
      act({ id: 'p', activityType: 'plan' }),
      act({ id: 'planned', status: 'planned' }),
      act({ id: 'cancelled', status: 'cancelled' }),
    ];
    expect(unplannedActivityIds(rows, []).size).toBe(0);
  });

  it('does not flag a cell put on the calendar on an earlier day than the day it is for', () => {
    expect(unplannedActivityIds([act({ createdDay: '2026-12-02', createdAt: at('2026-12-02T03:00:00Z') })], []).size).toBe(0);
  });
});

describe('history words — the same rule as the web search boxes', () => {
  it('every word must be found, in any order, case-insensitively', () => {
    expect(historyMatches(['Asian Capital Development', 'talked about Orientation'], historyWords('orientation asian'))).toBe(true);
    expect(historyMatches(['Asian Capital Development'], historyWords('asian bayside'))).toBe(false);
  });
  it('no words matches everything', () => {
    expect(historyMatches([null], historyWords('   '))).toBe(true);
  });
});

// ── the service, through the paths that used to leak ──────────────────────────────────────────────

const SELLER = { id: 'u-1', role: 'sales', activeRole: 'sales', employeeId: 'emp-1', name: 'One' } as any;
const ORPHAN = { id: 'u-x', role: 'sales', activeRole: 'sales', name: 'Nobody' } as any;
const CLOSER = { id: 'u-c', role: 'closer', activeRole: 'closer', employeeId: 'emp-c', name: 'Lead' } as any;
const MANAGER = { id: 'u-m', role: 'manager', activeRole: 'manager', employeeId: 'emp-mgr', name: 'Boss' } as any;

function visibility() {
  return {
    levelFor: jest.fn(async (u: any) => (u.role === 'closer' ? 'team' : 'self')),
    teamEmployeeIds: jest.fn(async () => ['emp-c', 'emp-1', 'emp-2']),
  } as any;
}

function db() {
  return {
    employee: {
      findFirst: jest.fn().mockResolvedValue(null),
      findUnique: jest.fn().mockResolvedValue({ id: 'emp-1', name: 'One', code: 'S1', userId: 'u-1' }),
      findMany: jest.fn().mockResolvedValue([]),
    },
    agency: { findUnique: jest.fn().mockResolvedValue(null), findMany: jest.fn().mockResolvedValue([]) },
    agencyActivityMark: {
      findUnique: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
      upsert: jest.fn().mockResolvedValue({ id: 'mk-1' }),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      update: jest.fn().mockResolvedValue({ id: 'mk-1', tags: [] }),
      delete: jest.fn().mockResolvedValue({}),
    },
    visitPlan: {
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockResolvedValue({ id: 'vp-new' }),
      update: jest.fn().mockResolvedValue({}),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    visitCheckin: { findFirst: jest.fn().mockResolvedValue(null) },
    appointment: {
      findUnique: jest.fn().mockResolvedValue({ saleId: 'u-9', closerId: null, createdById: 'u-9' }),
      findMany: jest.fn().mockResolvedValue([]),
      update: jest.fn().mockResolvedValue({ id: 'a-1' }),
    },
    agencyAssignment: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(1) },
    task: { findMany: jest.fn().mockResolvedValue([]) },
    taskAssignee: { findMany: jest.fn().mockResolvedValue([]) },
  } as any;
}

const make = (prisma: any) => new AgencyMatrixService(prisma, { save: jest.fn() } as any, { emitChange: jest.fn() } as any, visibility());
const FUTURE = '2099-01-15';
const PAST = '2020-01-15';
const markBody = (o: Record<string, unknown> = {}) => ({ agencyId: 'ag-1', date: FUTURE, activityType: 'call', status: 'done', ...o });

describe('writing a mark', () => {
  it('a login with no employee record can no longer write into somebody else\'s matrix', async () => {
    const prisma = db();
    await expect(make(prisma).upsertMark(ORPHAN, markBody({ employeeId: 'emp-2' }) as any)).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.agencyActivityMark.upsert).not.toHaveBeenCalled();
  });

  it('a seller naming another seller is refused, before anything is written', async () => {
    const prisma = db();
    await expect(make(prisma).upsertMark(SELLER, markBody({ employeeId: 'emp-2' }) as any)).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.agencyActivityMark.upsert).not.toHaveBeenCalled();
  });

  it('a closer writes for their team, and is refused for anybody outside it', async () => {
    const prisma = db();
    await make(prisma).upsertMark(CLOSER, markBody({ employeeId: 'emp-2' }) as any);
    expect(prisma.agencyActivityMark.upsert.mock.calls[0][0].create.employeeId).toBe('emp-2');

    const other = db();
    await expect(make(other).upsertMark(CLOSER, markBody({ employeeId: 'emp-9' }) as any)).rejects.toBeInstanceOf(ForbiddenException);
    expect(other.agencyActivityMark.upsert).not.toHaveBeenCalled();
  });

  it('a closer is held to the past-day lock; management is not', async () => {
    const prisma = db();
    await expect(make(prisma).upsertMark(CLOSER, markBody({ employeeId: 'emp-2', date: PAST }) as any)).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.agencyActivityMark.upsert).not.toHaveBeenCalled();

    const mgr = db();
    await make(mgr).upsertMark(MANAGER, markBody({ employeeId: 'emp-2', date: PAST }) as any);
    expect(mgr.agencyActivityMark.upsert).toHaveBeenCalled();
  });

  it('substitute and reschedule follow the same rule', async () => {
    const prisma = db();
    const svc = make(prisma);
    await expect(svc.substitute(SELLER, { employeeId: 'emp-2', date: FUTURE, fromAgencyId: 'a', toAgencyId: 'b' })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.reschedulePlan(CLOSER, { employeeId: 'emp-9', agencyId: 'a', date: '2099-01-10', toDate: '2099-01-12' })).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.agencyActivityMark.upsert).not.toHaveBeenCalled();
  });
});

describe('reading the grid', () => {
  it('a seller naming another seller is refused, not shown their own matrix under the other name', async () => {
    await expect(make(db()).getMatrix(SELLER, { employeeId: 'emp-2', start: FUTURE })).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('removing and tagging', () => {
  it('an appointment cell is cancelled only by somebody whose matrix it is on', async () => {
    const prisma = db();
    // the appointment belongs to u-9, whose employee is emp-9 — outside a seller's and a closer's scope
    prisma.employee.findMany.mockResolvedValue([{ id: 'emp-9' }]);
    await expect(make(prisma).removeMark(SELLER, 'ap:a-1')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(make(prisma).removeMark(CLOSER, 'ap:a-1')).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.appointment.update).not.toHaveBeenCalled();

    prisma.employee.findMany.mockResolvedValue([{ id: 'emp-2' }]); // a closer's team member
    await make(prisma).removeMark(CLOSER, 'ap:a-1');
    expect(prisma.appointment.update).toHaveBeenCalledWith({ where: { id: 'a-1' }, data: { status: 'cancelled' } });
  });

  it('a closer may no longer delete or tag a mark outside their team', async () => {
    const prisma = db();
    prisma.agencyActivityMark.findUnique.mockResolvedValue({
      id: 'mk-1', agencyId: 'ag-1', employeeId: 'emp-9', date: new Date(`${FUTURE}T00:00:00Z`), activityType: 'line', status: 'done', tags: [],
    });
    await expect(make(prisma).removeMark(CLOSER, 'mk-1')).rejects.toThrow('permission');
    await expect(make(prisma).updateTags(CLOSER, 'mk-1', ['report'])).rejects.toThrow('permission');
    expect(prisma.agencyActivityMark.delete).not.toHaveBeenCalled();
    expect(prisma.agencyActivityMark.update).not.toHaveBeenCalled();
  });
});

describe('history search', () => {
  it('refuses a window that runs backwards or is longer than a year', async () => {
    const svc = make(db());
    await expect(svc.history(SELLER, { from: '2026-12-09', to: '2026-12-01' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.history(SELLER, { from: '2024-01-01', to: '2026-12-01' })).rejects.toThrow(String(HISTORY_MAX_DAYS));
  });

  it('is scoped like the grid: a seller cannot search another seller', async () => {
    await expect(make(db()).history(SELLER, { employeeId: 'emp-2' })).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('finds past activities by agency name or by a word on the cell, newest first, and flags the unplanned one', async () => {
    const prisma = db();
    const mark = (id: string, agencyId: string, date: string, type: string, note: string | null, createdAt: string) => ({
      id, agencyId, employeeId: 'emp-1', date: new Date(`${date}T00:00:00Z`), activityType: type, status: 'done', note,
      reason: null, purpose: null, customerName: null, tags: [], latitude: null, longitude: null, photoUrl: null,
      substituteForId: null, preCheck: null, createdAt: new Date(createdAt),
    });
    prisma.agencyActivityMark.findMany.mockResolvedValue([
      mark('m-old', 'ag-1', '2026-11-02', 'call', 'asked about the promotion', '2026-11-02T04:00:00Z'),
      mark('m-p', 'ag-1', '2026-11-20', 'plan', null, '2026-11-19T04:00:00Z'),
      mark('m-new', 'ag-1', '2026-11-20', 'visit', null, '2026-11-20T06:00:00Z'),
      mark('m-other', 'ag-2', '2026-11-21', 'line', 'nothing to see', '2026-11-21T06:00:00Z'),
    ]);
    prisma.agency.findMany.mockResolvedValue([
      { id: 'ag-1', code: 'A1', name: 'Asian Capital Development', phone: '098' },
      { id: 'ag-2', code: 'B1', name: 'Bayside Property', phone: '095' },
    ]);
    const svc = make(prisma);

    const byName = await svc.history(SELLER, { q: 'asian', from: '2026-11-01', to: '2026-11-30' });
    expect(byName.rows.map((r) => r.id)).toEqual(['m-p', 'm-new', 'm-old']);
    expect(byName.rows[0].agency?.name).toBe('Asian Capital Development');

    const byWord = await svc.history(SELLER, { q: 'promotion', from: '2026-11-01', to: '2026-11-30' });
    expect(byWord.rows.map((r) => r.id)).toEqual(['m-old']);

    // m-old and m-other had no plan; m-new had the P made the day before
    const unplanned = await svc.history(SELLER, { unplanned: 'true', from: '2026-11-01', to: '2026-11-30' });
    expect(unplanned.rows.map((r) => r.id)).toEqual(['m-other', 'm-old']);
    expect(unplanned.unplannedCount).toBe(2);
  });
});
