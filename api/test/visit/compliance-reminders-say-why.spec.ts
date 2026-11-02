import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { Logger } from '@nestjs/common';
import { ComplianceReminderService } from '../../src/visit/compliance-reminder.service';

/**
 * The Visit Compliance Engine has logged nothing for 32 days, and silence here IS conclusive.
 *
 * All three of its jobs end with an unconditional log — `morning reminders: no-plan N, pending M /
 * K sales`, `escalateNoPlan: N sales escalated`, `slaPendingReports: N sales over SLA`. So a day on
 * which a job ran at all leaves a line, even a line of zeros. There has been none since at least
 * 1 October, which means each one returns before it gets there. There are only two gates:
 *
 *     if (!this.enabled) return;                                  // VISIT_COMPLIANCE_REMINDERS
 *     if (!(await notifEnabled(this.prisma, 'visit_no_plan'))) return;
 *
 * and both were silent about it. `VISIT_COMPLIANCE_REMINDERS` is not in deploy.ps1's `$ENV_VARS` —
 * the whole production environment, since `--set-env-vars` replaces the set — and the check is
 * `!== 'off'`, so `this.enabled` is true. `notifEnabled` returns `!s || s.isEnabled`, so a missing
 * row reads as ENABLED. That leaves one explanation reachable from the code: a row in
 * `notification_settings` says disabled.
 *
 * Which is a setting, not a bug — but it took a 32-day log sweep, a reading of four files and a
 * check of the deploy script to get to a question the server could have answered in one line. Now
 * it does.
 *
 * (The remaining alternative is that the cron never fires at all. That one the Job health tab
 * settles, because `claimCronRun` writes `ran_at` BEFORE the method body — so a job that exits at
 * its switch still shows a recent run, while a job that never fires shows "never run".)
 */

const SRC = join(__dirname, '..', '..', 'src', 'visit', 'compliance-reminder.service.ts');
const src = readFileSync(SRC, 'utf8');

function svc(opts: { enabled: boolean; switchOn: boolean }) {
  const logs: string[] = [];
  const prisma = {
    notificationSetting: {
      findUnique: jest.fn().mockResolvedValue(opts.switchOn ? { isEnabled: true } : { isEnabled: false }),
    },
    employee: { findMany: jest.fn().mockResolvedValue([]) },
    user: { findMany: jest.fn().mockResolvedValue([]) },
    visitPlan: { count: jest.fn().mockResolvedValue(0), findMany: jest.fn().mockResolvedValue([]) },
  };
  const s = new ComplianceReminderService(prisma as never, {} as never, {} as never, {} as never);
  if (!opts.enabled) process.env.VISIT_COMPLIANCE_REMINDERS = 'off';
  else delete process.env.VISIT_COMPLIANCE_REMINDERS;
  jest.spyOn(Logger.prototype, 'log').mockImplementation((m: unknown) => { logs.push(String(m)); });
  return { s, logs, prisma };
}

afterEach(() => { delete process.env.VISIT_COMPLIANCE_REMINDERS; jest.restoreAllMocks(); });

const JOBS = ['morningSalesReminders', 'escalateNoPlan', 'slaPendingReports'] as const;
const KEYS: Record<string, string> = {
  morningSalesReminders: 'visit_no_plan',
  escalateNoPlan: 'visit_escalate',
  slaPendingReports: 'visit_sla',
};

describe('a job that does nothing says which gate stopped it', () => {
  it.each(JOBS)('%s names the switch when the switch is off', async (job) => {
    const { s, logs } = svc({ enabled: true, switchOn: false });
    await (s as never as Record<string, () => Promise<void>>)[job]();
    const line = logs.find((l) => l.startsWith(`${job}: skipped`));
    expect(line).toBeDefined();
    expect(line).toContain(KEYS[job]);
    expect(line).toContain('switch is off');
  });

  it.each(JOBS)('%s names the env flag when the engine is off', async (job) => {
    const { s, logs } = svc({ enabled: false, switchOn: true });
    await (s as never as Record<string, () => Promise<void>>)[job]();
    expect(logs.find((l) => l.startsWith(`${job}: skipped`))).toContain('VISIT_COMPLIANCE_REMINDERS');
  });

  it.each(JOBS)('%s does NOT consult the switch when the engine is off — the env gate is first', async (job) => {
    const { s, prisma } = svc({ enabled: false, switchOn: true });
    await (s as never as Record<string, () => Promise<void>>)[job]();
    expect(prisma.notificationSetting.findUnique).not.toHaveBeenCalled();
  });
});

describe('and when both gates are open it reaches its own report', () => {
  it.each(JOBS)('%s logs its result, not a skip', async (job) => {
    const { s, logs } = svc({ enabled: true, switchOn: true });
    await (s as never as Record<string, () => Promise<void>>)[job]();
    expect(logs.some((l) => l.startsWith(`${job}: skipped`))).toBe(false);
    // zero salespeople, so the numbers are zeros — the point is that a line exists at all
    expect(logs.length).toBeGreaterThan(0);
  });
});

describe('the unconditional report is what makes silence conclusive', () => {
  it('each job still ends in a log that no condition guards', () => {
    // If one of these moved inside an `if`, a future sweep could no longer conclude anything from
    // this service being quiet — which is the property the 32-day finding rested on.
    for (const marker of [
      'morning reminders: no-plan',
      'escalateNoPlan: ${escalated} sales escalated',
      'slaPendingReports: ${alerted} sales over SLA',
    ]) {
      expect(src).toContain(marker);
    }
  });

  it('no gate returns silently any more', () => {
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    // `return;` on the same line as a bare gate is what hid this for a month.
    expect(code).not.toMatch(/if \(!this\.enabled\) return;/);
    expect(code).not.toMatch(/if \(!\(await notifEnabled\([^)]*\)\)\) return;/);
  });

  it('and those patterns match what was there, so the guard is not vacuous', () => {
    expect(/if \(!this\.enabled\) return;/.test('    if (!this.enabled) return;')).toBe(true);
    expect(/if \(!\(await notifEnabled\([^)]*\)\)\) return;/
      .test("    if (!(await notifEnabled(this.prisma, 'visit_sla'))) return;")).toBe(true);
  });
});
