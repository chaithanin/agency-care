import { ForbiddenException } from '@nestjs/common';
import { applicablePref, canManageNotifications } from './channels';
import { OutboxService } from './outbox.service';
import { OutboxController } from './outbox.controller';
import { NotificationController } from '../notification/notification.controller';
import { SmartNotificationService } from '../notification/smart-notification.service';

// Owner's rule (2026-09-22): only administrators and super admins (IT) switch notifications on or off —
// the company-wide switches, the role defaults and their own choices. Managers included, everyone else
// receives what the company switches decide.

const OFF = { system: false, line: false, email: false };

describe('who controls notifications', () => {
  it('administrators and super admins only', () => {
    expect(canManageNotifications('admin')).toBe(true);
    expect(canManageNotifications('super_admin')).toBe(true);
    for (const r of ['manager', 'closer', 'sales', 'staff', 'read_only', 'agency_user', undefined]) {
      expect(canManageNotifications(r)).toBe(false);
    }
  });

  it("a saved personal choice counts only for them — a manager's old opt-out no longer applies", () => {
    expect(applicablePref(OFF, 'admin')).toEqual(OFF);
    expect(applicablePref(OFF, 'manager')).toBeNull();
    expect(applicablePref(null, 'admin')).toBeNull();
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
  it('a manager sees what they actually receive, read-only — their old saved "off" is not shown or used', async () => {
    const svc = new OutboxService(outboxPrisma('manager') as never, {} as never, {} as never, { isOn: async () => true, channelOn: async () => true, invalidate: () => {} } as never);
    const r = await svc.userSettings('m1');
    expect(r.canEdit).toBe(false);
    expect(r.events[0]).toMatchObject({ source: 'default', channels: { system: false, line: true, email: false } });
  });

  it('an administrator sees and keeps their own choice', async () => {
    const svc = new OutboxService(outboxPrisma('admin') as never, {} as never, {} as never, { isOn: async () => true, channelOn: async () => true, invalidate: () => {} } as never);
    const r = await svc.userSettings('a1');
    expect(r.canEdit).toBe(true);
    expect(r.events[0]).toMatchObject({ source: 'user', channels: OFF });
  });

  it('refuses a personal change from anyone but an administrator or super admin', async () => {
    const prisma = outboxPrisma('manager');
    const svc = new OutboxService(prisma as never, {} as never, {} as never, { isOn: async () => true, channelOn: async () => true, invalidate: () => {} } as never);
    await expect(svc.setUserPref('m1', 'manager', 'five_day_alert', OFF)).rejects.toThrow(ForbiddenException);
    await expect(svc.setUserPref('s1', 'sales', 'five_day_alert', OFF)).rejects.toThrow(ForbiddenException);
    expect(prisma.notificationUserPref.upsert).not.toHaveBeenCalled();
    await svc.setUserPref('a1', 'super_admin', 'five_day_alert', OFF);
    expect(prisma.notificationUserPref.upsert).toHaveBeenCalled();
  });
});

describe('the company-wide switches and role defaults', () => {
  const MANAGER = { id: 'm1', role: 'manager' } as never;
  const ADMIN = { id: 'a1', role: 'admin' } as never;
  const SUPER = { id: 'x1', role: 'super_admin' } as never;

  it('a manager cannot switch a notification off for everyone', () => {
    const smart = { updateSetting: jest.fn() };
    const ctrl = new NotificationController({} as never, smart as never, {} as never, {} as never);
    expect(() => ctrl.updateSetting(MANAGER, 'five_day_alert', { isEnabled: false })).toThrow(ForbiddenException);
    expect(smart.updateSetting).not.toHaveBeenCalled();
    ctrl.updateSetting(ADMIN, 'five_day_alert', { isEnabled: false });
    ctrl.updateSetting(SUPER, 'five_day_alert', { isEnabled: true });
    expect(smart.updateSetting).toHaveBeenCalledTimes(2);
  });

  it('a manager cannot change what a role receives', () => {
    const svc = { setRoleDefault: jest.fn() };
    const ctrl = new OutboxController(svc as never);
    expect(() => ctrl.setRoleDefault(MANAGER, 'sales', 'five_day_alert', OFF)).toThrow(ForbiddenException);
    ctrl.setRoleDefault(ADMIN, 'sales', 'five_day_alert', OFF);
    expect(svc.setRoleDefault).toHaveBeenCalledTimes(1);
  });
});

describe('scheduled reminders follow the same rule', () => {
  it("a manager who saved \"off\" earlier still gets the 5-Day Alert while the company switch is on", async () => {
    const prisma: any = {
      notificationSetting: { findUnique: jest.fn().mockResolvedValue({ isEnabled: true }) },
      visitPlan: { findMany: jest.fn().mockResolvedValue([{ id: 'p1', employeeId: 'anna', agencyId: 'ag', planDate: new Date('2026-08-20'), employee: { id: 'anna', name: 'Anna', lineUserId: null }, agency: { name: 'A', code: 'A1' } }]) },
      officeVisit: { findMany: jest.fn().mockResolvedValue([]) },
      agencyActivityMark: { findMany: jest.fn().mockResolvedValue([]) },
      user: {
        findMany: jest.fn().mockResolvedValue([{ id: 'lennie', role: 'manager', employee: { id: 'e-l', lineUserId: 'U-lennie' } }]),
        findUnique: jest.fn().mockResolvedValue({ role: 'manager' }),
      },
      notificationUserPref: { findUnique: jest.fn().mockResolvedValue(OFF) }, // saved before the rule
      notificationRoleDefault: { findUnique: jest.fn().mockResolvedValue(null) },
      notificationLog: { create: jest.fn().mockResolvedValue({}) },
      inAppNotification: { create: jest.fn() },
    };
    const line = { enabled: true, pushSmart: jest.fn().mockResolvedValue(true) };
    const svc = new SmartNotificationService(prisma, { get: () => undefined } as never, line as never, {} as never, {} as never, {} as never, {} as never, {} as never, { isOn: async () => true, channelOn: async () => true, invalidate: () => {} } as never);
    await svc.runFiveDayAlert();
    expect(line.pushSmart).toHaveBeenCalledWith('U-lennie', expect.stringContaining('Anna'));
  });

  it('and gets nothing once an administrator switches it off for everyone', async () => {
    const prisma: any = { notificationSetting: { findUnique: jest.fn().mockResolvedValue({ isEnabled: false }) }, visitPlan: { findMany: jest.fn() } };
    const line = { enabled: true, pushSmart: jest.fn() };
    const svc = new SmartNotificationService(prisma, {} as never, line as never, {} as never, {} as never, {} as never, {} as never, {} as never, { isOn: async () => true, channelOn: async () => true, invalidate: () => {} } as never);
    await svc.runFiveDayAlert();
    expect(prisma.visitPlan.findMany).not.toHaveBeenCalled();
    expect(line.pushSmart).not.toHaveBeenCalled();
  });
});
