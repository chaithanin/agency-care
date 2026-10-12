import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * FR13, second half - the participant picker (2026-10-12).
 *
 * The server half shipped on its own in the previous slice: the table, the rules and
 * `PATCH /agency-onboarding/:agencyId/participants`, with nothing in the product able to call it.
 * That state is worth naming, because this codebase has been caught by it before - an endpoint
 * with no caller reads as finished, carries comments explaining its own rules, and does nothing.
 * This is the caller.
 */

const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');
const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');

describe('the picker calls the endpoint that was built for it', () => {
  const ui = WEB('components', 'onboarding', 'OnboardingParticipants.tsx');

  it('PATCHes the participants route', () => {
    expect(ui).toContain('`/agency-onboarding/${agencyId}/participants`');
  });

  it('sends the shape the DTO expects', () => {
    expect(ui).toContain('participants: picked.map((p) => ({ employeeId: p.id }))');
  });

  it('offers sellers and closers, the people an onboarding can belong to', () => {
    expect(ui).toContain("position: 'sales,closer'");
  });

  it('reloads the detail after saving, so the chips reflect what was stored', () => {
    expect(ui).toContain('onSaved()');
    expect(WEB('components', 'onboarding', 'OnboardingDetail.tsx')).toContain('onSaved={load}');
  });
});

describe('it agrees with the server about who may edit', () => {
  it('the control is gated on can.reassign', () => {
    // Same capability setParticipants asserts. A button that fails when pressed is worse than no
    // button: it teaches people the feature is broken rather than that it is not theirs.
    expect(WEB('components', 'onboarding', 'OnboardingDetail.tsx')).toContain('canEdit={!!d.can?.reassign}');
    expect(WEB('components', 'onboarding', 'OnboardingParticipants.tsx')).toContain('{canEdit && (');
  });

  it('the server still checks it for itself', () => {
    expect(SRC('agency-onboarding', 'agency-onboarding.service.ts'))
      .toContain("assertCan(actor, 'reassign', 'change who took part')");
  });

  it('names are shown to everyone, only the edit control is gated', () => {
    const ui = WEB('components', 'onboarding', 'OnboardingParticipants.tsx');
    const chipAt = ui.indexOf('{participants.map((p) => (');
    const gateAt = ui.indexOf('{canEdit && (');
    expect(chipAt).toBeGreaterThan(-1);
    expect(gateAt).toBeGreaterThan(chipAt); // the chips render before, and outside, the gate
  });
});

describe('the primary seller is kept out of the picker', () => {
  const ui = WEB('components', 'onboarding', 'OnboardingParticipants.tsx');

  it('is filtered from the options', () => {
    // The server strips them anyway, so offering them would be a silent no-op: the user picks a
    // name, saves, and it quietly does not appear.
    expect(ui).toContain('options.filter((o) => o.id !== primarySellerId)');
  });

  it('the field says where that person is instead', () => {
    expect(ui).toContain('listed separately and is not offered here');
  });
});

describe('the rule is stated where people will read it', () => {
  it('the dialog says it stays one onboarding', () => {
    // The same sentence the visit attendee field uses, for the same reason: this is the half that
    // gets misunderstood, and a number that triples looks entirely plausible.
    expect(WEB('components', 'onboarding', 'OnboardingParticipants.tsx'))
      .toContain('This stays ONE onboarding');
  });

  it('an onboarding with nobody else says so rather than showing an empty row', () => {
    expect(WEB('components', 'onboarding', 'OnboardingParticipants.tsx')).toContain('nobody else');
  });
});

describe('the type carries the field', () => {
  const types = WEB('components', 'onboarding', 'types.ts');

  it('OnbParticipant exists and holds the employee', () => {
    expect(types).toContain('export interface OnbParticipant');
    expect(types).toContain('employee: { id: string; name: string; code: string } | null;');
  });

  it('OnbDetail carries the list', () => {
    expect(types).toContain('participants: OnbParticipant[];');
  });

  it('the page tolerates an older payload that has no participants key', () => {
    // A cached bundle can outlive a deploy; `?? []` is what stops that rendering as a crash.
    expect(WEB('components', 'onboarding', 'OnboardingDetail.tsx')).toContain('d.participants ?? []');
  });
});
