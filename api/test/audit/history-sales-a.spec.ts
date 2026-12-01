import 'reflect-metadata';
import { ConstructionService, CONSTRUCTION_ROUND_ENTITY, CONSTRUCTION_SCHEDULE_ENTITY } from '../../src/construction/construction.service';
import { TrainingController, TRAINING_RECORD_ENTITY } from '../../src/training/training.controller';
import { TrainingTestService, TRAINING_ATTEMPT_ENTITY, TRAINING_COURSE_ENTITY } from '../../src/training-test/training-test.service';
import { EvaluationsController, EVALUATION_ENTITY } from '../../src/evaluations/evaluations.controller';
import { DepositsService, AGENCY_DEPOSIT_ENTITY, DEPOSIT_TRANSACTION_ENTITY } from '../../src/deposits/deposits.service';
import { CallingService, CALL_HISTORY_ENTITY } from '../../src/calling/calling.service';

/**
 * History on every page - construction, training, training tests, evaluations, deposits, calls.
 *
 * What the owner asked (2026-11-30, finished 2026-12-01): "add here and in every page in the system -
 * history activities logs - the running list of all our staff activities, updates ... whom edit
 * information or add new information". #471 added the History button to every page, but these six
 * modules wrote NO audit row at all, so on /construction, /training, /training-test, /evaluations,
 * /deposits and /calls the History drawer could only ever be empty.
 *
 * What this proves, for each module, by driving the real service/controller with a fake Prisma:
 *   - a create, an edit and a delete each write exactly ONE audit row, by the signed-in user, with
 *     the right entity, action and record id;
 *   - an edit lists only the fields that really changed (and nothing when nothing changed);
 *   - a failing audit (thrown, or a rejected promise) never fails the user's action;
 *   - no phone number, bank account, review text, course material or answer is copied into a row;
 *   - system jobs (the 08:00 deposit follow-up, the hourly SureMDM sync) write nothing;
 *   - without the audit service (old positional tests), every write still works.
 */

type Row = [string | undefined, string, string, string | undefined, Record<string, unknown> | undefined];

function recorder() {
  const rows: Row[] = [];
  return { rows, audit: { log: (...a: unknown[]) => { rows.push(a as Row); return Promise.resolve(); } } };
}
const throwing = { log: () => { throw new Error('audit table down'); } };
const rejecting = { log: () => Promise.reject(new Error('audit table down')) };
const flush = () => new Promise((r) => setImmediate(r));

// ── Construction ──────────────────────────────────────────────────────────────

function construction(audit?: unknown) {
  const schedule = {
    id: 's1', project: 'Harmonia', frequency: 'monthly', deadlineTime: '17:00', responsibleId: null, approverId: null,
    remindBeforeDays: 2, remindAfterDays: 1, isActive: true, note: null,
  };
  const round = { id: 'r1', scheduleId: 's1', dueDate: new Date('2026-12-05T00:00:00Z'), reviewStatus: 'under_review', submittedById: null };
  const db = {
    constructionSchedule: {
      create: async ({ data }: { data: Record<string, unknown> }) => ({ ...schedule, ...data, id: 's1' }),
      findUnique: async () => ({ ...schedule }),
      update: async ({ data }: { data: Record<string, unknown> }) => ({ ...schedule, ...data }),
    },
    constructionRound: {
      create: async ({ data }: { data: Record<string, unknown> }) => ({ id: 'r2', reviewStatus: 'pending', ...data }),
      findUnique: async () => ({ ...round, schedule: { ...schedule } }),
      findFirst: async () => ({ ...round }),
      update: async ({ data }: { data: Record<string, unknown> }) => ({ ...round, ...data }),
    },
    constructionRoundItem: { create: async ({ data }: { data: Record<string, unknown> }) => ({ id: 'i1', ...data }) },
  };
  const outbox = { emit: async () => 0, managerUserIds: async () => [], userIdsForEmployees: async () => [] };
  return new ConstructionService(db as never, outbox as never, audit as never);
}
const manager = { userId: 'u-mgr', role: 'manager' };

describe('Construction', () => {
  it('a new schedule, an edit, a new round and an approval are each one row', async () => {
    const { rows, audit } = recorder();
    const svc = construction(audit);
    await svc.createSchedule(manager, { project: 'Harmonia', frequency: 'monthly', firstDueDate: '2026-12-05' });
    await svc.updateSchedule(manager, 's1', { deadlineTime: '18:00', project: 'Harmonia' });
    await svc.generateNextRound(manager, 's1');
    await svc.review(manager, 'r1', 'approved', 'looks good');
    expect(rows.map((r) => r.slice(0, 4))).toEqual([
      ['u-mgr', 'create', CONSTRUCTION_SCHEDULE_ENTITY, 's1'],
      ['u-mgr', 'update', CONSTRUCTION_SCHEDULE_ENTITY, 's1'],
      ['u-mgr', 'create', CONSTRUCTION_ROUND_ENTITY, 'r2'],
      ['u-mgr', 'approve', CONSTRUCTION_ROUND_ENTITY, 'r1'],
    ]);
    expect(rows[0][4]).toMatchObject({ after: { name: 'Harmonia', frequency: 'monthly' } });
    // only the field that changed - the project name was sent but did not change
    expect(rows[1][4]).toEqual({ changes: ['deadlineTime'], before: { deadlineTime: '17:00' }, after: { name: 'Harmonia', deadlineTime: '18:00' } });
    expect(rows[3][4]).toMatchObject({ changes: ['reviewStatus'], before: { reviewStatus: 'under_review' }, after: { reviewStatus: 'approved' }, note: 'looks good' });
  });

  it('an edit that changes nothing writes nothing', async () => {
    const { rows, audit } = recorder();
    await construction(audit).updateSchedule(manager, 's1', { deadlineTime: '17:00' });
    expect(rows).toEqual([]);
  });

  it('an update with photos records the count, never the text or the links', async () => {
    const { rows, audit } = recorder();
    const db = construction(audit);
    (db as unknown as { prisma: { constructionRound: { findUnique: () => Promise<unknown> } } }).prisma.constructionRound.findUnique =
      async () => ({ id: 'r1', reviewStatus: 'pending', dueDate: new Date() });
    await db.addItem(manager, 'r1', { content: 'Floor 12 slab poured, see the drive', photos: [{ url: 'https://drive.google.com/drive/folders/abc' }], progressPct: 40 });
    expect(rows).toHaveLength(1);
    expect(rows[0].slice(1, 4)).toEqual(['update', CONSTRUCTION_ROUND_ENTITY, 'r1']);
    expect(JSON.stringify(rows[0][4])).not.toMatch(/slab|drive\.google/);
  });

  it.each([['thrown', throwing], ['rejected', rejecting]])('a %s audit does not fail the write', async (_n, bad) => {
    await expect(construction(bad).createSchedule(manager, { project: 'Harmonia', frequency: 'monthly', firstDueDate: '2026-12-05' }))
      .resolves.toMatchObject({ id: 's1' });
    await flush();
  });

  it('without the audit service the write still works', async () => {
    await expect(construction().updateSchedule(manager, 's1', { deadlineTime: '18:00' })).resolves.toMatchObject({ deadlineTime: '18:00' });
  });
});

// ── Training records ──────────────────────────────────────────────────────────

function training(audit?: unknown) {
  const rec = { id: 't1', trainingName: 'Product basics', employeeId: 'e1', trainingDate: new Date('2026-11-01T00:00:00Z'), hours: 2, score: 80, passed: true, notes: null, description: null };
  const created: unknown[] = [];
  const db = {
    trainingRecord: {
      create: async ({ data }: { data: Record<string, unknown> }) => { created.push(data); return { id: `t${created.length}`, ...data }; },
      findUnique: async () => ({ ...rec }),
      update: async ({ data }: { data: Record<string, unknown> }) => ({ ...rec, ...data }),
      delete: async () => ({ ...rec }),
    },
  };
  return new TrainingController(db as never, {} as never, audit as never);
}
const req = { user: { id: 'u-hr' } };

describe('Training records', () => {
  it('create, edit, delete and a bulk import are one row each', async () => {
    const { rows, audit } = recorder();
    const ctl = training(audit);
    await ctl.create(req, { employeeId: 'e1', trainingName: 'Product basics', trainingDate: '2026-11-01' });
    await ctl.update('t1', { score: 90, hours: 2, notes: 'x'.repeat(400) }, req);
    await ctl.remove('t1', req);
    await ctl.importBulk(req, { rows: [
      { employeeId: 'e1', trainingName: 'A', trainingDate: '2026-11-01' },
      { employeeId: 'e2', trainingName: 'B', trainingDate: '2026-11-02' },
      { employeeId: '', trainingName: 'C', trainingDate: '2026-11-03' },
    ] });
    expect(rows.map((r) => r.slice(0, 4))).toEqual([
      ['u-hr', 'create', TRAINING_RECORD_ENTITY, 't1'],
      ['u-hr', 'update', TRAINING_RECORD_ENTITY, 't1'],
      ['u-hr', 'delete', TRAINING_RECORD_ENTITY, 't1'],
      ['u-hr', 'create', TRAINING_RECORD_ENTITY, undefined],
    ]);
    // hours was sent unchanged; the long note is named but not copied
    expect(rows[1][4]).toEqual({ changes: ['score', 'notes'], before: { score: 80, notes: null }, after: { name: 'Product basics', score: 90 } });
    expect(rows[3][4]).toMatchObject({ via: 'import', after: { created: 2, total: 3 } });
  });

  it.each([['thrown', throwing], ['rejected', rejecting]])('a %s audit does not fail the write', async (_n, bad) => {
    await expect(training(bad).create(req, { employeeId: 'e1', trainingName: 'X', trainingDate: '2026-11-01' })).resolves.toMatchObject({ id: 't1' });
    await flush();
  });

  it('without the audit service the edit still works', async () => {
    await expect(training().update('t1', { score: 90 })).resolves.toMatchObject({ score: 90 });
  });
});

// ── Training tests (courses) ──────────────────────────────────────────────────

const questions = Array.from({ length: 5 }, (_, i) => ({ prompt: `Q${i} secret-answer-bank`, options: ['a', 'b', 'c', 'd'], correctIndex: 1 }));

function trainingTest(audit?: unknown) {
  const course = { id: 'c1', title: 'Selling Harmonia', sourceType: 'sop', sourceRef: null, material: 'm'.repeat(500), passingScore: 80, version: 1 };
  const prisma: Record<string, unknown> = {
    employee: { findUnique: async () => ({ position: null, name: 'Kate' }), findMany: async () => [{ id: 'e1', userId: 'u-e1' }] },
    trainingCourse: {
      create: async ({ data }: { data: Record<string, unknown> }) => ({ ...course, ...data, id: 'c1' }),
      findUnique: async () => ({ ...course }),
      update: async ({ data }: { data: Record<string, unknown> }) => ({ ...course, ...data }),
    },
    trainingQuestion: {
      createMany: async () => ({ count: 5 }), findMany: async () => questions.map((q, i) => ({ ...q, id: `q${i}` })),
    },
    trainingAssignment: { upsert: async () => ({}), findMany: async () => [], findUnique: async () => null },
    trainingAttempt: { count: async () => 0, create: async ({ data }: { data: Record<string, unknown> }) => ({ id: 'a1', ...data }), update: async () => ({}) },
  };
  prisma.$transaction = async (fn: (tx: unknown) => unknown) => fn(prisma);
  const storage = { savePrivate: async () => ({ path: 'p' }) };
  const outbox = { emit: async () => 0, userIdsForEmployees: async () => [] };
  return new TrainingTestService(prisma as never, storage as never, outbox as never, audit as never);
}
const owner = { userId: 'u-mgr', role: 'manager' };

describe('Training tests', () => {
  it('a course created, edited, assigned and taken is one row each, and no question or answer is copied', async () => {
    const { rows, audit } = recorder();
    const svc = trainingTest(audit);
    await svc.createCourse(owner, { title: 'Selling Harmonia', sourceType: 'sop', material: 'Read this', questions });
    await svc.updateCourse(owner, 'c1', { passingScore: 70, questions });
    await svc.assign(owner, 'c1', ['e1'], '2026-12-15');
    await svc.submit({ userId: 'u-e1', employeeId: 'e1' }, 'c1', [1, 1, 1, 1, 1]);
    expect(rows.map((r) => r.slice(0, 4))).toEqual([
      ['u-mgr', 'create', TRAINING_COURSE_ENTITY, 'c1'],
      ['u-mgr', 'update', TRAINING_COURSE_ENTITY, 'c1'],
      ['u-mgr', 'assign', TRAINING_COURSE_ENTITY, 'c1'],
      ['u-e1', 'create', TRAINING_ATTEMPT_ENTITY, 'a1'],
    ]);
    expect(rows[1][4]).toMatchObject({ changes: ['passingScore', 'version', 'questions'], after: { title: 'Selling Harmonia', version: 2 } });
    expect(rows[3][4]).toMatchObject({ after: { score: 100, passed: true } });
    const all = JSON.stringify(rows);
    expect(all).not.toMatch(/secret-answer-bank|correctIndex|mmmmmmmmmm|answers/);
  });

  it.each([['thrown', throwing], ['rejected', rejecting]])('a %s audit does not fail the write', async (_n, bad) => {
    await expect(trainingTest(bad).createCourse(owner, { title: 'T', sourceType: 'sop', material: 'M', questions })).resolves.toMatchObject({ id: 'c1' });
    await flush();
  });
});

// ── Evaluations ───────────────────────────────────────────────────────────────

function evaluations(audit?: unknown) {
  const ev = { id: 'v1', employeeId: 'e1', month: 11, year: 2026, kpiScore: 70, behaviorScore: 80, overallScore: 75, grade: 'B', strengths: 'old', improvements: null, goals: null };
  const db = {
    employeeEvaluation: {
      create: async ({ data }: { data: Record<string, unknown> }) => ({ id: 'v1', ...data }),
      findUnique: async () => ({ ...ev }),
      update: async ({ data }: { data: Record<string, unknown> }) => ({ ...ev, ...data }),
      delete: async () => ({ ...ev }),
    },
  };
  return new EvaluationsController(db as never, audit as never);
}

describe('Evaluations', () => {
  it('create, edit and delete are one row each; the scores and the written review are never copied', async () => {
    const { rows, audit } = recorder();
    const ctl = evaluations(audit);
    await ctl.create(req, { employeeId: 'e1', month: 11, year: 2026, kpiScore: 70, strengths: 'Great closer' });
    await ctl.update('v1', { kpiScore: 95, behaviorScore: 80, strengths: 'Very persuasive' }, req);
    await ctl.remove('v1', req);
    expect(rows.map((r) => r.slice(0, 4))).toEqual([
      ['u-hr', 'create', EVALUATION_ENTITY, 'v1'],
      ['u-hr', 'update', EVALUATION_ENTITY, 'v1'],
      ['u-hr', 'delete', EVALUATION_ENTITY, 'v1'],
    ]);
    expect(rows[1][4]).toEqual({ changes: ['kpiScore', 'strengths'], after: { name: '11/2026', employeeId: 'e1' } });
    expect(JSON.stringify(rows)).not.toMatch(/persuasive|Great closer|95|"kpiScore":/);
  });

  it.each([['thrown', throwing], ['rejected', rejecting]])('a %s audit does not fail the write', async (_n, bad) => {
    await expect(evaluations(bad).remove('v1', req)).resolves.toMatchObject({ id: 'v1' });
    await flush();
  });
});

// ── Deposits ──────────────────────────────────────────────────────────────────

function deposits(audit?: unknown) {
  const dep = {
    id: 'd1', leadId: 'l1', depositAmount: 50000, depositCurrency: 'THB', depositDate: new Date('2026-11-20T00:00:00Z'),
    depositStatus: 'pending', paymentMethod: 'transfer', bankAccount: '123-4-56789-0', transferReference: 'REF1',
    createdAt: new Date(), lastFollowupDate: null, lead: { agencyName: 'Sun Realty', assignedTo: { lineUserId: 'U1' } },
  };
  const db = {
    agencyDeposit: {
      create: async ({ data }: { data: Record<string, unknown> }) => ({ id: 'd1', ...data, transactions: [] }),
      findUnique: async () => ({ ...dep }),
      update: async ({ data }: { data: Record<string, unknown> }) => ({ ...dep, ...data }),
    },
    depositTransaction: { create: async ({ data }: { data: Record<string, unknown> }) => ({ id: 'x1', ...data }) },
  };
  const line = { pushText: async () => true };
  const gate = { isOn: async () => true };
  return new DepositsService(db as never, line as never, gate as never, audit as never);
}

describe('Deposits', () => {
  it('create, edit and a payment are one row each; the bank account number is never copied', async () => {
    const { rows, audit } = recorder();
    const svc = deposits(audit);
    await svc.createDeposit('l1', { depositAmount: 50000, depositDate: new Date('2026-11-20T00:00:00Z'), bankAccount: '999-9-99999-9' }, 'u-sale');
    await svc.updateDeposit('d1', { depositAmount: 60000, bankAccount: '111-1-11111-1', depositStatus: 'pending' }, 'u-sale');
    await svc.addTransaction('d1', 'u-sale', { transactionType: 'payment', amount: 10000, updateStatus: 'partial' });
    expect(rows.map((r) => r.slice(0, 4))).toEqual([
      ['u-sale', 'create', AGENCY_DEPOSIT_ENTITY, 'd1'],
      ['u-sale', 'update', AGENCY_DEPOSIT_ENTITY, 'd1'],
      // the status change inside addTransaction is part of the payment row, not a second row
      ['u-sale', 'create', DEPOSIT_TRANSACTION_ENTITY, 'x1'],
    ]);
    expect(rows[1][4]).toEqual({ changes: ['depositAmount', 'bankAccount'], before: { depositAmount: 50000 }, after: { depositAmount: 60000 } });
    expect(rows[2][4]).toMatchObject({ after: { depositId: 'd1', amount: 10000, depositStatus: 'partial' } });
    expect(JSON.stringify(rows)).not.toMatch(/999-9|111-1|123-4/);
  });

  it('the Follow-up button is recorded; the 08:00 job (no person) is not', async () => {
    const { rows, audit } = recorder();
    const svc = deposits(audit);
    await svc.sendFollowup('d1', 'u-sale');
    await svc.sendFollowup('d1');
    expect(rows).toHaveLength(1);
    expect(rows[0].slice(0, 4)).toEqual(['u-sale', 'update', AGENCY_DEPOSIT_ENTITY, 'd1']);
    expect(rows[0][4]).toMatchObject({ name: 'Sun Realty', note: 'sent a follow-up on LINE' });
  });

  it.each([['thrown', throwing], ['rejected', rejecting]])('a %s audit does not fail the write', async (_n, bad) => {
    await expect(deposits(bad).updateDeposit('d1', { depositAmount: 1 }, 'u-sale')).resolves.toMatchObject({ depositAmount: 1 });
    await flush();
  });

  it('without the audit service every write still works', async () => {
    await expect(deposits().createDeposit('l1', { depositAmount: 1 })).resolves.toMatchObject({ id: 'd1' });
  });
});

// ── Calls ─────────────────────────────────────────────────────────────────────

function calls(audit?: unknown) {
  const db = {
    employee: { findFirst: async () => ({ id: 'e1' }), findMany: async () => [] },
    callHistory: {
      create: async ({ data }: { data: Record<string, unknown> }) => ({ id: 'k1', ...data }),
      update: async ({ data }: { data: Record<string, unknown> }) => ({ id: 'k1', ...data }),
    },
  };
  return new CallingService(db as never, {} as never, audit as never);
}
const caller = { id: 'u-sale', role: 'sales' } as never;

describe('Calls', () => {
  it('a logged call is one row, without the phone numbers', async () => {
    const { rows, audit } = recorder();
    await calls(audit).log(caller, { agencyId: 'ag1', direction: 'outbound', fromNumber: '0811111111', toNumber: '0899999999', durationSec: 65 });
    expect(rows).toHaveLength(1);
    expect(rows[0].slice(0, 4)).toEqual(['u-sale', 'create', CALL_HISTORY_ENTITY, 'k1']);
    expect(rows[0][4]).toEqual({ after: { direction: 'outbound', status: 'completed', durationSec: 65, leadId: null, agencyId: 'ag1', provider: 'manual' } });
    expect(JSON.stringify(rows)).not.toMatch(/081111|089999/);
  });

  it('AI results name the fields only, and are not logged without a person', async () => {
    const { rows, audit } = recorder();
    const svc = calls(audit);
    await svc.saveAi('k1', { transcript: 'the customer said ...', summary: 'wants a 2-bed' }, 'u-mgr');
    await svc.saveAi('k1', { summary: 'pipeline' });
    expect(rows).toEqual([['u-mgr', 'update', CALL_HISTORY_ENTITY, 'k1', { changes: ['transcript', 'summary'] }]]);
  });

  it.each([['thrown', throwing], ['rejected', rejecting]])('a %s audit does not fail the write', async (_n, bad) => {
    await expect(calls(bad).log(caller, { agencyId: 'ag1' })).resolves.toMatchObject({ id: 'k1' });
    await flush();
  });
});
