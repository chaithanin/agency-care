import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsIn, IsObject, IsOptional, IsString, Matches, MaxLength, MinLength, ValidateNested } from 'class-validator';
import { Roles } from '../auth/guards';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { InternalOnlyGuard, InternalSection } from '../common/internal-only.guard';
import { MarketingChatService } from './marketing-chat.service';
import { MARKETING_CHAT_ROLES, type ChatReply } from './marketing-chat.rules';
import { PROVIDERS } from './marketing-chat.providers';

class TurnDto {
  @IsIn(['user', 'agent'])
  role!: 'user' | 'agent';

  @IsString()
  @MaxLength(1000)
  text!: string;
}

/** The open Content item window: its id (none for a new item), its status and its fields as typed. */
class ItemContextDto {
  @IsOptional()
  @IsString()
  @MaxLength(40)
  id?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  status?: string | null;

  /** The item's own marketing fields; the server keeps only those it knows (cleanPage). */
  @IsOptional()
  @IsObject()
  form?: Record<string, unknown>;
}

class PageContextDto {
  @IsString()
  @MaxLength(200)
  path!: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => ItemContextDto)
  item?: ItemContextDto | null;
}

class AskMarketingChatDto {
  @IsString()
  @MinLength(2)
  @MaxLength(1000)   // a request, not a document
  message!: string;

  @IsOptional()
  @IsIn([...PROVIDERS])
  provider?: string;

  /** The chat so far, kept in the browser (no table): only the person's own lines reach the AI. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(12)
  @ValidateNested({ each: true })
  @Type(() => TurnDto)
  history?: TurnDto[];

  @IsOptional()
  @ValidateNested()
  @Type(() => PageContextDto)
  page?: PageContextDto;
}

class SendToSocialDto {
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{1,40}$/)
  itemId!: string;
}

/**
 * The Marketing AI chat (owner, 2027-01-02): the marketing team and managers, as the Content Planner
 * (MARKETING_CHAT_ROLES = CONTENT_ROLES, plus the Marketing department through RolesGuard), never an
 * external agency account. Not under /social-center or /marketing-center, which are the system
 * administrator's alone for now: posting itself still goes through the Social Center's own routes.
 */
@Roles(...MARKETING_CHAT_ROLES)
@UseGuards(InternalOnlyGuard)
@InternalSection('The Marketing chat')
@Controller('marketing-chat')
export class MarketingChatController {
  constructor(private svc: MarketingChatService) {}

  @Get('status')
  status(@CurrentUser() me: RequestUser) {
    return this.svc.status(me);
  }

  @Post('ask')
  ask(@CurrentUser() me: RequestUser, @Body() dto: AskMarketingChatDto): Promise<ChatReply> {
    return this.svc.ask(me, dto);
  }

  /** Confirm of "send to the Social Center": checked again here (approved, allowed), then sent for approval. */
  @Post('send-to-social')
  sendToSocial(@CurrentUser() me: RequestUser, @Body() dto: SendToSocialDto) {
    return this.svc.sendToSocial(me, dto.itemId);
  }
}
