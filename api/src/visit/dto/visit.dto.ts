import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  Min,
  Max,
  IsLatitude,
  IsLongitude,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
} from 'class-validator';
import { CallConfirmResult, VisitStatus } from '@prisma/client';
import { WORKFLOW_TEMPLATES } from '../visit-workflow.service';
import { ACTIVITY_KINDS } from '../activity-kinds';

export class CallConfirmDto {
  @IsEnum(CallConfirmResult)
  result!: CallConfirmResult;

  @IsOptional()
  @IsString()
  note?: string;

  @IsOptional()
  @IsDateString()
  rescheduledTo?: string; // YYYY-MM-DD — ถ้า result = rescheduled
}

export class CreatePlanDto {
  // #activity-overhaul — optional ONLY for activityKind=new_agency, which names the agency instead
  // (the service refuses a plan with neither).
  @IsOptional()
  @IsString()
  agencyId!: string;

  @IsOptional()
  @IsString()
  newAgencyName?: string;

  @IsOptional()
  @IsString()
  newAgencyPhone?: string;

  @IsString()
  employeeId!: string;

  @IsDateString()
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
  @IsIn(['daily', 'weekly', 'monthly', 'custom'])
  recurringFreq?: string;

  @IsOptional()
  @IsDateString()
  recurringUntil?: string;

  // #activity-overhaul — "custom" = every N days.
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(365)
  recurrenceIntervalDays?: number;

  // #activity-overhaul — the activity's own type; implies the workflow template (+ call/text channel).
  @IsOptional()
  @IsIn([...ACTIVITY_KINDS])
  activityKind?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  participantEmployeeIds?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  coUserIds?: string[];

  @IsOptional()
  @IsString()
  startTime?: string; // "HH:mm"

  @IsOptional()
  @IsString()
  closerEmployeeId?: string;

  @IsOptional()
  @IsString()
  customerLeadId?: string;

  @IsOptional()
  @IsString()
  customerName?: string;

  /** private photo/file refs returned by POST /visit-records/photos */
  @IsOptional()
  @IsArray()
  attachments?: Record<string, unknown>[];

  @IsOptional()
  @IsString()
  previousPlanId?: string;

  // #PHASE3A — optional at creation; omitted/null preserves templateFor()'s existing inference.
  @IsOptional()
  @IsIn(Object.keys(WORKFLOW_TEMPLATES))
  workflowTemplate?: string;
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

  @IsDateString()
  at!: string;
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
}

export class RescheduleDto {
  @IsString()
  reason!: string; // เหตุผลที่เลื่อน

  @IsOptional()
  @IsDateString()
  newDate?: string; // วันใหม่ (ถ้าไม่ใส่ = เลื่อนแบบ postponed)
}

export class FollowUpDto {
  @IsString()
  title!: string;

  @IsOptional()
  @IsString()
  detail?: string;

  @IsOptional()
  @IsDateString()
  dueDate?: string;

  @IsOptional()
  @IsString()
  assigneeId?: string;
}

export class ReportDto {
  @IsArray()
  @IsString({ each: true })
  purposes!: string[];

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
  @IsDateString()
  nextVisitDate?: string;

  // #call-text-redesign — Recipient Name (mandatory for the Call / Text report; validated in service).
  @IsOptional()
  @IsString()
  recipientName?: string;
}

// #activity-overhaul
export class SetActivityKindDto {
  @IsIn([...ACTIVITY_KINDS])
  activityKind!: string;
}

export class PlanExtrasDto {
  @IsOptional() @IsArray() @IsString({ each: true })
  participantEmployeeIds?: string[];

  @IsOptional() @IsArray() @IsString({ each: true })
  coUserIds?: string[];

  @IsOptional() @IsIn(['none', 'one', 'several'])
  projectsShownMode?: 'none' | 'one' | 'several';

  @IsOptional() @IsArray() @IsString({ each: true })
  projectsShownIds?: string[];

  @IsOptional() @IsString()
  startTime?: string | null;
}
