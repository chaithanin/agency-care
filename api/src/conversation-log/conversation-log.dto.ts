import { IsOptional, IsString, MaxLength } from 'class-validator';
import { IsAttachmentList, IsDateOrEmpty } from '../common/validators';

/**
 * Request shapes for /conversation-logs (owner, 2026-09-29 — #13.3): the Conversation Log panel's
 * fields. "Needs a visit, agency or customer" stays the service's own check.
 */
export class ConversationLogDto {
  @IsOptional() @IsString() visitPlanId?: string;
  @IsOptional() @IsString() agencyId?: string;
  @IsOptional() @IsString() customerLeadId?: string;
  @IsOptional() @IsString() @MaxLength(500) topic?: string;
  @IsOptional() @IsString() details?: string;
  @IsOptional() @IsString() customerNeeds?: string;
  @IsOptional() @IsString() painPoint?: string;
  @IsOptional() @IsString() competitor?: string;
  @IsOptional() @IsString() @MaxLength(60) interestLevel?: string;
  @IsOptional() @IsString() result?: string;
  @IsOptional() @IsString() nextAction?: string;
  @IsOptional() @IsDateOrEmpty() nextVisitDate?: string;
  @IsOptional() @IsAttachmentList() attachments?: { url: string; name?: string }[];
}

/** The five text fields the AI summary reads. */
export class AiSummaryDto {
  @IsOptional() @IsString() topic?: string;
  @IsOptional() @IsString() details?: string;
  @IsOptional() @IsString() customerNeeds?: string;
  @IsOptional() @IsString() painPoint?: string;
  @IsOptional() @IsString() competitor?: string;
}
