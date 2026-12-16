import {
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsLatitude,
  IsLongitude,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  ValidateNested,
} from 'class-validator';
import { IsRealDate } from '../../common/is-real-date';
import { Type } from 'class-transformer';
import { CallConfirmResult, VisitStatus } from '@prisma/client';
import { WORKFLOW_TEMPLATES } from '../visit-workflow.service';
import { CALL_OR_TEXT } from '../../common/call-or-text';

export class CallConfirmDto {
  @IsEnum(CallConfirmResult)
  result!: CallConfirmResult;

  @IsOptional()
  @IsString()
  note?: string;

  @IsOptional()
  @IsRealDate()
  rescheduledTo?: string; // YYYY-MM-DD — ถ้า result = rescheduled
}

export class CreatePlanDto {
  @IsString()
  agencyId!: string;

  @IsString()
  employeeId!: string;

  @IsRealDate()
  planDate!: string;

  @IsOptional()
  @IsString()
  note?: string;

  @IsOptional()
  @IsString()
  actionType?: string;

  // #routine-visit-redesign — proper multi-select Purpose, independent of actionType.
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  purpose?: string[];

  @IsOptional()
  @IsString()
  customerType?: string;

  @IsOptional()
  @IsString()
  requestDetails?: string;

  @IsOptional()
  @IsIn(['high', 'medium', 'low'])
  priority?: string;

  @IsOptional()
  @IsBoolean()
  isRecurring?: boolean;

  @IsOptional()
  @IsIn(['weekly', 'monthly'])
  recurringFreq?: string;

  @IsOptional()
  @IsRealDate()
  recurringUntil?: string;

  // The category. Optional to the validator so the refusal is the service's own words: a new plan
  // without one is refused by VisitService.createPlan (owner, 2026-12-15; plan-category.rules.ts).
  @IsOptional()
  @IsIn(Object.keys(WORKFLOW_TEMPLATES))
  workflowTemplate?: string;

  /**
   * Call or text, chosen on the plan form (owner, 2026-11-30). Only 'call' | 'text'; VisitService
   * refuses it on a plan that is not Call / Text, and refuses a Call / Text plan without it (2026-12-15).
   */
  @IsOptional()
  @IsIn(CALL_OR_TEXT as unknown as string[], { message: 'plannedCommunicationType must be call or text' })
  plannedCommunicationType?: string;

  /** #activity-report-time — scheduled time of day, "HH:MM" (24h). Optional; see UpdatePlanInfoDto. */
  @IsOptional()
  @Matches(/^(|([01]\d|2[0-3]):[0-5]\d)$/, { message: 'planTime must be HH:MM (24-hour), or empty' })
  planTime?: string;
}

export class UpdatePlanStatusDto {
  @IsEnum(VisitStatus)
  status!: VisitStatus;

  @IsOptional()
  @IsString()
  note?: string;
}

export class CheckinDto {
  @IsOptional()
  @IsLatitude()
  latitude?: number;

  @IsOptional()
  @IsLongitude()
  longitude?: number;

  @IsOptional()
  @IsNumber()
  accuracy?: number; // ความแม่นยำ GPS (เมตร)

  @IsOptional()
  @IsBoolean()
  isMock?: boolean; // client แจ้งว่าตรวจพบ mock location

  @IsOptional()
  @IsString()
  contactName?: string;

  @IsOptional()
  @IsString()
  contactPosition?: string;

  @IsOptional()
  @IsString()
  contactPhone?: string;
}

// #routine-visit-redesign
export class UnableToCheckinDto {
  @IsString()
  @IsNotEmpty()
  reason!: string;
}

// #visit-agency-redesign — Cancel Plan: cancel a planned visit (with a mandatory reason) BEFORE
// check-in. Distinct from Unable-to-Check-in (which routes through Next Action).
export class CancelPlanDto {
  @IsString()
  @IsNotEmpty()
  reason!: string;
}

// #call-text-redesign — record the Call / Text activity (method + platform). "Others" requires the
// free-text specifier (enforced in the service against the plan's chosen type/platform list).
export class SetCommunicationDto {
  @IsIn(['call', 'text'])
  communicationType!: string;

  @IsString()
  @IsNotEmpty()
  communicationPlatform!: string;

  @IsOptional()
  @IsString()
  communicationPlatformOther?: string;
}

// #call-text-redesign — Unable to Call / Text (distinct from Cancel Plan): mandatory reason, then
// routes to Next Action → Cancelled (marks the Matrix C cell ✕).
export class CallTextUnableDto {
  @IsString()
  @IsNotEmpty()
  reason!: string;
}

// #call-text-redesign — the single Call / Text Next Action mechanism: task + mandatory due date.
export class CallTextNextActionDto {
  @IsString()
  @IsNotEmpty()
  type!: string;

  @IsRealDate()
  at!: string;

  /** The time of the follow-up, "HH:MM" (owner, 2026-12-08). Required: the service says so in words. */
  @IsOptional()
  @IsString()
  time?: string;
}

// #routine-visit-redesign — edit Purpose/Planning Notes on an already-created plan from within
// the workflow's Plan stage (Matrix already sets these at creation; this covers completing/fixing
// them afterward, since nothing existing supports updating them post-creation).
export class UpdatePlanInfoDto {
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  purpose?: string[];

  @IsOptional()
  @IsString()
  note?: string;

  /**
   * #activity-report-time — the scheduled time of day, "HH:MM" (24h) or '' to clear it. Validated
   * here rather than trusted, because this string is printed straight onto a management report:
   * anything that is not a real time on the clock would be read as one.
   */
  @IsOptional()
  @Matches(/^(|([01]\d|2[0-3]):[0-5]\d)$/, { message: 'planTime must be HH:MM (24-hour), or empty' })
  planTime?: string;

  /** Change the plan-time Call / Text choice from the Plan stage (2026-11-30). Same rule as CreatePlanDto. */
  @IsOptional()
  @IsIn(CALL_OR_TEXT as unknown as string[], { message: 'plannedCommunicationType must be call or text' })
  plannedCommunicationType?: string;
}

export class RescheduleDto {
  @IsString()
  reason!: string; // เหตุผลที่เลื่อน

  @IsOptional()
  @IsRealDate()
  newDate?: string; // วันใหม่ (ถ้าไม่ใส่ = เลื่อนแบบ postponed)
}

export class FollowUpDto {
  @IsString()
  title!: string;

  @IsOptional()
  @IsString()
  detail?: string;

  @IsOptional()
  @IsRealDate()
  dueDate?: string;

  @IsOptional()
  @IsString()
  assigneeId?: string;
}

/** One other person who was at the visit (owner, 2026-10-05). */
export class AttendeeDto {
  @IsString()
  employeeId!: string;

  @IsOptional()
  @IsString()
  role?: string;
}

/**
 * The follow-up a report must end with (owner, 2026-12-08). Only the shape is checked here: what is
 * missing or too early is answered by followUpProblem(), in one sentence the seller can act on.
 */
export class ReportFollowUpDto {
  @IsOptional()
  @IsString()
  type?: string;

  @IsOptional()
  @IsString()
  date?: string;

  @IsOptional()
  @IsString()
  time?: string;
}

export class ReportDto {
  @IsArray()
  @IsString({ each: true })
  purposes!: string[];

  /**
   * Who else attended besides the plan's salesperson (owner, 2026-10-05).
   *
   * Left out entirely means "do not touch the list" — a caller that knows nothing about attendees
   * must not clear one somebody filled in. An empty array means "nobody else was there".
   */
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => AttendeeDto)
  attendees?: AttendeeDto[];

  @IsOptional()
  @IsString()
  visitType?: string;

  @IsOptional()
  @IsString()
  summary?: string;

  @IsOptional()
  @IsString()
  conversation?: string;

  @IsOptional()
  @IsString()
  problems?: string;

  @IsOptional()
  @IsString()
  actionPlan?: string;

  @IsOptional()
  @IsIn(['high', 'medium', 'low'])
  interestLevel?: string;

  @IsOptional()
  @IsNumber()
  newLeads?: number;

  @IsOptional()
  @IsRealDate()
  nextVisitDate?: string;

  /** Required while the plan is still open; a finished report may be corrected without one. */
  @IsOptional()
  @ValidateNested()
  @Type(() => ReportFollowUpDto)
  followUp?: ReportFollowUpDto;

  // #call-text-redesign — Recipient Name (mandatory for the Call / Text report; validated in service).
  @IsOptional()
  @IsString()
  recipientName?: string;
}
