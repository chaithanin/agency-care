import { IsArray, IsBoolean, IsIn, IsInt, IsObject, IsOptional, IsString, Matches, MaxLength, Max, Min } from 'class-validator';
import { registerDecorator, ValidationOptions } from 'class-validator';
import { IsDateOrEmpty } from '../common/validators';

/**
 * Request shapes for /broadcasts (owner, 2026-09-29 — #13.3).
 *
 * Before this, create/update passed the request body straight into the database, so a caller could
 * set any column — `status: 'approved'`, `approvedById`, the sent/read counters — and skip the
 * approval step. Now only the fields the broadcast form sends are accepted; status, approval and
 * counters change only through their own endpoints (approve / reject / cancel / send).
 */

/** Buttons under a LINE message: [{ label, url }], nothing else. */
function IsButtonList(options?: ValidationOptions) {
  return (object: object, propertyName: string) =>
    registerDecorator({
      name: 'isButtonList',
      target: object.constructor,
      propertyName,
      options: { message: `${propertyName} must be a list of { label, url } buttons`, ...options },
      validator: {
        validate: (v: unknown) =>
          Array.isArray(v) && v.every((b) =>
            !!b && typeof b === 'object' && typeof (b as any).label === 'string' && typeof (b as any).url === 'string' &&
            Object.keys(b as object).every((k) => k === 'label' || k === 'url')),
      },
    });
}

const TYPES = ['news', 'announcement', 'promotion', 'hr', 'it', 'training', 'emergency'];
const PRIORITIES = ['low', 'normal', 'high', 'critical'];

export class BroadcastBodyDto {
  @IsOptional() @IsString() @MaxLength(300) title?: string;
  @IsOptional() @IsIn(TYPES) type?: string;
  @IsOptional() @IsIn(PRIORITIES) priority?: string;
  @IsOptional() @IsString() content?: string;
  @IsOptional() @IsString() imageUrl?: string;
  @IsOptional() @IsButtonList() buttons?: { label: string; url: string }[];
  @IsOptional() @IsString() recipientType?: string;
  @IsOptional() @IsArray() @IsString({ each: true }) recipientIds?: string[];
  @IsOptional() @IsObject() recipientFilter?: Record<string, unknown>;
  @IsOptional() @IsIn(['sales', 'customer', 'agency', 'all', 'custom']) audienceType?: string;
  @IsOptional() @IsObject() audienceFilter?: Record<string, unknown>;
  @IsOptional() @IsBoolean() includeUnclassified?: boolean;
  @IsOptional() @IsIn(['immediate', 'scheduled', 'recurring']) scheduleType?: string;
  @IsOptional() @IsDateOrEmpty() scheduledAt?: string;
  @IsOptional() @IsIn(['daily', 'weekly', 'monthly']) recurringFreq?: string;
  @IsOptional() @IsInt() @Min(0) @Max(31) recurringDay?: number;
  @IsOptional() @Matches(/^\d{2}:\d{2}$/) recurringTime?: string;
  @IsOptional() @IsDateOrEmpty() recurringUntil?: string;
  @IsOptional() @IsBoolean() approvalRequired?: boolean;
}

export class BroadcastTemplateDto {
  @IsOptional() @IsString() @MaxLength(200) name?: string;
  @IsOptional() @IsIn(TYPES) type?: string;
  @IsOptional() @IsString() content?: string;
  @IsOptional() @IsButtonList() buttons?: { label: string; url: string }[];
  @IsOptional() @IsBoolean() isActive?: boolean;
}
