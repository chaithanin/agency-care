import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import {
  type DataNoticeStatus, type NoticeActor,
  actorId, cleanIp, cleanUserAgent, cleanVersion, noticeDay, statusOf,
} from './data-notice.rules';

/** What the request knows about where an acceptance came from. */
export interface AcceptMeta {
  ip?: string | null;
  userAgent?: string | string[] | null;
  version?: string | null;
}

/**
 * Reads and records the daily data-property warning. See data-notice.rules.ts for the rules.
 *
 * Two queries at most, both on the (user_id, notice_date) key, so a page load costs one indexed
 * lookup.
 */
@Injectable()
export class DataNoticeService {
  constructor(private readonly prisma: PrismaService) {}

  private find(userId: string, dateKey: Date) {
    return this.prisma.dataNoticeAcceptance.findUnique({
      where: { userId_noticeDate: { userId, noticeDate: dateKey } },
      select: { acceptedAt: true },
    });
  }

  /** Has the person at the keyboard accepted today's warning? */
  async today(user: NoticeActor, now: Date = new Date()): Promise<DataNoticeStatus> {
    const day = noticeDay(now);
    return statusOf(day, await this.find(actorId(user), day.dateKey));
  }

  /**
   * Record today's acceptance. Idempotent: the first one of the day is kept and a repeat changes
   * nothing (`ON CONFLICT DO NOTHING`, so two tabs pressing at once cannot fail either).
   */
  async accept(user: NoticeActor, meta: AcceptMeta = {}, now: Date = new Date()): Promise<DataNoticeStatus> {
    const day = noticeDay(now);
    const userId = actorId(user);
    await this.prisma.dataNoticeAcceptance.createMany({
      data: [{
        userId,
        noticeDate: day.dateKey,
        acceptedAt: now,
        ipAddress: cleanIp(meta.ip),
        userAgent: cleanUserAgent(meta.userAgent),
        noticeVersion: cleanVersion(meta.version),
        // In "view as", the account that was on screen when the administrator accepted.
        viewedAsUserId: userId !== user.id ? user.id : null,
      }],
      skipDuplicates: true,
    });
    const row = await this.find(userId, day.dateKey);
    return statusOf(day, row ?? { acceptedAt: now });
  }
}
