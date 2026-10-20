import { IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

/**
 * Request shapes for /agency-scores (owner, 2026-10-02 — #13.3 batch 2).
 *
 * Create and update described their body with an inline TypeScript type, erased at runtime, and
 * spread it into the database: `createdById` could be overwritten, so a score could be filed under
 * somebody else's name. Only the score's own fields are accepted now.
 */
export class CreateAgencyScoreDto {
  @IsString() agencyId!: string;
  @IsInt() @Min(1) @Max(12) month!: number;
  @IsInt() @Min(2000) @Max(2100) year!: number;
  @IsOptional() @IsInt() @Min(0) @Max(100) visitScore?: number;
  @IsOptional() @IsInt() @Min(0) @Max(100) salesScore?: number;
  @IsOptional() @IsInt() @Min(0) @Max(100) growthScore?: number;
  @IsOptional() @IsInt() @Min(0) @Max(100) riskScore?: number;
  @IsOptional() @IsInt() @Min(0) @Max(100) overallScore?: number;
  @IsOptional() @IsString() @MaxLength(10) grade?: string;
  @IsOptional() @IsString() @MaxLength(4000) notes?: string;
}

/** The agency, month and year of a saved score do not move; only the figures do. */
export class UpdateAgencyScoreDto {
  @IsOptional() @IsInt() @Min(0) @Max(100) visitScore?: number;
  @IsOptional() @IsInt() @Min(0) @Max(100) salesScore?: number;
  @IsOptional() @IsInt() @Min(0) @Max(100) growthScore?: number;
  @IsOptional() @IsInt() @Min(0) @Max(100) riskScore?: number;
  @IsOptional() @IsInt() @Min(0) @Max(100) overallScore?: number;
  @IsOptional() @IsString() @MaxLength(10) grade?: string;
  @IsOptional() @IsString() @MaxLength(4000) notes?: string;
}

export class BulkCalculateDto {
  @IsInt() @Min(1) @Max(12) month!: number;
  @IsInt() @Min(2000) @Max(2100) year!: number;
}
