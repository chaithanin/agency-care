import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, Optional, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { OutboxService } from '../notification-outbox/outbox.service';
import { LineService } from '../notification/line.service';
import { TaskService } from '../task/task.service';
import { CustomerLeadService } from '../customer-lead/customer-lead.service';
import { OnlineSaleService } from '../online-sale/online-sale.service';
import { canUseOnlineSale } from '../online-sale/online-sale.rules';
import { markFirstContact } from '../online-sale/first-contact';
import { MetaConnectionService } from '../integrations/meta/meta-connection.service';
import { MetaWhatsAppService } from '../integrations/meta/meta-whatsapp.service';
import { MetaMessagingService } from '../integrations/meta/meta-messaging.service';
import { INBOX_CHAT_SOURCE, INBOX_MESSAGE_SOURCE, INBOX_REMINDER_SOURCE, WA_MESSAGE_SOURCE } from '../task-link/task-link.rules';
import { generate } from '../assistant/gemini-call';
import { geminiModel } from '../common/gemini-model';
import { isSellingPosition, SELLING_POSITIONS } from '../common/positions';
import { bangkokToday, businessDay, businessInstants, dayRangeFilter, monthRangeUTC, parseDayUTC } from '../common/day-range';
import { respondIoHidden } from '../common/feature-flags';
import { can } from '../common/role-access';
import type { RequestUser } from '../common/current-user.decorator';
import { InboxIntakeService } from './inbox-intake.service';
import { InboxFileService } from './inbox-file.service';
import { InboxRespondIoService } from './inbox-respondio.service';
import { InboxSpaceService } from './inbox-space.service';
import { isRespondIoFileUrl, respondIoChannelId } from './inbox-respondio.rules';
import { LineAccountService, type InboxLineAccount } from '../line-account/line-account.service';
import { LINE_SECTIONS, MAIN_LINE_SECTION, isMainLine, sectionOf } from '../line-account/line-account.rules';
import type { InboxTaskDto } from './inbox.dto';
import {
  CHANNEL_LABEL, CONTACT_TYPES, DEPARTMENT_LABEL, DRAFT_RULES, RINGS, FILE_LIMIT, FOLLOW_UPS, FROM_RESPONDIO, FollowUpFilter, InboxChannel, InboxSpace, InboxState, LINE_ACCOUNT, NOT_FROM_RESPONDIO, RESPONDIO_ACCOUNT, STATES,
  STAFF_GROUPS, type AccountDepartment, inboxViewWhere, isInboxChannel, takesAccountDepartment, viewCounts,
  assignedWhere, attachedMime, channelWhere, chatSpace, cleanDepartment, cleanLabels, clip, cutText, departmentOf, draftPrompt, fileKind, fileNameOf, followUpInstant, followUpOf, followUpRange,
  followUpWhere, hasFile, isRespondIo, isWorked,
  lifecycleWhere, likeText, phonePart, replyState, ringsAt, sellsToAgencies, spaceOf, staleWhere, stateWhere, visible, waFileKind, waitingOn,
} from './inbox.rules';

const PAGE = 50;
/** A chat shows this many of its newest messages. */
const THREAD = 1000;
const MANAGER_ROLES = ['manager', 'admin', 'super_admin'] as const;
/** Who puts a chat in a department (owner, 2026-12-15: "settable by managers"). */
const setsDepartment = (user: RequestUser) => can(user, MANAGER_ROLES);

export const CUSTOMER = {
  select: {
    id: true, name: true, phone: true, mobile: true, email: true, status: true, primaryType: true, ownerIds: true, ownerName: true,
    nextFollowUpAt: true, interestedIn: true, interestedProjects: true, leadType: true, dataScope: true,
  },
} as const;
export type Chat = Prisma.InboxConversationGetPayload<{ include: { customer: typeof CUSTOMER } }>;
type Where = Prisma.InboxConversationWhereInput;

export interface ListQuery {
  channel?: string; state?: string; followUp?: string; contact?: string; stage?: string; label?: string; assignee?: string;
  from?: string; to?: string; search?: string; page?: string;
  /** The chats of one department (2026-12-15): put in it by a manager, or on a LINE account of that section */
  department?: string;
  /** The older name of `department`, from when it was the LINE accounts' sections only (2026-12-10) */
  section?: string;
  /** `agency`: the Agency Inbox (2026-12-10); anything else, the Unified Inbox */
  space?: string;
}
/** `by`: who wrote it, when that is not one of our own logins. */
interface Line { id: string; direction: string; type: string; text: string | null; sentAt: Date; status: string | null; sentById: string | null; by?: string | null; raw: unknown }

/** A tab of the page. `section`: a LINE account's section (2026-12-10). */
interface ChannelTab { key: string; channel: string; label: string; connected: boolean; repliesOn: boolean; respondIo: boolean; note: string | null; section?: string | null }

/** A WhatsApp number of our own: there the contact's id is their number. */
export const isOwnWhatsApp = (chat: { channel: string; accountId: string }) => chat.channel === 'whatsapp' && !isRespondIo(chat);
const lineHasFile = (chat: { channel: string; accountId: string }, l: Pick<Line, 'type' | 'raw'>) =>
  (isRespondIo(chat) ? isRespondIoFileUrl((l.raw as { url?: unknown } | null)?.url) : hasFile(chat.channel, l.type));

/** The customer's own name first; a chat without one is called what the channel calls them. */
export function nameOf(chat: Pick<Chat, 'channel' | 'accountId' | 'contactId' | 'name'> & { customer?: { name: string } | null; groupKind?: string | null }): string {
  return chat.customer?.name || chat.name || (isOwnWhatsApp(chat) ? `+${chat.contactId}`
    : chat.groupKind ? `LINE ${chat.groupKind === 'room' ? 'chat room' : 'group'}, name not recorded`
    : `${CHANNEL_LABEL[chat.channel as InboxChannel] ?? chat.channel} contact`);
}

/** A follow-up is a day; the time it is stored with only keeps it from being late that morning. */
export function dayOf(at: Date | null | undefined): string | null {
  return at ? businessDay(at).ymd : null;
}

/**
 * Unified Inbox (owner, 2026-12-08), inside Online Sale, and since 2026-12-10 the Agency Inbox beside
 * it: the chats with agencies have a place of their own, for the agencies' sellers. Who sees which is
 * InboxSpaceService's one rule, asked on every call. The messages come in through InboxIntakeService.
 *
 * Nothing about a customer is kept twice. A chat's seller is the customer's seller unless the chat was
 * given to somebody else, and its follow-up is the customer's own; both are changed through the
 * customer's own update, so the Online Leads queue, the reminders and the customer's history agree.
 */
@Injectable()
export class InboxService {
  private readonly logger = new Logger(InboxService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly online: OnlineSaleService,
    private readonly customers: CustomerLeadService,
    private readonly tasks: TaskService,
    private readonly line: LineService,
    private readonly meta: MetaConnectionService,
    private readonly wa: MetaWhatsAppService,
    private readonly dm: MetaMessagingService,
    private readonly intake: InboxIntakeService,
    private readonly files: InboxFileService,
    private readonly rio: InboxRespondIoService,
    private readonly spaces: InboxSpaceService,
    @Optional() private readonly lineAccounts?: LineAccountService,
  ) {}

  // ─── the page ──────────────────────────────────────────────────────────────────────────────

  /** What the page needs once: the channels and whether each works, the people, the labels in use. */
  async setup(user: RequestUser, space: InboxSpace = 'online') {
    const { me } = await this.spaces.access(user, space);
    await this.rio.catchUp(); // a channel gets its tab with its first chat
    const [channels, people, labels] = await Promise.all([this.channels(), this.people(space), this.labels(space)]);
    return { me, space, channels, people: people.map(({ userId, ...p }) => p), labels, ai: this.aiOn, setsDepartment: setsDepartment(user) };
  }

  /** The labels in use; in one space only when it is named. */
  private async labels(space?: InboxSpace): Promise<string[]> {
    const rows = space
      ? await this.prisma.$queryRaw<{ label: string }[]>`SELECT DISTINCT unnest("labels") AS label FROM "inbox_conversations" WHERE "deleted_at" IS NULL AND ("contact_type" = 'agency') = ${space === 'agency'} ORDER BY 1 LIMIT 500`
      : await this.prisma.$queryRaw<{ label: string }[]>`SELECT DISTINCT unnest("labels") AS label FROM "inbox_conversations" WHERE "deleted_at" IS NULL ORDER BY 1 LIMIT 500`;
    return rows.map((r) => r.label);
  }

  /**
   * One tab per WhatsApp number, one for each other channel, with what is missing where it does not work.
   * `connected` is our own connection, the one we can answer on. `respondIo`: the tab has chats from
   * respond.io, which arrive without it. A channel only respond.io has gets its tab with its first chat.
   */
  async channels() {
    const [assets, scopes, used, accounts, lineAccounts] = await Promise.all([
      this.prisma.metaAsset.findMany({ where: { kind: { in: ['whatsapp_number', 'page', 'instagram'] } }, select: { kind: true, metaId: true, name: true, label: true, enabled: true, visible: true }, orderBy: { name: 'asc' } }),
      this.meta.grantedScopes(),
      this.prisma.inboxConversation.groupBy({ by: ['channel', 'accountId'], where: { ...visible(), OR: [{ channel: 'whatsapp' }, { channel: 'line' }, FROM_RESPONDIO] } }),
      this.rio.accounts(),
      this.lineAccounts?.forInbox() ?? [],
    ]);
    const there = used.filter(isRespondIo);
    const respondIo = (channel: string) => there.some((u) => u.channel === channel);
    const live = (kind: string) => assets.filter((a) => a.kind === kind && a.enabled && a.visible);
    // a number that was switched off keeps its tab while it has chats
    const numbers = [...new Set([...live('whatsapp_number').map((a) => a.metaId), ...used.filter((u) => u.channel === 'whatsapp' && !isRespondIo(u)).map((u) => u.accountId)])];
    const theirs = (channel: 'whatsapp' | 'line') => there.filter((u) => u.channel === channel).map((u) => ({
      key: `${channel}:${u.accountId}`, channel, label: accounts.get(respondIoChannelId(u.accountId))?.label ?? `${CHANNEL_LABEL[channel]} (respond.io)`, connected: false, repliesOn: false, respondIo: true, note: null,
    })).sort((a, b) => a.label.localeCompare(b.label));
    const whatsapp = numbers.map((id) => {
      const a = assets.find((x) => x.kind === 'whatsapp_number' && x.metaId === id);
      const connected = !!a?.enabled && !!a.visible;
      return {
        key: `whatsapp:${id}`, channel: 'whatsapp', label: numbers.length + theirs('whatsapp').length > 1 ? `WhatsApp ${a?.label || a?.name || id}` : 'WhatsApp',
        connected, repliesOn: this.wa.repliesEnabled, respondIo: false, note: connected ? null : 'This number is switched off in Settings, Meta.',
      };
    });
    const social = (channel: 'facebook' | 'instagram', kind: string, scope: string) => {
      const on = live(kind).length > 0;
      const connected = on && scopes.includes(scope);
      return {
        key: channel, channel, label: CHANNEL_LABEL[channel], connected, repliesOn: this.dm.repliesEnabled, respondIo: respondIo(channel),
        note: connected ? null : on ? `Meta has not given us the permission ${scope} yet.` : `No ${CHANNEL_LABEL[channel]} account is switched on in Settings, Meta.`,
      };
    };
    return [
      ...(whatsapp.length || theirs('whatsapp').length ? [...whatsapp, ...theirs('whatsapp')]
        : [{ key: 'whatsapp', channel: 'whatsapp', label: 'WhatsApp', connected: false, repliesOn: false, respondIo: false, note: 'No WhatsApp number is switched on in Settings, Meta.' }]),
      social('facebook', 'page', 'pages_messaging'),
      social('instagram', 'instagram', 'instagram_manage_messages'),
      ...(await this.lineTabs(lineAccounts, used, () => theirs('line'), respondIo('line'))),
      ...(['tiktok', 'telegram', 'wechat', 'webchat', 'other'] as const).filter(respondIo).map((c) => ({ key: c, channel: c, label: CHANNEL_LABEL[c], connected: false, repliesOn: false, respondIo: true, note: null })),
      // the mail of the mailboxes respond.io reads (2026-12-15): the customers' and agencies' only (mailIsChat)
      respondIo('email') ? { key: 'email', channel: 'email', label: 'Email', connected: false, repliesOn: false, respondIo: true, note: null } : {
        key: 'email', channel: 'email', label: 'Email', connected: false, repliesOn: false, respondIo: false,
        note: [...accounts.values()].some((a) => a.channel === 'email') && !respondIoHidden()
          ? 'No mail from a customer or an agency yet. Mail comes in from respond.io for a contact joined to a customer or an agency, or in a customer stage there; managers find the rest under Conversations.'
          : 'Agency Care does not receive email yet.',
      },
    ];
  }

  /**
   * LINE: one tab while the main account is the only one, as before. Once another account is
   * connected (2026-12-10), one tab for each, like WhatsApp numbers, with its section; an account that
   * was switched off keeps its tab while it has chats, and respond.io's LINE channels get their own.
   */
  private async lineTabs(connected: InboxLineAccount[], used: { channel: string; accountId: string }[], fromRespondIo: () => ChannelTab[], respondIo: boolean): Promise<ChannelTab[]> {
    const mainOn = this.line.enabled;
    const withChats = new Set(used.filter((u) => u.channel === 'line').map((u) => u.accountId));
    const shown = connected.filter((a) => a.enabled || withChats.has(a.accountId));
    if (!shown.length) {
      return [{ key: 'line', channel: 'line', label: 'LINE', connected: mainOn, repliesOn: mainOn, respondIo, note: mainOn ? null : 'The LINE account is not connected on the server.' }];
    }
    const main = await this.lineAccounts!.mainBot().catch(() => ({ name: null }));
    const order = (a: InboxLineAccount) => LINE_SECTIONS.indexOf(a.section);
    return [
      {
        key: `line:${LINE_ACCOUNT}`, channel: 'line', label: `LINE ${main.name ?? 'main account'}`, connected: mainOn, repliesOn: mainOn, respondIo: false, section: MAIN_LINE_SECTION,
        note: mainOn ? null : 'The main LINE account is not connected on the server.',
      },
      ...[...shown].sort((a, b) => order(a) - order(b) || a.name.localeCompare(b.name)).map((a) => {
        const on = a.enabled && a.ready;
        return {
          key: `line:${a.accountId}`, channel: 'line', label: `LINE ${a.name}`, connected: on, repliesOn: on, respondIo: false, section: a.section,
          note: on ? null : !a.enabled ? 'This LINE account is switched off in Settings, LINE accounts.' : 'Its channel secret or access token is not saved in Settings, LINE accounts.',
        };
      }),
      ...fromRespondIo(),
    ];
  }

  /**
   * Everybody a chat can be given to. Unified Inbox: sellers, and the people who can open it. Agency
   * Inbox: the agencies' sellers (Sales and Closer, not Online Sale) and managers, who all open it.
   */
  private async people(space: InboxSpace = 'online') {
    const roles = space === 'agency' ? [...MANAGER_ROLES, 'sales', 'closer'] : [...MANAGER_ROLES];
    const rows = await this.prisma.employee.findMany({
      where: { isActive: true, OR: [{ position: { in: [...SELLING_POSITIONS] as never } }, { user: { is: { isActive: true, role: { in: roles as never } } } }] },
      select: { id: true, name: true, position: true, userId: true, user: { select: { role: true, isActive: true } } },
      orderBy: { name: 'asc' },
    });
    const manager = (e: (typeof rows)[number]) => !!e.user?.isActive && (MANAGER_ROLES as readonly string[]).includes(e.user.role);
    return rows
      .filter((e) => space === 'online' || manager(e) || sellsToAgencies(e.user?.isActive ? e.user.role : null, e.position))
      .map((e) => ({
        id: e.id, name: e.name, position: e.position as string | null, userId: e.userId, sells: isSellingPosition(e.position),
        opensInbox: space === 'agency' ? !!e.user?.isActive : !!e.user?.isActive && canUseOnlineSale({ role: e.user.role } as never, e.position),
      }));
  }

  /** Bring the list up to date before it is read. A problem here is logged; the list still opens. */
  private async refresh(now: Date) {
    await this.rio.catchUp(now);
    try {
      await this.intake.catchUpWhatsApp(now);
      const stale = await this.prisma.inboxConversation.findMany({ where: { ...visible(), ...staleWhere(now) }, select: { id: true, name: true, channel: true, accountId: true, contactId: true, customer: { select: { name: true } } }, take: 500 });
      if (!stale.length) return;
      for (const s of stale) {
        // asked again in the write: a message may have come in since, or another page may have done it
        const { count } = await this.prisma.inboxConversation.updateMany({ where: { AND: [{ id: s.id }, staleWhere(now)] }, data: { status: 'resolved', resolvedAt: now, resolvedById: null } });
        if (count) void this.audit.log(undefined, 'update', 'inbox_conversation', s.id, { name: nameOf(s), changes: ['status'], before: { status: 'Open' }, after: { status: 'Resolved, no message for 7 days' } });
      }
    } catch (e) {
      this.logger.warn(`Inbox refresh: ${(e as Error).message}`);
    }
  }

  /** Chats with a message sent in these days, or with these words in one. */
  private async chatsByMessage(f: { gte?: Date; lt?: Date; text?: string }): Promise<string[]> {
    const of = (table: 'm' | 'w' | 'r') => {
      const col = (name: string) => Prisma.raw(`${table}."${name}"`);
      return Prisma.join([
        // first, so that the long text of an e-mail is never looked through; a mailbox's chat (2026-12-15) is found by the days of its mail
        ...(table === 'r' ? [f.text ? Prisma.sql`r."type" IS DISTINCT FROM 'email'` : Prisma.sql`(r."type" IS DISTINCT FROM 'email' OR c."channel" = 'email')`] : []),
        f.text ? Prisma.sql`${col('text')} ILIKE ${likeText(f.text)}` : table === 'r' ? Prisma.sql`r."traffic" IN ('incoming', 'outgoing')` : Prisma.sql`${col('direction')} <> 'note'`,
        ...(f.gte ? [Prisma.sql`${col('sent_at')} >= ${f.gte}`] : []),
        ...(f.lt ? [Prisma.sql`${col('sent_at')} < ${f.lt}`] : []),
      ], ' AND ');
    };
    const rows = await this.prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT m."conversation_id" AS id FROM "inbox_messages" m WHERE ${of('m')}
      UNION
      SELECT c."id" FROM "wa_messages" w
        JOIN "inbox_conversations" c ON c."channel" = 'whatsapp' AND c."account_id" = w."phone_number_id" AND c."contact_id" = w."wa_id"
       WHERE ${of('w')}
      UNION
      SELECT c."id" FROM "respondio_messages" r
        JOIN "inbox_conversations" c ON c."account_id" = ${RESPONDIO_ACCOUNT}::text || r."channel_id" AND c."contact_id" = r."contact_id"::text
       WHERE ${of('r')}`);
    return rows.map((r) => r.id);
  }

  private async searchWhere(s: string): Promise<Where> {
    const has = { contains: s, mode: 'insensitive' as const };
    const digits = phonePart(s);
    const [byWords, labels, theirs] = await Promise.all([this.chatsByMessage({ text: s }), this.labels(), this.rio.contactsWith(s, digits)]);
    const matching = labels.filter((l) => l.toLowerCase().includes(s.toLowerCase()));
    return { OR: [
      { name: has }, { id: { in: byWords } }, ...(matching.length ? [{ labels: { hasSome: matching } }] : []),
      { customer: { is: { OR: [{ name: has }, { email: has }, { phone: { contains: s } }, { mobile: { contains: s } }, ...(digits ? [{ phone: { contains: digits } }, { mobile: { contains: digits } }] : [])] } } },
      ...(digits ? [{ channel: 'whatsapp', contactId: { contains: digits }, ...NOT_FROM_RESPONDIO }] : []),
      ...(theirs.length ? [{ ...FROM_RESPONDIO, contactId: { in: theirs } }] : []),
    ] };
  }

  async list(user: RequestUser, q: ListQuery) {
    const access = await this.spaces.access(user, spaceOf(q.space));
    const { me } = access;
    const now = new Date();
    await this.refresh(now);
    const channel = channelWhere(q.channel);
    const state = (STATES as readonly string[]).includes(q.state ?? '') ? (q.state as InboxState) : null;
    const followUp = (FOLLOW_UPS as readonly string[]).includes(q.followUp ?? '') ? (q.followUp as FollowUpFilter) : null;
    // the Agency Inbox's department buttons (owner, 2026-12-27: "the center of our customers service"): a
    // button is one place for its chats - every chat of it this person may see, in either inbox. The
    // Unified Inbox keeps its department filter to its own chats, as before.
    const buttons = access.scope.space === 'agency';
    const [lineAccounts, byAccount, everywhere] = await Promise.all([
      this.lineAccounts?.forInbox() ?? [], this.accountDepartments(), buttons ? this.spaces.everywhere(user, access) : access.where,
    ]);
    // a department is a part of the inbox, so its counts follow it as they follow a channel. Company
    // communication and All company groups are buttons too (inbox.rules.ts, inboxViewWhere).
    const asked = q.department || q.section;
    const department = asked ? inboxViewWhere(asked, lineAccounts, byAccount) : null;
    const inSpace = department ? everywhere : access.where;
    const inChannel: Where[] = [...(channel ? [channel] : []), ...(department ? [department] : [])];
    // every list and every count is of the chats of this space this person may see
    const VISIBLE: Where = { ...visible(), AND: [inSpace] };
    const BLOCKED: Where = { ...VISIBLE, blockedAt: { not: null } };

    const and: Where[] = [state === 'blocked' ? BLOCKED : VISIBLE, ...inChannel];
    if (state) and.push(stateWhere(state));
    if (followUp) and.push(followUpWhere(followUpRange(followUp, now)));
    if ((CONTACT_TYPES as readonly string[]).includes(q.contact ?? '')) and.push({ contactType: q.contact });
    const stage = q.stage ? lifecycleWhere(q.stage) : null;
    if (stage) and.push(stage);
    if (q.label) and.push({ labels: { has: q.label } });
    const assignee = q.assignee === 'me' ? me.employeeId ?? '__none__' : q.assignee;
    if (assignee) and.push(assignedWhere(assignee));
    const days = businessInstants(dayRangeFilter(q.from, q.to));
    if (days) and.push({ id: { in: await this.chatsByMessage(days) } });
    const search = (q.search ?? '').trim().slice(0, 100);
    if (search) and.push(await this.searchWhere(search));

    const where: Where = { AND: and };
    const page = Math.max(1, Math.min(1000, Math.floor(Number(q.page)) || 1));
    const count = (w: Where, base: Where = VISIBLE) => this.prisma.inboxConversation.count({ where: { AND: [base, ...inChannel, w] } });
    // the buttons' counts: what each would show, whichever is pressed
    const EVERYWHERE: Where = { ...visible(), AND: [everywhere] };
    const [rows, total, states, followUps, by, respondIo, byDepartment, staffGroups, all] = await Promise.all([
      this.prisma.inboxConversation.findMany({ where, include: { customer: CUSTOMER }, orderBy: [{ lastAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * PAGE, take: PAGE }),
      this.prisma.inboxConversation.count({ where }),
      Promise.all(STATES.map((s) => count(stateWhere(s), s === 'blocked' ? BLOCKED : VISIBLE))),
      Promise.all(FOLLOW_UPS.map((f) => count(followUpWhere(followUpRange(f, now))))),
      this.prisma.inboxConversation.groupBy({ by: ['channel', 'accountId'], where: VISIBLE, _count: { _all: true } }),
      this.rio.reading(),
      buttons ? this.prisma.inboxConversation.groupBy({ by: ['channel', 'accountId', 'department'], where: EVERYWHERE, _count: { _all: true } }) : [],
      buttons ? this.prisma.inboxConversation.count({ where: { AND: [EVERYWHERE, STAFF_GROUPS] } }) : 0,
      // All: this inbox's own chats, whichever button is pressed
      buttons ? this.prisma.inboxConversation.count({ where: { ...visible(), AND: [access.where] } }) : 0,
    ]);
    const channels: Record<string, number> = {};
    for (const b of by) {
      for (const key of ['all', b.channel, ...(b.channel === 'whatsapp' || b.channel === 'line' ? [`${b.channel}:${b.accountId}`] : [])]) channels[key] = (channels[key] ?? 0) + b._count._all;
    }
    return {
      page, pageSize: PAGE, total, respondIo,
      counts: {
        channels, states: Object.fromEntries(STATES.map((s, i) => [s, states[i]])), followUps: Object.fromEntries(FOLLOW_UPS.map((f, i) => [f, followUps[i]])),
        ...(buttons ? { departments: { all, ...viewCounts(byDepartment.map((b) => ({ channel: b.channel, accountId: b.accountId, department: b.department, n: b._count._all })), staffGroups, lineAccounts, byAccount) } } : {}),
      },
      items: await this.describe(user, rows),
    };
  }

  // ─── the departments of our accounts (owner, 2026-12-27: "By account, set once") ──────────────

  /** A handful of rows, read with every list. Before the table is made, no account has a department. */
  private async accountDepartments(): Promise<AccountDepartment[]> {
    return this.prisma.inboxAccountDepartment.findMany({ select: { channel: true, accountId: true, department: true } }).catch(() => []);
  }

  /**
   * Our own accounts and the department of each: every WhatsApp number, Facebook Page and Instagram account
   * switched on, and every account that has chats, but our own LINE accounts, whose section is set on
   * Settings, LINE accounts. Managers only, as putting a chat in a department is.
   */
  async accounts(user: RequestUser) {
    if (!setsDepartment(user)) throw new ForbiddenException('Only a manager can give an account a department');
    const [assets, used, rio, set] = await Promise.all([
      this.prisma.metaAsset.findMany({ where: { kind: { in: ['whatsapp_number', 'page', 'instagram'] }, enabled: true }, select: { kind: true, metaId: true, name: true, label: true } }),
      this.prisma.inboxConversation.groupBy({ by: ['channel', 'accountId'], where: visible(), _count: { _all: true } }),
      this.rio.accounts(),
      this.accountDepartments(),
    ]);
    const channelOf: Record<string, InboxChannel> = { whatsapp_number: 'whatsapp', page: 'facebook', instagram: 'instagram' };
    const rows = new Map<string, { channel: string; accountId: string; label: string; chats: number; department: string | null }>();
    const add = (channel: string, accountId: string, chats: number) => {
      if (!isInboxChannel(channel) || !takesAccountDepartment({ channel, accountId })) return;
      const key = `${channel}:${accountId}`;
      const had = rows.get(key);
      if (had) { had.chats += chats; return; }
      const asset = assets.find((a) => channelOf[a.kind] === channel && a.metaId === accountId);
      const label = isRespondIo({ accountId }) ? rio.get(respondIoChannelId(accountId))?.label ?? `${CHANNEL_LABEL[channel]} (respond.io)`
        : `${CHANNEL_LABEL[channel]} ${asset?.label || asset?.name || accountId}`;
      rows.set(key, { channel, accountId, label, chats, department: set.find((d) => d.channel === channel && d.accountId === accountId)?.department ?? null });
    };
    for (const a of assets) add(channelOf[a.kind], a.metaId, 0);
    for (const u of used) add(u.channel, u.accountId, u._count._all);
    return [...rows.values()].sort((a, b) => a.label.localeCompare(b.label));
  }

  /** Give one of our accounts a department, or take it away (null). Activity History says from what to what. */
  async setAccountDepartment(user: RequestUser, body: { channel?: unknown; accountId?: unknown; department?: unknown }) {
    if (!setsDepartment(user)) throw new ForbiddenException('Only a manager can give an account a department');
    const department = cleanDepartment(body?.department ?? null);
    if (department && typeof department === 'object') throw new BadRequestException(department.error);
    const list = await this.accounts(user);
    const account = list.find((a) => a.channel === body?.channel && a.accountId === body?.accountId);
    if (!account) throw new BadRequestException('Choose one of our accounts. A LINE account has its section on Settings, LINE accounts');
    if (account.department === department) return list;
    const { channel, accountId } = account;
    if (department) {
      await this.prisma.inboxAccountDepartment.upsert({
        where: { channel_accountId: { channel, accountId } },
        create: { channel, accountId, department, updatedById: user.id }, update: { department, updatedById: user.id },
      });
    } else await this.prisma.inboxAccountDepartment.deleteMany({ where: { channel, accountId } });
    const name = (d: string | null) => (d ? DEPARTMENT_LABEL[d as keyof typeof DEPARTMENT_LABEL] ?? d : null);
    this.log(user, 'update', 'inbox_account', `${channel}:${accountId}`, account.label, { department: [name(account.department), name(department)] });
    return list.map((a) => (a === account ? { ...a, department } : a));
  }

  /** Chats as the page shows them, with the names behind their ids and their tasks. */
  async describe(user: RequestUser, chats: Chat[]) {
    const ids = chats.map((c) => c.id);
    const staffIds = [...new Set(chats.flatMap((c) => [c.assigneeId, ...(c.customer?.ownerIds ?? [])]).filter((x): x is string => !!x))];
    const agencyIds = [...new Set(chats.map((c) => c.agencyId).filter((x): x is string => !!x))];
    const fromThere = chats.some(isRespondIo);
    const onLine = chats.some((c) => c.channel === 'line' && !isRespondIo(c));
    const [staff, agencies, links, accounts, contacts, lineAccounts, byAccount] = await Promise.all([
      staffIds.length ? this.prisma.employee.findMany({ where: { id: { in: staffIds } }, select: { id: true, name: true } }) : [],
      agencyIds.length ? this.prisma.agency.findMany({ where: { id: { in: agencyIds } }, select: { id: true, name: true } }) : [],
      ids.length ? this.prisma.inboxTaskLink.findMany({ where: { conversationId: { in: ids } }, select: { taskId: true, conversationId: true }, orderBy: { createdAt: 'desc' }, take: 1000 }) : [],
      fromThere ? this.rio.accounts() : null,
      this.rio.contacts(chats),
      onLine ? this.lineAccounts?.forInbox() ?? [] : [],
      this.accountDepartments(),
    ]);
    // which LINE account a chat came to, once there is more than one (2026-12-10)
    const lineAccount = (accountId: string) => (!lineAccounts.length ? null
      : isMainLine(accountId) ? this.lineAccounts?.mainName() ?? 'Main LINE account'
      : lineAccounts.find((a) => a.accountId === accountId)?.name ?? null);
    const tasks = new Map((await this.tasks.byIds(user, [...new Set(links.map((l) => l.taskId))])).map((t) => [t.id, t]));
    const staffName = new Map(staff.map((e) => [e.id, e.name]));
    const agencyName = new Map(agencies.map((a) => [a.id, a.name]));
    return chats.map((c) => {
      const holder = c.assigneeId ?? c.customer?.ownerIds.find((id) => staffName.has(id)) ?? null;
      const there = isRespondIo(c) ? contacts.get(c.contactId) : null;
      const made = [...new Set(links.filter((l) => l.conversationId === c.id).map((l) => l.taskId))].map((id) => tasks.get(id)).filter((t): t is NonNullable<typeof t> => !!t);
      return {
        id: c.id, channel: c.channel, accountId: c.accountId, name: nameOf(c),
        contact: isOwnWhatsApp(c) ? `+${c.contactId}` : c.customer?.phone || c.customer?.mobile || there?.phone || there?.email || null,
        // which of our Pages, numbers or accounts they wrote to
        account: isRespondIo(c) ? accounts?.get(respondIoChannelId(c.accountId))?.name ?? null : c.channel === 'line' ? lineAccount(c.accountId) : null,
        pictureUrl: c.pictureUrl, contactType: c.contactType,
        // LINE: the section of the account, and a group or chat room rather than one person
        section: c.channel === 'line' && !isRespondIo(c) ? sectionOf(c.accountId, lineAccounts) : null,
        // the department it is in (2026-12-15), and whether a manager chose it or it is its LINE account's section
        // ... or, since 2026-12-27, the department of the account it came to
        department: departmentOf(c, lineAccounts, byAccount), departmentChosen: !!c.department,
        group: (c.groupKind as 'group' | 'room' | null) ?? null, left: !!c.leftAt,
        customer: c.customer ? { id: c.customer.id, name: c.customer.name, stage: isWorked(c.customer) ? c.customer.primaryType : 'closed' } : null,
        agency: c.agencyId ? { id: c.agencyId, name: agencyName.get(c.agencyId) ?? null } : null,
        assignee: holder ? { id: holder, name: staffName.get(holder) ?? 'A former colleague', via: c.assigneeId ? 'chat' as const : 'customer' as const }
          : c.customer?.ownerName ? { id: null, name: c.customer.ownerName, via: 'customer' as const } : null,
        status: c.status, waiting: waitingOn(c), blocked: !!c.blockedAt, followUpOn: dayOf(followUpOf(c)), labels: c.labels,
        lastAt: c.lastAt, lastInAt: c.lastInAt, lastText: c.lastText, lastDirection: c.lastDirection,
        tasks: made.slice(0, 2).map((t) => ({ id: t.id, title: t.title, status: t.status, canOpen: t.canOpen })), taskCount: made.length,
      };
    });
  }

  /**
   * A chat somebody may open, asked in the chat's own space: every Online Sale person sees every chat
   * with a customer, as they see every online lead; an agency's seller the chats of their agencies.
   */
  async chat(user: RequestUser, id: string): Promise<Chat> {
    const chat = await this.prisma.inboxConversation.findUnique({ where: { id }, include: { customer: CUSTOMER } });
    if (!chat || chat.deletedAt || (isRespondIo(chat) && respondIoHidden())) throw new NotFoundException('This chat is not here any more');
    await this.spaces.assertChat(user, chat);
    return chat;
  }

  /**
   * The chat's newest messages and notes, oldest first. `ids` asks for some of them only. In a LINE
   * group each message says which member wrote it.
   */
  private async lines(chat: Pick<Chat, 'id' | 'channel' | 'accountId' | 'contactId'> & { groupKind?: string | null }, ids?: string[]): Promise<Line[]> {
    const pick = ids ? { id: { in: ids } } : {};
    const select = { id: true, direction: true, type: true, text: true, sentAt: true, status: true, sentById: true, raw: true } as const;
    const [own, wa, theirs] = await Promise.all([
      this.prisma.inboxMessage.findMany({ where: { conversationId: chat.id, ...pick }, orderBy: { sentAt: 'desc' }, take: THREAD + 1, select: { ...select, senderName: true } }),
      isOwnWhatsApp(chat) ? this.prisma.waMessage.findMany({ where: { phoneNumberId: chat.accountId, waId: chat.contactId, ...pick }, orderBy: { sentAt: 'desc' }, take: THREAD + 1, select }) : [],
      this.rio.lines(chat, THREAD + 1, ids),
    ]);
    const mine: Line[] = own.map(({ senderName, ...m }) => ({ ...m, by: senderName ?? (chat.groupKind && m.direction === 'in' ? 'Name not recorded' : null) }));
    return ([...mine, ...wa, ...theirs] as Line[]).sort((a, b) => a.sentAt.getTime() - b.sentAt.getTime() || (a.id < b.id ? -1 : 1));
  }

  async open(user: RequestUser, id: string) {
    const chat = await this.chat(user, id);
    const [all, links, [item], channels] = await Promise.all([
      this.lines(chat),
      this.prisma.inboxTaskLink.findMany({ where: { conversationId: id }, select: { taskId: true, messageId: true }, orderBy: { createdAt: 'asc' } }),
      this.describe(user, [chat]),
      this.channels(),
    ]);
    const lines = all.slice(-THREAD);
    const userIds = [...new Set(lines.map((l) => l.sentById).filter((x): x is string => !!x))];
    const waIds = isOwnWhatsApp(chat) ? lines.filter((l) => l.direction !== 'note').map((l) => l.id) : [];
    const withFiles = lines.filter((l) => l.type !== 'text').map((l) => l.id);
    const [users, stored, tasks, waTasks] = await Promise.all([
      userIds.length ? this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true, employee: { select: { name: true } } } }) : [],
      withFiles.length ? this.prisma.inboxFile.findMany({ where: { messageId: { in: withFiles } }, select: { messageId: true, mime: true, name: true } }) : [],
      this.tasks.byIds(user, [...new Set(links.map((l) => l.taskId))]),
      // a task made from the same message on the customer's page or in the WhatsApp Inbox
      this.tasks.tasksOfMessages(user, WA_MESSAGE_SOURCE, waIds),
    ]);
    const by = new Map(users.map((u) => [u.id, u.employee?.name ?? u.name]));
    const fileOf = new Map(stored.map((f) => [f.messageId, f]));
    const taskOf = new Map(tasks.map((t) => [t.id, t]));
    // a number or a LINE account with its own tab, else the channel's one tab
    const channel = channels.find((c) => c.key === `${chat.channel}:${chat.accountId}`) ?? channels.find((c) => c.key === chat.channel) ?? { connected: false, repliesOn: false, label: chat.channel };
    const accountLabel = isRespondIo(chat) ? (await this.rio.accounts()).get(respondIoChannelId(chat.accountId))?.label ?? 'respond.io' : channel.label;
    return {
      chat: {
        ...item, accountLabel, phone: chat.customer?.phone ?? chat.customer?.mobile ?? null, email: chat.customer?.email ?? null, interest: interestOf(chat),
      },
      reply: {
        ...replyState(chat, channel, new Date()),
        files: isOwnWhatsApp(chat), templates: isOwnWhatsApp(chat) && channel.connected && channel.repliesOn && !chat.blockedAt,
        max: chat.channel === 'whatsapp' ? 4096 : chat.channel === 'line' ? 5000 : 1000,
      },
      more: all.length > THREAD,
      messages: lines.map(({ raw, sentById, by: named, ...l }) => {
        const f = fileOf.get(l.id);
        const made = links.filter((k) => k.messageId === l.id).map((k) => taskOf.get(k.taskId)).find((t) => !!t);
        return {
          ...l, by: sentById ? by.get(sentById) ?? null : named ?? null,
          file: f || (l.direction !== 'note' && lineHasFile(chat, { type: l.type, raw })) ? { kind: fileKind(l.type, f?.mime), name: f?.name ?? fileNameOf(l.type, raw, f?.mime, l.sentAt) } : null,
          task: made ? { id: made.id, status: made.status, canOpen: made.canOpen } : waTasks.get(l.id) ?? null,
        };
      }),
      // shown in the chat where they were made; only we see them
      tasks: tasks.map((t) => ({ ...t, messages: links.filter((l) => l.taskId === t.id && l.messageId).length })),
    };
  }

  // ─── changing a chat ───────────────────────────────────────────────────────────────────────

  /** One line of Activity History: the record by name, and each field with its old and new value. */
  log(user: RequestUser, action: 'create' | 'update' | 'delete', entity: string, id: string, name: string, change: Record<string, [unknown, unknown]> = {}) {
    const changes = Object.keys(change);
    void this.audit.log(user.id, action, entity, id, {
      name, changes,
      ...(action === 'update' ? { before: Object.fromEntries(changes.map((k) => [k, change[k][0]])) } : {}),
      after: Object.fromEntries(changes.map((k) => [k, change[k][1]])),
    });
  }

  async change(user: RequestUser, id: string, body: { assigneeId?: unknown; status?: unknown; followUpOn?: unknown; labels?: unknown; blocked?: unknown; department?: unknown }) {
    const chat = await this.chat(user, id);
    const now = new Date();
    const b = body ?? {};
    const data: Prisma.InboxConversationUncheckedUpdateInput = {};
    const diff: Record<string, [unknown, unknown]> = {};

    // everything is checked before anything is written
    const labels = b.labels === undefined ? undefined : cleanLabels(b.labels);
    if (labels && 'error' in labels) throw new BadRequestException(labels.error);
    if (b.status !== undefined && b.status !== 'open' && b.status !== 'resolved') throw new BadRequestException('A chat is open or resolved');
    if (b.blocked !== undefined && typeof b.blocked !== 'boolean') throw new BadRequestException('Blocked is yes or no');
    if (b.assigneeId !== undefined && b.assigneeId !== null && typeof b.assigneeId !== 'string') throw new BadRequestException('Choose a person');
    const followUp = b.followUpOn === undefined ? undefined : this.followUpDate(b.followUpOn, now);
    // a manager sorts the chats into departments (owner, 2026-12-15)
    const department = b.department === undefined ? undefined : cleanDepartment(b.department);
    if (department && typeof department === 'object') throw new BadRequestException(department.error);
    if (department !== undefined && department !== (chat.department ?? null) && !setsDepartment(user)) throw new ForbiddenException('Only a manager can put a chat in a department');

    if (labels && labels.join('\n') !== chat.labels.join('\n')) { data.labels = labels; diff.labels = [chat.labels, labels]; }
    if (b.status && b.status !== chat.status) {
      Object.assign(data, b.status === 'resolved' ? { status: 'resolved', resolvedAt: now, resolvedById: user.id } : { status: 'open', resolvedAt: null, resolvedById: null, reopenedAt: now });
      diff.status = b.status === 'resolved' ? ['Open', 'Resolved'] : ['Resolved', 'Open'];
    }
    if (department !== undefined && department !== (chat.department ?? null)) {
      data.department = department;
      diff.department = [chat.department ? DEPARTMENT_LABEL[chat.department as keyof typeof DEPARTMENT_LABEL] ?? chat.department : null, department ? DEPARTMENT_LABEL[department] : null];
    }
    if (b.blocked !== undefined && b.blocked !== !!chat.blockedAt) {
      data.blockedAt = b.blocked ? now : null;
      diff.blocked = b.blocked ? ['No', 'Yes'] : ['Yes', 'No'];
    }
    if (b.assigneeId !== undefined) {
      const given = await this.give(user, chat, (b.assigneeId as string) || null);
      if (given) { data.assigneeId = given.assigneeId; diff['assigned to'] = given.change; }
    }
    if (followUp !== undefined) {
      const was = await this.setFollowUp(user, chat, followUp);
      if (was !== false) diff['follow up on'] = [was, dayOf(followUp)];
    }
    if (Object.keys(data).length) await this.prisma.inboxConversation.update({ where: { id }, data });
    if (Object.keys(diff).length) {
      this.log(user, 'update', 'inbox_conversation', id, nameOf(chat), diff);
      this.intake.changed(id);
    }
    return this.open(user, id);
  }

  followUpDate(ymd: unknown, now: Date): Date | null {
    if (ymd === null || ymd === '') return null;
    const at = followUpInstant(ymd, now);
    if ('error' in at) throw new BadRequestException(at.error);
    return at;
  }

  /** The customer's own date while they are being worked, otherwise the chat's. False = no change; else the old day. */
  async setFollowUp(
    user: RequestUser, who: { id?: string; followUpAt?: Date | null; customer: { id: string; status: string; nextFollowUpAt: Date | null } | null }, at: Date | null,
  ): Promise<string | null | false> {
    const worked = who.customer && isWorked(who.customer) ? who.customer : null;
    const was = worked ? worked.nextFollowUpAt : who.followUpAt ?? null;
    if (dayOf(was) === dayOf(at)) return false;
    if (worked) await this.customers.update(worked.id, { nextFollowUpAt: at }, user as never);
    else if (who.id) await this.prisma.inboxConversation.update({ where: { id: who.id }, data: { followUpAt: at } });
    else throw new BadRequestException('This customer is closed. Reopen the customer to follow them up');
    return dayOf(was);
  }

  /**
   * Give a chat to somebody. A customer nobody looks after gets this person as their seller, so the
   * Online Leads queue agrees; otherwise the chat alone changes hands. A field seller cannot open this
   * page: they work from the customer's page, so they can only be given their own customers or new ones.
   */
  private async give(user: RequestUser, chat: Chat, employeeId: string | null): Promise<{ assigneeId: string | null; change: [string | null, string | null] } | null> {
    const people = await this.people(chatSpace(chat));
    const named = async (id: string | null | undefined) =>
      (id ? people.find((p) => p.id === id)?.name ?? (await this.prisma.employee.findUnique({ where: { id }, select: { name: true } }))?.name ?? null : null);
    const owners = chat.customer?.ownerIds ?? [];
    const before = chat.assigneeId ?? owners[0] ?? null;
    const beforeName = (await named(before)) ?? chat.customer?.ownerName ?? null;
    if (!employeeId) {
      return chat.assigneeId ? { assigneeId: null, change: [beforeName, (await named(owners[0])) ?? chat.customer?.ownerName ?? null] } : null;
    }
    if (employeeId === before) return null;
    const person = people.find((p) => p.id === employeeId);
    if (!person) throw new BadRequestException('Choose an active seller or manager');
    const change: [string | null, string | null] = [beforeName, person.name];
    if (owners.includes(person.id)) {
      // the customer's first seller has the chat without being given it; a second one has to be named on it
      await this.tell(user, person, chat);
      return { assigneeId: person.id === owners[0] ? null : person.id, change };
    }

    const customer = chat.customer;
    if (customer && !owners.length && !customer.ownerName && person.sells) {
      if (customer.leadType === 'online' && customer.dataScope !== 'legacy') {
        await this.online.assign(user, { leadIds: [customer.id], employeeId: person.id }); // tells them too
      } else {
        await this.customers.update(customer.id, { ownerIds: [person.id] }, user as never);
        await this.tell(user, person, chat);
      }
      return { assigneeId: null, change };
    }
    if (!person.opensInbox) {
      throw new BadRequestException(customer
        ? `${person.name} does not use the Inbox. To give them this customer, change the seller on the customer's page`
        : `${person.name} does not use the Inbox, and this chat has no customer. Choose an Online Sale person or a manager`);
    }
    await this.tell(user, person, chat);
    return { assigneeId: person.id, change };
  }

  private async tell(user: RequestUser, person: { id: string; userId: string | null; opensInbox: boolean }, chat: Chat) {
    if (!person.userId || person.userId === user.id) return;
    await this.outbox.emit('lead_assigned', [person.userId], {
      refId: `inbox-assign:${chat.id}:${person.id}:${Date.now()}`,
      title: 'A chat was assigned to you',
      body: `${nameOf(chat)} on ${CHANNEL_LABEL[chat.channel as InboxChannel] ?? chat.channel}. Assigned by ${user.name}.`,
      link: person.opensInbox ? `${chatSpace(chat) === 'agency' ? '/agency-inbox' : '/online-sale/inbox'}?chat=${chat.id}` : `/customers/${chat.customerLeadId}`,
    });
  }

  /** Taken off the list, not out of the database. It comes back if the person writes again. */
  async remove(user: RequestUser, id: string) {
    const chat = await this.chat(user, id);
    await this.prisma.inboxConversation.update({ where: { id }, data: { deletedAt: new Date() } });
    this.log(user, 'delete', 'inbox_conversation', id, nameOf(chat));
    this.intake.changed(id);
    return { ok: true };
  }

  // ─── writing ───────────────────────────────────────────────────────────────────────────────

  private text(v: unknown, what: string, max: number): string {
    const t = typeof v === 'string' ? v.trim() : '';
    if (!t) throw new BadRequestException(`${what} is empty`);
    if (t.length > max) throw new BadRequestException(`${what} holds at most ${max.toLocaleString('en-US')} characters`);
    return t;
  }

  /** For the team only. It is never sent, and does not count as an answer. */
  async note(user: RequestUser, id: string, text: unknown) {
    const chat = await this.chat(user, id);
    const body = this.text(text, 'The note', 4000);
    const row = await this.prisma.inboxMessage.create({ data: { conversationId: id, direction: 'note', type: 'text', text: body, sentAt: new Date(), sentById: user.id }, select: { id: true } });
    this.log(user, 'create', 'inbox_message', row.id, nameOf(chat), { note: [null, clip(body, 100)] });
    this.intake.changed(id);
    return { ok: true, id: row.id };
  }

  /** Nothing is sent to a blocked contact, nothing to respond.io, and nothing to a LINE group we are no longer in. */
  private assertCanWrite(chat: Chat) {
    if (isRespondIo(chat)) throw new BadRequestException('This chat is in respond.io. Answer it there');
    if (chat.blockedAt) throw new BadRequestException('This contact is blocked. Unblock them to write to them');
    if (chat.leftAt) throw new BadRequestException('Our LINE account is no longer in this group, so nothing can be sent there');
  }

  async send(user: RequestUser, id: string, text: unknown) {
    const chat = await this.chat(user, id);
    this.assertCanWrite(chat);
    if (chat.channel === 'whatsapp') {
      await this.wa.reply(user.id, chat.contactId, text, chat.accountId); // keeps it, and brings the chat up to date
      return { ok: true };
    }
    if (chat.channel === 'line') {
      const body = this.text(text, 'The reply', 5000);
      // from the account the chat is on (2026-12-10); to a group it goes to the whole group
      if (isMainLine(chat.accountId)) {
        if (!(await this.line.pushText(chat.contactId, body))) throw new BadRequestException(`LINE did not send it: ${this.line.takeLastError(chat.contactId) ?? 'no reason given'}`);
      } else {
        const why = this.lineAccounts ? await this.lineAccounts.pushText(chat.accountId, chat.contactId, body) : 'this LINE account is not connected on the server';
        if (why) throw new BadRequestException(`LINE did not send it: ${why}`);
      }
      await this.keepSent(user, chat, `line:out:${randomUUID()}`, body);
      return { ok: true };
    }
    if (chat.channel !== 'facebook' && chat.channel !== 'instagram') throw new BadRequestException('This channel cannot be answered here');
    const body = this.text(text, 'The reply', 1000);
    const { externalId } = await this.dm.reply({ channel: chat.channel, accountId: chat.accountId, contactId: chat.contactId, lastInAt: chat.lastInAt }, body);
    await this.keepSent(user, chat, externalId, body);
    return { ok: true };
  }

  /** It has gone out, so nothing here may say it has not: a problem keeping it is logged. */
  private async keepSent(user: RequestUser, chat: Chat, externalId: string, text: string) {
    const sentAt = new Date();
    try {
      const saved = await this.intake.record({
        channel: chat.channel as InboxChannel, accountId: chat.accountId, contactId: chat.contactId, externalId, direction: 'out', type: 'text', text, sentAt, status: 'sent', sentById: user.id,
      });
      // Meta's own copy of what we sent can arrive first, without who wrote it
      if (!saved) await this.prisma.inboxMessage.update({ where: { externalId }, data: { sentById: user.id, status: 'sent' } });
      await markFirstContact(this.prisma, chat.customerLeadId, sentAt);
      this.log(user, 'create', 'inbox_message', chat.id, nameOf(chat), { reply: [null, `${text.length} characters`] });
    } catch (e) {
      this.logger.error(`Sent on ${chat.channel} but not kept in the chat: ${(e as Error).message}`);
    }
  }

  async sendFile(user: RequestUser, id: string, file: { buffer: Buffer; originalname: string; mimetype: string } | undefined, caption: unknown) {
    const chat = await this.chat(user, id);
    this.assertCanWrite(chat);
    if (chat.channel !== 'whatsapp') throw new BadRequestException('Files can be sent on WhatsApp only');
    if (!file?.buffer?.length) throw new BadRequestException('Choose a file');
    const kind = waFileKind(file.mimetype);
    if (!kind) throw new BadRequestException('WhatsApp takes JPG and PNG photos, PDF, Word, Excel, PowerPoint and text files, and voice notes');
    if (file.buffer.length > FILE_LIMIT[kind]) throw new BadRequestException(`${kind === 'image' ? 'A photo' : 'A file'} can be at most ${FILE_LIMIT[kind] / 1024 / 1024} MB`);
    // multer reads the name as latin1; a Thai file name is UTF-8
    const utf8 = Buffer.from(file.originalname, 'latin1').toString('utf8');
    const name = fileNameOf(kind, { fileName: utf8.includes('�') ? file.originalname : utf8 }, file.mimetype, new Date());
    const words = typeof caption === 'string' ? cutText(caption.trim(), 1024) : '';
    const mime = file.mimetype.split(';')[0].trim();
    const row = await this.wa.sendFile(user.id, chat.contactId, chat.accountId, { kind, buffer: file.buffer, mime, name }, words);
    if (row) await this.files.save(row.id, { buffer: file.buffer, mime, name }).catch((e) => this.logger.warn(`Sent file not kept: ${(e as Error).message}`));
    this.intake.changed(id);
    return { ok: true };
  }

  async templates(user: RequestUser, id: string) {
    const chat = await this.chat(user, id);
    if (!isOwnWhatsApp(chat)) throw new BadRequestException('Templates are for WhatsApp only');
    return this.wa.templates(chat.accountId);
  }

  async sendTemplate(user: RequestUser, id: string, body: { name?: unknown; language?: unknown; values?: unknown }) {
    const chat = await this.chat(user, id);
    this.assertCanWrite(chat);
    if (chat.channel !== 'whatsapp') throw new BadRequestException('Templates are for WhatsApp only');
    await this.wa.sendTemplate(user.id, chat.contactId, chat.accountId, body ?? {});
    return { ok: true };
  }

  /** A message's file, for the people who may open its chat. */
  async file(user: RequestUser, id: string, messageId: string) {
    const chat = await this.chat(user, id);
    const [line] = await this.lines(chat, [messageId]);
    const stored = line && line.direction !== 'note'
      ? await this.files.of({ ...line, channel: chat.channel, accountId: chat.accountId }).catch((e) => { this.logger.warn(`Inbox file: ${(e as Error).message}`); return null; })
      : null;
    if (!stored) throw new NotFoundException('This file is no longer available');
    return this.files.read(stored);
  }

  private get aiOn() { return !!this.config.get('GEMINI_API_KEY') || !!this.config.get('GEMINI_RELAY_URL'); }

  /** A suggested answer. It goes into the box for the person to change; nothing is sent from here. */
  async draft(user: RequestUser, id: string) {
    const chat = await this.chat(user, id);
    if (!this.aiOn) throw new ServiceUnavailableException('AI is not set up on the server');
    const messages = await this.lines(chat);
    if (!messages.some((m) => m.direction === 'in' && m.text?.trim())) throw new BadRequestException('There is no message from them to answer');
    const text = await generate({
      relayUrl: this.config.get<string>('GEMINI_RELAY_URL'), apiKey: this.config.get<string>('GEMINI_API_KEY'), model: geminiModel(this.config),
      system: DRAFT_RULES, prompt: draftPrompt({ name: nameOf(chat), seller: user.name, interest: interestOf(chat), messages }),
    }).catch((e) => { this.logger.warn(`Inbox draft: ${(e as Error).message}`); return ''; });
    if (!text) throw new ServiceUnavailableException('The AI could not write a draft just now. Try again');
    return { text };
  }

  // ─── tasks ─────────────────────────────────────────────────────────────────────────────────

  /** A task from one message, several, or the whole chat. Their files go with it. */
  async makeTask(user: RequestUser, id: string, dto: InboxTaskDto) {
    const chat = await this.chat(user, id);
    const { messageIds, ...task } = dto;
    const ids = [...new Set(messageIds ?? [])];
    const picked = ids.length ? await this.lines(chat, ids) : [];
    if (picked.length !== ids.length) throw new NotFoundException('One of these messages is not in this chat');
    const one = picked.length === 1 ? picked[0] : null;
    const sourceType = !one ? INBOX_CHAT_SOURCE : isOwnWhatsApp(chat) && one.direction !== 'note' ? WA_MESSAGE_SOURCE : INBOX_MESSAGE_SOURCE;
    const made = await this.tasks.createFromMessage(
      user, { ...task, agencyId: task.agencyId ?? chat.agencyId ?? undefined },
      { sourceType, sourceId: one?.id ?? `${chat.id}:${randomUUID()}`, customerLeadId: chat.customerLeadId },
    ) as { id: string };
    await this.link(chat, made.id, ids);
    return { id: made.id, filesMissing: await this.attach(user, chat, made.id, picked) };
  }

  private async link(chat: Chat, taskId: string, messageIds: string[]) {
    await this.prisma.inboxTaskLink.createMany({ data: (messageIds.length ? messageIds : [null]).map((messageId) => ({ taskId, conversationId: chat.id, messageId })) });
    this.intake.changed(chat.id);
  }

  /** The same stored file, named on the task: removing it from the task does not remove it from the chat. */
  private async attach(user: RequestUser, chat: Chat, taskId: string, lines: Line[]): Promise<number> {
    let missing = 0;
    for (const l of lines.filter((x) => x.direction !== 'note' && x.type !== 'sticker' && lineHasFile(chat, x)).slice(0, 10)) {
      const f = await this.files.of({ ...l, channel: chat.channel, accountId: chat.accountId }).catch(() => null);
      if (!f) { missing += 1; continue; }
      await this.prisma.attachment.create({ data: { entity: 'task', entityId: taskId, path: f.path, name: f.name ?? 'file', contentType: attachedMime(f.mime), size: f.size ?? 0, uploadedById: user.id } });
    }
    return missing;
  }

  /** "Remind me": a task for yourself at that time. It rings then, and is on your calendar. */
  async remind(user: RequestUser, id: string, body: { messageId?: unknown; date?: unknown; time?: unknown }) {
    const chat = await this.chat(user, id);
    const { messageId, date, time } = body ?? {};
    if (typeof date !== 'string' || !parseDayUTC(date)) throw new BadRequestException('Choose the day');
    if (typeof time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new BadRequestException('Choose the time');
    if (!ringsAt(time)) throw new BadRequestException(`Reminders ring between ${RINGS.from} and ${RINGS.to}. Choose a time in those hours`);
    if (new Date(`${date}T${time}:00+07:00`).getTime() <= Date.now()) throw new BadRequestException('That time has already passed');
    const [line] = typeof messageId === 'string' ? await this.lines(chat, [messageId]) : [];
    if (messageId && !line) throw new NotFoundException('This message is not in this chat');
    const about = clip(line?.text, 80);
    const made = await this.tasks.createFromMessage(user, {
      title: `Reminder: ${nameOf(chat)}${about ? `, "${about}"` : ''}`,
      description: line?.text ? `Message in the Unified Inbox:\n${cutText(line.text, 3000)}` : 'Reminder from the Unified Inbox', dueDate: date, dueTime: time,
    } as InboxTaskDto, { sourceType: INBOX_REMINDER_SOURCE, sourceId: `${chat.id}:${randomUUID()}`, customerLeadId: chat.customerLeadId }) as { id: string };
    await this.link(chat, made.id, line ? [line.id] : []);
    return { id: made.id };
  }

  // ─── the calendar ──────────────────────────────────────────────────────────────────────────

  /** Chats by the day they are to be followed up, for the weeks a month's page shows. */
  async calendar(user: RequestUser, month: unknown, space: InboxSpace = 'online') {
    const { where: inSpace } = await this.spaces.access(user, space);
    const m = typeof month === 'string' ? monthRangeUTC(month) : undefined;
    if (!m) throw new BadRequestException('Choose a month');
    const week = 7 * 86_400_000;
    const range = businessInstants({ gte: new Date(m.start.getTime() - week), lt: new Date(m.endExclusive.getTime() + week) })!;
    const rows = await this.prisma.inboxConversation.findMany({ where: { AND: [visible(), inSpace, followUpWhere(range)] }, include: { customer: CUSTOMER }, orderBy: { lastAt: 'desc' }, take: 2000 });
    const today = bangkokToday();
    return (await this.describe(user, rows)).map((c) => ({
      id: c.id, name: c.name, channel: c.channel, on: c.followUpOn!, overdue: c.followUpOn! < today, assignee: c.assignee?.name ?? null, lastText: c.lastText, status: c.status,
    }));
  }
}

const interestOf = (chat: Chat): string | null =>
  (chat.customer ? [...new Set([chat.customer.interestedIn, ...chat.customer.interestedProjects].filter(Boolean))].join(', ') || null : null);
