import { readFileSync } from 'fs';
import { join } from 'path';
import {
  REPORT_GATED_TEMPLATES, WORKFLOW_TEMPLATES, isReportGatedTemplate, reportComplete, requiresOutcome,
} from '../../src/visit/visit-workflow.service';

/**
 * FR07 - a meeting cannot become Completed until its report is submitted (2026-10-13).
 *
 * The acceptance criterion, verbatim: "A meeting cannot become Completed until its required report
 * is submitted. Draft and Report pending states remain visible. Rejected reports return for
 * correction, and missing fields are clearly identified."
 *
 * ── Three ways a meeting used to reach Completed with nothing written ─────────
 *
 * 1. CHECK-IN. `checkin()` marked every template except Visit Agency `done` on the spot. Arriving
 *    is not the end of a meeting, and once the plan said Completed nothing would ever ask for the
 *    report. The report-gated templates now stay live and are settled on their report.
 *
 * 2. `PATCH /visits/plans/:id/status`. The code calls this a known bypass of the staged workflow
 *    and blocks it for the two guided templates. For the other four it accepted `done` outright.
 *    Now only `done` is gated; cancelled, postponed and rescheduled are not completions.
 *
 * 3. `callTextNextAction`. Saving Next Action wrote `done` after checking only that the Call / Text
 *    had been recorded, so a Call / Text plan whose stepper lists Report as a stage could be
 *    Completed with that stage empty.
 *
 * ── The trap worth recording ──────────────────────────────────────────────────
 *
 * The existing gate demanded "Result (Outcome)" of EVERY non-guided template, and Training has no
 * Outcome stage - its stages are Attendance, Training, Evaluation, Certificate. Applying the gate
 * as it stood would have demanded a field the Training flow never shows, and no amount of work
 * would have cleared it. It had never surfaced only because Training also has no check-out, which
 * is where the gate used to run. `requiresOutcome` asks the template which stages it has, so the
 * gate and the screen agree by construction rather than by a list somebody has to remember.
 */

const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');
const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');

const tpl = (workflowTemplate: string) => ({ workflowTemplate, actionType: null });

describe('which templates are gated on their report', () => {
  it('the four that used to be completed by check-in', () => {
    expect([...REPORT_GATED_TEMPLATES]).toEqual(['onboarding', 'call_followup', 'bring_customer', 'training']);
  });

  it('every one of them is a real template', () => {
    // A typo here would silently un-gate a template rather than fail.
    for (const t of REPORT_GATED_TEMPLATES) expect(WORKFLOW_TEMPLATES[t]).toBeDefined();
  });

  it('the two guided templates are not in the set', () => {
    // Visit Agency is settled on its whole 6-stage workflow; Call / Text is finalised by its own
    // Next Action action, which carries its own report check.
    expect(isReportGatedTemplate(tpl('routine_visit'))).toBe(false);
    expect(isReportGatedTemplate(tpl('call_appointment'))).toBe(false);
  });

  it('an unknown or missing template falls back to Visit Agency, not into the gate', () => {
    expect(isReportGatedTemplate({ workflowTemplate: 'nonsense', actionType: null })).toBe(false);
    expect(isReportGatedTemplate({ workflowTemplate: null, actionType: null })).toBe(false);
  });
});

describe('who is asked for an Outcome', () => {
  it('a template that has an Outcome stage is', () => {
    for (const t of ['onboarding', 'call_followup', 'bring_customer']) {
      expect(WORKFLOW_TEMPLATES[t].steps).toContain('outcome');
      expect(requiresOutcome(tpl(t))).toBe(true);
    }
  });

  it('Training is NOT, because it has no Outcome stage', () => {
    expect(WORKFLOW_TEMPLATES.training.steps).not.toContain('outcome');
    expect(requiresOutcome(tpl('training'))).toBe(false);
  });

  it('nor are the guided templates, where Outcome is invisible and background', () => {
    expect(requiresOutcome(tpl('routine_visit'))).toBe(false);
    expect(requiresOutcome(tpl('call_appointment'))).toBe(false);
  });

  it('the answer comes from the template, not from a hand-kept list', () => {
    // Add an Outcome stage to a template and the gate follows on its own.
    for (const [key, v] of Object.entries(WORKFLOW_TEMPLATES)) {
      if (['routine_visit', 'call_appointment'].includes(key)) continue;
      expect(requiresOutcome(tpl(key))).toBe(v.steps.includes('outcome'));
    }
  });
});

describe('what counts as a submitted report', () => {
  const full = {
    ...tpl('onboarding'),
    report: { summary: 'Met the owner' },
    outcome: 'success',
    nextActionType: 'follow_up',
  };

  it('summary, conversation, outcome and next action', () => {
    expect(reportComplete(full as never, true)).toBe(true);
  });

  it('a missing summary is not a report', () => {
    expect(reportComplete({ ...full, report: null } as never, true)).toBe(false);
    expect(reportComplete({ ...full, report: { summary: '   ' } } as never, true)).toBe(false);
  });

  it('a missing conversation is not a report', () => {
    expect(reportComplete(full as never, false)).toBe(false);
  });

  it('a missing next action is not a report', () => {
    expect(reportComplete({ ...full, nextActionType: null } as never, true)).toBe(false);
  });

  it('a missing outcome is not a report - where the template has one', () => {
    expect(reportComplete({ ...full, outcome: null } as never, true)).toBe(false);
  });

  it('but Training needs no outcome', () => {
    expect(reportComplete({ ...full, ...tpl('training'), outcome: null } as never, true)).toBe(true);
  });

  it('the conversation may come from a ConversationLog row rather than the report field', () => {
    // `hasConversation` is passed in for exactly this reason: the gate accepts either.
    expect(reportComplete(full as never, true)).toBe(true);
  });
});

describe('the three ways in are all closed', () => {
  const svc = SRC('visit', 'visit.service.ts');

  it('check-in no longer completes a report-gated plan', () => {
    expect(svc).toContain("if (!isReportGatedTemplate(plan) && templateFor(plan) !== 'routine_visit') {");
  });

  it('the generic status endpoint gates `done`', () => {
    expect(svc).toContain("if (dto.status === 'done' && isReportGatedTemplate(plan)) {");
    expect(svc).toContain('await this.assertReportComplete(plan.id);');
  });

  it('and gates ONLY `done` - cancelling is not a completion', () => {
    // Holding a cancellation for a report would trap work that is not going to happen.
    expect(svc).not.toContain('if (isReportGatedTemplate(plan)) {\n      await this.assertReportComplete');
  });

  it('Call / Text Next Action requires its own three report fields', () => {
    expect(svc).toContain("...(plan.report?.summary?.trim() ? [] : ['Meeting Summary']),");
    expect(svc).toContain("...(plan.report?.conversation?.trim() ? [] : ['Result / Next Action']),");
    expect(svc).toContain("...(plan.report?.recipientName?.trim() ? [] : ['Recipient Name']),");
  });

  it('the Call / Text gate respects the same kill switch as the rest', () => {
    // VISIT_REPORT_GATE=off has to turn the whole gate off, not most of it.
    expect(svc).toContain('if (VisitService.REPORT_GATE_ON && missingReport.length) {');
  });

  it('the unable path is exempt, because it ends at cancelled', () => {
    expect(svc).toContain('if (!unable) {\n      const missingReport = [');
  });
});

describe('the gate and the plan status read the same report', () => {
  const svc = SRC('visit', 'visit.service.ts');

  it('reportStatus asks the template about the Outcome item', () => {
    expect(svc).toContain("...(requiresOutcome(plan) ? [{ key: 'result', label: 'Result (Outcome)', ok: !!plan.outcome }] : []),");
  });

  it('the pending-report list asks the same question', () => {
    // Otherwise a Training plan is flagged for a field it will never be able to supply, forever.
    expect(svc).toContain("if (requiresOutcome(p) && !p.outcome) missing.push('Result');");
    expect(svc).not.toContain("if (!guided && !p.outcome) missing.push('Result');");
  });
});

describe('the screen says what is missing before the button is pressed', () => {
  const ui = WEB('pages', 'VisitDetailPage.tsx');

  it('the Complete button is held while the report is short', () => {
    expect(ui).toContain('const reportBlocked = !!planRpt?.enforced && !planRpt.complete;');
    expect(ui).toContain('disabled={completing || reportBlocked}');
    expect(ui).toContain("{reportBlocked ? 'Report required' : 'Complete'}");
  });

  it('and the missing fields are listed on the page, not only in a tooltip', () => {
    // A tooltip does not open on a phone, which is where this work is actually done.
    expect(ui).toContain('Report required before Complete');
    expect(ui).toContain('{(planRpt?.items ?? []).map((i) => (');
  });

  it('a failed report-status read leaves the button usable', () => {
    // The server is the gate. Blocking the button because a status call failed would stop real work
    // over a transient error, and the refusal would come from the client, where it cannot be right.
    expect(ui).toContain('.catch(() => setPlanRpt(null));');
  });

  it('it refreshes when the fields it depends on change', () => {
    expect(ui).toContain("[id, plan?.status, plan?.outcome, plan?.nextActionType, plan?.report?.summary, plan?.report?.conversation]");
  });
});
