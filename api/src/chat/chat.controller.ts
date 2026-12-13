import {
  BadRequestException, Controller, Delete, Get, Param, Patch, Post, Query,
  UploadedFile, UseInterceptors, Body, Res,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Request, Response } from 'express';
import { memoryStorage } from 'multer';
import { ChatService } from './chat.service';
import { CurrentUser } from '../auth/guards';
import { CreateTaskDto } from '../task/dto/task.dto';

const uploadInterceptor = FileInterceptor('file', {
  storage: memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, callback) => {
    const allowed = new Set([
      'image/jpeg', 'image/png', 'image/webp', 'image/gif',
      'application/pdf', 'text/plain',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.ms-excel',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.ms-powerpoint',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    ]);
    if (!allowed.has(file.mimetype)) return callback(new BadRequestException('File type is not allowed'), false);
    callback(null, true);
  },
});

@Controller('chat')
export class ChatController {
  constructor(private readonly chat: ChatService) {}

  @Get('users')
  users(@CurrentUser() user: any, @Query('search') search = '') {
    return this.chat.searchUsers(user.id, search);
  }

  /** The contact list the chat opens on — every colleague, whoever is connected first. */
  @Get('contacts')
  contacts(@CurrentUser() user: any) {
    return this.chat.contacts(user.id);
  }

  /** The organisation chart by department: click a person to message them (owner, 2026-12-13). */
  @Get('org-chart')
  orgChart(@CurrentUser() user: any) {
    return this.chat.orgChart(user.id);
  }

  @Get('conversations')
  conversations(@CurrentUser() user: any) {
    return this.chat.listConversations(user.id);
  }

  /**
   * Search every conversation this person belongs to — the question somebody actually asks, which
   * the per-conversation search could not answer. Membership is the access rule; see the service.
   */
  @Get('search')
  search(@CurrentUser() user: any, @Query('q') q = '', @Query('limit') limit?: string) {
    return this.chat.searchMessages(user.id, q, Number(limit) || 30);
  }

  @Post('conversations/direct')
  direct(@CurrentUser() user: any, @Body() body: { targetUserId?: string }) {
    if (!body?.targetUserId) throw new BadRequestException('targetUserId is required');
    return this.chat.createDirect(user.id, body.targetUserId);
  }

  @Post('conversations/group')
  group(@CurrentUser() user: any, @Body() body: { title?: string; memberIds?: string[] }) {
    return this.chat.createGroup(user.id, body?.title ?? '', body?.memberIds ?? []);
  }

  @Get('conversations/:id/messages')
  messages(
    @CurrentUser() user: any,
    @Param('id') id: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
    @Query('search') search?: string,
  ) {
    return this.chat.getMessages(user.id, id, { cursor, limit: Number(limit) || 50, search });
  }

  @Post('conversations/:id/messages')
  @UseInterceptors(uploadInterceptor)
  send(
    @CurrentUser() user: any,
    @Param('id') id: string,
    @Body() body: { body?: string; replyToMessageId?: string; clientRequestId?: string },
    @UploadedFile() file?: Express.Multer.File,
  ) {
    if (!(body?.body?.trim()) && !file) throw new BadRequestException('Enter a message or attach a file');
    return this.chat.sendMessage(user.id, id, body ?? {}, file);
  }

  /** The badge on the navigation entry — everything unread, everywhere, in one number. */
  @Get('unread')
  unread(@CurrentUser() user: any) {
    return this.chat.unreadTotal(user.id);
  }

  /** Of the people you share a conversation with, who is connected right now. */
  @Get('presence')
  presence(@CurrentUser() user: any) {
    return this.chat.presence(user.id);
  }

  @Post('conversations/:id/typing')
  typing(@CurrentUser() user: any, @Param('id') id: string) {
    return this.chat.typing(user.id, id);
  }

  @Patch('conversations/:id/mute')
  mute(@CurrentUser() user: any, @Param('id') id: string, @Body() body: { mutedUntil?: string | null; notificationEnabled?: boolean }) {
    return this.chat.setMute(user.id, id, body ?? {});
  }

  @Patch('conversations/:id/members/:memberId/role')
  setRole(@CurrentUser() user: any, @Param('id') id: string, @Param('memberId') memberId: string, @Body() body: { role?: string }) {
    return this.chat.setMemberRole(user.id, id, memberId, body?.role ?? 'MEMBER');
  }

  @Patch('messages/:id')
  editMessage(@CurrentUser() user: any, @Param('id') id: string, @Body() body: { body?: string }) {
    return this.chat.editMessage(user.id, id, body?.body);
  }

  @Post('conversations/:id/read')
  markRead(@CurrentUser() user: any, @Param('id') id: string, @Body() body: { lastReadMessageId?: string }) {
    return this.chat.markRead(user.id, id, body?.lastReadMessageId);
  }

  @Post('conversations/:id/members')
  addMembers(@CurrentUser() user: any, @Param('id') id: string, @Body() body: { memberIds?: string[] }) {
    return this.chat.addMembers(user.id, id, body?.memberIds ?? []);
  }

  @Delete('conversations/:id/members/:memberId')
  removeMember(@CurrentUser() user: any, @Param('id') id: string, @Param('memberId') memberId: string) {
    return this.chat.removeMember(user.id, id, memberId);
  }

  /** Make this message into a task (owner, 2026-12-07). Members of the conversation only. */
  @Post('messages/:id/task')
  makeTask(@CurrentUser() user: any, @Param('id') id: string, @Body() dto: CreateTaskDto) {
    return this.chat.makeTask(user, id, dto);
  }

  @Delete('messages/:id')
  deleteMessage(@CurrentUser() user: any, @Param('id') id: string) {
    return this.chat.deleteMessage(user.id, id);
  }

  @Get('attachments/:id')
  async attachment(@CurrentUser() user: any, @Param('id') id: string, @Res() res: Response) {
    const result = await this.chat.getAttachment(user.id, id);
    res.setHeader('Content-Type', result.mimeType);
    res.setHeader('Content-Length', String(result.sizeBytes));
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(result.originalName)}`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(result.buffer);
  }
}
