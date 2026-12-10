import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { CurrentUser } from '../auth/guards';
import { RequestUser } from '../common/current-user.decorator';
import { InternalOnlyGuard, InternalSection } from '../common/internal-only.guard';
import { CreateTaskDto } from '../task/dto/task.dto';
import { RecordChatService } from './record-chat.service';

/** The chat on an activity, an office visit, a task or an onboarding. Who may read it is decided in the service. */
@Controller('record-chat')
@UseGuards(InternalOnlyGuard)
@InternalSection('Staff conversations')
export class RecordChatController {
  constructor(private readonly chat: RecordChatService) {}

  @Get(':type/:id')
  read(@CurrentUser() user: RequestUser, @Param('type') type: string, @Param('id') id: string) {
    return this.chat.read(user, type, id);
  }

  /** `answered: true` on an onboarding's chat: the seller's reply, and their waiting questions closed with it. */
  @Post(':type/:id')
  write(@CurrentUser() user: RequestUser, @Param('type') type: string, @Param('id') id: string, @Body() body: { body?: string; mentions?: string[]; answered?: boolean }) {
    return this.chat.write(user, type, id, body?.body, body?.mentions, body?.answered);
  }

  /** The seller of an onboarding marks the questions waiting for them answered, once they have replied. */
  @Post(':type/:id/answered')
  answered(@CurrentUser() user: RequestUser, @Param('type') type: string, @Param('id') id: string) {
    return this.chat.answered(user, type, id);
  }

  @Post(':type/:id/messages/:lineId/task')
  makeTask(@CurrentUser() user: RequestUser, @Param('type') type: string, @Param('id') id: string, @Param('lineId') lineId: string, @Body() dto: CreateTaskDto) {
    return this.chat.makeTask(user, type, id, lineId, dto);
  }
}
