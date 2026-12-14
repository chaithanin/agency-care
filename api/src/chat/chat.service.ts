import {
  BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleInit, Optional,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { buildOrgChart } from './org-chart.rules';
import { NotificationService } from '../notification/notification.service';
import {
  CHAT_MESSAGE_NOTIFICATION, EXTERNAL_ROLES, MAX_ATTACHMENT_BYTES, TYPING_TTL_MS,
  isInternal, messageBody, notificationBody, orderContacts, planGroupMembers, planMemberRemoval,
  planMute, searchTerm, shouldNotify, unreadByConversation, unreadTotal, unreadWindows,
  withinDeleteWindow, withinEditWindow,
} from './chat.rules';

import type { RequestUser } from '../common/current-user.decorator';
import type { CreateTaskDto } from '../task/dto/task.dto';
import { TaskService } from '../task/task.service';
import { CHAT_MESSAGE_SOURCE, chatSourceId } from '../task-link/task-link.rules';

const userSummary = { id: true, name: true, email: true, photoUrl: true } as const;

@Injectable()
export class ChatService implements OnModuleInit {
  private readonly logger = new Logger(ChatService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly realtime: RealtimeGateway,
    private readonly notifications: NotificationService,
    // last and optional: older tests build this service without it
    @Optional() private readonly tasks?: TaskService,
  ) {}

  // This repository uses idempotent inline SQL migrations at startup instead of relying on
  // prisma migrate deploy. These additive tables are deliberately isolated from CRM tables.
  async onModuleInit() {
    const statements = [
      `CREATE TABLE IF NOT EXISTS "chat_conversations" (
        "id" TEXT PRIMARY KEY, "type" TEXT NOT NULL, "title" TEXT,
        "created_by_id" TEXT NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "last_message_at" TIMESTAMP(3), "archived_at" TIMESTAMP(3))`,
      `CREATE TABLE IF NOT EXISTS "chat_members" (
        "id" TEXT PRIMARY KEY, "conversation_id" TEXT NOT NULL REFERENCES "chat_conversations"("id") ON DELETE CASCADE,
        "user_id" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
        "role" TEXT NOT NULL DEFAULT 'MEMBER', "joined_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "left_at" TIMESTAMP(3), "last_read_message_id" TEXT, "last_read_at" TIMESTAMP(3),
        "muted_until" TIMESTAMP(3), "notification_enabled" BOOLEAN NOT NULL DEFAULT true,
        CONSTRAINT "chat_members_conversation_user_key" UNIQUE ("conversation_id","user_id"))`,
      `CREATE TABLE IF NOT EXISTS "chat_messages" (
        "id" TEXT PRIMARY KEY, "conversation_id" TEXT NOT NULL REFERENCES "chat_conversations"("id") ON DELETE CASCADE,
        "sender_id" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
        "body" TEXT, "type" TEXT NOT NULL DEFAULT 'TEXT', "reply_to_message_id" TEXT,
        "client_request_id" TEXT, "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "deleted_at" TIMESTAMP(3),
        CONSTRAINT "chat_messages_sender_request_key" UNIQUE ("sender_id","client_request_id"))`,
      `CREATE TABLE IF NOT EXISTS "chat_attachments" (
        "id" TEXT PRIMARY KEY, "message_id" TEXT NOT NULL REFERENCES "chat_messages"("id") ON DELETE CASCADE,
        "uploaded_by_id" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
        "original_name" TEXT NOT NULL, "storage_key" TEXT NOT NULL, "mime_type" TEXT NOT NULL,
        "size_bytes" INTEGER NOT NULL, "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP)`,
      `CREATE INDEX IF NOT EXISTS "chat_conversations_last_message_idx" ON "chat_conversations"("last_message_at")`,
      `CREATE INDEX IF NOT EXISTS "chat_members_user_left_idx" ON "chat_members"("user_id","left_at","conversation_id")`,
      `CREATE INDEX IF NOT EXISTS "chat_messages_conversation_created_idx" ON "chat_messages"("conversation_id","created_at","id")`,
      `CREATE INDEX IF NOT EXISTS "chat_messages_sender_created_idx" ON "chat_messages"("sender_id","created_at")`,
      `CREATE INDEX IF NOT EXISTS "chat_attachments_message_idx" ON "chat_attachments"("message_id")`,
    ];
    for (const sql of statements) {
      try { await this.prisma.$executeRawUnsafe(sql); }
      catch (error) {
        this.logger.error(`Chat schema initialization failed: ${(error as Error).message}`);
        throw error;
      }
    }
    // Every startup migration in this service says so in the same words, and the canary check after
    // a deploy counts those lines. A step that finishes silently is a step nobody can confirm ran.
    this.logger.log('Internal employee chat tables ready');
  }

  private async requireActiveUser(userId: string) {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, isActive: true }, select: { ...userSummary, role: true },
    });
    if (!user) throw new ForbiddenException('An active Agency Care account is required');
    // An agency's own account is outside the company; this chat is between employees.
    if (!isInternal(user.role)) throw new ForbiddenException('Employee chat is for Agency Care staff');
    return user;
  }

  /** The people an employee may chat with: active staff, never an agency's own account. */
  private readonly internalStaff = { isActive: true, role: { notIn: EXTERNAL_ROLES as never } };

  /**
   * Everybody you can write to, with who is connected right now — the contact list the chat opens
   * on. The directory is the company's own staff list, so finding a colleague is reading, not
   * searching: nobody has to know how a name is spelled before they can start.
   */
  async contacts(userId: string) {
    await this.requireActiveUser(userId);
    const people = await this.prisma.user.findMany({
      where: { ...this.internalStaff, id: { not: userId } },
      select: { ...userSummary, role: true },
      orderBy: { name: 'asc' },
    });
    // the job title people know each other by, where there is an employee record for it
    const employees = await this.prisma.employee.findMany({
      where: { userId: { in: people.map((p) => p.id) } },
      select: { userId: true, position: true, nickname: true },
    });
    const byUser = new Map(employees.filter((e) => e.userId).map((e) => [e.userId as string, e]));
    const rows = people.map((p) => ({
      ...p,
      position: byUser.get(p.id)?.position ?? null,
      nickname: byUser.get(p.id)?.nickname ?? null,
    }));
    const online = new Set(this.realtime.onlineAmong(rows.map((r) => r.id)));
    return orderContacts(rows, online);
  }

  /**
   * The organisation chart, by department (owner, 2026-12-13): the same people as the contact list,
   * you included, drawn by department and reporting line, each with who is connected right now.
   * Read from People → Master; nothing is stored. The rules are in org-chart.rules.ts.
   */
  async orgChart(userId: string) {
    await this.requireActiveUser(userId);
    const users = await this.prisma.user.findMany({
      where: this.internalStaff, select: { id: true, name: true, role: true, photoUrl: true }, orderBy: { name: 'asc' },
    });
    const [employees, departments] = await Promise.all([
      this.prisma.employee.findMany({
        where: { userId: { in: users.map((u) => u.id) } },
        select: {
          id: true, userId: true, nickname: true, photoUrl: true, departmentId: true, reportsToId: true, position: true,
          jobPosition: { select: { name: true, departmentId: true } },
        },
      }),
      this.prisma.department.findMany({
        where: { isActive: true }, select: { id: true, name: true, managerId: true, sortOrder: true },
      }),
    ]);
    const byUser = new Map(employees.filter((e) => e.userId).map((e) => [e.userId as string, e]));
    const people = users.map((u) => {
      const e = byUser.get(u.id);
      return {
        userId: u.id, name: u.name, role: String(u.role), photoUrl: u.photoUrl,
        employee: e ? {
          id: e.id, nickname: e.nickname, photoUrl: e.photoUrl, departmentId: e.departmentId,
          positionDepartmentId: e.jobPosition?.departmentId ?? null, jobPosition: e.jobPosition?.name ?? null,
          legacyPosition: e.position ? String(e.position) : null, reportsToId: e.reportsToId,
        } : null,
      };
    });
    const online = new Set(this.realtime.onlineAmong(users.map((u) => u.id)));
    return { me: userId, groups: buildOrgChart({ departments, people, online, me: userId }) };
  }

  private async requireMember(userId: string, conversationId: string) {
    const member = await this.prisma.chatMember.findFirst({
      where: { userId, conversationId, leftAt: null, conversation: { archivedAt: null } },
    });
    if (!member) throw new ForbiddenException('You are not a member of this conversation');
    return member;
  }

  async searchUsers(userId: string, search: string) {
    await this.requireActiveUser(userId);
    const q = search.trim().slice(0, 80);
    if (q.length < 2) return [];
    return this.prisma.user.findMany({
      where: { ...this.internalStaff, id: { not: userId }, OR: [
        { name: { contains: q, mode: 'insensitive' } },
        { email: { contains: q, mode: 'insensitive' } },
      ] },
      select: userSummary, orderBy: { name: 'asc' }, take: 20,
    });
  }

  async listConversations(userId: string) {
    await this.requireActiveUser(userId);
    const rows = await this.prisma.chatMember.findMany({
      where: { userId, leftAt: null, conversation: { archivedAt: null } },
      include: {
        conversation: {
          include: {
            members: { where: { leftAt: null }, include: { user: { select: userSummary } } },
            messages: { where: { deletedAt: null }, orderBy: { createdAt: 'desc' }, take: 1,
              include: { sender: { select: userSummary }, attachments: true } },
          },
        },
      },
      orderBy: { conversation: { lastMessageAt: 'desc' } }, take: 100,
    });

    /**
     * The unread count, which is the number this whole feature exists to show. It was declared and
     * never computed, so every conversation reported `undefined`.
     *
     * Each member has their own cutoff, so one query carries one clause per conversation rather
     * than one query per conversation: at a hundred conversations that is the difference between
     * one round trip and a hundred.
     */
    const windows = unreadWindows(rows.map((m) => ({ conversationId: m.conversationId, lastReadAt: m.lastReadAt })));
    const counts = windows.length
      ? await this.prisma.chatMessage.groupBy({
        by: ['conversationId'],
        where: {
          deletedAt: null,
          senderId: { not: userId }, // your own message is not news to you
          OR: windows.map((w) => ({ conversationId: w.conversationId, createdAt: { gt: w.after } })),
        },
        _count: { _all: true },
      })
      : [];
    const unread = unreadByConversation(counts);

    return rows.map((m) => ({
      id: m.conversation.id, type: m.conversation.type, title: m.conversation.title,
      // who is in it AND what they are in it: a screen cannot show who runs a group, or decide
      // which controls to offer, from a list of names with the roles dropped on the way out
      members: m.conversation.members.map((x) => ({ ...x.user, role: x.role })),
      myRole: m.role,
      unreadCount: unread.get(m.conversationId) ?? 0,
      lastMessage: m.conversation.messages[0] ?? null,
      lastMessageAt: m.conversation.lastMessageAt,
      mutedUntil: m.mutedUntil, notificationEnabled: m.notificationEnabled,
    }));
  }

  async createDirect(userId: string, targetUserId: string) {
    if (userId === targetUserId) throw new BadRequestException('You cannot start a direct chat with yourself');
    await this.requireActiveUser(userId);
    await this.requireActiveUser(targetUserId);
    const existing = await this.prisma.chatConversation.findFirst({
      where: { type: 'DIRECT', archivedAt: null, AND: [
        { members: { some: { userId, leftAt: null } } },
        { members: { some: { userId: targetUserId, leftAt: null } } },
      ] },
      include: { members: { where: { leftAt: null }, include: { user: { select: userSummary } } } },
    });
    if (existing && existing.members.length === 2) return existing;
    const conversation = await this.prisma.chatConversation.create({
      data: { type: 'DIRECT', createdById: userId, members: { create: [
        { userId, role: 'GROUP_ADMIN' }, { userId: targetUserId, role: 'MEMBER' },
      ] } },
      include: { members: { include: { user: { select: userSummary } } } },
    });
    for (const id of [userId, targetUserId]) this.realtime.emitToUser(id, 'data:changed', { resource: 'chat', meta: { conversationId: conversation.id } });
    return conversation;
  }

  async createGroup(userId: string, title: string, memberIds: string[]) {
    await this.requireActiveUser(userId);
    const cleanTitle = title.trim().slice(0, 100);
    if (!cleanTitle) throw new BadRequestException('Group name is required');
    const planned = planGroupMembers(userId, memberIds);
    if (!planned.ok) throw new BadRequestException(planned.error);
    const ids = planned.ids;
    const active = await this.prisma.user.findMany({ where: { ...this.internalStaff, id: { in: ids } }, select: { id: true } });
    if (active.length !== ids.length) throw new BadRequestException('One or more members are unavailable');
    const conversation = await this.prisma.chatConversation.create({
      data: { type: 'GROUP', title: cleanTitle, createdById: userId,
        members: { create: ids.map((id) => ({ userId: id, role: id === userId ? 'GROUP_ADMIN' : 'MEMBER' })) } },
      include: { members: { include: { user: { select: userSummary } } } },
    });
    for (const id of ids) this.realtime.emitToUser(id, 'data:changed', { resource: 'chat', meta: { conversationId: conversation.id } });
    return conversation;
  }

  async getMessages(userId: string, conversationId: string, options: { cursor?: string; limit: number; search?: string }) {
    await this.requireMember(userId, conversationId);
    const take = Math.max(1, Math.min(100, options.limit || 50));
    const where: any = { conversationId, deletedAt: null };
    const term = searchTerm(options.search);
    if (term) where.body = { contains: term, mode: 'insensitive' };
    if (options.cursor) {
      const cursorMessage = await this.prisma.chatMessage.findFirst({ where: { id: options.cursor, conversationId }, select: { id: true, createdAt: true } });
      if (cursorMessage) where.OR = [
        { createdAt: { lt: cursorMessage.createdAt } },
        { createdAt: cursorMessage.createdAt, id: { lt: cursorMessage.id } },
      ];
    }
    const rows = await this.prisma.chatMessage.findMany({
      where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: take + 1,
      include: { sender: { select: userSummary }, attachments: { select: { id: true, originalName: true, mimeType: true, sizeBytes: true } },
        replyTo: { select: { id: true, body: true, sender: { select: userSummary } } } },
    });
    const hasMore = rows.length > take;
    const page = rows.slice(0, take).reverse();
    const made = await this.tasks?.tasksOfMessages({ id: userId }, CHAT_MESSAGE_SOURCE, page.map((m) => chatSourceId(conversationId, m.id)));
    const messages = page.map((m) => ({ ...m, task: made?.get(chatSourceId(conversationId, m.id)) ?? null }));
    return { messages, nextCursor: hasMore ? page[0]?.id ?? null : null, hasMore };
  }

  /**
   * Search every conversation this person belongs to.
   *
   * The conversation-level search above only ever looked inside the conversation already open,
   * which is not the question somebody asks: they remember a sentence, not where they read it.
   *
   * The membership list is the whole access rule — the query can only reach conversations this
   * person is currently in, so there is no way to word a search that reads somebody else's.
   */
  async searchMessages(userId: string, search: unknown, limit = 30) {
    await this.requireActiveUser(userId);
    const term = searchTerm(search);
    if (!term) return { term: null, results: [] };

    const memberships = await this.prisma.chatMember.findMany({
      where: { userId, leftAt: null, conversation: { archivedAt: null } },
      select: { conversationId: true },
    });
    const ids = memberships.map((m) => m.conversationId);
    if (!ids.length) return { term, results: [] };

    const rows = await this.prisma.chatMessage.findMany({
      where: { conversationId: { in: ids }, deletedAt: null, body: { contains: term, mode: 'insensitive' } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: Math.max(1, Math.min(100, limit || 30)),
      include: {
        sender: { select: userSummary },
        conversation: {
          select: {
            id: true, type: true, title: true,
            members: { where: { leftAt: null }, select: { user: { select: userSummary } } },
          },
        },
      },
    });
    return { term, results: rows };
  }

  async sendMessage(userId: string, conversationId: string, input: { body?: string; replyToMessageId?: string; clientRequestId?: string }, file?: Express.Multer.File) {
    await this.requireActiveUser(userId);
    await this.requireMember(userId, conversationId);
    const body = messageBody(input.body);
    if (!body && !file) throw new BadRequestException('Message text or an attachment is required');
    if (input.clientRequestId) {
      const prior = await this.prisma.chatMessage.findFirst({ where: { senderId: userId, clientRequestId: input.clientRequestId },
        include: { sender: { select: userSummary }, attachments: { select: { id: true, originalName: true, mimeType: true, sizeBytes: true } } } });
      if (prior) return prior;
    }
    if (input.replyToMessageId) {
      const reply = await this.prisma.chatMessage.findFirst({ where: { id: input.replyToMessageId, conversationId, deletedAt: null } });
      if (!reply) throw new BadRequestException('Reply target is not available in this conversation');
    }
    let stored: { path: string } | undefined;
    if (file) {
      if (!file.buffer?.length || file.size > MAX_ATTACHMENT_BYTES) throw new BadRequestException('File exceeds the 10 MB limit');
      stored = await this.storage.savePrivate({ buffer: file.buffer, originalname: file.originalname, mimetype: file.mimetype }, 'employee-chat');
    }
    const message = await this.prisma.$transaction(async (tx) => {
      const created = await tx.chatMessage.create({
        data: {
          conversationId, senderId: userId, body, type: file ? (body ? 'TEXT' : 'FILE') : 'TEXT',
          replyToMessageId: input.replyToMessageId || null, clientRequestId: input.clientRequestId || null,
          ...(file && stored ? { attachments: { create: {
            uploadedById: userId, originalName: file.originalname.replace(/[\r\n"]/g, '_').slice(0, 240),
            storageKey: stored.path, mimeType: file.mimetype, sizeBytes: file.size,
          } } } : {}),
        },
        include: { sender: { select: userSummary }, attachments: { select: { id: true, originalName: true, mimeType: true, sizeBytes: true } },
          replyTo: { select: { id: true, body: true, sender: { select: userSummary } } } },
      });
      await tx.chatConversation.update({ where: { id: conversationId }, data: { lastMessageAt: created.createdAt, updatedAt: new Date() } });
      return created;
    });
    const members = await this.prisma.chatMember.findMany({ where: { conversationId, leftAt: null }, select: { userId: true, notificationEnabled: true, mutedUntil: true } });
    for (const member of members) {
      this.realtime.emitToUser(member.userId, 'data:changed', { resource: 'chat', meta: { conversationId, message } });
      this.realtime.emitToUser(member.userId, 'data:changed', { resource: 'chat', meta: { conversationId } });
      /**
       * Two separate permissions, and both have to say yes.
       *
       * `shouldNotify` is the MEMBER's own choice — their mute on this conversation. `createInAppFor`
       * asks the ADMINISTRATOR's switch for `chat_message`, and the In-app channel master with it.
       * Writing to the notification table directly, as this did, goes around both: in this system
       * every notification has a switch somebody can turn off (owner, 2026-09-22), and a test walks
       * the source to make sure no new sender quietly reintroduces the raw call.
       */
      if (shouldNotify(member, userId)) {
        await this.notifications.createInAppFor(
          CHAT_MESSAGE_NOTIFICATION,
          member.userId,
          'New employee chat message',
          notificationBody(body, file?.originalname),
          'employee_chat',
          `/chat/${conversationId}`,
        ).then((n) => {
          if (!n) return; // the switch, or the In-app channel, is off
          this.realtime.emitToUser(member.userId, 'notify:new', {
            id: n.id, title: n.title, body: n.body, type: n.type, link: n.link,
          });
        }).catch((e) => this.logger.warn(`Chat notification failed: ${(e as Error).message}`));
      }
    }
    return message;
  }

  async markRead(userId: string, conversationId: string, lastReadMessageId?: string) {
    await this.requireMember(userId, conversationId);
    let lastReadAt = new Date();
    if (lastReadMessageId) {
      const message = await this.prisma.chatMessage.findFirst({ where: { id: lastReadMessageId, conversationId }, select: { createdAt: true } });
      if (!message) throw new BadRequestException('Read cursor is not in this conversation');
      lastReadAt = message.createdAt;
    }
    await this.prisma.chatMember.updateMany({ where: { userId, conversationId, leftAt: null }, data: { lastReadMessageId: lastReadMessageId ?? null, lastReadAt } });
    this.realtime.emitToUser(userId, 'data:changed', { resource: 'chat', meta: { conversationId } });
    return { success: true, lastReadAt };
  }

  /**
   * Correct your own message, for as long as you could have deleted it.
   *
   * The edit is marked, not hidden: `updatedAt` moves and the screen says "edited", because a
   * message that changes silently after somebody has read it is worse than one that cannot change.
   */
  async editMessage(userId: string, messageId: string, body: unknown) {
    const message = await this.prisma.chatMessage.findUnique({ where: { id: messageId } });
    if (!message || message.deletedAt) throw new NotFoundException('Message not found');
    await this.requireMember(userId, message.conversationId);
    if (message.senderId !== userId) throw new ForbiddenException('You can only edit your own messages');
    if (!withinEditWindow(message.createdAt)) throw new BadRequestException('Messages can only be edited within 15 minutes');
    const next = messageBody(body);
    if (!next) throw new BadRequestException('A message cannot be emptied — delete it instead');

    const updated = await this.prisma.chatMessage.update({
      where: { id: messageId }, data: { body: next, updatedAt: new Date() },
      include: { sender: { select: userSummary }, attachments: { select: { id: true, originalName: true, mimeType: true, sizeBytes: true } } },
    });
    await this.fanOut(message.conversationId, { messageId });
    return updated;
  }

  /**
   * Mute or unmute this conversation, for yourself only.
   *
   * This is the member's own switch and it is separate from the administrator's `chat_message`
   * switch — either one off means no bell entry, which is why both are checked when a message is
   * sent rather than one standing in for the other.
   */
  async setMute(userId: string, conversationId: string, input: { mutedUntil?: unknown; notificationEnabled?: unknown }) {
    await this.requireMember(userId, conversationId);
    const planned = planMute(input);
    if (!planned.ok) throw new BadRequestException(planned.error);
    await this.prisma.chatMember.updateMany({
      where: { userId, conversationId, leftAt: null }, data: planned.data,
    });
    this.realtime.emitToUser(userId, 'data:changed', { resource: 'chat', meta: { conversationId } });
    return planned.data;
  }

  /** Make somebody a group admin, or take it back — so the last admin has a way to hand over. */
  async setMemberRole(actorId: string, conversationId: string, memberId: string, role: string) {
    const actor = await this.requireMember(actorId, conversationId);
    const conversation = await this.prisma.chatConversation.findUnique({ where: { id: conversationId } });
    if (!conversation || conversation.type !== 'GROUP') throw new BadRequestException('Only a group has admins');
    if (actor.role !== 'GROUP_ADMIN') throw new ForbiddenException('Only a group admin can change who runs the group');
    const next = role === 'GROUP_ADMIN' ? 'GROUP_ADMIN' : 'MEMBER';
    const target = await this.prisma.chatMember.findFirst({ where: { conversationId, userId: memberId, leftAt: null } });
    if (!target) throw new NotFoundException('Member not found');
    if (next === 'MEMBER' && target.role === 'GROUP_ADMIN') {
      const otherAdmins = await this.prisma.chatMember.count({
        where: { conversationId, leftAt: null, role: 'GROUP_ADMIN', userId: { not: memberId } },
      });
      // the same dead end as the last admin leaving, reached the other way round
      if (otherAdmins === 0) throw new ForbiddenException('A group needs at least one admin — make somebody else an admin first');
    }
    await this.prisma.chatMember.update({ where: { id: target.id }, data: { role: next } });
    await this.fanOut(conversationId, {});
    return { success: true, role: next };
  }

  /** The number behind the badge on the navigation entry: everything unread, everywhere. */
  async unreadTotal(userId: string) {
    const memberships = await this.prisma.chatMember.findMany({
      where: { userId, leftAt: null, conversation: { archivedAt: null } },
      select: { conversationId: true, lastReadAt: true },
    });
    const windows = unreadWindows(memberships);
    if (!windows.length) return { unread: 0 };
    const counts = await this.prisma.chatMessage.groupBy({
      by: ['conversationId'],
      where: {
        deletedAt: null, senderId: { not: userId },
        OR: windows.map((w) => ({ conversationId: w.conversationId, createdAt: { gt: w.after } })),
      },
      _count: { _all: true },
    });
    return { unread: unreadTotal(counts) };
  }

  /**
   * "Someone is typing" — a signal, not a stored fact.
   *
   * It is sent to the other members and never written down: nothing about it is worth keeping, and
   * a typing flag left in a table after a browser closes is a lie that outlives the typing. The
   * receiver forgets it after TYPING_TTL_MS unless another one arrives.
   */
  async typing(userId: string, conversationId: string) {
    await this.requireMember(userId, conversationId);
    const members = await this.prisma.chatMember.findMany({
      where: { conversationId, leftAt: null, userId: { not: userId } }, select: { userId: true },
    });
    const me = await this.prisma.user.findUnique({ where: { id: userId }, select: { name: true } });
    for (const m of members) {
      this.realtime.emitToUser(m.userId, 'chat:typing', { conversationId, userId, name: me?.name ?? '', ttl: TYPING_TTL_MS });
    }
    return { success: true };
  }

  /**
   * Who, of the people you share a conversation with, is connected right now.
   *
   * Only "online now", which the gateway already knows from its live sockets. A stored "last seen"
   * is deliberately not here: it would mean recording where every employee is every minute of the
   * day, and the specification itself asks for that to be privacy-conscious — which is a decision
   * for the business, not a field to add quietly because it was easy.
   */
  async presence(userId: string) {
    await this.requireActiveUser(userId);
    const mine = await this.prisma.chatMember.findMany({
      where: { userId, leftAt: null }, select: { conversationId: true },
    });
    const ids = mine.map((m) => m.conversationId);
    if (!ids.length) return { online: [] };
    const peers = await this.prisma.chatMember.findMany({
      where: { conversationId: { in: ids }, leftAt: null, userId: { not: userId } },
      select: { userId: true }, distinct: ['userId'],
    });
    return { online: this.realtime.onlineAmong(peers.map((p) => p.userId)) };
  }

  /** Tell every current member that something about this conversation changed. */
  private async fanOut(conversationId: string, meta: Record<string, unknown>) {
    const members = await this.prisma.chatMember.findMany({
      where: { conversationId, leftAt: null }, select: { userId: true },
    });
    for (const m of members) {
      this.realtime.emitToUser(m.userId, 'data:changed', { resource: 'chat', meta: { conversationId, ...meta } });
    }
  }

  async addMembers(actorId: string, conversationId: string, memberIds: string[]) {
    const actor = await this.requireMember(actorId, conversationId);
    const conversation = await this.prisma.chatConversation.findUnique({ where: { id: conversationId } });
    if (!conversation || conversation.type !== 'GROUP' || actor.role !== 'GROUP_ADMIN') throw new ForbiddenException('Only group admins can add members');
    const ids = [...new Set(memberIds)].filter((id) => id !== actorId);
    if (!ids.length || ids.length > 49) throw new BadRequestException('Choose between 1 and 49 members');
    const active = await this.prisma.user.findMany({ where: { ...this.internalStaff, id: { in: ids } }, select: { id: true } });
    if (active.length !== ids.length) throw new BadRequestException('One or more members are unavailable');
    for (const id of ids) {
      await this.prisma.chatMember.upsert({
        where: { conversationId_userId: { conversationId, userId: id } },
        create: { conversationId, userId: id, role: 'MEMBER' },
        update: { leftAt: null, joinedAt: new Date() },
      });
      this.realtime.emitToUser(id, 'data:changed', { resource: 'chat', meta: { conversationId } });
    }
    return { success: true };
  }

  async removeMember(actorId: string, conversationId: string, memberId: string) {
    const actor = await this.requireMember(actorId, conversationId);
    const conversation = await this.prisma.chatConversation.findUnique({ where: { id: conversationId } });
    if (!conversation) throw new NotFoundException('Conversation not found');
    const target = await this.prisma.chatMember.findFirst({ where: { conversationId, userId: memberId, leftAt: null } });
    if (!target) throw new NotFoundException('Member not found');

    // Who would be left. A group with no admin can never be changed again by anybody, and no
    // screen in the system can repair it — so the last admin leaving is refused, with the fix.
    const others = await this.prisma.chatMember.findMany({
      where: { conversationId, leftAt: null, userId: { not: memberId } },
      select: { role: true },
    });
    const planned = planMemberRemoval({
      actorId, actorRole: actor.role, targetId: memberId, targetRole: target.role,
      isGroup: conversation.type === 'GROUP',
      remainingAdmins: others.filter((m) => m.role === 'GROUP_ADMIN').length,
      remainingMembers: others.length,
    });
    if (!planned.ok) throw new ForbiddenException(planned.error);

    await this.prisma.chatMember.update({ where: { id: target.id }, data: { leftAt: new Date() } });
    this.realtime.emitToUser(memberId, 'data:changed', { resource: 'chat', meta: { conversationId } });
    return { success: true };
  }

  /**
   * Make a message into a task (owner, 2026-12-07). Being in the conversation is what allows it, the
   * same rule as reading it. The task carries the conversation, so its page links back here, and the
   * others are told to refresh: the message then shows its task to all of them.
   */
  async makeTask(user: RequestUser, messageId: string, dto: CreateTaskDto) {
    if (!this.tasks) throw new BadRequestException('Tasks are not available');
    const message = await this.prisma.chatMessage.findUnique({ where: { id: messageId } });
    if (!message || message.deletedAt) throw new NotFoundException('Message not found');
    await this.requireMember(user.id, message.conversationId);
    const task = await this.tasks.createFromMessage(user, dto, {
      sourceType: CHAT_MESSAGE_SOURCE, sourceId: chatSourceId(message.conversationId, message.id),
    });
    await this.fanOut(message.conversationId, { messageId, taskChanged: true })
      .catch((e) => this.logger.warn(`Chat refresh after a task: ${(e as Error).message}`));
    return task;
  }

  async deleteMessage(userId: string, messageId: string) {
    const message = await this.prisma.chatMessage.findUnique({ where: { id: messageId } });
    if (!message) throw new NotFoundException('Message not found');
    await this.requireMember(userId, message.conversationId);
    if (message.senderId !== userId) throw new ForbiddenException('You can only delete your own messages');
    if (!withinDeleteWindow(message.createdAt)) throw new BadRequestException('Messages can only be deleted within 15 minutes');
    await this.prisma.chatMessage.update({ where: { id: messageId }, data: { deletedAt: new Date(), body: null } });
    const members = await this.prisma.chatMember.findMany({ where: { conversationId: message.conversationId, leftAt: null }, select: { userId: true } });
    for (const m of members) this.realtime.emitToUser(m.userId, 'data:changed', { resource: 'chat', meta: { conversationId: message.conversationId, messageId } });
    return { success: true };
  }

  async getAttachment(userId: string, attachmentId: string) {
    const attachment = await this.prisma.chatAttachment.findUnique({ where: { id: attachmentId }, include: { message: { select: { conversationId: true } } } });
    if (!attachment) throw new NotFoundException('Attachment not found');
    await this.requireMember(userId, attachment.message.conversationId);
    const file = await this.storage.getPrivate(attachment.storageKey);
    return { ...file, originalName: attachment.originalName, mimeType: attachment.mimeType, sizeBytes: attachment.sizeBytes };
  }
}
