import { readFileSync } from 'fs';
import { join } from 'path';
import { appearsInHistoryOf } from '../../src/agency-onboarding/onboarding-participants.rules';

/**
 * FR13, the second half of its acceptance: "Each participant sees it in schedule/history"
 * (2026-10-12).
 *
 * The first two slices stored participants and let somebody edit them. The dashboard still
 * answered "whose onboarding is this?" with one name:
 *
 *     if (opts.sellerId) items = items.filter((i) => i.employeeId === opts.sellerId);
 *
 * So a participant who filtered the dashboard to their own name saw an empty page for a session
 * they had personally run. `appearsInHistoryOf` already existed and was tested; nothing called it.
 *
 * ── What is NOT done, and why it is said here rather than left implied ────────
 *
 * HISTORY is now right. SCHEDULE is not: `api/src/scheduling` contains no reference to onboarding
 * at all - it is built from VisitPlan, Task and DailySchedule - so putting an onboarding into
 * somebody's day is a different piece of work, not a filter change. Claiming FR13 complete on the
 * strength of this slice would be wrong.
 */

const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');
const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');

describe('whose onboarding is it', () => {
  const ob = { employeeId: 'e1', participants: [{ employeeId: 'e2' }, { employeeId: 'e3' }] };

  it('the primary seller sees it', () => {
    expect(appearsInHistoryOf('e1', ob)).toBe(true);
  });

  it('every participant sees it - the gap this closes', () => {
    expect(appearsInHistoryOf('e2', ob)).toBe(true);
    expect(appearsInHistoryOf('e3', ob)).toBe(true);
  });

  it('nobody else does', () => {
    expect(appearsInHistoryOf('e9', ob)).toBe(false);
  });

  it('an unassigned onboarding still belongs to whoever took part', () => {
    expect(appearsInHistoryOf('e2', { employeeId: null, participants: [{ employeeId: 'e2' }] })).toBe(true);
  });

  it('an onboarding with neither belongs to nobody', () => {
    expect(appearsInHistoryOf('e1', { employeeId: null, participants: [] })).toBe(false);
  });
});

describe('the dashboard uses that rule instead of its own', () => {
  const svc = SRC('agency-onboarding', 'agency-onboarding.service.ts');

  it('the old one-name filter is gone', () => {
    expect(svc).not.toContain('items.filter((i) => i.employeeId === opts.sellerId)');
  });

  it('the shared rule is what decides', () => {
    // Kept in one place so the dashboard and any later query cannot answer differently.
    expect(svc).toContain('appearsInHistoryOf(who, {');
  });

  it('the rows carry the participants the filter needs', () => {
    expect(svc).toContain('include: { participants: { select: { employeeId: true } } }');
    expect(svc).toContain('participantIds: (r.participants ?? []).map((p) => p.employeeId)');
  });

  it('participant names are resolved, not left as ids', () => {
    // empIds is what the name lookup is built from; without this the chips would be blank.
    expect(svc).toContain('...rows.flatMap((r) => (r.participants ?? []).map((p) => p.employeeId)),');
    expect(svc).toContain('participantNames: (r.participants ?? []).map((p) => eMap.get(p.employeeId)');
    // `?? []` is deliberate: unrelated specs hand back a bare phase row, and a dashboard that
    // dies over an empty relation would be a worse bug than the one being fixed.
  });
});

describe('somebody can actually see it', () => {
  it('the dashboard row names who else took part', () => {
    // Data that reaches the client and is never rendered is the same as data that never arrived.
    expect(WEB('components', 'onboarding', 'OnboardingDashboard.tsx'))
      .toContain('row.participantNames.join');
  });

  it('a row from an older payload renders without the extra text', () => {
    expect(WEB('components', 'onboarding', 'OnboardingDashboard.tsx'))
      .toContain('!!row.participantNames?.length');
  });

  it('the list type carries them as optional', () => {
    // Optional on purpose: a cached bundle may be older than the server.
    expect(WEB('components', 'onboarding', 'types.ts')).toContain('participantNames?: string[];');
  });
});

describe('the schedule half is still open', () => {
  it('scheduling has no concept of onboarding yet', () => {
    // This is a guard on the claim, not on behaviour. If somebody wires onboarding into the
    // schedule, this test fails and whoever did it should update FR13's status to complete.
    const files = ['scheduling.service.ts'];
    for (const f of files) {
      const src = SRC('scheduling', f);
      expect(src.toLowerCase()).not.toContain('onboarding');
    }
  });
});
