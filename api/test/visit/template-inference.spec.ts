import 'reflect-metadata';
import { VisitWorkflowService } from '../../src/visit/visit-workflow.service';

/**
 * #PHASE3B regression tests — templateFor() inference fixes.
 *
 * Bugs fixed (visit-workflow.service.ts, templateFor()'s onboarding branch):
 *  1. False positive: "Renew agency agreement" matched /new.*agency/ because "new" is a substring
 *     of "renew" — no word boundary. Fixed: /\bnew\b.*agency/.
 *  2-5. False negatives: "Invitation for ..." phrases didn't match /invite/ (literal substring
 *     mismatch — "invitation" doesn't contain "invite"). Fixed: /invit/ (stem matches both
 *     "invite" and "invitation"), extending the SAME existing onboarding classification the code
 *     already applies to "Invite for ..." phrases — not a new business rule.
 *
 * templateFor() itself is not exported, so it's exercised the same way Phase 3A's precedence tests
 * do: through VisitWorkflowService.progress() with a mocked PrismaService (no DB), same convention
 * as test/deals/salesperson-or.spec.ts / test/agency-matrix/sync-visit-plan.spec.ts.
 */

function makeWorkflowService(prisma: any): VisitWorkflowService {
  const audit = { log: jest.fn().mockResolvedValue(undefined) } as any;
  const realtime = { emitChange: jest.fn() } as any;
  const messaging = { notifyEmployee: jest.fn().mockResolvedValue(undefined) } as any;
  return new VisitWorkflowService(prisma, audit, realtime, messaging);
}

function planWith(actionType: string | null, workflowTemplate: string | null = null, extra: Record<string, unknown> = {}) {
  return {
    id: 'vp-1',
    actionType,
    workflowTemplate,
    checklist: {}, workflowSteps: {}, outcome: null, nextActionType: null,
    checkin: null, report: null,
    ...extra,
  };
}

async function resolvedTemplate(actionType: string | null, workflowTemplate: string | null = null, extra: Record<string, unknown> = {}) {
  const prisma = {
    visitPlan: { findUnique: jest.fn().mockResolvedValue(planWith(actionType, workflowTemplate, extra)) },
    conversationLog: { count: jest.fn().mockResolvedValue(0) },
  } as any;
  const svc = makeWorkflowService(prisma);
  const result = await svc.progress('vp-1');
  return result.template;
}

describe('templateFor() — confirmed bug fixes (#PHASE3B)', () => {
  it('A) "Renew agency agreement" must NOT resolve to onboarding (was the false positive)', async () => {
    const t = await resolvedTemplate('Renew agency agreement');
    expect(t).not.toBe('onboarding');
    expect(t).toBe('routine_visit'); // falls through to the existing default — no other template fits
  });

  it('B) the four "Invitation for ..." phrases resolve to onboarding — extending the SAME classification the code already gives "Invite for ..." phrases', async () => {
    const phrases = [
      'Invitation for VIP promotion',
      'Invitation for EIA approval party',
      'Invitation for Construction Completion Party',
      'Invitation for Project Grand Opening / Project Launching',
    ];
    for (const p of phrases) {
      expect(await resolvedTemplate(p)).toBe('onboarding');
    }
  });
});

describe('templateFor() — real PlansPage/My Day actionType vocabulary must not regress (#PHASE3B)', () => {
  it('C) existing positive onboarding examples still resolve to onboarding', async () => {
    expect(await resolvedTemplate('Invite for project orientation')).toBe('onboarding');
    expect(await resolvedTemplate('Invite for new project pre-sale event')).toBe('onboarding');
    expect(await resolvedTemplate('Make new agency agreement')).toBe('onboarding');
  });

  it('D) call_followup inference is untouched', async () => {
    expect(await resolvedTemplate('Call to confirm delivery schedule')).toBe('call_followup');
  });

  it('E) training inference is untouched', async () => {
    expect(await resolvedTemplate('Internal training session at HQ')).toBe('training');
  });

  it('F) bring_customer inference is untouched (both the actionType regex and the report.visitType path)', async () => {
    expect(await resolvedTemplate('Bring customer for a site tour')).toBe('bring_customer');
    expect(await resolvedTemplate('Routine visit', null, { report: { visitType: 'agency_brings_client' } })).toBe('bring_customer');
  });

  it('the 12 unaffected real actionType strings resolve exactly as they did before this fix (routine_visit default)', async () => {
    const unaffected = [
      'Talk about how easy to close deal with us',
      'Offer cash bonus to the agent',
      'Offer cash back to the agency',
      'See agency marketing materials in the office',
      'Offer marketing materials (signs or stickers)',
      'Bring marketing materials (Sales Kit, Brochure, Flyers)',
      'Inform about new project',
      'Update project construction progress',
      'Meet the management for special offer',
    ];
    for (const a of unaffected) {
      expect(await resolvedTemplate(a)).toBe('routine_visit');
    }
  });
});

describe('templateFor() — unchanged precedence and fallback rules (#PHASE3B)', () => {
  it('G) null/unmatched actionType still falls back to routine_visit', async () => {
    expect(await resolvedTemplate(null)).toBe('routine_visit');
    expect(await resolvedTemplate('Some totally unrelated free text')).toBe('routine_visit');
  });

  it('H) explicit workflowTemplate still overrides actionType inference — including for the newly-fixed actionType strings', async () => {
    expect(await resolvedTemplate('Renew agency agreement', 'call_followup')).toBe('call_followup');
    expect(await resolvedTemplate('Invitation for VIP promotion', 'training')).toBe('training');
  });
});
