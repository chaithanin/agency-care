import { readFileSync } from 'fs';
import { join } from 'path';
import {
  NEW_AGENCY_STAGES, ONBOARDING_AUTO_TASKS, autoStartSkip, autoTaskPlan, autoTaskTitle, dueDay, skipStillApplies,
  sellerFor,
} from '../../src/agency-onboarding/onboarding-auto.rules';
import { AgencyOnboardingService } from '../../src/agency-onboarding/agency-onboarding.service';

/**
 * A new agency reaches the Onboarding page by itself, with its seller and its tasks (owner,
 * 2026-11-17).
 *
 * Three pieces of this already existed and none of them reached the page: an assignment hook
 * writing to a table no screen reads, an approval step raising four tasks about an onboarding
 * that did not exist, and nothing at all for an agency created directly or uploaded. They are
 * joined here behind one entry point. See onboarding-auto.rules.ts for the full account.
 */

type Row = Record<string, any>;

// ─── the rules ────────────────────────────────────────────────────────────────

describe('which agencies are put on the page', () => {
  it('an ordinary new agency is', () => {
    expect(autoStartSkip({ approvalStatus: 'active', dataScope: 'operational' })).toBeNull();
    expect(autoStartSkip({ approvalStatus: 'approved' })).toBeNull();
    expect(autoStartSkip({})).toBeNull();
  });

  it('one carried over from the previous system is not', () => {
    // It has been trading with the company for years. Onboarding it would bury the page.
    expect(autoStartSkip({ approvalStatus: 'active', dataScope: 'legacy' })).toBe('legacy');
  });

  it('a draft, or one still waiting for approval, starts at approval instead', () => {
    expect(autoStartSkip({ approvalStatus: 'draft' })).toBe('awaiting_approval');
    expect(autoStartSkip({ approvalStatus: 'pending_approval' })).toBe('awaiting_approval');
  });
});

describe('who it belongs to', () => {
  it('the assigned seller first, then whoever added the agency', () => {
    expect(sellerFor({ addedById: 'emp-adder' }, ['emp-seller'])).toBe('emp-seller');
    expect(sellerFor({ addedById: 'emp-adder' }, [])).toBe('emp-adder');
    expect(sellerFor({ addedById: 'emp-adder' }, [null, undefined])).toBe('emp-adder');
  });

  it('nobody, when there is neither — rather than a guess', () => {
    expect(sellerFor({ addedById: null }, [])).toBeNull();
  });
});

describe('the tasks', () => {
  it('are the four that approval always raised, worded the same', () => {
    expect(ONBOARDING_AUTO_TASKS.map((t) => autoTaskTitle(t, 'Baan Dee'))).toEqual([
      '[Onboarding] First introductory visit — Baan Dee',
      '[Onboarding] Send project materials/catalog — Baan Dee',
      '[Onboarding] Follow-up call 1 week after Approve — Baan Dee',
      '[Onboarding] Schedule customer Orientation — Baan Dee',
    ]);
    expect(ONBOARDING_AUTO_TASKS.map((t) => t.dueInDays)).toEqual([7, 3, 14, 21]);
  });

  it('are due on a business DAY, with no clock in the arithmetic', () => {
    expect(dueDay('2026-11-17', 3)).toBe('2026-11-20');
    expect(dueDay('2026-11-28', 7)).toBe('2026-12-05'); // across a month end
    expect(dueDay('2026-12-29', 7)).toBe('2027-01-05'); // across a year end
    expect(dueDay('2026-11-17', 0)).toBe('2026-11-17');
  });
});

describe('what to do about the tasks', () => {
  const t = (over: Row = {}) => ({ id: 't1', status: 'pending', assignedToId: 'emp-a', ...over });

  it('raises them once the onboarding has a seller and has never had any', () => {
    expect(autoTaskPlan({ employeeId: 'emp-a' }, [])).toEqual({ create: true, move: [] });
  });

  it('raises nothing while there is nobody to give them to', () => {
    expect(autoTaskPlan({ employeeId: null }, [])).toEqual({ create: false, move: [] });
  });

  it('does not raise a second set, even when every one of the first is finished', () => {
    // Otherwise finishing the four and then reassigning the seller hands the new person a fresh
    // set of work that was already done.
    const done = [t({ status: 'done' }), t({ id: 't2', status: 'cancelled' })];
    expect(autoTaskPlan({ employeeId: 'emp-b' }, done)).toEqual({ create: false, move: [] });
  });

  it('moves the open ones when the seller changes, and leaves finished ones where they were', () => {
    const rows = [t(), t({ id: 't2', status: 'done' }), t({ id: 't3', status: 'in_progress' })];
    expect(autoTaskPlan({ employeeId: 'emp-b' }, rows)).toEqual({ create: false, move: ['t1', 't3'] });
  });

  it('moves nothing when they are already with the seller', () => {
    expect(autoTaskPlan({ employeeId: 'emp-a' }, [t()])).toEqual({ create: false, move: [] });
  });

  it('a FINISHED onboarding changes nothing — it does not cancel what is still open', () => {
    // The paperwork can be complete on day five while the orientation is not due until day
    // twenty-one. Cancelling it because a different checklist was ticked deletes real work.
    expect(autoTaskPlan({ employeeId: 'emp-b', completedAt: new Date() }, [t()])).toEqual({ create: false, move: [] });
    expect(autoTaskPlan({ employeeId: 'emp-a', completedAt: new Date() }, [])).toEqual({ create: false, move: [] });
  });
});

// ─── the service ──────────────────────────────────────────────────────────────

function make(opts: { agency?: Row | null; row?: Row | null; tasks?: Row[] } = {}) {
  const state = {
    row: opts.row === undefined ? null : opts.row,
    createdRows: [] as Row[], rowUpdates: [] as Row[], createdTasks: [] as Row[], moved: [] as Row[],
  };
  const agency = opts.agency === undefined
    ? { id: 'ag1', name: 'Baan Dee', approvalStatus: 'active', dataScope: 'operational', pipelineStage: 'active', addedById: null, assignments: [{ employeeId: 'emp-seller' }] }
    : opts.agency;
  const prisma = {
    agency: { findUnique: async () => agency },
    agencyOnboardingPhase: {
      findUnique: async () => state.row,
      create: async (a: { data: Row }) => { state.createdRows.push(a.data); state.row = { ...a.data, completedAt: null }; return state.row; },
      update: async (a: { data: Row }) => { state.rowUpdates.push(a.data); state.row = { ...state.row, ...a.data }; return state.row; },
    },
    task: {
      findMany: async () => opts.tasks ?? [],
      createMany: async (a: { data: Row[] }) => { state.createdTasks.push(...a.data); return { count: a.data.length }; },
      updateMany: async (a: Row) => { state.moved.push(a); return { count: 1 }; },
    },
  };
  const svc = new AgencyOnboardingService(prisma as never, { log: async () => {} } as never);
  return { svc, state };
}

describe('autoStart', () => {
  it('creates the onboarding, with the agency\'s seller on it', async () => {
    const { svc, state } = make();
    const res = await svc.autoStart('ag1', 'u-creator');
    expect(res).toEqual({ started: true });
    expect(state.createdRows).toEqual([{ agencyId: 'ag1', employeeId: 'emp-seller', createdById: 'u-creator' }]);
  });

  it('and raises the four tasks for that seller, tied to the onboarding', async () => {
    const { svc, state } = make();
    await svc.autoStart('ag1', 'u-creator');
    expect(state.createdTasks).toHaveLength(4);
    for (const task of state.createdTasks) {
      // `onboardingId` is the whole point: the approval flow used to raise these with an agency
      // and nothing else, so they could not be listed on the onboarding or opened from it.
      expect(task).toMatchObject({ onboardingId: 'ag1', agencyId: 'ag1', assignedToId: 'emp-seller', assigneeIds: ['emp-seller'], type: 'auto', status: 'pending' });
      expect(task.dueDate).toBeInstanceOf(Date);
      expect((task.dueDate as Date).toISOString()).toMatch(/T00:00:00\.000Z$/); // a day, not a moment
    }
  });

  it('with no seller it still appears on the page, and waits for one before raising work', async () => {
    const { svc, state } = make({ agency: { id: 'ag1', name: 'X', approvalStatus: 'active', dataScope: 'operational', pipelineStage: 'active', addedById: null, assignments: [] } });
    await svc.autoStart('ag1');
    expect(state.createdRows).toEqual([{ agencyId: 'ag1', employeeId: null, createdById: null }]);
    expect(state.createdTasks).toHaveLength(0);
  });

  it('a legacy agency is left alone entirely', async () => {
    const { svc, state } = make({ agency: { id: 'ag1', name: 'Old', approvalStatus: 'active', dataScope: 'legacy', addedById: null, assignments: [] } });
    expect(await svc.autoStart('ag1')).toEqual({ started: false, reason: 'legacy' });
    expect(state.createdRows).toHaveLength(0);
    expect(state.createdTasks).toHaveLength(0);
  });

  it('a draft is left for approval to start', async () => {
    const { svc, state } = make({ agency: { id: 'ag1', name: 'D', approvalStatus: 'draft', dataScope: 'operational', addedById: 'emp-x', assignments: [] } });
    expect(await svc.autoStart('ag1')).toEqual({ started: false, reason: 'awaiting_approval' });
    expect(state.createdRows).toHaveLength(0);
  });

  it('running it twice does not make a second onboarding or a second set of tasks', async () => {
    const existing = [{ id: 't1', status: 'pending', assignedToId: 'emp-seller', onboardingId: 'ag1' }];
    const { svc, state } = make({ row: { agencyId: 'ag1', employeeId: 'emp-seller', completedAt: null }, tasks: existing });
    expect(await svc.autoStart('ag1')).toEqual({ started: false });
    expect(state.createdRows).toHaveLength(0);
    expect(state.createdTasks).toHaveLength(0);
    expect(state.moved).toHaveLength(0);
  });

  it('fills an empty seat, but NEVER replaces a seller who is already there', async () => {
    const empty = make({ row: { agencyId: 'ag1', employeeId: null, completedAt: null } });
    await empty.svc.autoStart('ag1');
    expect(empty.state.rowUpdates).toEqual([{ employeeId: 'emp-seller' }]);

    // A manager chose the account manager by hand. An assignment row changing must not undo it.
    const taken = make({ row: { agencyId: 'ag1', employeeId: 'emp-chosen', completedAt: null }, tasks: [{ id: 't1', status: 'pending', assignedToId: 'emp-chosen' }] });
    await taken.svc.autoStart('ag1');
    expect(taken.state.rowUpdates).toHaveLength(0);
  });

  it('a finished onboarding is not reopened or re-seated', async () => {
    const { svc, state } = make({ row: { agencyId: 'ag1', employeeId: null, completedAt: new Date() } });
    await svc.autoStart('ag1');
    expect(state.rowUpdates).toHaveLength(0);
    expect(state.createdTasks).toHaveLength(0);
  });

  it('an agency that does not exist is reported, not thrown', async () => {
    const { svc } = make({ agency: null });
    expect(await svc.autoStart('gone')).toEqual({ started: false, reason: 'not_found' });
  });
});

describe('when a seller is assigned to an agency', () => {
  it('an open onboarding with nobody on it gets them', async () => {
    const { svc, state } = make({ row: { agencyId: 'ag1', employeeId: null, completedAt: null } });
    await svc.onSellerAssigned('ag1', 'u-mgr');
    expect(state.rowUpdates).toEqual([{ employeeId: 'emp-seller' }]);
    expect(state.createdTasks).toHaveLength(4);
  });

  it('a new agency without an onboarding gets one', async () => {
    for (const pipelineStage of NEW_AGENCY_STAGES) {
      const { svc, state } = make({ agency: { id: 'ag1', name: 'N', approvalStatus: 'active', dataScope: 'operational', pipelineStage, addedById: null, assignments: [{ employeeId: 'emp-seller' }] } });
      await svc.onSellerAssigned('ag1');
      expect(state.createdRows).toHaveLength(1);
    }
  });

  it('an established agency being reassigned does NOT', async () => {
    // Moving a five-year-old agency to another seller must not open an onboarding for it.
    const { svc, state } = make(); // pipelineStage: 'active', no row
    await svc.onSellerAssigned('ag1');
    expect(state.createdRows).toHaveLength(0);
    expect(state.createdTasks).toHaveLength(0);
  });

  it('a finished onboarding is left alone', async () => {
    const { svc, state } = make({ row: { agencyId: 'ag1', employeeId: 'emp-old', completedAt: new Date() } });
    await svc.onSellerAssigned('ag1');
    expect(state.rowUpdates).toHaveLength(0);
    expect(state.createdTasks).toHaveLength(0);
  });
});

describe('the tasks follow the onboarding', () => {
  it('reassigning moves the open ones to the new seller', async () => {
    const { svc, state } = make({
      row: { agencyId: 'ag1', employeeId: 'emp-new', completedAt: null },
      tasks: [
        { id: 't1', status: 'pending', assignedToId: 'emp-old', onboardingId: 'ag1' },
        { id: 't2', status: 'done', assignedToId: 'emp-old', onboardingId: 'ag1' },
      ],
    });
    await svc.syncAutoTasks('ag1');
    expect(state.moved).toHaveLength(1);
    expect(state.moved[0].where).toEqual({ id: { in: ['t1'] } });
    expect(state.moved[0].data).toEqual({ assignedToId: 'emp-new', assigneeIds: ['emp-new'] });
    expect(state.createdTasks).toHaveLength(0);
  });
});

// ─── every door leads to the one entry point ──────────────────────────────────

describe('the callers', () => {
  const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');
  const AGENCY = SRC('agency', 'agency.service.ts');
  const ASSIGN = SRC('assignment', 'assignment.service.ts');
  const ONB = SRC('agency-onboarding', 'agency-onboarding.service.ts');

  it('creating, uploading and approving an agency all go through autoStart', () => {
    expect((AGENCY.match(/this\.onboardingAuto\?\.autoStart\(/g) ?? [])).toHaveLength(3);
    expect(AGENCY).toContain('autoStart(agency.id, userId)');           // the form
    expect(AGENCY).toContain('autoStart(made.id)');                     // a bulk upload, created rows only
    expect(AGENCY).toContain('autoStart(id, userId)');                  // approval
  });

  it('approval no longer raises its own four tasks beside the shared ones', () => {
    // Two lists of onboarding tasks is how an agency gets eight.
    expect(AGENCY).not.toContain('const onboardingTasks = [');
    expect(AGENCY).not.toContain('[Onboarding] First introductory visit');
  });

  it('the Venio master import does NOT start onboardings', () => {
    // Those are the company's existing agencies arriving from the previous system.
    const i = AGENCY.indexOf('async importMaster(');
    const j = AGENCY.indexOf('\n  async ', i + 10);
    expect(i).toBeGreaterThan(-1);
    expect(AGENCY.slice(i, j)).not.toContain('autoStart');
  });

  it('a failure is logged and never fails the save it follows', () => {
    // The agency has been created by then; a 500 would report a failure for a save that worked.
    expect(AGENCY).toContain('onboarding autoStart(${agency.id}) failed');
    expect(ASSIGN).toContain('onboarding onSellerAssigned(${agencyId}) failed');
    // And not swallowed in silence, which is what hid the old call for weeks. Scoped to THIS
    // call: the file has other best-effort catches that are none of this change's business.
    const i = ASSIGN.indexOf('this.onboarding.onSellerAssigned(');
    expect(ASSIGN.slice(i, i + 120)).toContain('.catch((e) =>');
    expect(ASSIGN.slice(i, i + 120)).not.toContain('.catch(() => {})');
  });

  it('assignment calls the LIVE onboarding service, not the one that writes a dead table', () => {
    expect(ASSIGN).toContain("import { AgencyOnboardingService } from '../agency-onboarding/agency-onboarding.service';");
    expect(ASSIGN).toContain('this.onboarding.onSellerAssigned(agencyId, userId)');
    expect(ASSIGN).not.toContain("from '../onboarding/onboarding.service'");
    expect(ASSIGN).not.toContain('this.onboarding.start(');
  });

  it('choosing the seller by hand on the onboarding keeps its tasks with them too', () => {
    const i = ONB.indexOf('async assignSeller(');
    expect(ONB.slice(i, ONB.indexOf('\n  }', i))).toContain('await this.syncAutoTasks(agencyId);');
  });
});

// ─── an onboarding a person opened (2026-11-18) ───────────────────────────────

describe('a reason to skip is a reason not to OPEN one', () => {
  /**
   * `legacy` and `awaiting_approval` say the system should not open an onboarding. The same
   * check ran for onboardings that were already open, so one started by hand on a legacy agency
   * never had its seat filled when the agency was given a seller. Both open onboardings on
   * production were in that state the day this was found.
   */
  const legacy = (over: Row = {}) => ({
    id: 'ag1', name: 'Old Friend', approvalStatus: 'active', dataScope: 'legacy', pipelineStage: 'active',
    addedById: null, assignments: [{ employeeId: 'emp-seller' }], ...over,
  });

  it('the rule: it stands with no onboarding and with a finished one, not with an open one', () => {
    expect(skipStillApplies(null)).toBe(true);
    expect(skipStillApplies(undefined)).toBe(true);
    expect(skipStillApplies({ completedAt: new Date() })).toBe(true);
    expect(skipStillApplies({ completedAt: null })).toBe(false);
    expect(skipStillApplies({})).toBe(false);
  });

  it('a legacy agency with an OPEN, sellerless onboarding gets its seller and its tasks', async () => {
    const { svc, state } = make({ agency: legacy(), row: { agencyId: 'ag1', employeeId: null, completedAt: null } });
    expect(await svc.autoStart('ag1', 'u-mgr')).toEqual({ started: false });
    expect(state.rowUpdates).toEqual([{ employeeId: 'emp-seller' }]);
    expect(state.createdTasks).toHaveLength(4);
    expect(state.createdRows).toHaveLength(0);
  });

  it('control: the same legacy agency with NO onboarding is still left alone', async () => {
    const { svc, state } = make({ agency: legacy() });
    expect(await svc.autoStart('ag1')).toEqual({ started: false, reason: 'legacy' });
    expect(state.createdRows).toHaveLength(0);
    expect(state.rowUpdates).toHaveLength(0);
    expect(state.createdTasks).toHaveLength(0);
  });

  it('and with a FINISHED one, nothing is written and the reason is still given', async () => {
    const { svc, state } = make({ agency: legacy(), row: { agencyId: 'ag1', employeeId: null, completedAt: new Date() } });
    expect(await svc.autoStart('ag1')).toEqual({ started: false, reason: 'legacy' });
    expect(state.rowUpdates).toHaveLength(0);
    expect(state.createdTasks).toHaveLength(0);
  });

  it('a seller chosen by hand on it is not replaced', async () => {
    const tasks = [{ id: 't1', status: 'pending', assignedToId: 'emp-chosen', onboardingId: 'ag1' }];
    const { svc, state } = make({ agency: legacy(), row: { agencyId: 'ag1', employeeId: 'emp-chosen', completedAt: null }, tasks });
    await svc.autoStart('ag1');
    expect(state.rowUpdates).toHaveLength(0);
    expect(state.moved).toHaveLength(0);
  });

  it('with no seller anywhere the seat stays empty - there is nobody to put in it', async () => {
    // What is true of the two on production: no active assignment, and nobody recorded as
    // having added the agency. They wait for a person, as before.
    const { svc, state } = make({ agency: legacy({ assignments: [] }), row: { agencyId: 'ag1', employeeId: null, completedAt: null } });
    await svc.autoStart('ag1');
    expect(state.rowUpdates).toHaveLength(0);
    expect(state.createdTasks).toHaveLength(0);
  });

  it('the same for an agency still awaiting approval whose onboarding somebody opened', async () => {
    const draft = { id: 'ag1', name: 'D', approvalStatus: 'pending_approval', dataScope: 'operational', pipelineStage: 'new', addedById: null, assignments: [{ employeeId: 'emp-seller' }] };
    const open = make({ agency: draft, row: { agencyId: 'ag1', employeeId: null, completedAt: null } });
    await open.svc.autoStart('ag1');
    expect(open.state.rowUpdates).toEqual([{ employeeId: 'emp-seller' }]);

    const none = make({ agency: draft });
    expect(await none.svc.autoStart('ag1')).toEqual({ started: false, reason: 'awaiting_approval' });
    expect(none.state.createdRows).toHaveLength(0);
  });

  it('reached through "a seller was assigned" - the way it happens in the app', async () => {
    const { svc, state } = make({ agency: legacy(), row: { agencyId: 'ag1', employeeId: null, completedAt: null } });
    await svc.onSellerAssigned('ag1', 'u-mgr');
    expect(state.rowUpdates).toEqual([{ employeeId: 'emp-seller' }]);
    expect(state.createdTasks).toHaveLength(4);
  });
});
