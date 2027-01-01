import { randomUUID } from 'crypto';
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { SAME_VISIT_SECONDS, byLatest, pageKeyOk, visitRange, type VisitGroup } from './page-visits.rules';

/** The most groups one list returns; `cut` says when there were more. */
const MAX_GROUPS = 500;
/** The most days one person's list returns. */
const MAX_DAYS = 400;

export interface VisitQuery {
  page?: unknown; from?: unknown; to?: unknown; userId?: unknown; search?: unknown; scope?: unknown;
}

const dayDate = (day: string) => new Date(`${day}T00:00:00Z`);
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/**
 * Page visits (owner, 2027-01-02): who opened a page, how many times, on which days, first and last
 * time. Written once per page opened; read by managers and administrators in the Activities window.
 */
@Injectable()
export class PageVisitsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * One more visit of `page` today (Bangkok) by `userId`. One statement, so two tabs opening at once
   * still make one row. A repeat within SAME_VISIT_SECONDS (a reload, a quick Back) is not counted
   * again; the last time still moves.
   */
  async record(userId: string, page: string): Promise<void> {
    await this.prisma.$executeRaw`
      INSERT INTO "page_visits" ("id", "user_id", "page", "day", "visits", "first_at", "last_at")
      VALUES (${randomUUID()}, ${userId}, ${page}, (now() AT TIME ZONE 'Asia/Bangkok')::date, 1,
              now() AT TIME ZONE 'UTC', now() AT TIME ZONE 'UTC')
      ON CONFLICT ("user_id", "page", "day") DO UPDATE SET
        "visits" = CASE
          WHEN "page_visits"."last_at" < (now() AT TIME ZONE 'UTC') - (${SAME_VISIT_SECONDS} * interval '1 second')
          THEN "page_visits"."visits" + 1 ELSE "page_visits"."visits" END,
        "last_at" = now() AT TIME ZONE 'UTC'`;
  }

  /** The `where` of a list: the days, the page (unless all pages), the person, the words. */
  private async whereOf(q: VisitQuery, range: { from: string; to: string }) {
    const where: Record<string, unknown> = { day: { gte: dayDate(range.from), lte: dayDate(range.to) } };
    const page = q.scope === 'all' ? null : pageKeyOk(q.page);
    if (page) where.page = page;
    const userId = text(q.userId, 100);
    if (userId) where.userId = userId;
    const words = text(q.search, 100);
    if (words) {
      // a person's name, or a page's path (the window also matches the page names it shows)
      const people = await this.prisma.user.findMany({
        where: { name: { contains: words, mode: 'insensitive' } }, select: { id: true }, take: 200,
      });
      where.OR = [
        ...(people.length ? [{ userId: { in: people.map((p) => p.id) } }] : []),
        { page: { contains: words.toLowerCase() } },
      ];
    }
    return { where, page };
  }

  /**
   * The people who opened the page in the days (or, with `scope=all`, every page each opened): how
   * many times, on how many days, the first and the last time. Newest first.
   */
  async list(q: VisitQuery) {
    const range = visitRange(q.from, q.to);
    const { where, page } = await this.whereOf(q, range);
    const all = !page;
    const groups = await this.prisma.pageVisit.groupBy({
      by: all ? ['userId', 'page'] : ['userId'],
      where,
      _sum: { visits: true },
      _count: { _all: true },
      _min: { firstAt: true },
      _max: { lastAt: true },
      orderBy: { _max: { lastAt: 'desc' } },
      take: MAX_GROUPS + 1,
    } as never) as unknown as Array<{
      userId: string; page?: string; _sum: { visits: number | null }; _count: { _all: number };
      _min: { firstAt: Date | null }; _max: { lastAt: Date | null };
    }>;
    const cut = groups.length > MAX_GROUPS;
    const rows: VisitGroup[] = byLatest(groups.slice(0, MAX_GROUPS).map((g) => ({
      userId: g.userId,
      ...(all ? { page: g.page } : {}),
      visits: g._sum.visits ?? 0,
      days: g._count._all,
      firstAt: g._min.firstAt,
      lastAt: g._max.lastAt,
    })));
    const ids = [...new Set(rows.map((r) => r.userId))];
    const people = ids.length
      ? await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, photoUrl: true, isActive: true } })
      : [];
    const who = new Map(people.map((p) => [p.id, p]));
    return {
      from: range.from, to: range.to, scope: all ? 'all' : 'page', ...(page ? { page } : {}),
      totals: { visits: rows.reduce((n, r) => n + r.visits, 0), people: ids.length },
      ...(cut ? { cut } : {}),
      rows: rows.map((r) => {
        const p = who.get(r.userId);
        return {
          person: { id: r.userId, name: p?.name ?? 'Former account', photoUrl: p?.photoUrl ?? null, ...(p && p.isActive === false ? { former: true } : {}) },
          ...(r.page ? { page: r.page } : {}),
          visits: r.visits, days: r.days, firstAt: r.firstAt, lastAt: r.lastAt,
        };
      }),
    };
  }

  /** One person's days: each day (and page, without one) with its count and first and last time. */
  async days(q: VisitQuery) {
    const range = visitRange(q.from, q.to);
    const userId = text(q.userId, 100);
    if (!userId) return { from: range.from, to: range.to, days: [] };
    const page = q.scope === 'all' ? null : pageKeyOk(q.page);
    const rows = await this.prisma.pageVisit.findMany({
      where: { userId, day: { gte: dayDate(range.from), lte: dayDate(range.to) }, ...(page ? { page } : {}) },
      select: { page: true, day: true, visits: true, firstAt: true, lastAt: true },
      orderBy: [{ day: 'desc' }, { lastAt: 'desc' }],
      take: MAX_DAYS + 1,
    });
    return {
      from: range.from, to: range.to,
      ...(rows.length > MAX_DAYS ? { cut: true } : {}),
      days: rows.slice(0, MAX_DAYS).map((r) => ({
        day: r.day.toISOString().slice(0, 10),
        ...(page ? {} : { page: r.page }),
        visits: r.visits, firstAt: r.firstAt, lastAt: r.lastAt,
      })),
    };
  }
}
