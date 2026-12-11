/**
 * FR10 — a follow-up task that remembers where it came from. And the correction that FR13's
 * "one primary responsible user" was already built.
 *
 * ── FR10 ─────────────────────────────────────────────────────────────────────
 *
 * FR10 asks for "Add task from Leads, Deposits, Onboarding, Activities and Management" with "the
 * originating record preserved" and the acceptance "the task links back to the originating
 * customer/record". A task already remembered an agency, a visit plan, a deal and a workflow step,
 * and Management had its own wizard. A task raised from a LEAD, a DEPOSIT or an ONBOARDING kept
 * only `customerName` as free text - so it could not be listed on that record, and nothing on the
 * task pointed back.
 *
 * ── The FR13 correction, recorded on purpose ─────────────────────────────────
 *
 * An earlier assessment in this project claimed FR13's "one primary responsible user" was missing
 * and that `isPrimary` belonged to another model. That was WRONG, and the test below pins why:
 * `AgencyOnboardingPhase.employeeId` IS the primary, `normaliseParticipants` drops the primary
 * from the participant list on purpose ("they lead it, they are not a participant") and
 * `involvedIn` puts them first. The real FR13 gap was its other half - "record ... requests and
 * follow up tasks", with "an explicit responsible assignee and due date" - which is the same
 * mechanism as FR10 and ships here.
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  ORIGIN_ORDER, missingDueDateWarning, originOf, originsOf, pickClientOrigins,
} from '../../src/task/task-origin.rules';
import { involvedIn, normaliseParticipants } from '../../src/agency-onboarding/onboarding-participants.rules';

const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');
const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');

describe('FR10 · which record a task came from', () => {
  it('a task raised from a lead points at the lead', () => {
    expect(originOf({ customerLeadId: 'l1' })).toMatchObject({ kind: 'lead', id: 'l1', path: '/customers/l1' });
  });

  it('a task raised from a deposit points at the deposits page', () => {
    expect(originOf({ depositId: 'd1' })).toMatchObject({ kind: 'deposit', id: 'd1' });
  });

  it('a task raised from an onboarding points at that agency’s onboarding', () => {
    expect(originOf({ onboardingId: 'ag1' })).toMatchObject({ kind: 'onboarding', path: '/onboarding?agency=ag1' });
  });

  it('shows the most specific record when a task carries several', () => {
    // a task raised from a lead also carries the lead's agency; "where did this come from" has
    // one answer, and the agency is the broadest thing on the task
    expect(originOf({ customerLeadId: 'l1', agencyId: 'ag1' })!.kind).toBe('lead');
    expect(originOf({ depositId: 'd1', agencyId: 'ag1' })!.kind).toBe('deposit');
    expect(originOf({ onboardingId: 'ag1', agencyId: 'ag1' })!.kind).toBe('onboarding');
  });

  it('falls back through deal, visit, workflow and agency in that order', () => {
    expect(ORIGIN_ORDER.indexOf('lead')).toBeLessThan(ORIGIN_ORDER.indexOf('deal'));
    expect(ORIGIN_ORDER.indexOf('deal')).toBeLessThan(ORIGIN_ORDER.indexOf('agency'));
    expect(originOf({ dealId: 'de1', agencyId: 'ag1' })!.kind).toBe('deal');
    expect(originOf({ agencyId: 'ag1' })!.kind).toBe('agency');
  });

  it('says nothing for a task raised from nothing in particular', () => {
    expect(originOf({})).toBeNull();
    expect(originOf({ customerLeadId: null, agencyId: undefined })).toBeNull();
  });

  it('can list every origin a task carries, most specific first', () => {
    const all = originsOf({ customerLeadId: 'l1', agencyId: 'ag1', dealId: 'de1' });
    expect(all.map((o) => o.kind)).toEqual(['lead', 'deal', 'agency']);
  });
});

describe('FR10 · what a client may set', () => {
  it('takes the three record links', () => {
    expect(pickClientOrigins({ customerLeadId: 'l1', depositId: 'd1', onboardingId: 'ag1' }))
      .toEqual({ customerLeadId: 'l1', depositId: 'd1', onboardingId: 'ag1' });
  });

  it('ignores blank and non-string values rather than storing them', () => {
    expect(pickClientOrigins({ customerLeadId: '   ', depositId: 42 as unknown as string })).toEqual({});
  });

  it('trims, so a pasted id with a space still links', () => {
    expect(pickClientOrigins({ customerLeadId: ' l1 ' })).toEqual({ customerLeadId: 'l1' });
  });

  it('cannot set a workflow, visit, deal or agency link from the client', () => {
    const out = pickClientOrigins({
      customerLeadId: 'l1',
      // a client that could name a workflow instance could attach a task to somebody else's flow
      workflowInstanceId: 'w1', visitPlanId: 'v1', dealId: 'de1', agencyId: 'ag1',
    } as never);
    expect(out).toEqual({ customerLeadId: 'l1' });
  });
});

describe('FR10 · a task with no due date is honest about it', () => {
  it('warns, because the calendar merges tasks by due date', () => {
    expect(missingDueDateWarning({ dueDate: null })).toContain('not appear on a schedule or calendar');
  });

  it('says nothing when there is one', () => {
    expect(missingDueDateWarning({ dueDate: '2026-10-20' })).toBeNull();
  });

  it('the dialog shows that warning rather than refusing to save', () => {
    const dlg = WEB('components', 'AddTaskDialog.tsx');
    expect(dlg).toContain('not on a schedule or calendar');
    // the Add button is gated on a title (and, for a repeating task, a first and last day) - a task
    // without a due date is still a real task. Only one for a deal or a customer must have its date
    // and time (owner, 2026-12-09, 53.jpg; test/task/task-due.spec.ts)
    expect(dlg).toContain('disabled={saving || !title.trim() || !!repeatWhy || !!whenWhy}');
    expect(dlg).toContain('const needsWhen = !!(dealId || customerLeadId);');
    expect(dlg).toContain("const repeatWhy = repeat && (!dueDate ? 'Choose the first day'");
  });
});

describe('FR10 · the wiring', () => {
  it('create persists only the client-settable origins', () => {
    expect(SRC('task', 'task.service.ts')).toContain('...pickClientOrigins(dto)');
  });

  it('the columns exist, with an index each and no foreign key', () => {
    const mig = SRC('prisma', 'prisma.service.ts');
    for (const col of ['customer_lead_id', 'deposit_id', 'onboarding_id']) {
      expect(mig).toContain(`ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "${col}" TEXT`);
      expect(mig).toContain(`ON "tasks"("${col}")`);
    }
    // deleting the record a task came from must not delete the work it created
    const i = mig.indexOf('ensureTaskOrigins');
    expect(mig.slice(i, i + 1800)).not.toContain('REFERENCES');
  });

  it('the migration runs at boot like every other step', () => {
    expect(SRC('prisma', 'prisma.service.ts')).toContain('await this.ensureTaskOrigins();');
  });

  it('the task detail returns the origin, decided on the server', () => {
    expect(SRC('management', 'management.service.ts')).toMatch(/origin: .*originOf\(t\),/);
  });

  it('all three screens can raise one', () => {
    expect(WEB('pages', 'CustomerDetailPage.tsx')).toContain('customerLeadId={id}');
    expect(WEB('pages', 'DepositTrackingPage.tsx')).toContain('depositId={followUpFor?.id}');
    expect(WEB('components', 'onboarding', 'OnboardingDetail.tsx')).toContain('onboardingId={agencyId}');
  });

  it('the dialog asks for the roster through the picker endpoint', () => {
    // the admin-only /employees would leave the Assign-to list empty for a salesperson
    const dlg = WEB('components', 'AddTaskDialog.tsx');
    expect(dlg).toContain("'/employees/options'");
    expect(dlg).not.toContain("'/employees'");
  });

  it('the task page renders the link back', () => {
    expect(WEB('pages', 'management', 'TaskDetailPage.tsx')).toContain('t.origin.path');
  });
});

describe('FR13 · the primary responsible user was already there', () => {
  it('the primary is excluded from the participant list, by design', () => {
    const clean = normaliseParticipants(
      [{ employeeId: 'e-primary' }, { employeeId: 'e-helper' }],
      'e-primary',
    );
    expect(clean.map((p) => p.employeeId)).toEqual(['e-helper']);
  });

  it('and comes first in the list of everyone the onboarding belongs to', () => {
    expect(involvedIn('e-primary', [{ employeeId: 'e-helper' }])).toEqual(['e-primary', 'e-helper']);
  });

  it('an onboarding with no seller yet excludes nobody', () => {
    expect(normaliseParticipants([{ employeeId: 'e1' }], null).map((p) => p.employeeId)).toEqual(['e1']);
  });

  it('three sellers are one onboarding with three people', () => {
    const everyone = involvedIn('e1', [{ employeeId: 'e2' }, { employeeId: 'e3' }]);
    expect(everyone).toHaveLength(3);
    expect(new Set(everyone).size).toBe(3);
  });
});
