/**
 * One shared way to attach a file to anything (owner, 2026-10-02 — stage 2 of management's 137).
 *
 * Counted exactly: the document asks for a file or a photo on 17 lines. Twelve say "attach a photo
 * or a file" outright; five more ask for it in other words — a copy of the reservation, the
 * contract, the customer's papers, an uploaded memo, a photo of the item bought. Two of the
 * seventeen already worked (campaign promotions, training). The system had EIGHT separate ways of
 * doing it — some a `Json` column, some a table of their own — which is why every new screen
 * started from nothing.
 *
 * This is the shared one. Files go to private storage and are read back through an auth-gated proxy,
 * never a public link. Existing attachment code is deliberately left alone: it works, and migrating
 * live files is a risk that buys nothing. New places use this.
 */

export const ATTACH_MAX_MB = 20;
export const ATTACH_MAX_PER_RECORD = 20;

/** The kinds of record that may carry attachments. Anything else is refused by name. */
export const ATTACHABLE = [
  'visit_plan',           // a planned visit or call
  'agency_promotion',     // a promotion offered to one agency
  'promotion_template',   // the reusable wording
  'task',                 // a task or reminder
  'conversation_log',     // a logged conversation
  'expense',              // an expense claim — the receipt and anything else supporting it
  'document',             // a document record (memo, agreement, letter)
  'notification_template',// the wording of an automatic reminder
  'booking',              // a deal: the reservation form, the contract, the customer's papers
  'advertising_request',  // FR16 - the artwork, the quote, the proof of posting
  'sale_assessment',      // FRS 2026-10-19 FR-05 - the evidence behind a rating
  // A reusable SET OF TERMS (owner, 2026-11-17). Distinct from `promotion_template` above, which
  // is the reusable set of offers: the two live side by side on one page and only the offers one
  // could carry a file, so the policy page a set of terms came from had nowhere to be kept.
  // Manager-only, like the other two promotion records - it falls through to the final refusal in
  // `assertCanTouch`, which is right for master data that belongs to nobody in particular.
  'promotion_terms_template',
  // A marketing material request (2026-11-18): the agency's letter asking for it, and the signed
  // note or photo that proves it was handed over - without which it cannot be marked Delivered.
  'material_request',
  // An approval request (2026-11-18): the quote, the photo, the paper behind what is being asked.
  // Between the people on it only - see approvals/approval-request.rules.ts.
  'approval_request',
  // A leave request (2026-11-18): the medical certificate behind a sick leave, and the like.
  'leave_request',
  // An ad draft in the Marketing Center (2026-11-27, Meta phase 3): the image each ad will show.
  // Marketing staff and managers only - see marketing-center/marketing-plan.rules.ts.
  'ad_draft',
  // A creative in the Marketing Center library (2026-11-27, phase 5): its images and videos.
  'creative_asset',
  // Company Documents and Meetings on the Management page (owner, 2026-11-30): the files of a
  // document, and the attachments of a meeting. Everybody signed in reads them; management writes
  // - the one rule in common/mgmt-records-access.ts, shared with the records themselves.
  'company_document',
  'meeting',
  // Materials inventory (#34, owner 2026-12-15: "photos"): an item of the media list, one asset of
  // the asset register, and a damage write-off (its stock_transactions row). Everybody reads them
  // as they read stock; changing them follows the record - see inventory/materials-inventory.rules.ts.
  'posm_item',
  'inventory_asset',
  'inventory_damage',
  // A Marketing Content Planner item (owner, 2026-12-30: "we need to add photos and content"): its
  // photos, the design files and anything else for it. The planner's own people - marketing staff,
  // managers and the people on the item - see marketing-content/marketing-content.rules.ts.
  'marketing_content',
  // NOT help_request: it already has its own uploader with an auth-checked download, and two ways
  // to attach a file to one record is worse than one. What it was missing - WHO attached the file
  // and WHEN (FR-05) - is now stamped on its own attachment entries instead.
] as const;
export type Attachable = (typeof ATTACHABLE)[number];

export function isAttachable(v: unknown): v is Attachable {
  return typeof v === 'string' && (ATTACHABLE as readonly string[]).includes(v);
}

/** Management roles see every record, so they see every attachment on it. */
const MANAGER_ROLES = ['manager', 'super_admin', 'admin', 'closer'];
export const isAttachManager = (role?: string | null) => !!role && MANAGER_ROLES.includes(role);

/**
 * The files of a task, for somebody the management shortcut above did not let in: the people on it,
 * by EMPLOYEE id, and whoever created it, by USER id (a non-manager assigner - Agency Support -
 * creates a task with files and must be able to attach them and read them back, 2026-11-30).
 * AttachmentsService asks this, and so does the Attach button on the task lists
 * (management/task-quick.rules.ts), so the button and the 403 cannot disagree.
 */
export function onTaskForFiles(
  actor: { userId?: string | null; employeeId?: string | null },
  task: { assignedToId?: string | null; assigneeIds?: string[] | null; createdById?: string | null },
): boolean {
  const assignee = !!actor.employeeId
    && (task.assignedToId === actor.employeeId || (task.assigneeIds ?? []).includes(actor.employeeId));
  const creator = !!actor.userId && !!task.createdById && task.createdById === actor.userId;
  return assignee || creator;
}

export interface AttachActor {
  userId: string;
  role?: string | null;
  employeeId?: string | null;
  /**
   * Both roles as they arrived, for rules that use `can()` (either role grants). `role` above is
   * already collapsed to one, which is right for the manager shortcut and loses the other role.
   * Optional: an actor built without them is judged on `role` alone.
   */
  permanentRole?: string | null;
  activeRole?: string | null;
}

/**
 * Who may delete one: whoever uploaded it, or a manager. Deliberately narrower than who may upload,
 * because a file someone else attached is their evidence, not yours.
 */
export function deleteError(
  actor: AttachActor,
  uploadedById: string | null | undefined,
  // Who counts as management for THIS kind of record. The default counts a closer; the two
  // request kinds pass their own narrower list (attachments.service.ts, SELF_GOVERNED).
  isManager: (role?: string | null) => boolean = isAttachManager,
): string | null {
  if (isManager(actor.role)) return null;
  if (uploadedById && uploadedById === actor.userId) return null;
  return 'You can only remove a file you attached yourself';
}

/** A file name safe to store and to send back: no path separators, no control characters, ASCII. */
export function safeName(raw: string | null | undefined): string {
  const base = String(raw ?? 'file').split(/[\\/]/).pop() ?? 'file';
  const clean = base
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[^\w.\- ]+/g, '_')   // non-ASCII names have broken the Cloud Run build before
    .replace(/_{2,}/g, '_')
    .trim();
  return (clean || 'file').slice(0, 120);
}

export function sizeError(bytes: number): string | null {
  if (!bytes) return 'The file is empty';
  if (bytes > ATTACH_MAX_MB * 1024 * 1024) return `Each file must be under ${ATTACH_MAX_MB} MB`;
  return null;
}

export function countError(existing: number): string | null {
  return existing >= ATTACH_MAX_PER_RECORD
    ? `Up to ${ATTACH_MAX_PER_RECORD} files per record`
    : null;
}
