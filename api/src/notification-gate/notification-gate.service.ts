import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CHANNEL_SWITCH_KEY, Channel } from './registry';

/**
 * The one place every notification asks "may I send?" (owner's decision, 2026-09-22).
 *
 * Two switches decide, both on the Notification Center page and both stored in notification_settings:
 *   · the notification's own switch — isOn(key);
 *   · the channel master — channelOn('line' | 'in_app' | 'email' | 'messaging'). A channel master blocks
 *     EVERY message on that channel, automatic or sent by a person (broadcasts, promotion emails,
 *     the admin "run now" buttons). The only exceptions are replies inside a chat conversation and
 *     the LINE test button.
 *
 * Settings are cached for 30 seconds, so a busy scheduler does not read the table once per message;
 * a change on the page clears the cache at once (invalidate()). A key the table does not know is
 * treated as ON — a missing row must never silently stop a message nobody meant to stop.
 */
@Injectable()
export class NotificationGate {
  private readonly logger = new Logger(NotificationGate.name);
  private cache = new Map<string, boolean>();
  private loadedAt = 0;
  private static readonly TTL_MS = 30_000;

  constructor(private prisma: PrismaService) {}

  private async load(): Promise<void> {
    if (Date.now() - this.loadedAt < NotificationGate.TTL_MS) return;
    try {
      const rows = await this.prisma.notificationSetting.findMany({ select: { notifType: true, isEnabled: true } });
      this.cache = new Map(rows.map((r) => [r.notifType, r.isEnabled]));
      this.loadedAt = Date.now();
    } catch (e) {
      // keep the last known state; if there is none, everything reads as on (as before the gate)
      this.logger.warn(`notification switches could not be read: ${(e as Error).message}`);
    }
  }

  /** Is this notification switched on for everyone? */
  async isOn(key: string): Promise<boolean> {
    await this.load();
    return this.cache.get(key) ?? true;
  }

  /** Is this channel switched on at all? */
  async channelOn(channel: Channel): Promise<boolean> {
    return this.isOn(CHANNEL_SWITCH_KEY[channel]);
  }

  /** Both: this notification, on this channel. */
  async allowed(key: string, channel: Channel): Promise<boolean> {
    return (await this.isOn(key)) && (await this.channelOn(channel));
  }

  /** A switch changed on the page — read fresh on the next check. */
  invalidate(): void {
    this.loadedAt = 0;
  }
}
