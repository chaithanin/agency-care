import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsIn, IsOptional, IsString, MaxLength, MinLength, ValidateNested } from 'class-validator';
import { Roles } from '../auth/guards';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { InternalOnlyGuard, InternalSection } from '../common/internal-only.guard';
import { SearchAgentService } from './search-agent.service';
import { CHAT_ROLES, type AgentReply } from './search-agent.rules';

class TurnDto {
  @IsIn(['user', 'agent'])
  role!: 'user' | 'agent';

  @IsString()
  @MaxLength(1000)
  text!: string;
}

class AskAgentDto {
  @IsString()
  @MinLength(2)
  @MaxLength(500)   // a request, not a document
  message!: string;

  /** The chat so far, kept in the browser (no table): only the person's own lines reach the model. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(12)
  @ValidateNested({ each: true })
  @Type(() => TurnDto)
  history?: TurnDto[];
}

/**
 * The search box's agent (owner, 2026-12-30; everyone in the company, 2027-01-01).
 *
 * `GET status` is open to every signed-in person and never refuses: it only says whether their box
 * offers the chat, so the box works the same for everyone else. `POST ask` is the chat itself:
 * every internal role (CHAT_ROLES), never an external agency account, and 404 while the switch is off.
 */
@Controller('search-agent')
export class SearchAgentController {
  constructor(private svc: SearchAgentService) {}

  @Get('status')
  status(@CurrentUser() user: RequestUser): { chat: boolean } {
    return this.svc.status(user);
  }

  @Post('ask')
  @Roles(...CHAT_ROLES)
  @UseGuards(InternalOnlyGuard)
  @InternalSection('The search agent')
  ask(@CurrentUser() user: RequestUser, @Body() dto: AskAgentDto): Promise<AgentReply> {
    return this.svc.ask(user, dto.message, dto.history ?? []);
  }
}
