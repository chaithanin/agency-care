import { ForbiddenException, Injectable, Logger, Optional } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { auditChanges, auditQuietly, readBefore } from '../audit/audit-changes';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationService } from '../notification/notification.service';
import { LineService } from '../notification/line.service';
import { NotificationGate } from '../notification-gate/notification-gate.service';
import { ChannelSet, applicablePref, canManageNotifications, channelList, resolveChannels, unavailableChannels } from './channels';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { PushService, type PushExtra } from '../push/push.service';
import { RingHoursService } from '../ring-hours/ring-hours.service';
import { EVENT_KEYS, GROUP_LABELS, NOTIFICATION_EVENTS } from './events';
import { UserRole } from '@prisma/client';

const cuid = () => `c${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;

@Injectable()
export class OutboxService {
  private readonly logger = new Logger(OutboxService.name);

  constructor(
    private prisma: PrismaService,
    private notif: NotificationService,
    private line: LineService,
    private gate: NotificationGate,
    // Optional so the specs that build this service by hand keep working (History, 2026-12-01).
    @Optional() private audit?: AuditService,
    // Optional for the same reason: only `live` uses it, to pop the toast at once.
    @Optional() private realtime?: RealtimeGateway,
    // Optional for the same reason: only a message that asks for `push` uses it (sales support, 2026-12-28).
    @Optional() private pushSvc?: PushService,
    // Optional for the same reason: ringing hours (2027-01-02) - absent, everything rings as before.
    @Optional() private ringHours?: RingHoursService,
  ) {}

  /** The three channel ticks only - never anything else the body carried. */
  private static ticks(c: Partial<ChannelSet> | null | undefined) {
    return c ? { system: c.system ?? null, line: c.line ?? null, email: c.email ?? null } : null;
  }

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
    /** also pop the live balloon toast (notify:new) for a System notification — for events that need attention now */
    live?: boolean;
    /**
     * Also ring the person's phone (Web Push) - only where this is set, and only when the person
     * receives the System channel for this event, because phone push belongs to In-app. The outbox
     * has never pushed on its own: every other event stays as it was. `tag` replaces the previous
     * push with the same tag instead of stacking one per reminder.
     */
    push?: PushExtra;
  }): Promise<{ deduped: boolean; channels: string[] }> {
    if (!EVENT_KEYS.has(input.eventKey)) return { deduped: false, channels: [] };
    // switched off for everyone on the Notification Center page → nothing is claimed or sent
    if (!(await this.gate.isOn(input.eventKey))) return { deduped: false, channels: [] };

    // claim the (event, user, ref) slot — ON CONFLICT DO NOTHING is the dedup
    const id = cuid();
    // A FAILED insert is not a dedup. This used to be `.catch(() => 0)`, and 0 rows is exactly what
    // ON CONFLICT DO NOTHING returns for a genuine duplicate — so a database error was reported as
    // "already queued/sent", the notification was dropped, and nothing logged it: the error never
    // reached emit(), which only counts rejections. Failure and duplication are now told apart.
    const claimed = await this.prisma.$executeRawUnsafe(
      `INSERT INTO "notification_outbox" ("id","event_key","target_user_id","ref_id","title","body","link")
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT ("event_key","target_user_id","ref_id") DO NOTHING`,
      id, input.eventKey, input.targetUserId, input.refId, input.title, input.body, input.link ?? null,
    ).catch((e: unknown) => {
      this.logger.warn(`outbox claim failed for ${input.eventKey}/${input.refId} -> ${input.targetUserId}: ${e instanceof Error ? e.message : String(e)}`);
      return null;   // null = could not tell, distinct from 0 = already there
    });
    if (claimed === null) throw new Error(`could not queue ${input.eventKey} for ${input.targetUserId}`);
    if (!claimed) return { deduped: true, channels: [] }; // already queued/sent

    const chosen = await this.effectiveChannels(input.eventKey, input.targetUserId);
    const channels = channelList(chosen);
    await this.prisma.$executeRawUnsafe(
      `UPDATE "notification_outbox" SET "channels" = $1 WHERE "id" = $2`, channels, id).catch(() => {});

    // dispatch
    const target = await this.prisma.user.findUnique({ where: { id: input.targetUserId }, select: { email: true, employee: { select: { lineUserId: true } } } });
    let systemSent = false, lineSent = false, emailSent = false;
    if (chosen.system && (await this.gate.channelOn('in_app'))) {
      await this.prisma.inAppNotification.create({
        data: { userId: input.targetUserId, title: input.title, body: input.body, type: input.eventKey, link: input.link ?? null },
      }).then(async (n) => {
        systemSent = true;
        // Ringing hours (owner, 2027-01-02): outside them the toast is shown without a sound and the
        // phone is not rung; the bell entry stays, and the 09:00 ring counts it.
        const quiet = this.ringHours ? !(await this.ringHours.mayRing(input.targetUserId).catch(() => true)) : false;
        if (input.live) this.realtime?.emitToUser(input.targetUserId, 'notify:new', { id: n.id, title: input.title, body: input.body, type: input.eventKey, link: input.link ?? null, ...(quiet ? { quiet: true } : {}) });
        // a failed or switched-off push never undoes the bell entry that is already written
        if (input.push && !quiet) {
          void this.pushSvc?.sendToUser(input.targetUserId, {
            title: input.title, body: input.body, link: input.link, tag: input.eventKey, requireInteraction: true, ...input.push,
          }).catch(() => {});
        }
      }).catch(() => {});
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

  /**
   * Notify several users of one occurrence. Never throws — a notification problem must
   * not undo or fail the business action that raised it. Recipients are sent to in
   * parallel; only the event key and ref are logged (no names, emails or LINE ids).
   */
  async emit(eventKey: string, userIds: string[], msg: { refId: string; title: string; body: string; link?: string; live?: boolean; push?: PushExtra }): Promise<number> {
    if (!userIds.length) return 0;
    const results = await Promise.allSettled(userIds.map((targetUserId) => this.notify({ eventKey, targetUserId, ...msg })));
    const failed = results.filter((r) => r.status === 'rejected').length;
    if (failed) this.logger.warn(`emit ${eventKey} ${msg.refId}: ${failed}/${userIds.length} failed`);
    return userIds.length - failed;
  }

  /** User ids behind employee ids (Employee.userId), skipping employees without a login. */
  async userIdsForEmployees(employeeIds: (string | null | undefined)[]): Promise<string[]> {
    const ids = [...new Set(employeeIds.filter(Boolean) as string[])];
    if (!ids.length) return [];
    const rows = await this.prisma.employee.findMany({ where: { id: { in: ids } }, select: { userId: true } }).catch(() => []);
    return rows.map((r) => r.userId).filter(Boolean) as string[];
  }

  /** Active managers and admins — the fallback approvers and the owners of stock/quota/messages. */
  async managerUserIds(): Promise<string[]> {
    const rows = await this.prisma.user.findMany({
      where: { isActive: true, role: { in: ['manager', 'admin', 'super_admin'] } },
      select: { id: true },
    }).catch(() => []);
    return rows.map((r) => r.id);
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

    const own = applicablePref(pref, user?.role); // only admins / super admins choose for themselves
    return resolveChannels({
      userPref: own ? { system: own.system, line: own.line, email: own.email } : null,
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

    const canEdit = canManageNotifications(user?.role);
    // someone who may not choose sees what they actually receive — their old saved choices do not apply
    const pMap = new Map(canEdit ? prefs.map((p) => [p.eventKey, p]) : []);
    const rMap = new Map(roleDefaults.map((r) => [r.eventKey, r]));

    return {
      canLine, canEmail, canEdit,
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

  async setUserPref(userId: string, role: string | undefined, eventKey: string, channels: ChannelSet) {
    if (!canManageNotifications(role)) {
      throw new ForbiddenException('Notifications are set by the company. Ask an administrator if one should change.');
    }
    if (!EVENT_KEYS.has(eventKey)) return { ok: false };
    const before = await readBefore(() => this.prisma.notificationUserPref.findUnique({ where: { userId_eventKey: { userId, eventKey } } }));
    await this.prisma.notificationUserPref.upsert({
      where: { userId_eventKey: { userId, eventKey } },
      create: { userId, eventKey, ...channels },
      update: channels,
    });
    const diff = auditChanges(OutboxService.ticks(before), OutboxService.ticks(channels)!);
    if (diff.changes.length) {
      auditQuietly(() => this.audit?.log(userId, 'update', 'notification_user_pref', eventKey, { name: eventKey, ...diff }));
    }
    return { ok: true };
  }

  /**
   * What a role receives by default, and which roles there are to choose from.
   *
   * The role list comes from Prisma's generated `UserRole`, not from a list typed out here: a
   * second copy would quietly stop matching the database the first time a role is added, and the
   * screen would then offer defaults for a role nobody has, or miss one that exists.
   *
   * `set: false` means no override is stored and the row is showing the event's own default. The
   * screen says which, because "everyone gets this" and "somebody chose this for this role" look
   * identical once they are both ticks.
   */
  async roleDefaults(role: string) {
    const [events, defaults] = await Promise.all([
      this.prisma.notificationEvent.findMany({ orderBy: { sortOrder: 'asc' } }),
      this.prisma.notificationRoleDefault.findMany({ where: { role } }),
    ]);
    const dMap = new Map(defaults.map((d) => [d.eventKey, d]));
    return {
      role,
      roles: Object.values(UserRole) as string[],
      events: events.map((e) => {
        const d = dMap.get(e.id);
        return {
          key: e.id, group: e.groupKey, label: e.label,
          channels: d ? { system: d.system, line: d.line, email: d.email } : { system: e.defaultSystem, line: e.defaultLine, email: e.defaultEmail },
          eventDefault: { system: e.defaultSystem, line: e.defaultLine, email: e.defaultEmail },
          set: !!d,
        };
      }),
    };
  }

  /**
   * Remove a role's override so the event's own default applies again.
   *
   * Without this, the first tick on this screen would be permanent: `setRoleDefault` upserts and
   * there was no way back. A settings page with no undo is a trap, and the trap is worse here than
   * usual because the row still LOOKS like the default afterwards — the same ticks, now frozen.
   */
  async clearRoleDefault(role: string, eventKey: string, actorId?: string) {
    if (!EVENT_KEYS.has(eventKey)) return { ok: false };
    const gone = await this.prisma.notificationRoleDefault.deleteMany({ where: { role, eventKey } });
    if (gone?.count) {
      auditQuietly(() => this.audit?.log(actorId, 'delete', 'notification_role_default', `${role}:${eventKey}`, {
        name: `${eventKey} for ${role}`, role, eventKey, note: 'back to the default',
      }));
    }
    return { ok: true };
  }

  async setRoleDefault(role: string, eventKey: string, channels: ChannelSet, actorId?: string) {
    if (!EVENT_KEYS.has(eventKey)) return { ok: false };
    const before = await readBefore(() => this.prisma.notificationRoleDefault.findUnique({ where: { role_eventKey: { role, eventKey } } }));
    await this.prisma.notificationRoleDefault.upsert({
      where: { role_eventKey: { role, eventKey } },
      create: { role, eventKey, ...channels },
      update: channels,
    });
    // What every person in the role receives - who changed it, before and after.
    const diff = auditChanges(OutboxService.ticks(before), OutboxService.ticks(channels)!);
    if (diff.changes.length) {
      auditQuietly(() => this.audit?.log(actorId, before ? 'update' : 'create', 'notification_role_default', `${role}:${eventKey}`, {
        name: `${eventKey} for ${role}`, role, eventKey, ...diff,
      }));
    }
    return { ok: true };
  }

  eventCatalogue() {
    return NOTIFICATION_EVENTS;
  }
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
}
