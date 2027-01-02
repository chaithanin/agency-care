import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import type { RequestUser } from '../common/current-user.decorator';
import { NOTE_WHERE, NOTES_DAYS, NOTES_LIMIT, newestFirst, noteOf, noticeKind, redCount, type ToMeItem } from './to-me.rules';
import { WAITING_SOURCES, type WaitingSource } from './to-me.waiting';

/** How long one person's waiting list is kept: the bell asks every minute, from every open tab. */
const WAITING_TTL_MS = 20_000;

/**
 * To me (owner, 2027-01-02). It only reads: notes are the bell's own rows, and what waits for you is
 * read from each approval's or request's own record, so it leaves the list the moment it is decided.
 * One source failing leaves that source out and says so in the log; the rest still show.
 */
@Injectable()
export class ToMeService {
  private readonly logger = new Logger(ToMeService.name);
  private readonly kept = new Map<string, { at: number; items: ToMeItem[] }>();

  constructor(
    private readonly prisma: PrismaService,
  ) {}

  /** The list: what waits for you, then the notes of the last 30 days. */
  async list(user: RequestUser) {
    const [waiting, notes] = await Promise.all([this.waiting(user, true), this.notes(user.id)]);
    return { waiting, notes, count: redCount(waiting, notes), waitingCount: waiting.length };
  }

  /** The red counts the bell carries: everything red in To me, and what waits for you now. */
  async counts(user: RequestUser): Promise<{ toMe: number; waiting: number }> {
    const [waiting, unread] = await Promise.all([this.waiting(user, false), this.unreadNotes(user.id)]);
    return { toMe: waiting.length + unread, waiting: waiting.length };
  }

  /** The bell's notices that are "to me" (to-me.rules.ts decides which), newest first. */
  private async notes(userId: string): Promise<ToMeItem[]> {
    const rows = await this.prisma.inAppNotification.findMany({
      where: { userId, createdAt: { gte: new Date(Date.now() - NOTES_DAYS * 86_400_000) }, ...NOTE_WHERE },
      orderBy: { createdAt: 'desc' },
      take: NOTES_LIMIT * 2,
      select: { id: true, type: true, title: true, body: true, read: true, link: true, createdAt: true },
    });
    return rows.map(noteOf).filter((x): x is ToMeItem => !!x).slice(0, NOTES_LIMIT);
  }

  /** Notes not opened yet, of any age: the same rows the bell counts as unread. */
  private async unreadNotes(userId: string): Promise<number> {
    const rows = await this.prisma.inAppNotification.findMany({
      where: { userId, read: false, ...NOTE_WHERE },
      select: { type: true, title: true, body: true },
      take: 500,
    });
    return rows.filter((r) => noticeKind(r)).length;
  }

  /**
   * What waits for this person's decision or answer now, from every source. Kept for 20 seconds, so
   * the bell's minute count from several tabs reads it once; opening the list reads it afresh.
   */
  private async waiting(user: RequestUser, fresh: boolean): Promise<ToMeItem[]> {
    const kept = this.kept.get(user.id);
    if (!fresh && kept && Date.now() - kept.at < WAITING_TTL_MS) return kept.items;
    const items: ToMeItem[] = [];
    // one after another, not all at once: the database pool is small (3), and the bell asks often
    for (const source of WAITING_SOURCES) items.push(...(await this.from(source, user, fresh)));
    const sorted = newestFirst(items);
    this.kept.set(user.id, { at: Date.now(), items: sorted });
    if (this.kept.size > 500) this.kept.delete(this.kept.keys().next().value as string);
    return sorted;
  }

  /** One source's rows; for the list (`fresh`) with their own days, which the bell's count does not need. */
  private async from(source: WaitingSource, user: RequestUser, fresh: boolean): Promise<ToMeItem[]> {
    try {
      const rows = await source.read(this.prisma, user);
      if (!fresh || !source.days || !rows.length) return rows;
      // a day that cannot be read leaves the rows on the day they came in, never out of the list
      return await source.days(this.prisma, rows).catch((e: Error) => {
        this.logger.warn(`To me: the days of ${source.name} could not be read for ${user.id}: ${e.message}`);
        return rows;
      });
    } catch (e) {
      this.logger.warn(`To me: ${source.name} could not be read for ${user.id}: ${(e as Error).message}`);
      return [];
    }
  }
}
