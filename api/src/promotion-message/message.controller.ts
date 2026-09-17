import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { MessageService } from './message.service';
import { ExternalChannel, MessageScope } from './message.permissions';

/**
 * Internal / External promotion messages (module 6).
 *
 * Note what is NOT here: there is no endpoint that sends an internal message
 * externally, and no copy-from-internal-to-external. The only send route is
 * POST :id/send, which refuses any non-external message before touching a channel.
 */
@UseGuards(JwtAuthGuard)
@Controller('promotion-messages')
export class MessageController {
  constructor(private readonly svc: MessageService) {}

  @Get('promotions/:promotionId')
  async list(@CurrentUser() user: RequestUser, @Param('promotionId') promotionId: string, @Query('scope') scope: MessageScope) {
    return this.svc.list(await this.svc.actorOf(user), promotionId, scope);
  }

  @Post('promotions/:promotionId')
  async create(@CurrentUser() user: RequestUser, @Param('promotionId') promotionId: string, @Body() body: { scope: MessageScope; title?: string; body: string }) {
    return this.svc.create(await this.svc.actorOf(user), promotionId, body.scope, { title: body.title, body: body.body });
  }

  @Patch(':id')
  async update(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: { title?: string; body?: string }) {
    return this.svc.update(await this.svc.actorOf(user), id, body);
  }

  @Get(':id/preview')
  async preview(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.svc.preview(await this.svc.actorOf(user), id);
  }

  @Post(':id/send')
  async send(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: { channel: ExternalChannel; target?: string }) {
    return this.svc.send(await this.svc.actorOf(user), id, body);
  }
}
