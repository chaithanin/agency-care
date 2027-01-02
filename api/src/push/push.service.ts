import { Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as webpush from 'web-push';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationGate } from '../notification-gate/notification-gate.service';
import { RingHoursService } from '../ring-hours/ring-hours.service';

export interface PushPayload {
  title: string;
  body: string;
  link?: string;
  tag?: string;
  requireInteraction?: boolean;
  /**
   * How the phone rings (owner, 2026-12-08); both are sent as urgent, the patterns are in sw.js.
   *   bell   somebody wrote in a chat: a short ring
   *   call   a follow-up is due: the long one. The push service drops it after ten minutes - a call that
   *          could not be delivered is not one to start ringing in the evening.
   */
  ring?: 'bell' | 'call';
}

/** The part of a push a sender may choose; the rest comes from the notification itself. */
export type PushExtra = Pick<PushPayload, 'tag' | 'ring'>;

const RING_OPTIONS = { bell: { urgency: 'high' }, call: { urgency: 'high', TTL: 600 } } as const;

@Injectable()
export class PushService implements OnModuleInit {
  private readonly logger = new Logger(PushService.name);
  private enabled = false;

  constructor(
    private prisma: PrismaService,
    private config: ConfigService,
    @Optional() private gate?: NotificationGate,
    // Ringing hours (owner, 2027-01-02): optional so the specs that build this by hand keep working
    @Optional() private ringHours?: RingHoursService,
  ) {}

  onModuleInit() {
    // a secret typed into a console often ends in a line break, which web-push refuses
    const read = (name: string) => this.config.get<string>(name)?.trim() || null;
    const pub = read('VAPID_PUBLIC_KEY');
    const priv = read('VAPID_PRIVATE_KEY');
    const subject = read('VAPID_SUBJECT') || 'mailto:admin@chaithanin.com';
    if (!pub || !priv) {
      this.logger.warn('Web Push disabled — VAPID keys not set');
      return;
    }
    try {
      webpush.setVapidDetails(subject, pub, priv);
    } catch (e) {
      // a wrong key switches push off; thrown here it would keep the whole service from starting
      this.logger.error(`Web Push disabled — the VAPID keys are not valid: ${(e as Error).message}`);
      return;
    }
    this.publicKey = pub;
    this.enabled = true;
    this.logger.log('Web Push enabled (VAPID configured)');
  }

  /** What a browser subscribes with; null while push is off, so no device asks for something that cannot come. */
  publicKey: string | null = null;

  async subscribe(userId: string, sub: { endpoint: string; keys: { p256dh: string; auth: string } }, userAgent?: string) {
    if (!sub?.endpoint || !sub?.keys?.p256dh || !sub?.keys?.auth) {
      throw new Error('invalid subscription');
    }
    // upsert by unique endpoint
    const existing = await this.prisma.pushSubscription.findUnique({ where: { endpoint: sub.endpoint } });
    if (existing) {
      return this.prisma.pushSubscription.update({
        where: { endpoint: sub.endpoint },
        data: { userId, p256dh: sub.keys.p256dh, auth: sub.keys.auth, userAgent },
      });
    }
    return this.prisma.pushSubscription.create({
      data: { userId, endpoint: sub.endpoint, p256dh: sub.keys.p256dh, auth: sub.keys.auth, userAgent },
    });
  }

  async unsubscribe(endpoint: string) {
    await this.prisma.pushSubscription.deleteMany({ where: { endpoint } });
    return { ok: true };
  }

  /**
   * Send a push to every device registered for a user. Prunes dead subscriptions.
   *
   * Only inside the person's ringing hours: 09:00-18:00 Bangkok on their working days (owner,
   * 2027-01-02, ring-hours.rules.ts). Outside them nothing is sent - the bell entry is already written,
   * and the 09:00 ring on their next working day counts it. `anyTime` is for a push the person asked for
   * themselves (the test button).
   */
  async sendToUser(userId: string, payload: PushPayload, opts?: { anyTime?: boolean }) {
    if (!this.enabled) return { sent: 0, disabled: true };
    // phone push belongs to the In-app channel — its master switch stops it
    if (this.gate && !(await this.gate.channelOn('in_app'))) return { sent: 0, disabled: true };
    if (!opts?.anyTime && this.ringHours && !(await this.ringHours.mayRing(userId).catch(() => true))) return { sent: 0, held: true };
    const subs = await this.prisma.pushSubscription.findMany({ where: { userId } });
    if (!subs.length) return { sent: 0 };
    const body = JSON.stringify(payload);
    let sent = 0;
    await Promise.all(
      subs.map(async (s) => {
        try {
          await webpush.sendNotification(
            { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
            body,
            ...(payload.ring ? [RING_OPTIONS[payload.ring]] : []),
          );
          sent++;
        } catch (e: any) {
          const code = e?.statusCode;
          if (code === 404 || code === 410) {
            // subscription expired/gone → prune
            await this.prisma.pushSubscription.deleteMany({ where: { endpoint: s.endpoint } }).catch(() => {});
          } else {
            this.logger.warn(`push send failed (${code}): ${e?.message}`);
          }
        }
      }),
    );
    return { sent };
  }
}
