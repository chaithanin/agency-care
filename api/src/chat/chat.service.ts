import {
  BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleInit,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';

const userSummary = { id: true, name: true, email: true, photoUrl: true } as const;

@Injectable()
export class ChatService implements OnModuleInit {
  private readonly logger = new Logger(ChatService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly realtime: RealtimeGateway,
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
  }

  private async requireActiveUser(userId: string) {
    const user = await this.prisma.user.findFirst({ where: { id: userId, isActive: true }, select: userSummary });
    if (!user) throw new ForbiddenException('An active Agency Care account is required');
    return user;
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
      where: { isActive: true, id: { not: userId }, OR: [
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
    return rows.map((m) => ({
      id: m.conversation.id, type: m.conversation.type, title: m.conversation.title,
      members: m.conversation.members.map((x) => x.user),
      unreadCount: m.lastReadAt
        ? undefined
        : undefined,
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
    const ids = [...new Set([userId, ...memberIds.filter((x) => typeof x === 'string')])];
    if (!cleanTitle) throw new BadRequestException('Group name is required');
    if (ids.length < 3) throw new BadRequestException('A group must contain at least three members including you');
    if (ids.length > 50) throw new BadRequestException('A group can have at most 50 members');
    const active = await this.prisma.user.findMany({ where: { id: { in: ids }, isActive: true }, select: { id: true } });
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
    if (options.search?.trim()) where.body = { contains: options.search.trim().slice(0, 120), mode: 'insensitive' };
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
    return { messages: page, nextCursor: hasMore ? page[0]?.id ?? null : null, hasMore };
  }

  async sendMessage(userId: string, conversationId: string, input: { body?: string; replyToMessageId?: string; clientRequestId?: string }, file?: Express.Multer.File) {
    await this.requireActiveUser(userId);
    await this.requireMember(userId, conversationId);
    const body = input.body?.trim().slice(0, 10000) ?? '';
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
      if (!file.buffer?.length || file.size > 10 * 1024 * 1024) throw new BadRequestException('File exceeds the 10 MB limit');
      stored = await this.storage.savePrivate({ buffer: file.buffer, originalname: file.originalname, mimetype: file.mimetype }, 'employee-chat');
    }
    const message = await this.prisma.$transaction(async (tx) => {
      const created = await tx.chatMessage.create({
        data: {
          conversationId, senderId: userId, body: body || null, type: file ? (body ? 'TEXT' : 'FILE') : 'TEXT',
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
      if (member.userId !== userId && member.notificationEnabled && (!member.mutedUntil || member.mutedUntil < new Date())) {
        await this.prisma.inAppNotification.create({
          data: { userId: member.userId, title: 'New employee chat message',
            body: body ? body.slice(0, 140) : `File: ${file?.originalname ?? 'attachment'}`,
            type: 'employee_chat', link: `/chat/${conversationId}` },
        }).then((n) => this.realtime.emitToUser(member.userId, 'notify:new', {
          id: n.id, title: n.title, body: n.body, type: n.type, link: n.link,
        })).catch((e) => this.logger.warn(`Chat notification failed: ${(e as Error).message}`));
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

  async addMembers(actorId: string, conversationId: string, memberIds: string[]) {
    const actor = await this.requireMember(actorId, conversationId);
    const conversation = await this.prisma.chatConversation.findUnique({ where: { id: conversationId } });
    if (!conversation || conversation.type !== 'GROUP' || actor.role !== 'GROUP_ADMIN') throw new ForbiddenException('Only group admins can add members');
    const ids = [...new Set(memberIds)].filter((id) => id !== actorId);
    if (!ids.length || ids.length > 49) throw new BadRequestException('Choose between 1 and 49 members');
    const active = await this.prisma.user.findMany({ where: { id: { in: ids }, isActive: true }, select: { id: true } });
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
    if (!conversation || conversation.type !== 'GROUP' || (actor.role !== 'GROUP_ADMIN' && actorId !== memberId)) {
      throw new ForbiddenException('Only group admins can remove members or members can leave a group');
    }
    const target = await this.prisma.chatMember.findFirst({ where: { conversationId, userId: memberId, leftAt: null } });
    if (!target) throw new NotFoundException('Member not found');
    await this.prisma.chatMember.update({ where: { id: target.id }, data: { leftAt: new Date() } });
    this.realtime.emitToUser(memberId, 'data:changed', { resource: 'chat', meta: { conversationId } });
    return { success: true };
  }

  async deleteMessage(userId: string, messageId: string) {
    const message = await this.prisma.chatMessage.findUnique({ where: { id: messageId } });
    if (!message) throw new NotFoundException('Message not found');
    await this.requireMember(userId, message.conversationId);
    if (message.senderId !== userId) throw new ForbiddenException('You can only delete your own messages');
    if (Date.now() - message.createdAt.getTime() > 15 * 60 * 1000) throw new BadRequestException('Messages can only be deleted within 15 minutes');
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
