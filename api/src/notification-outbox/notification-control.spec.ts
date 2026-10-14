import { ForbiddenException } from '@nestjs/common';
import { applicablePref, canManageNotifications } from './channels';
import { OutboxService } from './outbox.service';
import { OutboxController } from './outbox.controller';
import { NotificationController } from '../notification/notification.controller';
import { SmartNotificationService } from '../notification/smart-notification.service';

/**
 * Who controls notifications — TWO owner decisions, and this file records both.
 *
 *   · 2026-09-22 — administrators and super admins (IT) only. Managers received what the company
 *     switches decided, and any personal choice they had saved earlier stayed in the table unapplied.
 *   · 2026-10-14 — MANAGERS TOO, on the owner's instruction, after he saw the read-only warning on
 *     the Notification Center with his own account.
 *
 * The consequence worth being loud about: `applicablePref` asks the same question, so a manager's
 * own per-event choices count again — including rows saved BEFORE 2026-09-22 and dormant since. A
 * manager who opted out of an alert long ago silently stops receiving it. The test at the bottom
 * states that outright, because it is the kind of change nobody notices until an alert is missed.
 *
 * The alternative - letting a manager tick a box that does nothing - is the control-that-changes-
 * nothing anti-pattern this codebase has already paid for once, on the calendar filters.
 */

const OFF = { system: false, line: false, email: false };

describe('who controls notifications', () => {
  it('administrators, super admins and managers', () => {
    expect(canManageNotifications('admin')).toBe(true);
    expect(canManageNotifications('super_admin')).toBe(true);
    expect(canManageNotifications('manager')).toBe(true);
  });

  it('and nobody else', () => {
    for (const r of ['closer', 'sales', 'staff', 'read_only', 'agency_user', 'marketing', 'hr', undefined]) {
      expect(canManageNotifications(r)).toBe(false);
    }
  });

  it("a manager's saved personal choice now applies — this is the 2026-10-14 consequence", () => {
    expect(applicablePref(OFF, 'manager')).toEqual(OFF);
    expect(applicablePref(OFF, 'admin')).toEqual(OFF);
    expect(applicablePref(null, 'admin')).toBeNull();
  });

  it("a salesperson's saved choice still does not", () => {
    expect(applicablePref(OFF, 'sales')).toBeNull();
    expect(applicablePref(OFF, 'closer')).toBeNull();
  });
});

function outboxPrisma(role: string, savedPref = OFF) {
  return {
    notificationEvent: { findMany: jest.fn().mockResolvedValue([{ id: 'five_day_alert', groupKey: 'scheduled', label: 'x', defaultSystem: false, defaultLine: true, defaultEmail: false }]) },
    notificationUserPref: { findMany: jest.fn().mockResolvedValue([{ eventKey: 'five_day_alert', ...savedPref }]), upsert: jest.fn() },
    notificationRoleDefault: { findMany: jest.fn().mockResolvedValue([]) },
    user: { findUnique: jest.fn().mockResolvedValue({ role, email: 'x@y', employee: { lineUserId: 'U1' } }) },
  };
}

describe('Notification Settings page', () => {
  it('a manager may now edit, and their own choice is shown and used', async () => {
    const svc = new OutboxService(outboxPrisma('manager') as never, {} as never, {} as never, { isOn: async () => true, channelOn: async () => true, invalidate: () => {} } as never);
    const r = await svc.userSettings('m1');
    expect(r.canEdit).toBe(true);
    expect(r.events[0]).toMatchObject({ source: 'user', channels: OFF });
  });

  it('an administrator sees and keeps their own choice', async () => {
    const svc = new OutboxService(outboxPrisma('admin') as never, {} as never, {} as never, { isOn: async () => true, channelOn: async () => true, invalidate: () => {} } as never);
    const r = await svc.userSettings('a1');
    expect(r.canEdit).toBe(true);
    expect(r.events[0]).toMatchObject({ source: 'user', channels: OFF });
  });

  it('a salesperson still sees what they receive, read-only', async () => {
    const svc = new OutboxService(outboxPrisma('sales') as never, {} as never, {} as never, { isOn: async () => true, channelOn: async () => true, invalidate: () => {} } as never);
    const r = await svc.userSettings('s1');
    expect(r.canEdit).toBe(false);
    expect(r.events[0]).toMatchObject({ source: 'default', channels: { system: false, line: true, email: false } });
  });

  it('accepts a personal change from a manager, and still refuses one from a salesperson', async () => {
    const prisma = outboxPrisma('manager');
    const svc = new OutboxService(prisma as never, {} as never, {} as never, { isOn: async () => true, channelOn: async () => true, invalidate: () => {} } as never);
    await expect(svc.setUserPref('s1', 'sales', 'five_day_alert', OFF)).rejects.toThrow(ForbiddenException);
    await expect(svc.setUserPref('c1', 'closer', 'five_day_alert', OFF)).rejects.toThrow(ForbiddenException);
    expect(prisma.notificationUserPref.upsert).not.toHaveBeenCalled();
    await svc.setUserPref('m1', 'manager', 'five_day_alert', OFF);
    await svc.setUserPref('a1', 'super_admin', 'five_day_alert', OFF);
    expect(prisma.notificationUserPref.upsert).toHaveBeenCalledTimes(2);
  });
});

describe('the company-wide switches and role defaults', () => {
  const MANAGER = { id: 'm1', role: 'manager' } as never;
  const ADMIN = { id: 'a1', role: 'admin' } as never;
  const SUPER = { id: 'x1', role: 'super_admin' } as never;
  const CLOSER = { id: 'c1', role: 'closer' } as never;

  it('a manager can now switch a notification on or off for everyone', () => {
    const smart = { updateSetting: jest.fn() };
    const ctrl = new NotificationController({} as never, smart as never, {} as never, {} as never);
    ctrl.updateSetting(MANAGER, 'five_day_alert', { isEnabled: false });
    ctrl.updateSetting(ADMIN, 'five_day_alert', { isEnabled: false });
    ctrl.updateSetting(SUPER, 'five_day_alert', { isEnabled: true });
    expect(smart.updateSetting).toHaveBeenCalledTimes(3);
  });

  it('a closer still cannot', () => {
    const smart = { updateSetting: jest.fn() };
    const ctrl = new NotificationController({} as never, smart as never, {} as never, {} as never);
    expect(() => ctrl.updateSetting(CLOSER, 'five_day_alert', { isEnabled: false })).toThrow(ForbiddenException);
    expect(smart.updateSetting).not.toHaveBeenCalled();
  });

  it('a manager can now change what a role receives', () => {
    const svc = { setRoleDefault: jest.fn() };
    const ctrl = new OutboxController(svc as never);
    ctrl.setRoleDefault(MANAGER, 'sales', 'five_day_alert', OFF);
    ctrl.setRoleDefault(ADMIN, 'sales', 'five_day_alert', OFF);
    expect(svc.setRoleDefault).toHaveBeenCalledTimes(2);
  });

  it('a closer still cannot change what a role receives', () => {
    const svc = { setRoleDefault: jest.fn() };
    const ctrl = new OutboxController(svc as never);
    expect(() => ctrl.setRoleDefault(CLOSER, 'sales', 'five_day_alert', OFF)).toThrow(ForbiddenException);
    expect(svc.setRoleDefault).not.toHaveBeenCalled();
  });
});

describe('scheduled reminders follow the same rule', () => {
  const managerPrisma = (savedPref: typeof OFF | null) => ({
    notificationSetting: { findUnique: jest.fn().mockResolvedValue({ isEnabled: true }) },
    visitPlan: { findMany: jest.fn().mockResolvedValue([{ id: 'p1', employeeId: 'anna', agencyId: 'ag', planDate: new Date('2026-08-20'), employee: { id: 'anna', name: 'Anna', lineUserId: null }, agency: { name: 'A', code: 'A1' } }]) },
    officeVisit: { findMany: jest.fn().mockResolvedValue([]) },
    agencyActivityMark: { findMany: jest.fn().mockResolvedValue([]) },
    user: {
      findMany: jest.fn().mockResolvedValue([{ id: 'lennie', role: 'manager', employee: { id: 'e-l', lineUserId: 'U-lennie' } }]),
      findUnique: jest.fn().mockResolvedValue({ role: 'manager' }),
    },
    notificationUserPref: { findUnique: jest.fn().mockResolvedValue(savedPref) },
    notificationRoleDefault: { findUnique: jest.fn().mockResolvedValue(null) },
    notificationLog: { create: jest.fn().mockResolvedValue({}) },
    inAppNotification: { create: jest.fn() },
  });

  it('a manager with no saved choice gets it, as before', async () => {
    const prisma = managerPrisma(null) as never;
    const line = { enabled: true, pushSmart: jest.fn().mockResolvedValue(true) };
    const svc = new SmartNotificationService(prisma, { get: () => undefined } as never, line as never, {} as never, {} as never, {} as never, {} as never, {} as never, { isOn: async () => true, channelOn: async () => true, invalidate: () => {} } as never);
    await svc.runFiveDayAlert();
    expect(line.pushSmart).toHaveBeenCalledWith('U-lennie', expect.stringContaining('Anna'));
  });

  it("a manager's OLD saved \"off\" now silences it — the 2026-10-14 consequence, stated outright", async () => {
    // Under the 2026-09-22 rule this row was ignored and the alert still arrived. Widening who may
    // control notifications brought these dormant rows back to life. A manager who opted out long
    // ago stops receiving the alert and nothing announces it, which is why it is pinned here.
    const prisma = managerPrisma(OFF) as never;
    const line = { enabled: true, pushSmart: jest.fn().mockResolvedValue(true) };
    const svc = new SmartNotificationService(prisma, { get: () => undefined } as never, line as never, {} as never, {} as never, {} as never, {} as never, {} as never, { isOn: async () => true, channelOn: async () => true, invalidate: () => {} } as never);
    await svc.runFiveDayAlert();
    expect(line.pushSmart).not.toHaveBeenCalled();
  });

  it('and nobody gets it once it is switched off for everyone', async () => {
    const prisma: any = { notificationSetting: { findUnique: jest.fn().mockResolvedValue({ isEnabled: false }) }, visitPlan: { findMany: jest.fn() } };
    const line = { enabled: true, pushSmart: jest.fn() };
    const svc = new SmartNotificationService(prisma, {} as never, line as never, {} as never, {} as never, {} as never, {} as never, {} as never, { isOn: async () => true, channelOn: async () => true, invalidate: () => {} } as never);
    await svc.runFiveDayAlert();
    expect(prisma.visitPlan.findMany).not.toHaveBeenCalled();
    expect(line.pushSmart).not.toHaveBeenCalled();
  });
});

describe('the page offers the controls to the same roles the server accepts', () => {
  // The web app cannot import from the API, so the role list is written twice. When they disagree,
  // somebody is offered a switch the server will refuse - or refused one they are allowed to use.
  const fs = require('fs') as typeof import('fs');
  const path = require('path') as typeof import('path');
  const PAGE = fs.readFileSync(
    path.join(__dirname, '..', '..', '..', 'web', 'src', 'pages', 'NotificationCenterPage.tsx'), 'utf8',
  );

  it('the page lists admin, super_admin and manager', () => {
    expect(PAGE).toContain("const canControl = ['admin', 'super_admin', 'manager'].includes(user?.role ?? '')");
  });

  it('and decides from the permanent role, never the role switcher', () => {
    const i = PAGE.indexOf('const canControl');
    expect(PAGE.slice(i, i + 120)).toContain('user?.role');
    expect(PAGE.slice(i, i + 120)).not.toContain('activeRole');
  });
});
