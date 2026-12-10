import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationService } from '../notification/notification.service';
import { MessagingService } from '../notification/messaging.service';
import { NotificationGate } from '../notification-gate/notification-gate.service';
import { CatchCron } from '../common/catch-cron';
import { AckReminderRound, ackReminderRound, documentLink } from './document-tags.rules';

const APP_URL = () => process.env.APP_URL ?? 'https://agency.chaithanin.com';

/** A guard on one run's read, not a working limit. */
const READ_CAP = 5000;
/** Titles one message names; the rest are "and N more" on the page the link opens. */
const TITLES_IN_A_MESSAGE = 5;

/**
 * The reminder to acknowledge a company document (2026-12-10), the way Rules & Regulations reminds:
 * 10:00 Bangkok, on day 1, 3 and 7 after a person was asked (regulation.service.ts remindPending).
 *
 * It only reminds. It reads the people asked who have not acknowledged, sends each one message
 * listing their documents, and records which round it sent on their tags so a round is sent once.
 * Nothing else is changed: no document, no tag's state, no task.
 *
 * `@CatchCron` holds the cron lease (common/cron-lock.ts), so of two live instances one sends.
 * Switched off: nothing is read, sent or recorded, and switching back on releases no backlog - the
 * next run sends only the round of that day.
 */
@Injectable()
export class DocumentAckRemindersService {
  private readonly logger = new Logger(DocumentAckRemindersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notif: NotificationService,
    private readonly messaging: MessagingService,
    private readonly gate: NotificationGate,
  ) {}

  @Cron('0 10 * * *', { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  async remindCron() {
    await this.remind();
  }

  /** One run. Split out so a test can run it for a given moment. */
  async remind(now: Date = new Date()) {
    if (!(await this.gate.isOn('document_ack_reminder'))) return { people: 0, documents: 0, disabled: true };
    const tags = await this.prisma.companyDocumentTag.findMany({
      where: { removedAt: null, acknowledgedAt: null, ackAskedAt: { not: null }, document: { deletedAt: null, requireAck: true } },
      select: { id: true, employeeId: true, ackAskedAt: true, remindersSent: true, document: { select: { id: true, title: true } } },
      orderBy: { ackAskedAt: 'asc' },
      take: READ_CAP,
    });

    // per person, the documents whose round of today has not been sent yet
    const due = new Map<string, { docs: { id: string; title: string }[]; marks: { tagId: string; round: AckReminderRound }[] }>();
    for (const t of tags) {
      const round = t.ackAskedAt ? ackReminderRound(t.ackAskedAt, now) : null;
      if (!round || t.remindersSent.includes(round)) continue;
      const d = due.get(t.employeeId) ?? { docs: [], marks: [] };
      d.docs.push(t.document);
      d.marks.push({ tagId: t.id, round });
      due.set(t.employeeId, d);
    }
    if (!due.size) return { people: 0, documents: 0 };

    const staff = await this.prisma.employee.findMany({ where: { id: { in: [...due.keys()] } }, select: { id: true, userId: true } });
    const loginOf = new Map(staff.map((e) => [e.id, e.userId]));
    let documents = 0;
    for (const [employeeId, d] of due) {
      const one = d.docs.length === 1;
      const link = one ? documentLink(d.docs[0].id) : '/management/documents?waiting=me';
      const titles = d.docs.slice(0, TITLES_IN_A_MESSAGE).map((x) => x.title);
      const more = d.docs.length - titles.length;
      const body = one ? d.docs[0].title : `${d.docs.length} documents: ${titles.join(', ')}${more > 0 ? ` and ${more} more` : ''}`;
      const title = '🔔 Please acknowledge';
      const userId = loginOf.get(employeeId);
      if (userId) await this.notif.createInAppFor('document_ack_reminder', userId, title, body, 'document_tagged', link).catch(() => null);
      await this.messaging.notifyEmployeeFor('document_ack_reminder', employeeId,
        `${title}\n${one ? d.docs[0].title : titles.map((x) => `• ${x}`).join('\n')}${more > 0 ? `\n…and ${more} more` : ''}\n👉 ${APP_URL()}${link}`).catch(() => null);
      // recorded per round, so tomorrow's run does not send the same round again
      for (const round of [...new Set(d.marks.map((m) => m.round))]) {
        await this.prisma.companyDocumentTag.updateMany({
          where: { id: { in: d.marks.filter((m) => m.round === round).map((m) => m.tagId) } },
          data: { remindersSent: { push: round } },
        }).catch((e) => this.logger.warn(`document reminders: round ${round} of ${employeeId} not recorded: ${(e as Error).message}`));
      }
      documents += d.docs.length;
    }
    this.logger.log(`Document acknowledgement reminders -> ${due.size} person(s), ${documents} document(s)`);
    return { people: due.size, documents };
  }
}
