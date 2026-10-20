import { FIVE_DAY_MAX_LINES, SCHEDULED_JOB_SEED, fiveDayDigest, groupPendingPlans } from './scheduled-jobs';
import { SmartNotificationService } from './smart-notification.service';
import { NOTIFICATION_EVENTS } from '../notification-outbox/events';

const d = (s: string) => new Date(`${s}T00:00:00Z`);

describe('the 5-Day Plan Alert message', () => {
  const plans = [
    { employeeId: 'anna', employeeName: 'Anna', planDate: d('2026-08-25') },
    { employeeId: 'anna', employeeName: 'Anna', planDate: d('2026-08-20') },
    { employeeId: 'anna', employeeName: 'Anna', planDate: d('2026-09-01') },
    { employeeId: 'taisa', employeeName: 'Taisa', planDate: d('2026-08-28') },
  ];

  it('groups by salesperson — most plans first, with the oldest date', () => {
    expect(groupPendingPlans(plans)).toEqual([
      { employeeId: 'anna', name: 'Anna', count: 3, oldest: d('2026-08-20') },
      { employeeId: 'taisa', name: 'Taisa', count: 1, oldest: d('2026-08-28') },
    ]);
  });

  it('is ONE message for the whole team', () => {
    const m = fiveDayDigest(groupPendingPlans(plans), 'https://app');
    expect(m.title).toBe('⚠️ Plans pending over 5 days — 2 salespeople, 4 plans');
    expect(m.text.split('\n')).toEqual([
      m.title,
      '• Anna — 3 (oldest 2026-08-20)',
      '• Taisa — 1 (oldest 2026-08-28)',
      '👉 https://app/plans',
    ]);
  });

  it('stays short however many salespeople are behind', () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ employeeId: `e${i}`, employeeName: `S${i}`, planDate: d('2026-08-01') }));
    const m = fiveDayDigest(groupPendingPlans(many), 'x');
    expect(m.text.split('\n').filter((l) => l.startsWith('•'))).toHaveLength(FIVE_DAY_MAX_LINES);
    expect(m.text).toContain('…and 5 more');
  });
});

describe('the six jobs are switchable in both places', () => {
  it('each has a company-wide switch seeded, on — as they have always run', () => {
    expect(SCHEDULED_JOB_SEED.map(([k]) => k).sort()).toEqual(
      ['five_day_alert', 'monthly_line_reminder', 'pr_due_soon', 'pr_escalation', 'weekly_email_alert', 'weekly_price_list'],
    );
  });

  it('each is a per-person event whose default reproduces today: LINE (or email), not in-app', () => {
    for (const [key] of SCHEDULED_JOB_SEED) {
      const e = NOTIFICATION_EVENTS.find((x) => x.key === key)!;
      expect(e.group).toBe('scheduled');
      expect(e.defaultSystem).toBe(false);
      expect(key === 'weekly_email_alert' ? e.defaultEmail : e.defaultLine).toBe(true);
    }
  });
});

// ── the jobs themselves ─────────────────────────────────────────────────────────

const PLAN = (emp: string, name: string, date: string) => ({
  id: `${emp}-${date}`, employeeId: emp, agencyId: `ag-${emp}`, planDate: d(date),
  employee: { id: emp, name, lineUserId: null }, agency: { name: 'A', code: 'A1' },
});

function make(opts: { enabled?: boolean; prefs?: Record<string, { system: boolean; line: boolean; email: boolean }> } = {}) {
  const prisma: any = {
    notificationSetting: { findUnique: jest.fn().mockResolvedValue(opts.enabled === false ? { isEnabled: false } : { isEnabled: true }) },
    visitPlan: { findMany: jest.fn().mockResolvedValue([PLAN('anna', 'Anna', '2026-08-20'), PLAN('anna', 'Anna', '2026-08-22'), PLAN('taisa', 'Taisa', '2026-08-25')]) },
    officeVisit: { findMany: jest.fn().mockResolvedValue([]) },
    agencyActivityMark: { findMany: jest.fn().mockResolvedValue([]) },
    user: {
      findMany: jest.fn().mockResolvedValue([
        { id: 'lennie', role: 'admin', employee: { id: 'e-lennie', lineUserId: 'U-lennie' } },
        { id: 'boss', role: 'super_admin', employee: { id: 'e-boss', lineUserId: 'U-boss' } },
      ]),
      findUnique: jest.fn().mockImplementation(({ where }: any) => Promise.resolve({ role: where.id === 'lennie' ? 'admin' : 'super_admin' })),
    },
    notificationUserPref: { findUnique: jest.fn().mockImplementation(({ where }: any) => Promise.resolve(opts.prefs?.[where.userId_eventKey.userId] ?? null)) },
    notificationRoleDefault: { findUnique: jest.fn().mockResolvedValue(null) },
    notificationLog: { create: jest.fn().mockResolvedValue({}) },
    inAppNotification: { create: jest.fn().mockResolvedValue({}) },
    employee: { findMany: jest.fn().mockResolvedValue([]) },
    purchaseRequest: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const line = { enabled: true, pushSmart: jest.fn().mockResolvedValue(true) };
  const notif = { sendEmail: jest.fn().mockResolvedValue(true) };
  const svc = new SmartNotificationService(prisma, { get: () => undefined } as never, line as never, {} as never, {} as never, {} as never, notif as never, {} as never, { isOn: async () => true, channelOn: async () => true, invalidate: () => {} } as never);
  return { svc, prisma, line, notif };
}

describe('5-Day Plan Alert — the job', () => {
  it('sends each manager ONE LINE message about the whole team, and logs it', async () => {
    const { svc, line, prisma } = make();
    const r = await svc.runFiveDayAlert();
    expect(r).toMatchObject({ alerted: 2, delivered: 2 });
    expect(line.pushSmart).toHaveBeenCalledTimes(2); // one each for Lennie and the super admin — not one per salesperson
    const text = line.pushSmart.mock.calls[0][1] as string;
    expect(text).toContain('• Anna — 2 (oldest 2026-08-20)');
    expect(text).toContain('• Taisa — 1 (oldest 2026-08-25)');
    expect(prisma.notificationLog.create.mock.calls[0][0].data).toMatchObject({ notifType: 'five_day_alert', channel: 'line', status: 'sent' });
    expect(prisma.inAppNotification.create).not.toHaveBeenCalled(); // default = LINE only, as before
  });

  it('goes to managers as well as admins, super admins and closers', async () => {
    const { svc, prisma } = make();
    await svc.runFiveDayAlert();
    expect(prisma.user.findMany.mock.calls[0][0].where.role.in.sort()).toEqual(['admin', 'closer', 'manager', 'super_admin']);
  });

  it('sends nothing when switched off on the Notification Center page', async () => {
    const { svc, line, prisma } = make({ enabled: false });
    expect(await svc.runFiveDayAlert()).toMatchObject({ disabled: true });
    expect(prisma.visitPlan.findMany).not.toHaveBeenCalled();
    expect(line.pushSmart).not.toHaveBeenCalled();
  });

  it('a person who turned it off for themselves gets nothing; everyone else still does', async () => {
    const { svc, line } = make({ prefs: { lennie: { system: false, line: false, email: false } } });
    await svc.runFiveDayAlert();
    expect(line.pushSmart).toHaveBeenCalledTimes(1);
    expect(line.pushSmart.mock.calls[0][0]).toBe('U-boss');
  });

  it('a person who prefers in-app gets it there instead of LINE', async () => {
    const { svc, line, prisma } = make({ prefs: { lennie: { system: true, line: false, email: false } } });
    await svc.runFiveDayAlert();
    expect(prisma.inAppNotification.create.mock.calls[0][0].data).toMatchObject({ userId: 'lennie', type: 'five_day_alert', link: '/plans' });
    expect(line.pushSmart.mock.calls.map((c) => c[0])).toEqual(['U-boss']);
  });
});

describe('the other five jobs honour their switch', () => {
  const jobs: [string, (s: SmartNotificationService) => Promise<unknown>][] = [
    ['pr_due_soon', (s) => s.runPrDueReminder()],
    ['pr_escalation', (s) => s.runPrEscalation()],
    ['monthly_line_reminder', (s) => s.runMonthlyLineReminder()],
    ['weekly_price_list', (s) => s.runWeeklyPriceList()],
    ['weekly_email_alert', (s) => s.runWeeklyEmailAlert()],
  ];
  it.each(jobs)('%s sends nothing when switched off', async (key, run) => {
    const { svc, line, notif, prisma } = make({ enabled: false });
    await run(svc);
    expect(prisma.notificationSetting.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { notifType: key } }));
    expect(line.pushSmart).not.toHaveBeenCalled();
    expect(notif.sendEmail).not.toHaveBeenCalled();
  });
});
