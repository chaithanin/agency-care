import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { MessagingService } from '../notification/messaging.service';
import { RequestUser } from '../common/current-user.decorator';

const APP_URL = process.env.APP_URL ?? 'https://agency.chaithanin.com';

/** Before-visit checklist (Step 2) */
export const CHECKLIST_ITEMS = [
  { key: 'brochure', label: 'Brochure' },
  { key: 'priceList', label: 'Price List' },
  { key: 'promotion', label: 'Promotion' },
  { key: 'contract', label: 'Contract' },
  { key: 'appointmentSet', label: 'Appointment set' },
  { key: 'customerConfirmed', label: 'Customer confirmed' },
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
export const NEXT_ACTIONS = [
  'call_again', 'visit_again', 'send_promotion', 'send_price', 'prepare_contract', 'bring_customer', 'training', 'other',
] as const;

/** All known steps. "auto" steps are derived from data; the rest are manual ticks. */
const STEP_LABELS: Record<string, string> = {
  plan: 'Plan', checklist: 'Checklist', checkin: 'Check-in', activity: 'Activity',
  conversation: 'Conversation', outcome: 'Outcome', next_action: 'Next Action', checkout: 'Check-out',
  // template-specific (manual)
  call: 'Call', company_profile: 'Company Profile', agreement: 'Agreement',
  customer_arrival: 'Customer Arrival', unit_viewing: 'Unit Viewing', feedback: 'Feedback',
  attendance: 'Attendance', training: 'Training', evaluation: 'Evaluation', certificate: 'Certificate',
  follow_up: 'Follow-up',
  appointment_set: 'Appointment Set', confirm_appointment: 'Confirm Appointment',
};
const AUTO_STEPS = new Set(['plan', 'checklist', 'checkin', 'activity', 'conversation', 'outcome', 'next_action', 'checkout']);

/** 5 workflow templates — different work needs different steps */
export const WORKFLOW_TEMPLATES: Record<string, { label: string; steps: string[] }> = {
  routine_visit: {
    label: 'Routine Visit',
    steps: ['plan', 'checklist', 'checkin', 'activity', 'conversation', 'outcome', 'next_action', 'checkout'],
  },
  onboarding: {
    label: 'New Agency Onboarding',
    steps: ['plan', 'checkin', 'company_profile', 'agreement', 'conversation', 'outcome', 'follow_up', 'checkout'],
  },
  call_followup: {
    label: 'Call Follow-up',
    steps: ['plan', 'call', 'conversation', 'outcome', 'next_action'],
  },
  // โทรเพื่อ "นัดหมาย" — ต่างจาก Call Follow-up ตรงที่จบด้วยการยืนยันนัดและลงวันในปฏิทิน
  call_appointment: {
    label: 'Call Appointment',
    steps: ['plan', 'call', 'conversation', 'appointment_set', 'confirm_appointment', 'outcome', 'next_action'],
  },
  bring_customer: {
    label: 'Bring Customer',
    steps: ['plan', 'checkin', 'customer_arrival', 'unit_viewing', 'feedback', 'conversation', 'outcome', 'next_action', 'checkout'],
  },
  training: {
    label: 'Training / Event',
    steps: ['plan', 'attendance', 'training', 'evaluation', 'certificate', 'conversation', 'next_action'],
  },
};

/** pick a template from the plan's action type when not set explicitly */
function templateFor(p: { workflowTemplate?: string | null; actionType?: string | null; report?: { visitType?: string | null } | null }) {
  if (p.workflowTemplate && WORKFLOW_TEMPLATES[p.workflowTemplate]) return p.workflowTemplate;
  const a = String(p.actionType ?? '').toLowerCase();
  if (p.report?.visitType === 'agency_brings_client' || /bring.*customer/.test(a)) return 'bring_customer';
  if (/\bcall\b|line/.test(a)) return 'call_followup';
  if (/training|internal_training/.test(a)) return 'training';
  if (/onboard|new.*agency|invite|orientation/.test(a)) return 'onboarding';
  return 'routine_visit';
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
  ) {}

  private planWithWorkflow(id: string) {
    return this.prisma.visitPlan.findUnique({
      where: { id },
      include: {
        agency: { select: { id: true, name: true } },
        employee: { select: { id: true, name: true } },
        checkin: { select: { id: true, checkinAt: true, checkOutAt: true } },
        report: { select: { visitType: true, purposes: true } },
      },
    });
  }

  /** Which steps are done → currentStep + % (used by the stepper and the manager board) */
  async progress(id: string) {
    const p = await this.planWithWorkflow(id);
    if (!p) throw new NotFoundException('ไม่พบแผนการเข้าเยี่ยม');
    const convCount = await this.prisma.conversationLog.count({ where: { visitPlanId: id } }).catch(() => 0);
    return this.computeProgress(p, convCount > 0);
  }

  private computeProgress(p: any, hasConversation: boolean) {
    const cl = (p.checklist ?? {}) as Record<string, boolean>;
    const manual = (p.workflowSteps ?? {}) as Record<string, boolean>;
    const checkedCount = CHECKLIST_ITEMS.filter((i) => cl[i.key]).length;

    // data-derived steps
    const auto: Record<string, boolean> = {
      plan: true, // the plan exists
      checklist: checkedCount === CHECKLIST_ITEMS.length,
      checkin: !!p.checkin,
      activity: !!(p.report?.visitType || p.actionType),
      conversation: hasConversation,
      outcome: !!p.outcome,
      next_action: !!p.nextActionType,
      checkout: !!p.checkin?.checkOutAt,
    };

    const tplKey = templateFor(p);
    const tpl = WORKFLOW_TEMPLATES[tplKey];
    const steps = tpl.steps.map((key) => ({
      key,
      label: STEP_LABELS[key] ?? key,
      done: AUTO_STEPS.has(key) ? !!auto[key] : !!manual[key],
      manual: !AUTO_STEPS.has(key),
    }));
    const completed = steps.filter((s) => s.done).length;
    const current = steps.find((s) => !s.done); // first step not yet done

    return {
      planId: p.id,
      template: tplKey,
      templateLabel: tpl.label,
      templates: Object.entries(WORKFLOW_TEMPLATES).map(([k, v]) => ({ key: k, label: v.label })),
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

  /** เลือก template ของงานนี้ */
  async setTemplate(user: RequestUser, id: string, template: string) {
    if (!WORKFLOW_TEMPLATES[template]) throw new BadRequestException('template ไม่ถูกต้อง');
    await this.prisma.visitPlan.update({ where: { id }, data: { workflowTemplate: template, stepUpdatedAt: new Date(), stuckRemindedAt: null } });
    void this.audit.log(user.id, 'update', 'visit_plan', id, { changes: ['workflowTemplate'], workflowTemplate: template });
    this.realtime.emitChange('visits', { id });
    return this.progress(id);
  }

  /** ติ๊ก step ที่ไม่ได้มาจากข้อมูลอัตโนมัติ (เช่น Agreement, Unit Viewing, Certificate) */
  async toggleStep(user: RequestUser, id: string, stepKey: string, done: boolean) {
    if (AUTO_STEPS.has(stepKey)) throw new BadRequestException('ขั้นตอนนี้ระบบคำนวณให้อัตโนมัติ ติ๊กเองไม่ได้');
    if (!STEP_LABELS[stepKey]) throw new BadRequestException('ขั้นตอนไม่ถูกต้อง');
    const p = await this.prisma.visitPlan.findUnique({ where: { id }, select: { workflowSteps: true } });
    if (!p) throw new NotFoundException('ไม่พบแผนการเข้าเยี่ยม');
    const next = { ...((p.workflowSteps ?? {}) as Record<string, boolean>), [stepKey]: !!done };
    await this.prisma.visitPlan.update({ where: { id }, data: { workflowSteps: next as never, stepUpdatedAt: new Date(), stuckRemindedAt: null } });
    void this.audit.log(user.id, 'update', 'visit_plan', id, { changes: ['workflowSteps'], step: stepKey, done });
    this.realtime.emitChange('visits', { id });
    return this.progress(id);
  }

  private touch(id: string) {
    return this.prisma.visitPlan.update({ where: { id }, data: { stepUpdatedAt: new Date(), stuckRemindedAt: null } }).catch(() => null);
  }

  // ── Step 2: checklist ─────────────────────────────────────────────────────
  async setChecklist(user: RequestUser, id: string, checklist: Record<string, boolean>) {
    const p = await this.prisma.visitPlan.findUnique({ where: { id }, select: { id: true, checklist: true } });
    if (!p) throw new NotFoundException('ไม่พบแผนการเข้าเยี่ยม');
    const clean: Record<string, boolean> = {};
    for (const i of CHECKLIST_ITEMS) clean[i.key] = !!checklist?.[i.key];
    await this.prisma.visitPlan.update({ where: { id }, data: { checklist: clean as never, stepUpdatedAt: new Date(), stuckRemindedAt: null } });
    void this.audit.log(user.id, 'update', 'visit_plan', id, { changes: ['checklist'], checklist: clean });
    this.realtime.emitChange('visits', { id });
    return this.progress(id);
  }

  // ── Step 7: outcome ───────────────────────────────────────────────────────
  async setOutcome(user: RequestUser, id: string, outcome: string, note?: string) {
    if (!OUTCOMES.includes(outcome as never)) throw new BadRequestException('outcome ไม่ถูกต้อง');

    // Agency Closed ฯลฯ = อ้างว่าไปถึงแล้วแต่เข้าพบไม่ได้ → ต้องมีหลักฐานครบก่อนปิดงาน
    // (GPS + เวลา check-in จาก VisitCheckin, รูปถ่าย, และเหตุผล)
    if (EVIDENCE_REQUIRED_OUTCOMES.includes(outcome as never)) {
      const plan = await this.prisma.visitPlan.findUnique({
        where: { id },
        select: {
          checkin: { select: { id: true, latitude: true, longitude: true, checkinAt: true, photos: { select: { id: true } } } },
          workPhotos: { select: { id: true } },
        },
      });
      if (!plan) throw new NotFoundException('ไม่พบแผน');
      const missing: string[] = [];
      if (!plan.checkin) missing.push('GPS check-in (ต้อง check-in ที่หน้างานก่อน)');
      const photoCount = (plan.workPhotos?.length ?? 0) + (plan.checkin?.photos?.length ?? 0);
      if (photoCount === 0) missing.push('รูปถ่ายเป็นหลักฐาน');
      if (!note?.trim()) missing.push('เหตุผล/หมายเหตุ');
      if (missing.length) throw new BadRequestException(`ต้องมีข้อมูลให้ครบก่อนบันทึก "${outcome}": ${missing.join(', ')}`);
    }

    await this.prisma.visitPlan.update({
      where: { id },
      data: { outcome, outcomeNote: note?.trim() || null, stepUpdatedAt: new Date(), stuckRemindedAt: null },
    });
    void this.audit.log(user.id, 'update', 'visit_plan', id, { changes: ['outcome'], outcome, note: note?.trim() || null });
    this.realtime.emitChange('visits', { id });
    return this.progress(id);
  }

  // ── Step 8: next action (auto-creates a follow-up task) ───────────────────
  async setNextAction(user: RequestUser, id: string, type: string, at?: string) {
    if (!NEXT_ACTIONS.includes(type as never)) throw new BadRequestException('next action ไม่ถูกต้อง');
    const p = await this.planWithWorkflow(id);
    if (!p) throw new NotFoundException('ไม่พบแผนการเข้าเยี่ยม');
    const when = at ? new Date(at) : null;
    await this.prisma.visitPlan.update({
      where: { id }, data: { nextActionType: type, nextActionAt: when, stepUpdatedAt: new Date(), stuckRemindedAt: null },
    });

    // สร้าง Task ให้อัตโนมัติตามที่เลือก
    const title = `${type.replace(/_/g, ' ')} — ${p.agency?.name ?? ''}`.trim();
    await this.prisma.followUpTask.create({
      data: {
        agencyId: p.agencyId, visitPlanId: id, assigneeId: p.employeeId, createdById: user.id,
        title, dueDate: when ?? null, status: 'open',
      },
    }).catch(() => null);

    void this.audit.log(user.id, 'update', 'visit_plan', id, { changes: ['nextActionType'], nextActionType: type, nextActionAt: when });
    this.realtime.emitChange('visits', { id });
    return this.progress(id);
  }

  /** Gate used before check-out — Conversation is required (for templates that have that step) */
  async assertCanCheckout(planId: string) {
    const p = await this.planWithWorkflow(planId);
    if (!p) return;
    const tpl = WORKFLOW_TEMPLATES[templateFor(p)];
    if (!tpl.steps.includes('conversation')) return; // this workflow doesn't require one
    const n = await this.prisma.conversationLog.count({ where: { visitPlanId: planId } }).catch(() => 0);
    if (n === 0) throw new BadRequestException('Conversation is required.');
  }

  // ── Manager dashboard: who is on which step, and how far along ────────────
  async managerBoard(date?: string) {
    const day = date ?? new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' });
    const start = new Date(`${day}T00:00:00.000Z`);
    const end = new Date(`${day}T23:59:59.999Z`);
    const plans = await this.prisma.visitPlan.findMany({
      where: { planDate: { gte: start, lte: end } },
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
    const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' });
    const start = new Date(`${from ?? today}T00:00:00.000Z`);
    const end = new Date(`${to ?? today}T23:59:59.999Z`);

    const plans = await this.prisma.visitPlan.findMany({
      where: { planDate: { gte: start, lte: end } },
      include: { checkin: { select: { checkinAt: true } }, report: { select: { newLeads: true, interestLevel: true } } },
      take: 2000,
    });
    const ids = plans.map((p) => p.id);

    const [convs, followUps, helpTotal, helpEscalated, bookings] = await Promise.all([
      ids.length ? this.prisma.conversationLog.findMany({ where: { visitPlanId: { in: ids } }, select: { visitPlanId: true } }).catch(() => []) : [],
      this.prisma.followUpTask.findMany({ where: { createdAt: { gte: start, lte: end } }, select: { status: true, dueDate: true, doneAt: true } }).catch(() => []),
      this.prisma.helpRequest.count({ where: { createdAt: { gte: start, lte: end } } }).catch(() => 0),
      this.prisma.helpRequest.count({ where: { createdAt: { gte: start, lte: end }, escalatedAt: { not: null } } }).catch(() => 0),
      this.prisma.booking.count({ where: { createdAt: { gte: start, lte: end } } }).catch(() => 0),
    ]);
    const convPlanIds = new Set(convs.map((c) => c.visitPlanId));

    const planned = plans.length;
    const checkedIn = plans.filter((p) => p.checkin).length;
    // "ตรงเวลา" = เช็คอินภายในวันที่วางแผนไว้
    const onTime = plans.filter((p) => {
      if (!p.checkin?.checkinAt) return false;
      return new Date(p.checkin.checkinAt).toISOString().slice(0, 10) === new Date(p.planDate).toISOString().slice(0, 10);
    }).length;
    const withConversation = plans.filter((p) => convPlanIds.has(p.id)).length;

    const fuDone = followUps.filter((f) => f.status === 'done').length;
    const fuOnTime = followUps.filter((f) => f.status === 'done' && f.dueDate && f.doneAt && new Date(f.doneAt) <= new Date(f.dueDate)).length;

    // opportunity = เยี่ยมแล้วได้ lead หรือสนใจระดับสูง
    const opportunities = plans.filter((p) => (p.report?.newLeads ?? 0) > 0 || p.report?.interestLevel === 'high').length;
    const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0);

    return {
      from: start, to: end,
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
    for (const p of plans as any[]) {
      if (p.checkin?.checkOutAt) continue; // finished
      const pr = this.computeProgress(p, hasConv.has(p.id));
      if (pr.currentStep === 'done') continue;
      const text = [
        `⏰ Please complete ${pr.currentLabel}.`,
        `${p.agency?.name ?? ''} — workflow ${pr.percent}% complete`,
        `👉 ${APP_URL}/visits/${p.id}`,
      ].join('\n');
      await this.messaging.notifyEmployee(p.employee.id, text).catch(() => {});
      await this.prisma.visitPlan.update({ where: { id: p.id }, data: { stuckRemindedAt: new Date() } }).catch(() => {});
      n++;
      this.logger.log(`Stuck reminder → ${p.employee?.name}: ${pr.currentLabel} (${p.agency?.name})`);
    }
    return { reminded: n };
  }
}
