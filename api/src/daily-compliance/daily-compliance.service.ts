import { Injectable, Logger, Optional } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { auditChanges, auditQuietly, readBefore } from '../audit/audit-changes';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationService } from '../notification/notification.service';
import { LineService } from '../notification/line.service';
import { MessagingService } from '../notification/messaging.service';
import { notifEnabled } from '../notification/notif-enabled.util';
import { CatchCron } from '../common/catch-cron';
import { FIELD_VISIT_POSITIONS } from '../common/positions';

// Dashboard "planned today" = every plan created for today (agency visit + call/text), regardless of
// whether it's since been done — a completed plan was still planned — EXCEPT ones cancelled or moved
// to another day. So the number can't shrink through the day as staff complete their work.
const EXCLUDED_STATUSES = ['cancelled', 'rescheduled', 'postponed'];
// Flat daily target for everyone (sales & closers) — set by the user.
const DAILY_TARGET = 3;

export interface ComplianceSettings {
  minSales: number; minCloser: number;
  checkTime: string; managerTime: string; escalationTime: string;
  enabled: boolean;
}

export interface Row {
  employeeId: string; userId: string | null; name: string; position: string;
  planned: number; target: number; status: 'Compliant' | 'Below Target';
}

@Injectable()
export class DailyComplianceService {
  private readonly logger = new Logger(DailyComplianceService.name);

  constructor(
    private prisma: PrismaService,
    private notify: NotificationService,
    private line: LineService,
    private messaging: MessagingService,
    // Optional so the specs that build this service by hand keep working (History, 2026-12-01).
    @Optional() private audit?: AuditService,
  ) {}

  private get killed() { return process.env.DAILY_PLANNING_COMPLIANCE === 'off'; }

  private bkkTodayStr(): string {
    return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' }); // YYYY-MM-DD
  }
  private bkkTodayDate(): Date { return new Date(this.bkkTodayStr()); }
  private bkkNowMinutes(): number {
    const hm = new Date().toLocaleTimeString('en-GB', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', hour12: false });
    const [h, m] = hm.split(':').map(Number);
    return h * 60 + m;
  }
  private parseHHMM(s: string): number {
    const [h, m] = (s || '00:00').split(':').map(Number);
    return (h || 0) * 60 + (m || 0);
  }
  private dateLabel(): string {
    return new Date().toLocaleDateString('en-GB', { timeZone: 'Asia/Bangkok', day: '2-digit', month: 'short', year: 'numeric' });
  }

  // ── settings ─────────────────────────────────────────────────────────────
  async getSettings() {
    let s = await this.prisma.dailyPlanningComplianceSetting.findUnique({ where: { id: 'singleton' } }).catch(() => null);
    if (!s) {
      s = await this.prisma.dailyPlanningComplianceSetting.create({ data: { id: 'singleton' } }).catch(() => null);
    }
    return s ?? { id: 'singleton', minSales: 3, minCloser: 3, checkTime: '07:30', managerTime: '07:45', escalationTime: '08:00', enabled: false };
  }

  async updateSettings(data: Partial<ComplianceSettings>, actorId?: string) {
    const clean: Record<string, unknown> = {};
    if (typeof data.minSales === 'number') clean.minSales = Math.max(0, Math.floor(data.minSales));
    if (typeof data.minCloser === 'number') clean.minCloser = Math.max(0, Math.floor(data.minCloser));
    if (typeof data.checkTime === 'string') clean.checkTime = data.checkTime;
    if (typeof data.managerTime === 'string') clean.managerTime = data.managerTime;
    if (typeof data.escalationTime === 'string') clean.escalationTime = data.escalationTime;
    if (typeof data.enabled === 'boolean') clean.enabled = data.enabled;
    const before = await readBefore(() => this.prisma.dailyPlanningComplianceSetting.findUnique({ where: { id: 'singleton' } }));
    const saved = await this.prisma.dailyPlanningComplianceSetting.upsert({
      where: { id: 'singleton' }, create: { id: 'singleton', ...clean }, update: clean,
    });
    // Who switched the check on or off, or moved a time or a minimum - before and after.
    const diff = auditChanges(before as Record<string, unknown> | null, clean);
    if (diff.changes.length) {
      auditQuietly(() => this.audit?.log(actorId, 'update', 'daily_compliance_settings', 'singleton', { name: 'Daily planning compliance', ...diff }));
    }
    return saved;
  }

  // ── data ─────────────────────────────────────────────────────────────────
  private async activeSalesClosers(team?: string, seller?: string) {
    const all = await this.prisma.employee.findMany({
      where: { isActive: true, userId: { not: null }, position: { in: [...FIELD_VISIT_POSITIONS] as never } },
      select: { id: true, name: true, userId: true, teamId: true, position: true },
    });
    if (seller) return all.filter((e) => e.id === seller);
    if (team) return all.filter((e) => e.teamId === team);
    return all;
  }

  /** นับ plan ของวันนี้ต่อพนักงาน (visit + call/text; ตัด cancelled/rescheduled/postponed ออก) */
  private async plannedCountByEmployee(): Promise<Map<string, number>> {
    const grouped = await this.prisma.visitPlan.groupBy({
      by: ['employeeId'],
      where: { planDate: this.bkkTodayDate(), status: { notIn: EXCLUDED_STATUSES as never } },
      _count: { _all: true },
    });
    return new Map(grouped.map((g) => [g.employeeId, g._count._all]));
  }

  async rows(team?: string, seller?: string): Promise<Row[]> {
    const [emps, counts] = await Promise.all([this.activeSalesClosers(team, seller), this.plannedCountByEmployee()]);
    return emps.map((e) => {
      const planned = counts.get(e.id) ?? 0;
      return {
        employeeId: e.id, userId: e.userId, name: e.name, position: e.position ?? 'sales',
        planned, target: DAILY_TARGET, status: planned >= DAILY_TARGET ? 'Compliant' : 'Below Target',
      } as Row;
    }).sort((a, b) => a.planned - b.planned);
  }

  async kpi(team?: string, seller?: string) {
    const rows = await this.rows(team, seller);
    const below = rows.filter((r) => r.status === 'Below Target');
    const s = await this.getSettings();
    return {
      date: this.bkkTodayStr(),
      totalUsers: rows.length,
      meetingTarget: rows.length - below.length,
      belowTarget: below.length,
      target: DAILY_TARGET, minSales: s.minSales, minCloser: s.minCloser, enabled: s.enabled,
      // per-user lists for the three click dialogs (name + today's plan count + status)
      rows: rows.map((r) => ({ name: r.name, position: r.position, planned: r.planned, met: r.status === 'Compliant' })),
    };
  }

  /** Dry-run — ปลอดภัยสำหรับทดสอบ (ไม่ส่งจริง) */
  async preview() {
    const s = await this.getSettings();
    const rows = await this.rows();
    const below = rows.filter((r) => r.status === 'Below Target');
    return {
      enabled: s.enabled, killSwitch: this.killed,
      settings: { minSales: s.minSales, minCloser: s.minCloser, checkTime: s.checkTime, managerTime: s.managerTime, escalationTime: s.escalationTime },
      totalUsers: rows.length, meetingTarget: rows.length - below.length, belowTarget: below.length,
      wouldNotifyUsers: below.map((r) => ({ name: r.name, planned: r.planned, target: r.target })),
      rows,
    };
  }

  // ── manager recipients ─────────────────────────────────────────────────────
  private async managers(): Promise<{ userId: string; employeeId: string | null }[]> {
    const mgrs = await this.prisma.user.findMany({
      where: { role: { in: ['manager', 'super_admin', 'admin'] as never }, isActive: true },
      select: { id: true, employee: { select: { id: true } } },
    });
    return mgrs.map((m) => ({ userId: m.id, employeeId: m.employee?.id ?? null }));
  }

  // ── escalation levels (live send) ──────────────────────────────────────────
  /** L1 — เตือน Sales/Closer แต่ละคนที่ต่ำกว่าเป้า */
  private async runLevel1(below: Row[]) {
    for (const r of below) {
      if (r.userId) {
        await this.notify.createInApp(
          r.userId, '⚠ Daily Planning Reminder',
          `You currently have only ${r.planned} planned activity(ies) for today. Minimum required: ${r.target}. Management has been notified.`,
          'planning_compliance', '/plans',
        ).catch(() => {});
      }
      await this.messaging.notifyEmployee(
        r.employeeId,
        `⚠ Daily Planning Reminder\nYou have only ${r.planned}/${r.target} planned activities today.\nPlease create more before management review.`,
      ).catch(() => {});
    }
  }

  /** L2/L3 — แจ้ง Manager รายชื่อคนต่ำกว่าเป้า */
  private async notifyManagers(below: Row[], repeat: boolean) {
    if (!below.length) return;
    const title = repeat ? '🔴 Daily Activity Alert (Escalation)' : '⚠ Daily Activity Alert';
    const listLines = below.map((r) => `• ${r.name} (${r.planned} ${r.planned === 1 ? 'Activity' : 'Activities'})`);
    const body = `The following users have fewer than the required planned activities today:\n${listLines.join('\n')}\nDate: ${this.dateLabel()}\nPlease review and follow up.`;
    const bubble = this.line.buildCard({
      title, headerColor: repeat ? '#DC2626' : '#F59E0B',
      heading: 'Below Target Today', subheading: `${below.length} user(s) · ${this.dateLabel()}`,
      listTitle: 'Users', list: listLines.map((l) => l.replace(/^• /, '')),
      buttonLabel: 'View Compliance', url: `${process.env.APP_URL ?? 'https://agency.chaithanin.com'}/reports`,
    });
    for (const m of await this.managers()) {
      await this.notify.createInApp(m.userId, title, body, 'planning_compliance', '/reports').catch(() => {});
      if (m.employeeId) await this.messaging.notifyEmployeeCard(m.employeeId, title, bubble, `${title}\n${body}`).catch(() => {});
    }
  }

  // ── cron dispatcher (ทุก 5 นาที) — เทียบเวลาตั้งค่า, ยิงครั้งเดียว/วัน/level ──
  @Cron('*/5 * * * *', { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  async tick() {
    if (this.killed) return;
    const s = await this.getSettings();
    if (!s.enabled) return;
    const today = this.bkkTodayStr();
    const now = this.bkkNowMinutes();

    // L1 — เตือนผู้ใช้
    if (now >= this.parseHHMM(s.checkTime) && s.lastL1Date !== today && (await notifEnabled(this.prisma, 'dpc_l1'))) {
      const below = (await this.rows()).filter((r) => r.status === 'Below Target');
      await this.runLevel1(below);
      await this.prisma.dailyPlanningComplianceSetting.update({ where: { id: 'singleton' }, data: { lastL1Date: today } }).catch(() => {});
      this.logger.log(`L1 daily planning: reminded ${below.length} user(s)`);
    }
    // L2 — แจ้ง Manager
    if (now >= this.parseHHMM(s.managerTime) && s.lastL2Date !== today && (await notifEnabled(this.prisma, 'dpc_l2'))) {
      const below = (await this.rows()).filter((r) => r.status === 'Below Target');
      await this.notifyManagers(below, false);
      await this.prisma.dailyPlanningComplianceSetting.update({ where: { id: 'singleton' }, data: { lastL2Date: today } }).catch(() => {});
      this.logger.log(`L2 daily planning: alerted managers, ${below.length} below target`);
    }
    // L3 — ยังต่ำกว่าเป้า แจ้งซ้ำ
    if (now >= this.parseHHMM(s.escalationTime) && s.lastL3Date !== today && (await notifEnabled(this.prisma, 'dpc_l3'))) {
      const below = (await this.rows()).filter((r) => r.status === 'Below Target');
      if (below.length) await this.notifyManagers(below, true);
      await this.prisma.dailyPlanningComplianceSetting.update({ where: { id: 'singleton' }, data: { lastL3Date: today } }).catch(() => {});
      this.logger.log(`L3 daily planning: re-alert, ${below.length} still below target`);
    }
  }
}
