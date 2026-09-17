import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationService } from '../notification/notification.service';
import { LineService } from '../notification/line.service';
import { ChannelSet, channelList, resolveChannels, unavailableChannels } from './channels';
import { EVENT_KEYS, GROUP_LABELS, NOTIFICATION_EVENTS } from './events';

const cuid = () => `c${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;

@Injectable()
export class OutboxService {
  private readonly logger = new Logger(OutboxService.name);

  constructor(
    private prisma: PrismaService,
    private notif: NotificationService,
    private line: LineService,
  ) {}

  /**
   * Emit one notification for (event, target user, subject). This is what every
   * module calls. The DB unique index on (event_key, target_user_id, ref_id) makes
   * it idempotent: a second call for the same triple inserts nothing and sends
   * nothing, so overlapping schedulers cannot double-fire.
   */
  async notify(input: {
    eventKey: string;
    targetUserId: string;
    refId: string;
    title: string;
    body: string;
    link?: string;
  }): Promise<{ deduped: boolean; channels: string[] }> {
    if (!EVENT_KEYS.has(input.eventKey)) return { deduped: false, channels: [] };

    // claim the (event, user, ref) slot — ON CONFLICT DO NOTHING is the dedup
    const id = cuid();
    const claimed = await this.prisma.$executeRawUnsafe(
      `INSERT INTO "notification_outbox" ("id","event_key","target_user_id","ref_id","title","body","link")
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT ("event_key","target_user_id","ref_id") DO NOTHING`,
      id, input.eventKey, input.targetUserId, input.refId, input.title, input.body, input.link ?? null,
    ).catch(() => 0);
    if (!claimed) return { deduped: true, channels: [] }; // already queued/sent

    const chosen = await this.effectiveChannels(input.eventKey, input.targetUserId);
    const channels = channelList(chosen);
    await this.prisma.$executeRawUnsafe(
      `UPDATE "notification_outbox" SET "channels" = $1 WHERE "id" = $2`, channels, id).catch(() => {});

    // dispatch
    const target = await this.prisma.user.findUnique({ where: { id: input.targetUserId }, select: { email: true, employee: { select: { lineUserId: true } } } });
    let systemSent = false, lineSent = false, emailSent = false;
    if (chosen.system) {
      await this.prisma.inAppNotification.create({
        data: { userId: input.targetUserId, title: input.title, body: input.body, type: input.eventKey, link: input.link ?? null },
      }).then(() => { systemSent = true; }).catch(() => {});
    }
    if (chosen.line && target?.employee?.lineUserId) {
      lineSent = await this.line.pushText(target.employee.lineUserId, `${input.title}\n${input.body}`).catch(() => false);
    }
    if (chosen.email && target?.email) {
      emailSent = await this.notif.sendEmail(target.email, input.title, `<pre style="font-family:inherit">${escapeHtml(input.body)}</pre>`).catch(() => false);
    }
    await this.prisma.$executeRawUnsafe(
      `UPDATE "notification_outbox" SET "system_sent"=$1,"line_sent"=$2,"email_sent"=$3 WHERE "id"=$4`,
      systemSent, lineSent, emailSent, id).catch(() => {});

    return { deduped: false, channels };
  }

  /** user pref → role default → event default, with LINE/email capability applied. */
  private async effectiveChannels(eventKey: string, userId: string): Promise<ChannelSet> {
    const [pref, user, event] = await Promise.all([
      this.prisma.notificationUserPref.findUnique({ where: { userId_eventKey: { userId, eventKey } } }),
      this.prisma.user.findUnique({ where: { id: userId }, select: { role: true, email: true, employee: { select: { lineUserId: true } } } }),
      this.prisma.notificationEvent.findUnique({ where: { id: eventKey } }),
    ]);
    const roleDefault = user?.role
      ? await this.prisma.notificationRoleDefault.findUnique({ where: { role_eventKey: { role: user.role, eventKey } } })
      : null;

    const eventDefault: ChannelSet = event
      ? { system: event.defaultSystem, line: event.defaultLine, email: event.defaultEmail }
      : { system: true, line: false, email: false };

    return resolveChannels({
      userPref: pref ? { system: pref.system, line: pref.line, email: pref.email } : null,
      roleDefault: roleDefault ? { system: roleDefault.system, line: roleDefault.line, email: roleDefault.email } : null,
      eventDefault,
      canLine: !!user?.employee?.lineUserId,
      canEmail: !!user?.email,
    });
  }

  // ── settings ─────────────────────────────────────────────────
  /** The settings screen: every event, the user's effective choice, and LINE-link status. */
  async userSettings(userId: string) {
    const [events, prefs, user] = await Promise.all([
      this.prisma.notificationEvent.findMany({ orderBy: { sortOrder: 'asc' } }),
      this.prisma.notificationUserPref.findMany({ where: { userId } }),
      this.prisma.user.findUnique({ where: { id: userId }, select: { email: true, role: true, employee: { select: { lineUserId: true } } } }),
    ]);
    const roleDefaults = user?.role ? await this.prisma.notificationRoleDefault.findMany({ where: { role: user.role } }) : [];
    const canLine = !!user?.employee?.lineUserId;
    const canEmail = !!user?.email;

    const pMap = new Map(prefs.map((p) => [p.eventKey, p]));
    const rMap = new Map(roleDefaults.map((r) => [r.eventKey, r]));

    return {
      canLine, canEmail,
      groups: GROUP_LABELS,
      events: events.map((e) => {
        const pref = pMap.get(e.id);
        const roleD = rMap.get(e.id);
        const effective: ChannelSet = pref
          ? { system: pref.system, line: pref.line, email: pref.email }
          : roleD ? { system: roleD.system, line: roleD.line, email: roleD.email }
            : { system: e.defaultSystem, line: e.defaultLine, email: e.defaultEmail };
        return {
          key: e.id, group: e.groupKey, label: e.label,
          source: pref ? 'user' : roleD ? 'role' : 'default',
          channels: effective,
          unavailable: unavailableChannels(effective, canLine, canEmail),
        };
      }),
    };
  }

  async setUserPref(userId: string, eventKey: string, channels: ChannelSet) {
    if (!EVENT_KEYS.has(eventKey)) return { ok: false };
    await this.prisma.notificationUserPref.upsert({
      where: { userId_eventKey: { userId, eventKey } },
      create: { userId, eventKey, ...channels },
      update: channels,
    });
    return { ok: true };
  }

  async roleDefaults(role: string) {
    const [events, defaults] = await Promise.all([
      this.prisma.notificationEvent.findMany({ orderBy: { sortOrder: 'asc' } }),
      this.prisma.notificationRoleDefault.findMany({ where: { role } }),
    ]);
    const dMap = new Map(defaults.map((d) => [d.eventKey, d]));
    return events.map((e) => {
      const d = dMap.get(e.id);
      return {
        key: e.id, group: e.groupKey, label: e.label,
        channels: d ? { system: d.system, line: d.line, email: d.email } : { system: e.defaultSystem, line: e.defaultLine, email: e.defaultEmail },
        set: !!d,
      };
    });
  }

  async setRoleDefault(role: string, eventKey: string, channels: ChannelSet) {
    if (!EVENT_KEYS.has(eventKey)) return { ok: false };
    await this.prisma.notificationRoleDefault.upsert({
      where: { role_eventKey: { role, eventKey } },
      create: { role, eventKey, ...channels },
      update: channels,
    });
    return { ok: true };
  }

  eventCatalogue() {
    return NOTIFICATION_EVENTS;
  }
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
}
