import { readFileSync } from 'fs';
import { join } from 'path';
import {
  MAX_PARTICIPANTS, appearsInHistoryOf, countOnboardingsOnce, involvedIn,
  normaliseParticipants, participantCountError,
} from '../../src/agency-onboarding/onboarding-participants.rules';
import { normaliseAttendees } from '../../src/visit/visit-attendees.rules';

/**
 * FR13 - one onboarding, several sellers (2026-10-12).
 *
 * Before this, `AgencyOnboardingPhase` carried a single `employeeId`, so a session run by three
 * people could only be recorded as one person's, or as three separate onboardings. The acceptance
 * wording is explicit: "An onboarding session for three sellers remains one session with three
 * participants."
 *
 * ── Which onboarding table, and why it matters ────────────────────────────────
 *
 * There are TWO. `AgencyOnboarding` (behind `/onboardings`) is the older checklist module; it is
 * still compiled and `notification.service` still reads it, but no route renders its page.
 * `AgencyOnboardingPhase` (behind `/agency-onboarding`) is the 7-phase module, and it is what the
 * Onboarding menu item opens - `App.tsx` imports `AgencyOnboardingPage` under the name
 * `OnboardingPage`, which is easy to misread.
 *
 * The first draft of this change attached participants to the dead one. Checking which table the
 * service actually writes to is what caught it: `prisma.agencyOnboardingPhase` appears ten times
 * in the service, `prisma.agencyOnboarding` zero.
 */

const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');
const P = (id: string, role?: string | null) => ({ employeeId: id, role: role ?? null });

describe('normaliseParticipants', () => {
  it('keeps the people who took part', () => {
    expect(normaliseParticipants([P('e2'), P('e3')], 'e1')).toEqual([P('e2'), P('e3')]);
  });

  it('strips the primary seller instead of rejecting the save', () => {
    // A picker that lists every employee will include them sooner or later.
    expect(normaliseParticipants([P('e1'), P('e2')], 'e1')).toEqual([P('e2')]);
  });

  it('drops repeats, first mention wins the role', () => {
    expect(normaliseParticipants([P('e2', 'closer'), P('e2', 'support')], 'e1')).toEqual([P('e2', 'closer')]);
  });

  it('drops blanks and whitespace ids', () => {
    expect(normaliseParticipants([P(''), P('   '), P('e2')], 'e1')).toEqual([P('e2')]);
  });

  it('a blank role becomes null, not an empty string', () => {
    expect(normaliseParticipants([P('e2', '  ')], 'e1')).toEqual([P('e2', null)]);
  });

  it('works before a primary seller has been assigned', () => {
    // An onboarding can be started before anybody is assigned to it.
    expect(normaliseParticipants([P('e2')], null)).toEqual([P('e2')]);
    expect(normaliseParticipants([P('e2')], undefined)).toEqual([P('e2')]);
  });

  it('an empty or missing list is empty, not a crash', () => {
    expect(normaliseParticipants([], 'e1')).toEqual([]);
    expect(normaliseParticipants(undefined, 'e1')).toEqual([]);
  });
});

describe('the count guard', () => {
  const many = (n: number) => Array.from({ length: n }, (_, i) => P(`e${i + 2}`));

  it('allows the maximum', () => {
    expect(participantCountError(many(MAX_PARTICIPANTS))).toBeNull();
  });

  it('refuses one more, with a sentence a person can act on', () => {
    expect(participantCountError(many(MAX_PARTICIPANTS + 1)))
      .toBe(`Up to ${MAX_PARTICIPANTS} other people on one onboarding`);
  });
});

describe('one onboarding, several people - the rule that is easy to get wrong', () => {
  it('everyone involved: the primary first, then the rest, never twice', () => {
    expect(involvedIn('e1', [P('e2'), P('e1'), P('e3')])).toEqual(['e1', 'e2', 'e3']);
  });

  it('with no primary assigned, only the participants', () => {
    expect(involvedIn(null, [P('e2'), P('e3')])).toEqual(['e2', 'e3']);
  });

  it('the company figure counts each onboarding ONCE, however many took part', () => {
    // A per-person query legitimately returns the same onboarding once per person. Summing those
    // rows triples a three-person session, and the total would look entirely plausible.
    const perPersonRows = [{ onboardingId: 'o1' }, { onboardingId: 'o1' }, { onboardingId: 'o1' }, { onboardingId: 'o2' }];
    expect(perPersonRows).toHaveLength(4);
    expect(countOnboardingsOnce(perPersonRows)).toBe(2);
  });

  it('it appears in the history of the primary and of each participant', () => {
    const ob = { employeeId: 'e1', participants: [P('e2'), P('e3')] };
    expect(appearsInHistoryOf('e1', ob)).toBe(true);
    expect(appearsInHistoryOf('e2', ob)).toBe(true);
    expect(appearsInHistoryOf('e3', ob)).toBe(true);
    expect(appearsInHistoryOf('e9', ob)).toBe(false);
  });

  it('an unassigned onboarding belongs to its participants only', () => {
    const ob = { employeeId: null, participants: [P('e2')] };
    expect(appearsInHistoryOf('e2', ob)).toBe(true);
    expect(appearsInHistoryOf('e1', ob)).toBe(false);
  });
});

describe('it cannot drift away from the visit rule it copies', () => {
  // The two files are deliberately separate - a visit has a report and an owner/attendee
  // distinction an onboarding has no concept of - so this pins that they still AGREE on the one
  // thing they share. If somebody changes one, this fails rather than the two quietly diverging.
  const cases: [string, ReturnType<typeof P>[], string][] = [
    ['strips the owner', [P('e1'), P('e2')], 'e1'],
    ['drops repeats', [P('e2'), P('e2')], 'e1'],
    ['drops blanks', [P(''), P('e2')], 'e1'],
    ['keeps order', [P('e3'), P('e2')], 'e1'],
  ];

  it.each(cases)('%s, same as visits', (_what, rows, owner) => {
    expect(normaliseParticipants(rows, owner)).toEqual(normaliseAttendees(rows, owner));
  });
});

describe('the wiring', () => {
  const svc = SRC('agency-onboarding', 'agency-onboarding.service.ts');
  const ctrl = SRC('agency-onboarding', 'agency-onboarding.controller.ts');

  it('participants hang off the LIVE table, not the dead one', () => {
    // agency_onboarding_phases is what the service writes; agency_onboardings is not routed.
    expect(svc).toContain('this.prisma.agencyOnboardingParticipant');
    expect(svc).toContain('where: { phaseId: row.id }');
    expect(svc).not.toContain('onboardingId: row.id');
  });

  it('the list is replaced wholesale, so removing is the same as adding', () => {
    expect(svc).toContain('agencyOnboardingParticipant.deleteMany({ where: { phaseId: row.id } })');
    expect(svc).toContain('this.prisma.$transaction');
  });

  it('a non-existent employee is refused rather than written', () => {
    expect(svc).toContain('One of those employees no longer exists');
  });

  it('the change is permission-checked like assigning the seller is', () => {
    expect(svc).toContain("assertCan(actor, 'reassign', 'change who took part')");
  });

  it('the detail response carries them', () => {
    expect(svc).toContain('participants: row');
  });

  it('there is an endpoint, and it replaces the list', () => {
    expect(ctrl).toContain("@Patch(':agencyId/participants')");
    expect(ctrl).toContain('this.svc.setParticipants(');
  });
});

describe('the migration is additive', () => {
  const mig = SRC('prisma', 'prisma.service.ts');

  it('creates the table only if it is absent', () => {
    expect(mig).toContain('CREATE TABLE IF NOT EXISTS "agency_onboarding_participants"');
  });

  it('keys on phase_id, matching the live table', () => {
    expect(mig).toContain('"phase_id" TEXT NOT NULL');
    expect(mig).toContain('ON "agency_onboarding_participants"("phase_id", "employee_id")');
  });

  it('nothing existing is altered', () => {
    const block = /agency_onboarding_participants[\s\S]{0,1600}/.exec(mig)?.[0] ?? '';
    expect(block).not.toContain('ALTER TABLE "agency_onboarding_phases"');
    expect(block).not.toContain('DROP');
  });
});
