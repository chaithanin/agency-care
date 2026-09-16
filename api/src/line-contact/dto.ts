import { IsArray, IsBoolean, IsOptional, IsString } from 'class-validator';

export class AddRoleDto {
  @IsString() contactType!: string;
  @IsOptional() @IsString() customerLeadId?: string;
  @IsOptional() @IsString() agencyId?: string;
  @IsOptional() @IsString() employeeId?: string;
  @IsOptional() @IsString() position?: string;
  @IsOptional() @IsString() assignedSellerId?: string;
}

export class AddTagDto {
  @IsArray() ids!: string[];
  @IsString() tag!: string;
}

export class AudienceQueryDto {
  @IsString() audienceType!: string; // sales | customer | agency | all | custom
  @IsOptional() audienceFilter?: Record<string, unknown>;
  @IsOptional() @IsBoolean() includeUnclassified?: boolean;
  @IsOptional() @IsString() broadcastType?: string;
}
