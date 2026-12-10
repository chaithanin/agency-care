import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { VisitStatus } from '@prisma/client';
import { Cron } from '@nestjs/schedule';
import { NotificationGate } from '../notification-gate/notification-gate.service';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { MessagingService } from '../notification/messaging.service';
import { RequestUser } from '../common/current-user.decorator';
import { zeroOnError , describeError } from '../common/swallow';
import { CatchCron } from '../common/catch-cron';
import { bangkokToday, businessInstants, dayRangeFilter } from '../common/day-range';
import { checkCallOrText } from '../common/call-or-text';
import { assertVisitAccess } from '../common/visit-ownership';
import { isNextAction } from '../common/next-actions';
import { SellerFollowUpService } from '../seller-follow-up/seller-follow-up.service';
import {
  REPORT_ONLY_KEYS, REPORT_ONLY_STEPS, REPORT_ONLY_TYPES, actionForType, isReportOnlyType, reportVisitType,
} from '../common/report-types';

const APP_URL = process.env.APP_URL ?? 'https://agency.chaithanin.com';

/** Before-visit checklist (Step 2) */
export const CHECKLIST_ITEMS = [
  { key: 'brochure', label: 'Brochure' },
  { key: 'priceList', label: 'Price List' },
  { key: 'promotion', label: 'Promotion' },
  { key: 'contract', label: 'Contract' },
  { key: 'appointmentSet', label: 'Appointment Confirmed' }, // key kept for data compat; label renamed
  { key: 'marketingMaterials', label: 'Marketing Materials' },
] as const;

// ผลการเข้าพบ (Visit Outcome) — คนละมิติกับ status (ทำตามแผนหรือไม่)
// agency_closed = ไปถึงตามแผนแล้วแต่ Agency ปิด → นับว่าทำตามแผน แต่ไม่ใช่ visit สำเร็จ
export const OUTCOMES = [
  'success', 'follow_up', 'no_interest', 'cannot_contact', 'need_manager',
  'agency_closed', 'customer_not_available', 'cancelled_by_agency',
] as const;
// outcome ที่ "ไปถึงแล้วแต่เข้าพบไม่สำเร็จ" — ต้องมีหลักฐาน GPS + รูป + เหตุผล
export const EVIDENCE_REQUIRED_OUTCOMES = ['agency_closed'] as const;
// outcome ที่ไม่นับเป็น Visit สำเร็จ (แต่ยังนับว่าทำตามแผน)
export const NON_SUCCESS_OUTCOMES = ['agency_closed', 'customer_not_available', 'cancelled_by_agency', 'cannot_contact'] as const;

// #call-text-redesign — communication method + platform options for the Call / Text stage. Recording
// is a declaration only (no technical integration/verification). "Others" requires a free-text spec.
export const CALL_PLATFORMS = ['Mobile', 'LINE', 'WhatsApp', 'WeChat', 'Viber', 'Messenger', 'Others'] as const;
export const TEXT_PLATFORMS = ['SMS', 'LINE', 'WhatsApp', 'WeChat', 'Viber', 'Messenger', 'Others'] as const;
export const COMMUNICATION_TYPES = ['call', 'text'] as const;
export function platformsFor(type: string): readonly string[] {
  return type === 'call' ? CALL_PLATFORMS : type === 'text' ? TEXT_PLATFORMS : [];
}

/**
 * What choosing Call or Text writes on a plan (2026-12-08).
 *
 * Nothing recorded and not finished: the intention. Otherwise what is RECORDED, and the platform
 * follows when the other kind does not have it: a phone call is "Mobile" and a phone text is "SMS",
 * every other platform is on both lists. A finished plan of another type gets the record too, or its
 * Call / Text step would stay open on a plan that no longer accepts one.
 */
export function communicationFor(
  p: { status?: unknown; communicationType?: string | null; communicationPlatform?: string | null }, choice: 'call' | 'text',
): { plannedCommunicationType?: string; communicationType?: string; communicationPlatform?: string } {
  if (!p.communicationType && p.status !== 'done') return { plannedCommunicationType: choice };
  const platform = p.communicationPlatform;
  const keeps = !platform || platformsFor(choice).includes(platform);
  return { communicationType: choice, ...(keeps ? {} : { communicationPlatform: choice === 'call' ? 'Mobile' : 'SMS' }) };
}

/** All known steps. "auto" steps are derived from data; the rest are manual ticks. */
const STEP_LABELS: Record<string, string> = {
  plan: 'Plan', checklist: 'Checklist', checkin: 'Check-in', activity: 'Activity',
  conversation: 'Conversation', outcome: 'Outcome', next_action: 'Next Action', checkout: 'Check-out',
  report: 'Report', // #routine-visit-redesign
  call_text: 'Call / Text', // #call-text-redesign
  // template-specific (manual)
  call: 'Call', company_profile: 'Company Profile', agreement: 'Agreement',
  customer_arrival: 'Customer Arrival', unit_viewing: 'Unit Viewing', feedback: 'Feedback',
  attendance: 'Attendance', training: 'Training', evaluation: 'Evaluation', certificate: 'Certificate',
  follow_up: 'Follow-up',
  appointment_set: 'Appointment Set', confirm_appointment: 'Confirm Appointment',
};
// #routine-visit-redesign — 'report' added as an auto (data-derived) step. Only routine_visit
// references it today, so this is additive for every other template (no-op for their step lists).
const AUTO_STEPS = new Set(['plan', 'checklist', 'checkin', 'activity', 'conversation', 'outcome', 'next_action', 'checkout', 'report', 'call_text']);

/** The workflow templates — different work needs different steps. The report-only types are last. */
export const WORKFLOW_TEMPLATES: Record<string, { label: string; steps: string[] }> = {
  // #routine-visit-redesign — approved 6-stage flow: Plan → Check-in → Activity → Check-out →
  // Report → Next Action. Checklist now lives inside Plan; Conversation lives inside Report
  // (renamed "Result / Next Action"); Outcome is no longer an active stage for this template.
  routine_visit: {
    // #visit-agency-redesign — user-facing label renamed to "Visit Agency"; internal key stays
    // `routine_visit` for backward compatibility (no migration of the persisted identifier).
    label: 'Visit Agency',
    steps: ['plan', 'checkin', 'activity', 'checkout', 'report', 'next_action'],
  },
  onboarding: {
    label: 'New Agency Onboarding',
    steps: ['plan', 'checkin', 'company_profile', 'agreement', 'conversation', 'outcome', 'follow_up', 'checkout'],
  },
  call_followup: {
    label: 'Call Follow-up',
    steps: ['plan', 'call', 'conversation', 'outcome', 'next_action'],
  },
  // #call-text-redesign — "Call / Text": Plan → Call / Text → Report → Next Action. No physical-visit
  // mechanics, no appointment-set/confirm-appointment stages, no visible Outcome. Internal key stays
  // `call_appointment` (no rename). call_followup is intentionally left untouched.
  call_appointment: {
    label: 'Call / Text',
    steps: ['plan', 'call_text', 'report', 'next_action'],
  },
  bring_customer: {
    label: 'Bring Customer',
    steps: ['plan', 'checkin', 'customer_arrival', 'unit_viewing', 'feedback', 'conversation', 'outcome', 'next_action', 'checkout'],
  },
  training: {
    label: 'Training / Event',
    steps: ['plan', 'attendance', 'training', 'evaluation', 'certificate', 'conversation', 'next_action'],
  },
  // Report types without a visit or a call (owner, 2026-12-08): New Customer by Agency, Old Customer,
  // Agency Visit, Orientation, New Agency. Keys, words and counting rules: common/report-types.ts.
  ...Object.fromEntries(REPORT_ONLY_KEYS.map((k) => [k, { label: REPORT_ONLY_TYPES[k].label, steps: [...REPORT_ONLY_STEPS] }])),
};

/** pick a template from the plan's action type when not set explicitly */
export function templateFor(p: { workflowTemplate?: string | null; actionType?: string | null; report?: ({ visitType?: string | null } & Record<string, unknown>) | null }) {
  if (p.workflowTemplate && WORKFLOW_TEMPLATES[p.workflowTemplate]) return p.workflowTemplate;
  const a = String(p.actionType ?? '').toLowerCase();
  if (p.report?.visitType === 'agency_brings_client' || /bring.*customer/.test(a)) return 'bring_customer';
  if (/\bcall\b|line/.test(a)) return 'call_followup';
  if (/training|internal_training/.test(a)) return 'training';
  // #PHASE3B — \bnew\b (not bare "new") so "renew" no longer false-matches; "invit" (stem, not
  // "invite") so "Invitation for ..." matches the same onboarding intent "Invite for ..." already does.
  if (/onboard|\bnew\b.*agency|invit|orientation/.test(a)) return 'onboarding';
  return 'routine_visit';
}

/** Everything `stepStates` needs. Loose on purpose: the callers pass whole Prisma rows. */
export interface WorkflowPlanLike {
  checklist?: Record<string, boolean> | null;
  workflowSteps?: Record<string, boolean> | null;
  workflowTemplate?: string | null;
  actionType?: string | null;
  purpose?: unknown[] | null;
  note?: string | null;
  outcome?: string | null;
  nextActionType?: string | null;
  communicationType?: string | null;
  status?: string | null;
  checkin?: { checkOutAt?: Date | null; photos?: { phase: string }[] } | null;
  report?: { visitType?: string | null; summary?: string | null; conversation?: string | null; recipientName?: string | null } | null;
}

/**
 * Which steps of this plan's template are done — the ONE definition of "done".
 *
 * Extracted from `computeProgress` (2026-10-07) so the stepper, the "Completed" badge and the
 * plan's terminal STATUS all read the same answer. They used not to: the badge was derived from
 * the data on every read, while `status` was written once, as a side effect inside the Next Action
 * handler, under a condition that had to be true AT THAT MOMENT. A plan could therefore show
 * Completed and still be `pending` forever — see `settleTerminalStatus` below.
 */
export function stepStates(p: WorkflowPlanLike & Record<string, unknown>, hasConversation: boolean) {
  const cl = (p.checklist ?? {}) as Record<string, boolean>;
  const manual = (p.workflowSteps ?? {}) as Record<string, boolean>;
  const checkedCount = CHECKLIST_ITEMS.filter((i) => cl[i.key]).length;
  const tplKey = templateFor(p);
  const isRoutineVisit = tplKey === 'routine_visit';
  const isCallText = tplKey === 'call_appointment'; // #call-text-redesign — user-facing "Call / Text"

  // data-derived steps
  const auto: Record<string, boolean> = {
    // #routine-visit-redesign / #call-text-redesign — for the guided Plan-stage templates, Plan is
    // complete only once Purpose (>=1), Planning Notes (non-empty), and the checklist (>=1 item)
    // are all satisfied; every other template keeps the original "the plan exists" behavior.
    plan: (isRoutineVisit || isCallText)
      ? (p.purpose?.length ?? 0) >= 1 && !!p.note?.trim() && checkedCount >= 1
      : true,
    checklist: checkedCount === CHECKLIST_ITEMS.length,
    checkin: !!p.checkin,
    // #routine-visit-redesign — for routine_visit, Activity means "at least one watermarked
    // confirmation photo" (VisitPhoto, phase='activity'). Unchanged for every other template
    // ('activity' is not referenced by any other template's step list today).
    activity: isRoutineVisit
      ? !!p.checkin?.photos?.some((ph: { phase: string }) => ph.phase === 'activity')
      : !!(p.report?.visitType || p.actionType),
    conversation: hasConversation,
    outcome: !!p.outcome,
    next_action: !!p.nextActionType,
    checkout: !!p.checkin?.checkOutAt,
    // #call-text-redesign — the Call / Text activity is done once a communication method (call|text)
    // has been recorded (platform is validated at persistence time). Only routine_visit's step list
    // uses 'activity'; only call_appointment's uses 'call_text' — so these are mutually isolated.
    call_text: !!p.communicationType,
    // #routine-visit-redesign — Report done = Summary + "Result / Next Action" (stored in the
    // existing `conversation` column). #call-text-redesign — Call/Text additionally requires the
    // mandatory Recipient Name. Only these two templates reference the 'report' step.
    report: isCallText
      ? !!p.report?.summary?.trim() && !!p.report?.conversation?.trim() && !!p.report?.recipientName?.trim()
      : !!p.report?.summary?.trim() && !!p.report?.conversation?.trim(),
  };

  return WORKFLOW_TEMPLATES[tplKey].steps.map((key) => ({
    key,
    label: STEP_LABELS[key] ?? key,
    done: AUTO_STEPS.has(key) ? !!auto[key] : !!manual[key],
    manual: !AUTO_STEPS.has(key),
  }));
}

/** Every step of the template is done — the same thing the stepper calls "Completed". */
export function isWorkflowComplete(p: WorkflowPlanLike & Record<string, unknown>, hasConversation: boolean): boolean {
  return stepStates(p, hasConversation).every((s) => s.done);
}

/**
 * A plan still running. Anything else is already settled.
 *
 * `done`, `cancelled` and `postponed` are settled for the obvious reason. `rescheduled` is settled
 * too, and that is not an oversight: rescheduling creates a NEW plan (see `rescheduledPlanId` in
 * VisitService), so the old row is finished. The rest of the codebase reads it the same way -
 * `status: { notIn: ['cancelled', 'rescheduled'] }` appears in three places in VisitService.
 *
 * Typed as `VisitStatus[]` so the compiler checks every member against the schema. It previously
 * held `'in_progress'`, which is a Task / HelpRequest / Onboarding status and has never been a
 * VisitStatus - and `as never` at the call site stopped TypeScript from saying so. Prisma rejected
 * the whole `in` array at RUNTIME instead, so `POST /visits/workflow-settle-stuck` answered 500
 * every time it was called. It had never once worked.
 */
export const LIVE_STATUSES: readonly VisitStatus[] = ['pending', 'waiting_confirmation', 'confirmed', 'on_route'];

/** Is this plan still running? Takes `unknown` because callers read it off a loose row. */
export function isLiveStatus(s: unknown): boolean {
  return (LIVE_STATUSES as readonly string[]).includes(String(s ?? ''));
}

/** The two templates whose Plan stage is guided; for both, Outcome is invisible and background. */
const GUIDED_TEMPLATES = ['routine_visit', 'call_appointment'] as const;

/**
 * Does this template's report ask for an Outcome? (FR07)
 *
 * The report gate used to require it of EVERY non-guided template, and `training` does not have an
 * `outcome` step - its stages are Attendance, Training, Evaluation, Certificate. So the gate would
 * have demanded a field the Training flow never shows, and the plan could never be completed by
 * anyone. It never came up only because Training has no check-out either, which is where the gate
 * used to run.
 *
 * Asking the template which stages it has keeps the gate and the screen in agreement by
 * construction, instead of by a list that has to be remembered.
 */
export type TemplateLike = Parameters<typeof templateFor>[0];

export function requiresOutcome(p: TemplateLike): boolean {
  const tpl = templateFor(p);
  if ((GUIDED_TEMPLATES as readonly string[]).includes(tpl)) return false;
  return (WORKFLOW_TEMPLATES[tpl]?.steps ?? []).includes('outcome');
}

/**
 * Is the report in? (FR07)
 *
 * The same four items the report gate checks in VisitService.reportStatus - Meeting Summary,
 * Conversation, Outcome where the template has one, and Next Action - so "Completed" and "report
 * complete" cannot drift apart. `hasConversation` is passed in because it may come from a
 * ConversationLog row rather than the report's own field.
 */
export function reportComplete(p: WorkflowPlanLike & Record<string, unknown>, hasConversation: boolean): boolean {
  if (!p.report?.summary?.trim()) return false;
  if (!hasConversation) return false;
  if (requiresOutcome(p) && !p.outcome) return false;
  return !!p.nextActionType;
}

/**
 * Templates that reach `done` when their REPORT is complete (FR07).
 *
 * Before this, check-in marked each of these `done` on the spot, so the meeting read as Completed
 * before anybody had written anything about it - which is exactly what FR07 forbids: "a meeting
 * cannot become Completed until its required report is submitted".
 *
 * The gate is the REPORT, not every manual tick. Requiring all of Company Profile, Agreement,
 * Certificate and the rest would be a different and much stricter rule than the one asked for, and
 * would strand plans whose work really was finished.
 */
export const REPORT_GATED_TEMPLATES = ['onboarding', 'call_followup', 'bring_customer', 'training'] as const;

export function isReportGatedTemplate(p: TemplateLike): boolean {
  const tpl = templateFor(p);
  // A report-only type has nothing BUT its report, so it is finished by it too (2026-12-08).
  return (REPORT_GATED_TEMPLATES as readonly string[]).includes(tpl) || isReportOnlyType(tpl);
}

/**
 * Templates whose report is the short form - Summary and "Result / Next Action", no Outcome chips:
 * the two guided ones and the report-only types.
 */
export function hasShortReport(p: TemplateLike): boolean {
  const tpl = templateFor(p);
  return (GUIDED_TEMPLATES as readonly string[]).includes(tpl) || isReportOnlyType(tpl);
}

/**
 * Should this plan now be `done`?
 *
 * Visit Agency (`routine_visit`) is settled on its whole 6-stage workflow, because for it check-in
 * deliberately does not finalise the plan (§7B). The four report-gated templates are settled on
 * their report. Call / Text finalises itself in `callTextNextAction`, which is the one action that
 * can complete it, so it is not settled from here.
 */
export function shouldFinalise(p: WorkflowPlanLike & Record<string, unknown>, hasConversation: boolean): boolean {
  if (!isLiveStatus(p.status)) return false;
  // A report-only type (2026-12-08) is its whole short workflow too: the report's own "Result / Next
  // Action" is its conversation, and no conversation log is asked for.
  if (templateFor(p) === 'routine_visit' || isReportOnlyType(templateFor(p))) return isWorkflowComplete(p, hasConversation);
  if (isReportGatedTemplate(p)) return reportComplete(p, hasConversation);
  return false;
}

const SETTLE_INCLUDE = {
  checkin: { select: { id: true, checkinAt: true, checkOutAt: true, photos: { select: { phase: true } } } },
  report: { select: { visitType: true, purposes: true, summary: true, conversation: true, recipientName: true } },
} as const;

/**
 * Move a finished Visit Agency plan to `done`, whatever order its steps were completed in.
 *
 * THE BUG THIS EXISTS FOR (reported 2026-10-06, a salesperson's finished visit): the terminal
 * status was set in ONE place — inside `setNextAction` — and only if `checkin.checkOutAt` was
 * already present at that instant:
 *
 *     const completing = isRoutine && !cancelling && !!p.checkin?.checkOutAt;
 *
 * Complete Next Action before checking out and the condition is false; check out afterwards and
 * nothing ever re-evaluates it. The stepper then reads the data and says **Completed** while
 * `status` sits at `pending` for good — and `status: 'done'` is what the agency's visit count, its
 * last-visit date, the Agency Score, the Matrix tick, Analytics and AI Insight all filter on. The
 * work was done, recorded, and invisible everywhere.
 *
 * So the decision is made from the data every time any step changes, instead of once from one
 * handler's point of view. It only ever moves a live plan to `done`; it never reopens anything.
 */
export async function settleTerminalStatus(
  db: PrismaService, planId: string, logger?: { warn(m: string): void },
): Promise<boolean> {
  try {
    return await finalise(db, planId, logger);
  } catch (e: unknown) {
    /**
     * Reconciling must never fail the action that triggered it. Submitting a report is the
     * salesperson's work; tidying the plan's status afterwards is ours, and ours going wrong must
     * not lose theirs. It says so in the log rather than disappearing, and the plan can be picked
     * up later by `settleStuck`.
     */
    logger?.warn(`settleTerminalStatus: plan ${planId} not settled — ${describeError(e)}`);
    return false;
  }
}

async function finalise(
  db: PrismaService, planId: string, logger?: { warn(m: string): void },
): Promise<boolean> {
  const p = await db.visitPlan.findUnique({ where: { id: planId }, include: SETTLE_INCLUDE });
  if (!p) return false;
  // Same rule as the report gate: a count that could not be read must not be reported as "no
  // conversation", which would hold a finished plan open on the strength of a failed query.
  const convCount = await db.conversationLog.count({ where: { visitPlanId: planId } })
    .catch((e: unknown) => {
      logger?.warn(`settleTerminalStatus: could not count conversation logs for plan ${planId} — ${describeError(e)}`);
      return null;
    });
  if (!shouldFinalise(p as never, convCount === null || convCount > 0)) return false;
  await db.visitPlan.update({ where: { id: planId }, data: { status: 'done' as never } });
  return true;
}

const STUCK_MINUTES = Number(process.env.WORKFLOW_STUCK_MINUTES ?? 30);

@Injectable()
export class VisitWorkflowService {
  private readonly logger = new Logger(VisitWorkflowService.name);

  constructor(
    private prisma: PrismaService,
    private audit: AuditService,
    private realtime: RealtimeGateway,
    private messaging: MessagingService,
    private gate: NotificationGate,
    // last, so the specs that build this by hand keep working; Nest itself refuses to start without it
    private followUps?: SellerFollowUpService,
  ) {}

  private planWithWorkflow(id: string) {
    return this.prisma.visitPlan.findUnique({
      where: { id },
      include: {
        agency: { select: { id: true, name: true } },
        employee: { select: { id: true, name: true } },
        // #routine-visit-redesign — checkin.photos (for the Activity step) and report
        // summary/conversation (for the new Report step) added to the existing selections.
        // #call-text-redesign — report.recipientName added for the Call/Text report step.
        checkin: { select: { id: true, checkinAt: true, checkOutAt: true, photos: { select: { phase: true } } } },
        report: { select: { visitType: true, purposes: true, summary: true, conversation: true, recipientName: true } },
      },
    });
  }

  /** #PHASE3A — key/label list for the template picker at plan-creation time (My Day). */
  listTemplates() {
    // What can be PLANNED. The report-only types are not here: they say what a report turned out to
    // be, and are chosen on the report (the type selector) or in Add Visit.
    return Object.entries(WORKFLOW_TEMPLATES).filter(([key]) => !isReportOnlyType(key)).map(([key, v]) => ({ key, label: v.label }));
  }

  /**
   * Reconcile the plan's terminal status, then report progress.
   *
   * Every mutating method below ends here, so a plan reaches `done` as soon as its last step is
   * finished — whichever step that turns out to be. `progress()` itself stays a pure read: a GET
   * must not write.
   */
  private async settleAndProgress(id: string) {
    await settleTerminalStatus(this.prisma, id, this.logger);
    return this.progress(id);
  }

  /**
   * One-off repair for plans that finished before the status was settled from the data.
   *
   * The prefilter is deliberately narrow — a live plan that already has a Next Action AND a
   * check-out is the only shape the old one-shot condition could miss — so this reads a handful of
   * rows, not the whole table. `settleTerminalStatus` then makes the real decision, so this never
   * gets to disagree with the stepper about what finished means.
   */
  async settleStuck() {
    const candidates = await this.prisma.visitPlan.findMany({
      where: {
        // No cast: the compiler now checks these against the VisitStatus enum, which is the
        // whole point - a bad value here is a 500 at runtime, not a type error at build time.
        status: { in: [...LIVE_STATUSES] },
        nextActionType: { not: null },
        // a report-only type has no check-in to wait for (2026-12-08)
        OR: [{ checkin: { is: { checkOutAt: { not: null } } } }, { workflowTemplate: { in: REPORT_ONLY_KEYS } }],
      },
      select: { id: true },
      take: 1000,
    });
    const settled: string[] = [];
    for (const { id } of candidates) {
      if (await settleTerminalStatus(this.prisma, id, this.logger)) settled.push(id);
    }
    this.logger.log(`settleStuck: ${settled.length} of ${candidates.length} candidate plans moved to done`);
    return { scanned: candidates.length, settled: settled.length, ids: settled };
  }

  /** Which steps are done → currentStep + % (used by the stepper and the manager board) */
  async progress(id: string) {
    const p = await this.planWithWorkflow(id);
    if (!p) throw new NotFoundException('Visit plan not found');
    // Same rule as the report gate in VisitService: a count that could not be read must not be
    // reported as "no conversation", which would show someone their own finished work as undone.
    const convCount = await this.prisma.conversationLog.count({ where: { visitPlanId: id } })
      .catch((e: unknown) => {
        this.logger.warn(`progress: could not count conversation logs for plan ${id} (${describeError(e)})`);
        return null;
      });
    return this.computeProgress(p, convCount === null || convCount > 0);
  }

  private computeProgress(p: any, hasConversation: boolean) {
    const cl = (p.checklist ?? {}) as Record<string, boolean>;
    const checkedCount = CHECKLIST_ITEMS.filter((i) => cl[i.key]).length;
    const tplKey = templateFor(p);
    const tpl = WORKFLOW_TEMPLATES[tplKey];
    const steps = stepStates(p, hasConversation);
    const completed = steps.filter((s) => s.done).length;
    const current = steps.find((s) => !s.done); // first step not yet done

    return {
      planId: p.id,
      template: tplKey,
      templateLabel: tpl.label,
      templates: Object.entries(WORKFLOW_TEMPLATES).map(([k, v]) => ({ key: k, label: v.label })),
      // Call and Text are two types on the selector and one template: what was recorded, else the plan
      callOrText: p.communicationType ?? p.plannedCommunicationType ?? null,
      steps,
      // checklist only matters for templates that include it
      hasChecklist: tpl.steps.includes('checklist'),
      checklist: { items: CHECKLIST_ITEMS.map((i) => ({ ...i, done: !!cl[i.key] })), completed: checkedCount, total: CHECKLIST_ITEMS.length },
      currentStep: current?.key ?? 'done',
      currentLabel: current?.label ?? 'Completed',
      percent: Math.round((completed / steps.length) * 100),
      outcome: p.outcome ?? null,
      nextActionType: p.nextActionType ?? null,
      nextActionAt: p.nextActionAt ?? null,
      // gate: Conversation required before check-out (only if this template has both)
      canCheckout: !tpl.steps.includes('conversation') || hasConversation,
    };
  }

  /**
   * #routine-visit-redesign — "Unable to Check-in" branch: Sales planned the visit but genuinely
   * cannot perform it (agency closed, unreachable, etc). Records a mandatory reason and routes
   * the workflow to Next Action; cancellation itself happens once Next Action is saved (see
   * setNextAction() below) — not here — since the business flow requires Task + Due Date first.
   */
  async unableToCheckin(user: RequestUser, id: string, reason: string) {
    if (!reason?.trim()) throw new BadRequestException('A reason is required');
    const p = await this.prisma.visitPlan.findUnique({ where: { id }, include: { checkin: true } });
    if (!p) throw new NotFoundException('Visit plan not found');
    if (p.checkin) throw new BadRequestException('Already checked in — Unable to Check-in no longer applies');
    await this.prisma.visitPlan.update({
      where: { id },
      data: { checkinSkippedReason: reason.trim(), stepUpdatedAt: new Date(), stuckRemindedAt: null },
    });
    void this.audit.log(user.id, 'update', 'visit_plan', id, { changes: ['checkinSkippedReason'], reason: reason.trim() });
    this.realtime.emitChange('visits', { id });
    return this.settleAndProgress(id);
  }

  /**
   * เลือก template ของงานนี้ — and, for a manager, correct one that was filed wrongly.
   *
   * #fix-wrong-category (owner, 2026-10-30, handwritten beside two circled rows on a printed
   * Management Activity Report: "+ fix wrong category"). Two things were wrong here.
   *
   * First, the rule was only in the browser. `WorkflowTemplateSelector` disabled itself once any
   * step past Plan was done, and this method accepted anything from anyone — so the lock stopped
   * the honest user and nobody else. The check now lives here, where it is actually a rule.
   *
   * Second, the lock had no way out. A rep who picks "Call / Text" and then does the work has
   * produced a row whose Category is wrong forever: the selector locks on the very progress that
   * makes the mistake visible, and it was closed to managers besides (`disabled={!isSales}`). A
   * manager may now correct it at any point. Nothing is deleted by the switch — the check-in, the
   * report and the communication record all stay on the plan — so the worst case of a wrong
   * correction is another correction.
   *
   * `callOrText` (owner, 2026-12-08: "to be or call or text") — Call and Text are two types on the
   * dropdown and one template here, so the choice comes with it. Before the work it is the plan's
   * intention; on a plan whose call or text was already recorded, or that is already finished, it
   * corrects what is recorded, because that is what every report counts.
   */
  async setTemplate(user: RequestUser, id: string, template: string, callOrText?: unknown) {
    if (!Object.prototype.hasOwnProperty.call(WORKFLOW_TEMPLATES, String(template ?? ''))) throw new BadRequestException('Invalid template');
    const choice = checkCallOrText(callOrText, template);
    if (choice.error) throw new BadRequestException(choice.error);
    // the type decides what every report counts, so a salesperson sets it on their own plans only
    const plan = await assertVisitAccess(this.prisma, user, id);
    if (isReportOnlyType(template)) {
      const open = await this.prisma.visitCheckin.findFirst({ where: { visitPlanId: id, checkOutAt: null }, select: { id: true } });
      // such a report has no Check-out button, so the check-in would stay open for good
      if (open) throw new BadRequestException('This visit is still checked in. Check out first, then change the type.');
    }
    const isManager = ['manager', 'admin', 'super_admin'].includes(user.role);
    if (!isManager) {
      const progress = await this.progress(id);
      if (progress.steps.some((s) => s.key !== 'plan' && s.done)) {
        throw new BadRequestException(
          'This activity has already progressed past Plan — ask a manager to correct the category.',
        );
      }
    }
    const communication = choice.value ? communicationFor(plan, choice.value) : {};
    const actionType = actionForType(template, plan.actionType);
    const actionMoved = actionType !== (plan.actionType ?? null);
    await this.prisma.visitPlan.update({
      where: { id },
      data: {
        workflowTemplate: template, ...communication, ...(actionMoved ? { actionType } : {}),
        stepUpdatedAt: new Date(), stuckRemindedAt: null,
      },
    });
    const reported = await this.moveReportVisitType(id, plan.workflowTemplate, template);
    void this.audit.log(user.id, 'update', 'visit_plan', id, {
      changes: ['workflowTemplate', ...Object.keys(communication), ...(actionMoved ? ['actionType'] : [])],
      workflowTemplate: template,
      ...(choice.value ? { callOrText: choice.value, previousCallOrText: plan.communicationType ?? plan.plannedCommunicationType ?? null } : {}),
      ...(actionMoved ? { previousActionType: plan.actionType ?? null } : {}),
      // A corrected category changes what a management report says happened, so the row it used to
      // say is kept — "it has always been Visit Agency" must not be a thing the audit log implies.
      previousTemplate: plan.workflowTemplate ?? null,
      ...reported,
      correctedByManager: isManager,
    });
    this.realtime.emitChange('visits', { id });
    return this.settleAndProgress(id);
  }

  /**
   * The report's own "an agency brought a customer" follows the type (`reportVisitType`). What the
   * report said before New Customer by Agency is kept in the audit entry and put back when the type is
   * corrected again. Call, Text and We Visit leave what the salesperson answered on the report alone.
   */
  private async moveReportVisitType(id: string, from: string | null, to: string): Promise<{ previousVisitType?: string | null }> {
    const report = await this.prisma.visitReport.findUnique({ where: { visitPlanId: id }, select: { visitType: true } });
    if (!report || from === to) return {};
    let next: string | null | undefined;
    if (from === 'new_customer_by_agency') {
      const before = await this.visitTypeBefore(id);
      next = reportVisitType(to, before) === null && isReportOnlyType(to) ? null : before;
    } else if (isReportOnlyType(to)) {
      next = reportVisitType(to, report.visitType);
    }
    if (next === undefined || next === report.visitType) return {};
    await this.prisma.visitReport.updateMany({ where: { visitPlanId: id }, data: { visitType: next } });
    return { previousVisitType: report.visitType };
  }

  /** What the report said when the type became New Customer by Agency, or null when nothing was kept. */
  private async visitTypeBefore(id: string): Promise<string | null> {
    const rows = await this.prisma.auditLog.findMany({
      where: { entity: 'visit_plan', entityId: id }, orderBy: { createdAt: 'desc' }, take: 100, select: { metadata: true },
    });
    const entry = rows.map((r) => r.metadata as Record<string, unknown> | null).find((m) => m?.workflowTemplate === 'new_customer_by_agency');
    return typeof entry?.previousVisitType === 'string' ? entry.previousVisitType : null;
  }

  /** ติ๊ก step ที่ไม่ได้มาจากข้อมูลอัตโนมัติ (เช่น Agreement, Unit Viewing, Certificate) */
  async toggleStep(user: RequestUser, id: string, stepKey: string, done: boolean) {
    if (AUTO_STEPS.has(stepKey)) throw new BadRequestException('This step is auto-computed and cannot be toggled manually');
    if (!STEP_LABELS[stepKey]) throw new BadRequestException('Invalid step');
    const p = await this.prisma.visitPlan.findUnique({ where: { id }, select: { workflowSteps: true } });
    if (!p) throw new NotFoundException('Visit plan not found');
    const next = { ...((p.workflowSteps ?? {}) as Record<string, boolean>), [stepKey]: !!done };
    await this.prisma.visitPlan.update({ where: { id }, data: { workflowSteps: next as never, stepUpdatedAt: new Date(), stuckRemindedAt: null } });
    void this.audit.log(user.id, 'update', 'visit_plan', id, { changes: ['workflowSteps'], step: stepKey, done });
    this.realtime.emitChange('visits', { id });
    return this.settleAndProgress(id);
  }

  private touch(id: string) {
    return this.prisma.visitPlan.update({ where: { id }, data: { stepUpdatedAt: new Date(), stuckRemindedAt: null } }).catch(() => null);
  }

  // ── Step 2: checklist ─────────────────────────────────────────────────────
  async setChecklist(user: RequestUser, id: string, checklist: Record<string, boolean>) {
    const p = await this.prisma.visitPlan.findUnique({ where: { id }, select: { id: true, checklist: true } });
    if (!p) throw new NotFoundException('Visit plan not found');
    const clean: Record<string, boolean> = {};
    for (const i of CHECKLIST_ITEMS) clean[i.key] = !!checklist?.[i.key];
    await this.prisma.visitPlan.update({ where: { id }, data: { checklist: clean as never, stepUpdatedAt: new Date(), stuckRemindedAt: null } });
    void this.audit.log(user.id, 'update', 'visit_plan', id, { changes: ['checklist'], checklist: clean });
    this.realtime.emitChange('visits', { id });
    return this.settleAndProgress(id);
  }

  // ── Step 7: outcome ───────────────────────────────────────────────────────
  async setOutcome(user: RequestUser, id: string, outcome: string, note?: string) {
    if (!OUTCOMES.includes(outcome as never)) throw new BadRequestException('Invalid outcome');

    // Agency Closed ฯลฯ = อ้างว่าไปถึงแล้วแต่เข้าพบไม่ได้ → ปลดบังคับ GPS/รูปถ่ายแล้ว เหลือเฉพาะเหตุผล
    if (EVIDENCE_REQUIRED_OUTCOMES.includes(outcome as never)) {
      if (!note?.trim()) throw new BadRequestException(`A reason/note is required before saving "${outcome}"`);
    }

    await this.prisma.visitPlan.update({
      where: { id },
      data: { outcome, outcomeNote: note?.trim() || null, stepUpdatedAt: new Date(), stuckRemindedAt: null },
    });
    void this.audit.log(user.id, 'update', 'visit_plan', id, { changes: ['outcome'], outcome, note: note?.trim() || null });
    this.realtime.emitChange('visits', { id });
    return this.settleAndProgress(id);
  }

  // ── Step 8: next action (makes the follow-up: the next activity, its task and its ring) ──
  /**
   * The follow-up of a plan, set on its own: after "Unable to Check-in", or before the report is written.
   * The report form sends the same three answers with the report (VisitService.submitReport), and both go
   * through SellerFollowUpService, so the rule - a next step, a date later than today, a time - is one rule
   * (owner, 2026-12-08). Saving again moves the follow-up; it used to add another task each time.
   */
  async setNextAction(user: RequestUser, id: string, type: string, at?: string, time?: string) {
    if (!isNextAction(type)) throw new BadRequestException('Invalid next action');
    // it makes work for the plan's seller, so it is theirs or a manager's to set
    await assertVisitAccess(this.prisma, user, id);
    const p = await this.planWithWorkflow(id);
    if (!p) throw new NotFoundException('Visit plan not found');
    const skipReason = (p as { checkinSkippedReason?: string | null }).checkinSkippedReason;
    // #routine-visit-redesign — completing Next Action on an Unable-to-Check-in plan (a reason
    // was recorded and no check-in ever happened) is what actually finalizes the cancellation.
    const cancelling = templateFor(p) === 'routine_visit' && !!skipReason && !p.checkin;
    const next = await this.followUps?.check({
      type: 'visit_plan', id, who: p.agency?.name ?? '', agencyId: p.agencyId, employeeId: p.employeeId, employeeName: p.employee?.name, purpose: p.purpose,
    }, { type, date: at, time }, true);
    if (next) await this.followUps!.place(next, user.id);
    /**
     * #visit-agency-redesign — for Visit Agency, Next Action is the LAST stage and finishing the
     * whole workflow means status `done` (per §7B).
     *
     * That used to be decided RIGHT HERE, as `isRoutine && !cancelling && !!p.checkin?.checkOutAt`,
     * which is only correct when Next Action happens to be the last thing done. Save it before
     * checking out and the condition was false; check out afterwards and nothing re-evaluated it,
     * leaving a visibly Completed plan stuck at `pending` for good. The finishing decision now
     * belongs to `settleTerminalStatus`, which this method ends in like every other step.
     *
     * Cancellation stays here: it is this step's own meaning, not a consequence of the data.
     */
    const when = next?.dueAt ?? null;
    await this.prisma.visitPlan.update({
      where: { id },
      data: {
        nextActionType: type, nextActionAt: when, stepUpdatedAt: new Date(), stuckRemindedAt: null,
        ...(cancelling ? { status: 'cancelled' as never } : {}),
      },
    });

    // #visit-agency-redesign — propagate the terminal state to the Agency Matrix "Visit Agency" (V)
    // cell so it no longer shows the old planned state (this was a confirmed verification-report bug).
    //   cancelled → explicit AgencyActivityMark(visit, cancelled, reason) → V shows ✕ + viewable reason
    //              (the cancelled VisitPlan is excluded from getMatrix()'s synthetic cells, so an
    //               explicit mark is required to represent it).
    //   done      → VisitPlan.status='done' already drives the synthetic V ✓ cell; no mark needed.
    if (cancelling) {
      await this.setMatrixMark(user, p, 'visit', 'cancelled', skipReason ?? undefined);
      await this.followUps?.syncPlan(id);
    }

    void this.audit.log(user.id, 'update', 'visit_plan', id, { changes: ['nextActionType'], nextActionType: type, nextActionAt: when });
    this.realtime.emitChange('visits', { id });
    return this.settleAndProgress(id);
  }

  // #visit-agency-redesign — best-effort write of an Agency Matrix mark from the workflow side
  // (mirrors VisitService.setMatrixMark). No throw: a Matrix hiccup must never block the workflow.
  private async setMatrixMark(
    user: RequestUser,
    p: { agencyId: string; employeeId: string; planDate: Date },
    activityType: 'plan' | 'visit',
    status: 'planned' | 'done' | 'cancelled',
    reason?: string,
  ) {
    const date = new Date(p.planDate.toISOString().slice(0, 10) + 'T00:00:00.000Z');
    await this.prisma.agencyActivityMark.upsert({
      where: { agencyId_employeeId_date_activityType: { agencyId: p.agencyId, employeeId: p.employeeId, date, activityType } },
      create: { agencyId: p.agencyId, employeeId: p.employeeId, date, activityType, status, reason: reason ?? undefined, createdById: user.id },
      update: { status, ...(reason ? { reason } : {}) },
    }).catch(() => {});
    this.realtime.emitChange('matrix', { agencyId: p.agencyId, employeeId: p.employeeId, date: date.toISOString().slice(0, 10) });
  }

  /** Gate used before check-out — Conversation is required (for templates that have that step) */
  async assertCanCheckout(planId: string) {
    const p = await this.planWithWorkflow(planId);
    if (!p) return;
    const tpl = WORKFLOW_TEMPLATES[templateFor(p)];
    if (!tpl.steps.includes('conversation')) return; // this workflow doesn't require one
    // The sharpest form of the same fault: a failed count became 0 and 0 threw, so a transient
    // database error was indistinguishable from "you have not written anything" — and the person
    // was told to do something they had already done, with no way to clear it.
    const n = await this.prisma.conversationLog.count({ where: { visitPlanId: planId } })
      .catch((e: unknown) => {
        this.logger.warn(`conversation requirement: could not count logs for plan ${planId} — allowing the step (${describeError(e)})`);
        return null;
      });
    if (n === 0) throw new BadRequestException('Conversation is required.');
  }

  // ── Manager dashboard: who is on which step, and how far along ────────────
  /**
   * `employeeIds` is whose plans the caller may see (VisitService.boardScope): `null` for management,
   * a team lead's team, or just themselves. The closer role used to open every seller's board with
   * the agency of each visit; since 2026-12-10 it opens what the shared sight does.
   */
  async managerBoard(date?: string, employeeIds: string[] | null = null) {
    const day = date ?? bangkokToday();
    const range = dayRangeFilter(day, day, 'The board date')!;
    const plans = await this.prisma.visitPlan.findMany({
      where: { planDate: range, ...(employeeIds ? { employeeId: { in: employeeIds } } : {}) },
      include: {
        agency: { select: { id: true, name: true } },
        employee: { select: { id: true, name: true } },
        checkin: { select: { id: true, checkinAt: true, checkOutAt: true } },
        report: { select: { visitType: true, purposes: true } },
      },
      orderBy: { planDate: 'asc' },
      take: 300,
    });
    const ids = plans.map((p) => p.id);
    const convs = ids.length
      ? await this.prisma.conversationLog.findMany({ where: { visitPlanId: { in: ids } }, select: { visitPlanId: true } }).catch(() => [])
      : [];
    const hasConv = new Set(convs.map((c) => c.visitPlanId));

    const rows = plans.map((p) => {
      const pr = this.computeProgress(p, hasConv.has(p.id));
      return {
        planId: p.id, agency: p.agency?.name ?? '', sales: p.employee?.name ?? '', salesId: p.employee?.id,
        percent: pr.percent, currentStep: pr.currentStep, currentLabel: pr.currentLabel,
        outcome: pr.outcome, status: p.status,
      };
    });

    // per-sales roll-up (John 80% · current step Conversation)
    const bySales = new Map<string, { sales: string; total: number; sumPercent: number; completed: number; current: string }>();
    for (const r of rows) {
      const k = r.salesId ?? r.sales;
      if (!bySales.has(k)) bySales.set(k, { sales: r.sales, total: 0, sumPercent: 0, completed: 0, current: r.currentLabel });
      const s = bySales.get(k)!;
      s.total++; s.sumPercent += r.percent;
      if (r.percent === 100) s.completed++; else s.current = r.currentLabel;
    }
    const summary = [...bySales.values()].map((s) => ({
      sales: s.sales, visits: s.total, avgPercent: Math.round(s.sumPercent / s.total),
      completed: s.completed, currentStep: s.completed === s.total ? 'Completed' : s.current,
    })).sort((a, b) => a.avgPercent - b.avgPercent);

    return { date: day, rows, summary };
  }

  /**
   * KPI dashboard — 8 ตัวชี้วัดตามสเปค
   * planned / check-in ตรงเวลา / conversation ครบ / follow-up ตามกำหนด /
   * visit→opportunity / opportunity→booking / request help / escalated
   */
  async kpi(from?: string, to?: string) {
    // A missing bound falls back to the one that WAS given, and only then to today. The old line
    // defaulted each side to today independently, so `?to=2026-10-01` on its own asked for
    // today → 1 October: a backwards range, which used to return an empty dashboard and would now
    // be refused as one. Half a range means that one day, which is what the board above does too.
    const today = bangkokToday();
    const range = dayRangeFilter(from ?? to ?? today, to ?? from ?? today, 'The KPI date range')!;
    // `range` is date keys, for `planDate` (@db.Date). The `createdAt` counts below are timestamps
    // and take the same days as Bangkok instants (owner, 2026-11-19).
    const createdIn = businessInstants(range);

    const plans = await this.prisma.visitPlan.findMany({
      where: { planDate: range },
      include: { checkin: { select: { checkinAt: true } }, report: { select: { newLeads: true, interestLevel: true } } },
      take: 2000,
    });
    const ids = plans.map((p) => p.id);

    const [convs, followUps, helpTotal, helpEscalated, bookings] = await Promise.all([
      ids.length ? this.prisma.conversationLog.findMany({ where: { visitPlanId: { in: ids } }, select: { visitPlanId: true } }).catch(() => []) : [],
      this.prisma.followUpTask.findMany({ where: { createdAt: createdIn }, select: { status: true, dueDate: true, doneAt: true } }).catch(() => []),
      this.prisma.helpRequest.count({ where: { createdAt: createdIn } }).catch(zeroOnError(this.logger, 'workflow KPI: help requests')),
      this.prisma.helpRequest.count({ where: { createdAt: createdIn, escalatedAt: { not: null } } }).catch(zeroOnError(this.logger, 'workflow KPI: escalated help requests')),
      this.prisma.booking.count({
        where: { createdAt: createdIn, deletedAt: null, dataScope: { not: 'legacy' } },
      }).catch(zeroOnError(this.logger, 'workflow KPI: bookings')),
    ]);
    const convPlanIds = new Set(convs.map((c) => c.visitPlanId));

    const planned = plans.length;
    const checkedIn = plans.filter((p) => p.checkin).length;
    // "ตรงเวลา" = เช็คอินภายในวันที่วางแผนไว้
    const onTime = plans.filter((p) => {
      if (!p.checkin?.checkinAt) return false;
      // The check-in's BANGKOK day against the plan's date key: a 06:30 check-in on the planned
      // day was a UTC day early, and counted as late.
      return bangkokToday(new Date(p.checkin.checkinAt)) === new Date(p.planDate).toISOString().slice(0, 10);
    }).length;
    const withConversation = plans.filter((p) => convPlanIds.has(p.id)).length;

    const fuDone = followUps.filter((f) => f.status === 'done').length;
    const fuOnTime = followUps.filter((f) => f.status === 'done' && f.dueDate && f.doneAt && new Date(f.doneAt) <= new Date(f.dueDate)).length;

    // opportunity = เยี่ยมแล้วได้ lead หรือสนใจระดับสูง
    const opportunities = plans.filter((p) => (p.report?.newLeads ?? 0) > 0 || p.report?.interestLevel === 'high').length;
    const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0);

    return {
      // The days that were asked for, echoed as the days they are. Previously the two ends of the
      // internal range, where `to` was 23:59:59.999 of the last day — now half-open, so returning
      // `range.lt` would report the day AFTER the one the caller asked about.
      from: from ?? today, to: to ?? today,
      plannedVisits: planned,
      checkedIn,
      onTimeCheckinPct: pct(onTime, planned),
      conversationsComplete: withConversation,
      conversationCompletePct: pct(withConversation, checkedIn),
      followUpsDone: fuDone,
      followUpOnTimePct: pct(fuOnTime, fuDone),
      visitToOpportunityPct: pct(opportunities, checkedIn),
      opportunityToBookingPct: pct(bookings, opportunities),
      opportunities, bookings,
      helpRequests: helpTotal,
      escalated: helpEscalated,
    };
  }

  // ── Smart reminder: stuck on the same step > 30 min ───────────────────────
  @Cron('*/10 * * * *')
  @CatchCron()
  async stuckSweep() {
    const cutoff = new Date(Date.now() - STUCK_MINUTES * 60000);
    const plans = await this.prisma.visitPlan.findMany({
      where: {
        status: { notIn: ['done', 'cancelled'] as never },
        stepUpdatedAt: { not: null, lt: cutoff },
        stuckRemindedAt: null,
        checkin: { isNot: null },   // เริ่มทำงานแล้วแต่ค้าง
      },
      include: {
        agency: { select: { name: true } }, employee: { select: { id: true, name: true } },
        checkin: { select: { id: true, checkOutAt: true } }, report: { select: { visitType: true, purposes: true } },
      },
      take: 100,
    }).catch(() => [] as any[]);
    if (!plans.length) return { reminded: 0 };

    const ids = (plans as any[]).map((p) => p.id);
    const convs = await this.prisma.conversationLog.findMany({ where: { visitPlanId: { in: ids } }, select: { visitPlanId: true } }).catch(() => []);
    const hasConv = new Set(convs.map((c) => c.visitPlanId));

    let n = 0;
    const send = await this.gate.isOn('visit_overdue_nudge');
    for (const p of plans as any[]) {
      if (p.checkin?.checkOutAt) continue; // finished
      const pr = this.computeProgress(p, hasConv.has(p.id));
      if (pr.currentStep === 'done') continue;
      const text = [
        `⏰ Please complete ${pr.currentLabel}.`,
        `${p.agency?.name ?? ''} — workflow ${pr.percent}% complete`,
        `👉 ${APP_URL}/visits/${p.id}`,
      ].join('\n');
      if (send) await this.messaging.notifyEmployee(p.employee.id, text).catch(() => {});
      await this.prisma.visitPlan.update({ where: { id: p.id }, data: { stuckRemindedAt: new Date() } }).catch(() => {});
      n++;
      this.logger.log(`Stuck reminder → ${p.employee?.name}: ${pr.currentLabel} (${p.agency?.name})`);
    }
    return { reminded: n };
  }
}
