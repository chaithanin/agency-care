import { NotificationService } from '../notification/notification.service';
import { TaskService } from '../task/task.service';
import { WorkflowScheduler } from '../automation/automation.scheduler';
import { DepositsService } from '../deposits/deposits.service';
import { HelpRequestService } from '../help-request/help-request.service';
import { PromotionService } from '../promotion/promotion.service';
import { RegulationService } from '../regulation/regulation.service';
import { VisitWorkflowService } from '../visit/visit-workflow.service';

// PR 2: every scheduled job asks its switch. Switched off → nothing is sent. Where the job also changes
// data (an escalation, a promotion reminder, a "visit running over" mark), the change still happens and
// is recorded, so switching the notification back on never releases a backlog of old messages.

const gate = (off: string[] = []) => ({
  isOn: jest.fn().mockImplementation(async (k: string) => !off.includes(k)),
  channelOn: jest.fn().mockResolvedValue(true),
  invalidate: jest.fn(),
});
const cfg = (vals: Record<string, string> = {}) => ({ get: (k: string, d?: unknown) => vals[k] ?? d }) as never;

describe('the jobs that needed NOTIFY_ENABLED / DAILY_SUMMARY_ENABLED now follow the page switch', () => {
  const cases: [string, keyof NotificationService][] = [
    ['team_no_checkin', 'teamCheckinCron'],
    ['focus_agencies', 'focusAndOnboardingReminder'],
    ['monthly_low_plan', 'lowPlanCron'],
    ['notif_summary', 'dailySummaryCron'],
    ['notif_tomorrow', 'tomorrowReminderCron'],
    ['notif_underplanned', 'underplannedCron'],
    ['notif_daily', 'dailyReminder'],
  ];
  it.each(cases)('%s off → the job stops before reading anything', async (key, method) => {
    const prisma = new Proxy({}, { get: () => { throw new Error('should not read data when switched off'); } });
    const g = gate([key]);
    const svc = new NotificationService(prisma as never, cfg(), {} as never, {} as never, g as never);
    await expect((svc[method] as () => Promise<unknown>).call(svc)).resolves.toBeUndefined();
    expect(g.isOn).toHaveBeenCalledWith(key);
  });

  it('no longer needs NOTIFY_ENABLED: with the switch on, the job runs without it', async () => {
    const svc = new NotificationService({} as never, cfg(), {} as never, {} as never, gate() as never);
    const spy = jest.spyOn(svc, 'notifyTeamNoCheckin' as never).mockResolvedValue(undefined as never);
    await svc.teamCheckinCron();
    expect(spy).toHaveBeenCalled();
  });

  it('overdue-task reminder: off → nothing; the page switch replaces NOTIFY_ENABLED', async () => {
    const off = new TaskService({} as never, cfg(), {} as never, {} as never, {} as never, {} as never, gate(['task_overdue_daily']) as never);
    const offSpy = jest.spyOn(off, 'sendDailyTaskReminders').mockResolvedValue(undefined as never);
    await off.dailyTaskReminderCron();
    expect(offSpy).not.toHaveBeenCalled();
    const on = new TaskService({} as never, cfg(), {} as never, {} as never, {} as never, {} as never, gate() as never);
    const onSpy = jest.spyOn(on, 'sendDailyTaskReminders').mockResolvedValue(undefined as never);
    await on.dailyTaskReminderCron();
    expect(onSpy).toHaveBeenCalled();
  });
});

describe('jobs that had no switch at all', () => {
  it('follow-up reminders and escalation', async () => {
    const prisma = { customerLead: { findMany: jest.fn().mockResolvedValue([]) }, task: { groupBy: jest.fn().mockResolvedValue([]) } };
    const sch = new WorkflowScheduler(prisma as never, {} as never, {} as never, gate(['followup_reminders', 'followup_escalation']) as never);
    await sch.remind0800(); await sch.remind1300(); await sch.remind1600(); await sch.remind1800(); await sch.escalateOverdue();
    expect(prisma.customerLead.findMany).not.toHaveBeenCalled();
    expect(prisma.task.groupBy).not.toHaveBeenCalled();
  });

  it('daily deposit follow-up', async () => {
    const prisma = { agencyDeposit: { findMany: jest.fn() } };
    await new DepositsService(prisma as never, {} as never, gate(['deposit_followup']) as never).runDailyDepositFollowup();
    expect(prisma.agencyDeposit.findMany).not.toHaveBeenCalled();
  });

  it('help-request SLA: still escalated and recorded, but no message while off', async () => {
    const prisma: any = {
      helpRequest: { findMany: jest.fn().mockResolvedValue([{ id: 'h1', requestNo: 'HR-1', subject: 's', requesterId: 'u', priority: 'high' }]), update: jest.fn().mockResolvedValue({}) },
      user: { findUnique: jest.fn().mockResolvedValue({ name: 'A' }), findMany: jest.fn().mockResolvedValue([{ id: 'm1' }]) },
    };
    const svc = new HelpRequestService(prisma, {} as never, { emitChange: jest.fn() } as never, {} as never, {} as never, {} as never, gate(['help_request_sla']) as never);
    const notify = jest.spyOn(svc as never, 'notifyUsers' as never).mockResolvedValue(undefined as never);
    jest.spyOn(svc as never, 'resolveRecipients' as never).mockResolvedValue(['r1'] as never);
    jest.spyOn(svc as never, 'addEvent' as never).mockResolvedValue(undefined as never);
    await svc.slaSweep();
    expect(notify).not.toHaveBeenCalled();
    expect(prisma.helpRequest.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'h1' }, data: expect.objectContaining({ escalatedAt: expect.any(Date) }) }));
  });

  it('promotion reminders: skipped while off but still marked; scheduled publishing is not affected', async () => {
    const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' });
    const prisma: any = {
      promotion: {
        findMany: jest.fn()
          .mockResolvedValueOnce([{ id: 'p0', status: 'draft', publishAt: new Date(0), startDate: new Date(`${today}T00:00:00Z`), endDate: null, remindersSent: [] }])
          .mockResolvedValueOnce([{ id: 'p1', status: 'active', startDate: new Date(`${today}T00:00:00Z`), endDate: null, remindersSent: [] }]),
        update: jest.fn().mockImplementation(({ where, data }: any) => Promise.resolve({ id: where.id, ...data, startDate: new Date(`${today}T00:00:00Z`), endDate: null, remindersSent: [] })),
      },
    };
    const svc = new PromotionService(prisma, {} as never, { emitChange: jest.fn() } as never, {} as never, {} as never, {} as never, {} as never, gate(['promotion_reminders']) as never);
    const notify = jest.spyOn(svc as never, 'notifyAudience' as never).mockResolvedValue(undefined as never);
    jest.spyOn(svc as never, 'statusFor' as never).mockReturnValue('active' as never);
    await svc.sweep();
    expect(notify.mock.calls.map((c) => c[1])).toEqual(['new']); // the publish notice (a person's decision) — no 'start' reminder
    expect(prisma.promotion.update).toHaveBeenCalledWith({ where: { id: 'p1' }, data: { remindersSent: { push: 'start' } } });
  });

  it('regulation acknowledgement reminder', async () => {
    const prisma = { regulationVersion: { findMany: jest.fn() } };
    const svc = new RegulationService(prisma as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never, gate(['regulation_ack_reminder']) as never);
    expect(await svc.remindPending()).toEqual({ sent: 0, disabled: true });
    expect(prisma.regulationVersion.findMany).not.toHaveBeenCalled();
  });

  it('visit running over 30 minutes: marked, not messaged, while off', async () => {
    const prisma: any = {
      visitPlan: {
        findMany: jest.fn().mockResolvedValue([{ id: 'v1', agency: { name: 'A' }, employee: { id: 'e1' }, checkin: { id: 'c1', checkOutAt: null }, report: null }]),
        update: jest.fn().mockResolvedValue({}),
      },
      conversationLog: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const messaging = { notifyEmployee: jest.fn() };
    const svc = new VisitWorkflowService(prisma, {} as never, {} as never, messaging as never, gate(['visit_overdue_nudge']) as never);
    jest.spyOn(svc as never, 'computeProgress' as never).mockReturnValue({ currentStep: 'report', currentLabel: 'the report', percent: 50 } as never);
    await svc.stuckSweep();
    expect(messaging.notifyEmployee).not.toHaveBeenCalled();
    expect(prisma.visitPlan.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'v1' }, data: { stuckRemindedAt: expect.any(Date) } }));
  });
});
