import {
  ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsEnum, IsIn, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, MaxLength, ValidateIf,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { IsRealDate } from '../../common/is-real-date';
import { COMPLETION_MAX } from '../task-completion.rules';
import { TaskPriority, TaskType } from '@prisma/client';
import { TASK_VISIBILITY, TaskVisibility } from '../task-private.rules';
import { ACTIVITY_CHANNELS, ActivityChannel } from '../../common/activity-channel';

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

  /** Who sees it: every manager, or only its maker, the manager above them and the people on it. */
  @IsOptional()
  @IsIn([...TASK_VISIBILITY])
  visibility?: TaskVisibility;

  /** People → Master department it is for; none: the lead person's (task-department.rules.ts). */
  @IsOptional()
  @IsString()
  departmentId?: string;

  /** How it was done, when already known: message | call | meet (common/activity-channel.ts). */
  @IsOptional()
  @IsIn([...ACTIVITY_CHANNELS])
  channel?: ActivityChannel;
}

/**
 * The completion report a person writes when they mark a task done (owner, 2026-12-24): one text since
 * 2026-12-29 ("combine the 2 boxes"); what happened and the result, the two parts of before, are still
 * taken from a page that was not reloaded. Its rule - required, any text that is not only spaces - is
 * task-completion.rules.ts, which answers in plain words; this only keeps the shape at the door.
 */
export class CompletionReportDto {
  @IsOptional()
  @IsString({ message: 'Write the report' })
  @MaxLength(COMPLETION_MAX, { message: `The report can be at most ${COMPLETION_MAX} characters.` })
  text?: string;

  @IsOptional()
  @IsString({ message: 'Write what happened' })
  @MaxLength(COMPLETION_MAX, { message: `"What happened" can be at most ${COMPLETION_MAX} characters.` })
  whatHappened?: string;

  @IsOptional()
  @IsString({ message: 'Write the result' })
  @MaxLength(COMPLETION_MAX, { message: `"Result" can be at most ${COMPLETION_MAX} characters.` })
  result?: string;
}

export class UpdateTaskDto {
  /** Changed only by whoever made the task (task-private.rules.ts). */
  @IsOptional()
  @IsIn([...TASK_VISIBILITY])
  visibility?: TaskVisibility;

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

  /** A cancel's reason, or a note kept with a Done. Not the completion report: that is `completion`. */
  @IsOptional()
  @IsString()
  reason?: string;

  /** Required with status Done, unless the task already has one (task-completion.rules.ts). */
  @IsOptional()
  @ValidateNested()
  @Type(() => CompletionReportDto)
  completion?: CompletionReportDto;

  @IsOptional()
  @IsString()
  customerName?: string;

  /** Bangkok "HH:mm", or null / "" to clear it (owner, 2026-12-05). */
  @IsOptional()
  @ValidateIf((_, v) => v !== null && v !== '')
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: 'The time must be HH:mm' })
  dueTime?: string | null;
}

/** How many people one agency request may be sent to. */
export const TEAM_REQUEST_PEOPLE_MAX = 50;

/**
 * "New request" on Agency Approvals: one task per person, kept together as one request
 * (agency-team-request.rules.ts). The page makes `requestId` when its form opens and sends the same
 * one again when it retries, so a second send reaches only the people the first did not.
 */
export class CreateTeamRequestDto {
  @IsUUID()
  requestId!: string;

  @IsString()
  @IsNotEmpty()
  agencyId!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  title!: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsString()
  tag?: string;

  @IsOptional()
  @IsEnum(TaskPriority)
  priority?: TaskPriority;

  @IsOptional()
  @IsRealDate()
  dueDate?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(TEAM_REQUEST_PEOPLE_MAX)
  @IsString({ each: true })
  assigneeIds!: string[];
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

  /** Done: the one completion report written on every task closed (task-completion.rules.ts). */
  @IsOptional()
  @ValidateNested()
  @Type(() => CompletionReportDto)
  completion?: CompletionReportDto;
}
