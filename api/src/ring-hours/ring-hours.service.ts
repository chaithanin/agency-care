import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import {
  type IsWorkingDay, addDays, bangkokYmd, inRingHours, nextRingTime, windowStart, workingDayLookup,
} from './ring-hours.rules';

const day = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);

/**
 * "May this person's phone ring now?" (ring-hours.rules.ts). Asked by every ring: the bell's toast
 * (NotificationService.createInApp), the phone push (PushService), the outbox, the follow-up ring and
 * the sales support banner.
 *
 * Outside 09:00-18:00 Bangkok the answer is no without reading anything. Inside, whether today is the
 * person's working day is read once and kept for ten minutes per person, so the bell stays cheap; a day
 * off marked this morning takes effect within ten minutes.
 *
 * Never throws. When the schedule cannot be read the day counts as a working day: silencing somebody by
 * mistake is the failure nobody sees (day-off.rules.ts says the same about the day-off silences).
 */
@Injectable()
export class RingHoursService {
  private readonly logger = new Logger(RingHoursService.name);
  private cache = new Map<string, { working: boolean; at: number }>();
  static readonly TTL_MS = 10 * 60_000;
  private static readonly MAX_CACHED = 5000;

  constructor(private readonly prisma: PrismaService) {}

  async mayRing(userId: string, now: Date = new Date()): Promise<boolean> {
    if (!inRingHours(now)) return false;
    if (!userId) return true;
    return this.isWorkingDay(userId, bangkokYmd(now));
  }

  async isWorkingDay(userId: string, ymd: string): Promise<boolean> {
    const key = `${userId}|${ymd}`;
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < RingHoursService.TTL_MS) return hit.working;
    const lookup = (await this.workingDays([userId], ymd, ymd)).get(userId);
    const working = lookup ? lookup(ymd) : true;
    if (this.cache.size >= RingHoursService.MAX_CACHED) this.cache.clear();
    this.cache.set(key, { working, at: Date.now() });
    return working;
  }

  /** The next moment this person may be rung: now, or 09:00 of today or of their next working day. */
  async nextRingAt(userId: string, now: Date = new Date()): Promise<Date> {
    if (await this.mayRing(userId, now)) return now;
    const today = bangkokYmd(now);
    const lookup = (await this.workingDays([userId], today, addDays(today, 31))).get(userId) ?? (() => true);
    return nextRingTime(now, lookup, 31) ?? windowStart(addDays(today, 1));
  }

  /**
   * Each person's working days over a span, in five queries for however many people. A user with no
   * staff record works every day except company holidays.
   */
  async workingDays(userIds: string[], fromYmd: string, toYmd: string): Promise<Map<string, IsWorkingDay>> {
    const ids = [...new Set(userIds.filter(Boolean))];
    const out = new Map<string, IsWorkingDay>();
    if (!ids.length) return out;
    const gte = day(fromYmd);
    const lte = day(toYmd);
    try {
      const emps = await this.prisma.employee.findMany({ where: { userId: { in: ids } }, select: { id: true, userId: true } });
      const empIds = emps.map((e) => e.id);
      const some = empIds.length > 0;
      const [schedule, own, leaves, company] = await Promise.all([
        some ? this.prisma.staffSchedule.findMany({ where: { employeeId: { in: empIds }, date: { gte, lte } }, select: { employeeId: true, date: true, type: true } }) : [],
        some ? this.prisma.employeeHoliday.findMany({ where: { employeeId: { in: empIds }, date: { gte, lte } }, select: { employeeId: true, date: true } }) : [],
        some ? this.prisma.leaveRequest.findMany({ where: { employeeId: { in: empIds }, status: 'approved', startDate: { lte }, endDate: { gte } }, select: { employeeId: true, startDate: true, endDate: true } }) : [],
        this.prisma.workCalendar.findMany({ where: { isHoliday: true, date: { gte, lte } }, select: { date: true } }),
      ]);
      const empOf = new Map(emps.map((e) => [e.userId, e.id]));
      const companyHolidays = company.map((c) => c.date);
      for (const uid of ids) {
        const eid = empOf.get(uid);
        out.set(uid, workingDayLookup({
          schedule: eid ? schedule.filter((r) => r.employeeId === eid) : [],
          ownDaysOff: eid ? own.filter((r) => r.employeeId === eid).map((r) => r.date) : [],
          leaves: eid ? leaves.filter((r) => r.employeeId === eid) : [],
          companyHolidays,
        }));
      }
    } catch (e) {
      this.logger.warn(`working days could not be read, so every day counts as one: ${(e as Error).message}`);
      for (const uid of ids) out.set(uid, () => true);
    }
    return out;
  }
}
