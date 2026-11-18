/**
 * The start form of a workflow, and the body POST /workflows/instances takes from it — no React, so
 * the API's jest specs can run it. The fields themselves are components/workflow/WorkflowStartFields.
 *
 * Every id here is of a stated kind: staff are EMPLOYEE ids (Task.assignedToId is an employee id),
 * a customer is a CustomerLead id, an agency an Agency id.
 */

export interface StaffOption { id: string; name: string; code?: string; isActive?: boolean }
export interface StartPick { id: string; name: string; code?: string }

export type SubjectType = '' | 'customer' | 'employee' | 'agency';
export interface StartForm {
  name: string;
  subjectType: SubjectType;
  subject: StartPick | null;
  staff: StaffOption[];
  agency: StartPick | null;
}
export const EMPTY_START: StartForm = { name: '', subjectType: '', subject: null, staff: [], agency: null };

/** What a workflow can be FOR (server: SUBJECT_TYPES in workflow.service.ts). */
export const SUBJECT_KINDS = ['customer', 'employee', 'agency'] as const;

/** The body POST /workflows/instances takes, from the form. */
export function startPayload(f: StartForm) {
  const agencyId = f.agency?.id ?? (f.subjectType === 'agency' ? f.subject?.id : undefined);
  return {
    name: f.name.trim() || undefined,
    entityType: f.subjectType && f.subject ? f.subjectType : 'general',
    entityId: f.subjectType && f.subject ? f.subject.id : undefined,
    assigneeIds: f.staff.map((s) => s.id),
    agencyId,
  };
}

/** Where the shared Create Workflow dialog was opened from — the props its callers pass. */
export interface DialogContext {
  entityType: string; entityId?: string; entityName?: string; agencyId?: string; agencyName?: string;
}

const isKind = (t: string) => (SUBJECT_KINDS as readonly string[]).includes(t);
const LINKED_AGENCY = 'Agency on this record';

/**
 * The start fields, filled in from where the dialog was opened (owner, 2026-11-18):
 *   agency page        the agency is what the workflow is for, and so the agency taking part
 *   customer page      the customer (a CustomerLead id) is what it is for; the customer's agency takes part
 *   staff (SellerCard) the staff member (an EMPLOYEE id) is what it is for
 *   appointment, deal  not one of the three kinds: nothing is chosen as "for", the record's agency
 *                      takes part, and the workflow stays linked to the record (see dialogPayload)
 * The staff to tag are never pre-filled: the person starting it chooses who follows it.
 */
export function initialStart(ctx: DialogContext): StartForm {
  const name = ctx.entityName ?? '';
  if (isKind(ctx.entityType) && ctx.entityId) {
    const subject = { id: ctx.entityId, name: ctx.entityName || ctx.entityId };
    if (ctx.entityType === 'agency') return { ...EMPTY_START, name, subjectType: 'agency', subject, agency: null };
    const agency = ctx.entityType === 'customer' && ctx.agencyId
      ? { id: ctx.agencyId, name: ctx.agencyName || LINKED_AGENCY } : null;
    return { ...EMPTY_START, name, subjectType: ctx.entityType as SubjectType, subject, agency };
  }
  return {
    ...EMPTY_START, name,
    agency: ctx.agencyId ? { id: ctx.agencyId, name: ctx.agencyName || LINKED_AGENCY } : null,
  };
}

/**
 * The body for POST /workflows/instances from the dialog — the Workflow page's own (startPayload).
 * One addition: a workflow opened from an appointment or a deal, with nothing chosen as what it is
 * for, stays linked to that record as before (entityType appointment/deal + its id), instead of
 * becoming "general".
 */
export function dialogPayload(form: StartForm, ctx: DialogContext) {
  const body = startPayload(form);
  if (!form.subjectType && !isKind(ctx.entityType) && ctx.entityType && ctx.entityId) {
    return { ...body, entityType: ctx.entityType, entityId: ctx.entityId };
  }
  return body;
}
