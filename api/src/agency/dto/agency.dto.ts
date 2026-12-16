import {
  IsArray,
  IsBoolean,
  IsEmail,
  IsEnum,
  IsIn,
  IsInt,
  IsLatitude,
  IsLongitude,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';
import { IsRealDate } from '../../common/is-real-date';
import { AgencyLevel, AgencyStatus } from '@prisma/client';

export class CreateAgencyDto {
  @IsOptional()
  @IsString()
  code?: string; // ว่างได้ — service จะ gen ให้อัตโนมัติ

  @IsString()
  name!: string;

  @IsOptional()
  @IsString()
  status?: string; // active / inactive

  @IsOptional()
  @IsString()
  type?: string;

  @IsOptional()
  @IsEnum(AgencyLevel)
  level?: AgencyLevel;

  @IsOptional()
  @IsString()
  province?: string;

  @IsOptional()
  @IsString()
  zone?: string;

  @IsOptional()
  @IsString()
  ownerName?: string;

  @IsOptional()
  @IsString()
  managerName?: string;

  @IsOptional()
  @IsString()
  phone?: string;

  @IsOptional()
  @IsEmail()
  email?: string;

  @IsOptional()
  @IsString()
  taxId?: string; // เลขผู้เสียภาษี/บัตรประชาชน — ต้องไม่ซ้ำ

  @IsOptional()
  @IsString()
  lineId?: string;

  @IsOptional()
  @IsString()
  whatsapp?: string;

  /** WeChat id or link (owner, 2026-12-15) - shown with its logo on the Activity Plan. */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  wechat?: string;

  @IsOptional()
  @IsString()
  lineOa?: string;

  @IsOptional()
  @IsString()
  communicationPreference?: string;

  @IsOptional()
  @IsString()
  tier?: string; // platinum/gold/silver/bronze/new

  @IsOptional()
  @IsString()
  pipelineStage?: string; // new/prospect/onboarding/active/grade_a/at_risk/inactive

  @IsOptional()
  @IsLatitude()
  latitude?: number;

  @IsOptional()
  @IsLongitude()
  longitude?: number;

  @IsOptional()
  @IsString()
  address?: string;

  @IsOptional()
  @IsString()
  website?: string;

  @IsOptional()
  @IsString()
  locationLink?: string;

  @IsOptional()
  @IsString()
  remark?: string;

  @IsOptional()
  @IsString()
  originalMessage?: string;

  @IsOptional()
  profileData?: Record<string, unknown>;

  @IsOptional()
  @IsString()
  classification?: string;

  @IsOptional()
  @IsString()
  gradeQuality?: string;

  @IsOptional()
  @IsString()
  gradeRelationship?: string;

  @IsOptional()
  @IsString()
  priority?: string;

  @IsOptional()
  @IsString()
  source?: string;

  @IsOptional()
  @IsString()
  tags?: string;

  // Agreement
  @IsOptional()
  @IsBoolean()
  agreementActive?: boolean;

  @IsOptional()
  @IsRealDate()
  agreementStartDate?: string;

  @IsOptional()
  @IsRealDate()
  agreementExpiry?: string;

  // Commission (PR 1): validated and permission-checked in AgencyService.checkAgencyRate
  @IsOptional()
  @IsIn(['company', 'freelance'])
  agencyType?: string | null;

  @IsOptional()
  @IsNumber()
  commissionRatePct?: number | null;

  /**
   * An online agency (owner, 2026-12-15). Beside the type, not a third one, and not part of the
   * commission rule: whoever may edit the agency may set it. Promotions can go to every online agency.
   */
  @IsOptional()
  @IsBoolean()
  isOnline?: boolean;

  // Sales performance
  @IsOptional()
  @IsBoolean()
  sellsOurProjects?: boolean;

  @IsOptional()
  @IsRealDate()
  lastSaleDate?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  lastUnitsSold?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  totalUnitsSold?: number;

  // Office & team
  @IsOptional()
  @IsBoolean()
  physicalOffice?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  numSalesAgents?: number;

  // Marketing
  @IsOptional()
  @IsBoolean()
  advertisesOurProjects?: boolean;

  @IsOptional()
  @IsBoolean()
  paidAds?: boolean;

  // Social media
  @IsOptional()
  @IsString()
  facebook?: string;

  @IsOptional()
  @IsString()
  instagram?: string;

  @IsOptional()
  @IsString()
  tiktok?: string;

  @IsOptional()
  @IsString()
  linkedin?: string;

  @IsOptional()
  @IsString()
  otherSocial?: string;

  // Both columns already existed (YouTube is filled by the Venio import, the logo by nobody) but the
  // forms could not send them: the whitelist answers 400 for a field it does not list (2026-12-10).
  @IsOptional()
  @IsString()
  youtube?: string;

  /** The agency's logo: a URL from POST /agencies/photos/upload. */
  @IsOptional()
  @IsString()
  logo?: string;

  @IsOptional()
  @IsString()
  marketingMaterials?: string;

  @IsOptional()
  @IsString()
  promotions?: string;

  @IsOptional()
  @IsString()
  groupChatLink?: string;

  // Specialisation
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  propertyTypes?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  mainProjects?: string[];

  // Visit cadence
  @IsOptional()
  @IsNumber()
  @Min(0)
  visitFrequency?: number;

  // Assignment & workflow
  @IsOptional()
  @IsString()
  assignedCloserId?: string;

  @IsOptional()
  @IsString()
  approvalStatus?: string;

  // ── หัวข้อ 3-6 ที่บังคับตอนสร้างใหม่ ──
  @IsOptional()
  @IsBoolean()
  isNewAgency?: boolean;

  @IsOptional()
  @IsString()
  officeType?: string; // physical_office | booth | non_physical

  @IsOptional()
  @IsArray()
  photos?: { url: string; name?: string }[];

  @IsOptional()
  @IsString()
  existingRelationship?: string; // have | no_have
}

export class UpdateAgencyDto extends CreateAgencyDto {
  @IsOptional()
  @IsString()
  declare code: string;

  @IsOptional()
  @IsString()
  declare name: string;

  @IsOptional()
  @IsEnum(AgencyStatus)
  status?: AgencyStatus;

  @IsOptional()
  @IsString()
  agencyScore?: string;
}
