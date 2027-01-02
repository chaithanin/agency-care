import { ConflictException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import type { KeywordResult } from './seo-ranking.rules';
import type { SeoKeywordRow, SeoRankingStore, SeoWeekHead, SeoWeekRow, WeekStatus } from './seo-ranking.store';

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** A YYYY-MM-DD day as Prisma passes a DATE column: midnight UTC of that day. */
export const toDbDay = (day: string) => new Date(`${day}T00:00:00.000Z`);
/** A DATE column back to YYYY-MM-DD: Prisma gives midnight UTC of the stored day. */
export const fromDbDay = (d: Date) => d.toISOString().slice(0, 10);

type WeekRecord = {
  site: string; weekFrom: Date; weekTo: Date; prevFrom: Date; prevTo: Date; status: string; error: string | null;
  keywordCount: number; ranAt: Date; runById: string | null;
};

export function headOf(r: WeekRecord): SeoWeekHead {
  return {
    site: r.site,
    weekFrom: fromDbDay(r.weekFrom),
    weekTo: fromDbDay(r.weekTo),
    prevFrom: fromDbDay(r.prevFrom),
    prevTo: fromDbDay(r.prevTo),
    status: (r.status === 'ready' || r.status === 'imported' ? r.status : 'failed') as WeekStatus,
    error: r.error,
    keywordCount: r.keywordCount,
    ranAt: r.ranAt,
    runById: r.runById,
  };
}

const HEAD_SELECT = {
  site: true, weekFrom: true, weekTo: true, prevFrom: true, prevTo: true, status: true, error: true,
  keywordCount: true, ranAt: true, runById: true,
} as const;

/** The SEO report's two tables (seo_keywords, seo_ranking_weeks; owner, 2026-12-31). */
@Injectable()
export class PrismaSeoRankingStore implements SeoRankingStore {
  constructor(private readonly prisma: PrismaService) {}

  async keywords(site: string): Promise<SeoKeywordRow[]> {
    return this.prisma.seoKeyword.findMany({ where: { site }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }] });
  }

  async addKeyword(site: string, keyword: string, addedById: string | null): Promise<SeoKeywordRow> {
    const last = await this.prisma.seoKeyword.aggregate({ where: { site }, _max: { sortOrder: true } });
    try {
      return await this.prisma.seoKeyword.create({ data: { site, keyword, sortOrder: (last._max.sortOrder ?? 0) + 1, addedById } });
    } catch (e) {
      if ((e as { code?: string })?.code === 'P2002') throw new ConflictException('That keyword is already in the list');
      throw e;
    }
  }

  async removeKeyword(site: string, id: string): Promise<boolean> {
    const { count } = await this.prisma.seoKeyword.deleteMany({ where: { site, id } });
    return count > 0;
  }

  async weeks(site: string): Promise<SeoWeekHead[]> {
    const list = await this.prisma.seoRankingWeek.findMany({ where: { site }, orderBy: { weekTo: 'desc' }, select: HEAD_SELECT });
    return list.map(headOf);
  }

  async week(site: string, weekTo: string): Promise<SeoWeekRow | null> {
    if (!DAY_RE.test(weekTo)) return null;
    const r = await this.prisma.seoRankingWeek.findUnique({ where: { site_weekTo: { site, weekTo: toDbDay(weekTo) } } });
    if (!r) return null;
    return { ...headOf(r), rows: Array.isArray(r.rows) ? (r.rows as unknown as KeywordResult[]) : [] };
  }

  async saveWeek(row: SeoWeekRow): Promise<void> {
    const data = {
      weekFrom: toDbDay(row.weekFrom),
      prevFrom: toDbDay(row.prevFrom),
      prevTo: toDbDay(row.prevTo),
      status: row.status,
      error: row.error,
      rows: row.rows as unknown as Prisma.InputJsonValue,
      keywordCount: row.keywordCount,
      ranAt: row.ranAt,
      runById: row.runById,
    };
    await this.prisma.seoRankingWeek.upsert({
      where: { site_weekTo: { site: row.site, weekTo: toDbDay(row.weekTo) } },
      create: { site: row.site, weekTo: toDbDay(row.weekTo), ...data },
      update: data,
    });
  }
}
