import { IsArray, IsBoolean, IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { ANN_CATEGORIES, ANN_PRIORITIES } from './announcement.service';
import { IsAttachmentList, IsDateOrEmpty } from '../common/validators';

/**
 * Request shapes for /announcements (owner, 2026-09-29 — #13.3): exactly the fields the News Feed
 * form sends and the service reads. The service still owns "Title is required".
 */
export class AnnouncementDto {
  @IsOptional() @IsString() @MaxLength(300) title?: string;
  @IsOptional() @IsIn(ANN_CATEGORIES as unknown as string[]) category?: string;
  @IsOptional() @IsString() summary?: string;
  @IsOptional() @IsString() content?: string;
  @IsOptional() @IsString() coverImage?: string;
  @IsOptional() @IsAttachmentList() attachments?: { url: string; name?: string }[];
  @IsOptional() @IsString() linkUrl?: string;
  @IsOptional() @IsIn(['all', 'role', 'team', 'user']) audienceType?: 'all' | 'role' | 'team' | 'user';
  @IsOptional() @IsArray() @IsString({ each: true }) audienceRoles?: string[];
  @IsOptional() @IsArray() @IsString({ each: true }) audienceTeamIds?: string[];
  @IsOptional() @IsArray() @IsString({ each: true }) audienceUserIds?: string[];
  @IsOptional() @IsIn(ANN_PRIORITIES as unknown as string[]) priority?: string;
  @IsOptional() @IsBoolean() requireAck?: boolean;
  @IsOptional() @IsBoolean() isPinned?: boolean;
  @IsOptional() @IsDateOrEmpty() publishAt?: string;
  @IsOptional() @IsDateOrEmpty() expiredAt?: string;
}

export class InteractDto {
  @IsIn(['like', 'bookmark', 'comment', 'download']) kind!: string;
  @IsOptional() @IsString() @MaxLength(2000) message?: string;
}
