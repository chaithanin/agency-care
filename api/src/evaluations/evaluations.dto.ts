import { IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

/**
 * Request shapes for /evaluations (owner, 2026-10-02 — #13.3 batch 2).
 *
 * These endpoints described their body with an inline TypeScript type, which is erased when the code
 * runs — so nothing was checked and the whole body went into the database. Update took
 * `Record<string, unknown>`, which meant a caller could rewrite `evaluatedById` and make a review
 * look like somebody else's work. Only the review's own fields are accepted now; who wrote it comes
 * from the signed-in user.
 */
export class CreateEvaluationDto {
  @IsString() employeeId!: string;
  @IsInt() @Min(1) @Max(12) month!: number;
  @IsInt() @Min(2000) @Max(2100) year!: number;
  @IsOptional() @IsInt() @Min(0) @Max(100) kpiScore?: number;
  @IsOptional() @IsInt() @Min(0) @Max(100) behaviorScore?: number;
  @IsOptional() @IsInt() @Min(0) @Max(100) overallScore?: number;
  @IsOptional() @IsString() @MaxLength(10) grade?: string;
  @IsOptional() @IsString() @MaxLength(4000) strengths?: string;
  @IsOptional() @IsString() @MaxLength(4000) improvements?: string;
  @IsOptional() @IsString() @MaxLength(4000) goals?: string;
}

/** The same fields, all optional. The employee, month and year of a saved review do not move. */
export class UpdateEvaluationDto {
  @IsOptional() @IsInt() @Min(0) @Max(100) kpiScore?: number;
  @IsOptional() @IsInt() @Min(0) @Max(100) behaviorScore?: number;
  @IsOptional() @IsInt() @Min(0) @Max(100) overallScore?: number;
  @IsOptional() @IsString() @MaxLength(10) grade?: string;
  @IsOptional() @IsString() @MaxLength(4000) strengths?: string;
  @IsOptional() @IsString() @MaxLength(4000) improvements?: string;
  @IsOptional() @IsString() @MaxLength(4000) goals?: string;
}
