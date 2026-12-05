import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsEnum, IsIn, IsOptional, IsString, Matches, MaxLength, ValidateIf } from 'class-validator';
import { IsRealDate } from '../../common/is-real-date';
import { TaskPriority, TaskType } from '@prisma/client';

export class CreateTaskDto {
  @IsString()
  @MaxLength(200)
  title!: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsRealDate()
  dueDate?: string;

  @IsOptional()
  @IsEnum(TaskPriority)
  priority?: TaskPriority;

  @IsOptional()
  @IsEnum(TaskType)
  type?: TaskType;

  @IsOptional()
  @IsString()
  assignedToId?: string;

  // FR10 - the record this task was raised from, so it can be listed there and opened from it.
  @IsOptional()
  @IsString()
  customerLeadId?: string;

  @IsOptional()
  @IsString()
  depositId?: string;

  @IsOptional()
  @IsString()
  onboardingId?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  assigneeIds?: string[];


  @IsOptional()
  @IsString()
  agencyId?: string;

  @IsOptional()
  @IsString()
  visitPlanId?: string;

  @IsOptional()
  @IsString()
  tag?: string;

  @IsOptional()
  @IsString()
  customerName?: string;

  @IsOptional()
  @IsBoolean()
  isRecurring?: boolean;

  @IsOptional()
  @IsIn(['daily', 'weekly'])
  recurringFreq?: string;

  @IsOptional()
  @IsRealDate()
  recurringUntil?: string;

  /** Bangkok "HH:mm" the task is for; its people are rung then (owner, 2026-12-05). */
  @IsOptional()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: 'The time must be HH:mm' })
  dueTime?: string;
}

export class UpdateTaskDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  title?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsRealDate()
  dueDate?: string;

  @IsOptional()
  @IsEnum(TaskPriority)
  priority?: TaskPriority;

  @IsOptional()
  @IsEnum(['pending', 'in_progress', 'done', 'overdue', 'cancelled'])
  status?: 'pending' | 'in_progress' | 'done' | 'overdue' | 'cancelled';

  @IsOptional()
  @IsString()
  assignedToId?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  assigneeIds?: string[];


  @IsOptional()
  @IsString()
  tag?: string;

  @IsOptional()
  @IsString()
  reason?: string;

  @IsOptional()
  @IsString()
  customerName?: string;

  /** Bangkok "HH:mm", or null / "" to clear it (owner, 2026-12-05). */
  @IsOptional()
  @ValidateIf((_, v) => v !== null && v !== '')
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: 'The time must be HH:mm' })
  dueTime?: string | null;
}

/** How many tasks one bulk request may change. The page sends larger selections in chunks of this. */
export const BULK_TASK_MAX = 100;

/**
 * Close or cancel several tasks at once (requested 2026-12-03, Tasks & Reminders: "ปิด / ยกเลิก
 * task ทีละหลายรายการ"). Only the two moves people asked for - Done and Cancelled - and each task
 * still goes through PATCH /tasks/:id's own rule; see TaskService.bulkStatus.
 */
export class BulkTaskStatusDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(BULK_TASK_MAX)
  @IsString({ each: true })
  ids!: string[];

  @IsIn(['done', 'cancelled'])
  status!: 'done' | 'cancelled';

  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}
