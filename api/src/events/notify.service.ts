import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { newId } from './events.util';

type Db = PrismaService | Prisma.TransactionClient;

/**
 * Notification outbox for the Events module. Rows are written here (idempotent via dedupe_key) and delivered by the
 * sender job through Agency Care's EXISTING LINE integration — no new OA, webhook, secret or rich menu.
 */
@Injectable()
export class EventsNotifyService {
  constructor(private prisma: PrismaService) {}

  /** Queue a LINE message for a guest who has linked LINE. No link → nothing queued (never fails the caller). */
  async enqueueForGuest(
    db: Db, guestId: string,
    m: { eventId?: string; kind: string; messages: unknown[]; dedupeKey?: string; invitationId?: string; runAfter?: Date },
  ): Promise<boolean> {
    const link = await db.evtLineLink.findFirst({ where: { guestId, followed: true }, select: { lineUserId: true } });
    if (!link) return false;
    const rows = await db.$queryRaw<{ id: string }[]>`
      INSERT INTO evt_notifications (id, event_id, guest_id, line_user_id, kind, payload, dedupe_key, invitation_id, run_after)
      VALUES (${newId()}, ${m.eventId ?? null}, ${guestId}, ${link.lineUserId}, ${m.kind}, ${JSON.stringify(m.messages)}::jsonb,
              ${m.dedupeKey ?? null}, ${m.invitationId ?? null}, ${m.runAfter ?? new Date()})
      ON CONFLICT DO NOTHING RETURNING id`;
    return rows.length > 0;
  }
}
