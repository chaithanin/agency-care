import {
  IsArray, IsBoolean, IsEmail, IsIn, IsInt, IsNumber, IsOptional,
  IsString, MaxLength, Min, MinLength, ValidateNested,
} from 'class-validator';
import { IsRealDate } from '../common/is-real-date';
import { Transform, Type } from 'class-transformer';
import { OFFER_UNITS, PROMOTION_TYPES } from './promotion.constants';
import type { AudienceKind } from './audience.rules';

export class OfferDto {
  @IsString() @IsIn([...PROMOTION_TYPES])
  offerType!: string;

  /** ว่างได้เมื่อ offerUnit = text (ข้อเสนอแบบข้อความอิสระ) */
  @IsOptional() @IsNumber() @Min(0, { message: 'Offer value cannot be negative' })
  offerValue?: number;

  @IsOptional() @IsString() @IsIn([...OFFER_UNITS])
  offerUnit?: string;

  @IsOptional() @IsString() @MaxLength(8)
  currency?: string;

  @IsOptional() @IsString() @MaxLength(500)
  description?: string;
}

export class PromotionProjectDto {
  /** null ได้กรณีเป็นข้อความอิสระ เช่น "Other Completed Projects of Global Top Group" */
  @IsOptional() @IsString()
  projectId?: string | null;

  @IsString() @MinLength(1) @MaxLength(200)
  projectName!: string;
}

export class CreatePromotionDto {
  @IsString() @MinLength(1, { message: 'Select an Agency' })
  agencyId!: string;

  @IsString() @MinLength(2, { message: 'A promotion title is required' }) @MaxLength(200)
  title!: string;

  @IsOptional() @IsString() @MaxLength(200)
  subtitle?: string;

  @IsString() @IsIn([...PROMOTION_TYPES])
  promotionType!: string;

  @IsOptional() @IsString() @MaxLength(100)
  customType?: string;

  /**
   * A6 (owner, 2026-10-08) — promotions do not stack: when a deal matches two of the same kind of
   * benefit, only the best one counts. This is the deliberate exception that lets THIS promotion add
   * on top of another. Left out of the payload it means false, which is the rule.
   */
  @IsOptional() @IsBoolean()
  stackable?: boolean;

  @IsRealDate({ message: 'Invalid start date' })
  startDate!: string;

  @IsRealDate({ message: 'Invalid end date' })
  endDate!: string;

  @IsArray() @ValidateNested({ each: true }) @Type(() => OfferDto)
  offers!: OfferDto[];

  @IsArray() @ValidateNested({ each: true }) @Type(() => PromotionProjectDto)
  projects!: PromotionProjectDto[];

  @IsOptional() @IsString() @IsIn(['standard', 'custom'])
  termsMode?: string;

  @IsOptional() @IsString()
  terms?: string;

  @IsOptional() @IsString() @MaxLength(2000)
  internalNote?: string;

  @IsOptional() @IsString() @MaxLength(2000)
  careNote?: string;

  @IsOptional() @IsString() @MaxLength(2000)
  approvalNote?: string;

  @IsOptional() @IsString() @MaxLength(150)
  contactPerson?: string;

  @IsOptional() @IsString() @MaxLength(50)
  contactPhone?: string;

  @IsOptional() @IsEmail({}, { message: 'Invalid email address' })
  contactEmail?: string;

  @IsOptional() @IsString() @MaxLength(150)
  agencySignerName?: string;

  @IsOptional() @IsString() @MaxLength(150)
  offeredByName?: string;

  @IsOptional() @IsString()
  agencySignatureUrl?: string;

  @IsOptional() @IsString()
  companySignatureUrl?: string;

  @IsOptional() @IsString()
  templateId?: string;

  /** ส่งขออนุมัติทันทีหลังบันทึก */
  @IsOptional() @IsBoolean()
  submitForApproval?: boolean;
}

export class UpdatePromotionDto extends CreatePromotionDto {}

export class CancelPromotionDto {
  @IsOptional() @IsString() @MaxLength(500)
  reason?: string;
}

/**
 * Who a bulk promotion goes to (FR15).
 *
 * `audience` is a WORD, not a list. `all` carries no ids at all, so the server resolves it from the
 * master list and a client cannot turn "all" into "the page I had loaded" - which, with a picker
 * that stops at 50 rows, is what would otherwise happen.
 *
 * `online` and `freelance` (owner, 2026-12-15) are words in the same way: groups of the master
 * list, resolved by the server, with no ids (audience.rules.ts AUDIENCE_KINDS).
 */
export class AudienceDto {
  @IsString() @IsIn(['all', 'online', 'freelance', 'selected'], { message: "Audience must be 'all', 'online', 'freelance' or 'selected'" })
  audience!: AudienceKind;

  /** Only read for 'selected'; the server never trusts a client-built list for a group or for all. */
  @IsOptional() @IsArray() @IsString({ each: true })
  agencyIds?: string[];
}

/**
 * The create payload, minus the one agency, plus the audience (FR15).
 *
 * It deliberately does NOT extend CreatePromotionDto: that class requires `agencyId`, and a bulk
 * request has no single agency. Repeating the fields keeps the required ones honest rather than
 * leaving a required `agencyId` that every caller has to send a dummy value for.
 */
export class BulkCreatePromotionDto extends AudienceDto {
  @IsString() @MinLength(2, { message: 'A promotion title is required' }) @MaxLength(200)
  title!: string;

  @IsOptional() @IsString() @MaxLength(200)
  subtitle?: string;

  @IsString() @IsIn([...PROMOTION_TYPES])
  promotionType!: string;

  @IsOptional() @IsString() @MaxLength(100)
  customType?: string;

  @IsOptional() @IsBoolean()
  stackable?: boolean;

  @IsRealDate({ message: 'Invalid start date' })
  startDate!: string;

  @IsRealDate({ message: 'Invalid end date' })
  endDate!: string;

  @IsArray() @ValidateNested({ each: true }) @Type(() => OfferDto)
  offers!: OfferDto[];

  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => PromotionProjectDto)
  projects!: PromotionProjectDto[];

  @IsOptional() @IsString() @IsIn(['standard', 'custom'])
  termsMode?: string;

  @IsOptional() @IsString()
  terms?: string;

  @IsOptional() @IsString() @MaxLength(2000)
  internalNote?: string;

  @IsOptional() @IsString() @MaxLength(2000)
  careNote?: string;

  @IsOptional() @IsString() @MaxLength(2000)
  approvalNote?: string;

  @IsOptional() @IsString() @MaxLength(200)
  contactPerson?: string;

  @IsOptional() @IsString() @MaxLength(50)
  contactPhone?: string;

  @IsOptional() @IsEmail({}, { message: 'Invalid contact email' })
  contactEmail?: string;

  @IsOptional() @IsString() @MaxLength(200)
  agencySignerName?: string;

  @IsOptional() @IsString() @MaxLength(200)
  offeredByName?: string;

  @IsOptional() @IsString()
  agencySignatureUrl?: string;

  @IsOptional() @IsString()
  companySignatureUrl?: string;

  @IsOptional() @IsString()
  templateId?: string;

  @IsOptional() @IsBoolean()
  submitForApproval?: boolean;
}

export class ApprovePromotionDto {
  @IsOptional() @IsString() @MaxLength(1000)
  note?: string;
}

export class DuplicatePromotionDto {
  @IsString() @MinLength(1)
  agencyId!: string;

  @IsRealDate()
  startDate!: string;

  @IsRealDate()
  endDate!: string;
}

export class TemplateDto {
  @IsString() @MinLength(2) @MaxLength(150)
  name!: string;

  @IsString() @MinLength(2) @MaxLength(200)
  title!: string;

  @IsOptional() @IsString() @MaxLength(200)
  subtitle?: string;

  @IsString() @IsIn([...PROMOTION_TYPES])
  promotionType!: string;

  @IsArray() @ValidateNested({ each: true }) @Type(() => OfferDto)
  offers!: OfferDto[];

  @IsOptional() @IsArray() @IsString({ each: true })
  projectIds?: string[];

  @IsOptional() @IsString()
  terms?: string;

  @IsOptional() @IsBoolean()
  isActive?: boolean;
}

export class TermsTemplateDto {
  @IsString() @MinLength(2) @MaxLength(150)
  name!: string;

  @IsString() @MinLength(2)
  body!: string;

  @IsOptional() @IsBoolean()
  isDefault?: boolean;

  @IsOptional() @IsBoolean()
  isActive?: boolean;

  /**
   * The days the terms are valid (owner, 2026-12-15), `yyyy-mm-dd`. Left out = unchanged, so the
   * list's Default / Archive / Restore buttons, which send only the four fields above, keep them;
   * null or '' = cleared.
   */
  @IsOptional() @Transform(({ value }) => (value === '' ? null : value)) @IsRealDate({ message: 'Invalid valid-from date' })
  validFrom?: string | null;

  @IsOptional() @Transform(({ value }) => (value === '' ? null : value)) @IsRealDate({ message: 'Invalid valid-to date' })
  validTo?: string | null;
}

/** ช่องกรองที่ยังไม่ได้เลือกจะถูกส่งมาเป็นค่าว่าง — แปลงเป็น undefined ก่อนตรวจ */
const EmptyToUndefined = () => Transform(({ value }) => (value === '' || value === null ? undefined : value));

export class ListQueryDto {
  @IsOptional() @EmptyToUndefined() @IsString() search?: string;
  @IsOptional() @EmptyToUndefined() @IsString() agencyId?: string;
  @IsOptional() @EmptyToUndefined() @IsString() projectId?: string;
  @IsOptional() @EmptyToUndefined() @IsString() promotionType?: string;
  @IsOptional() @EmptyToUndefined() @IsString() status?: string;
  @IsOptional() @EmptyToUndefined() @IsRealDate() startFrom?: string;
  @IsOptional() @EmptyToUndefined() @IsRealDate() endTo?: string;
  @IsOptional() @EmptyToUndefined() @IsString() sortBy?: string;
  @IsOptional() @EmptyToUndefined() @IsString() sortDir?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) limit?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) offset?: number;
}
