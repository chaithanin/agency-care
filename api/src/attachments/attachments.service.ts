import { BadRequestException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { canSeeRequest, canAttachToRequest } from '../approvals/approval-request.rules';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import {
  type AttachActor, type Attachable, countError, deleteError, isAttachManager, onTaskForFiles, safeName, sizeError,
} from './attachments.rules';
import {
  CUSTOMER_DOCUMENT_ENTITIES, RETENTION_YEARS, daysUntilDue, isPastRetention, retentionDueAt,
} from './retention.rules';
// One rule for who may read a visit plan, shared with VisitService.getPlan — see visit-access.ts
// for why the two must not hold separate copies of it.
import { planAccess } from '../visit/visit-access';
// ...and the one way to read the team a team leader leads, shared with the page and the plan's chat.
import { ledEmployeeIdsOf, sightServiceFor, teamOpensPlan } from '../visit/visit-team';
import type { CustomerSightService } from '../common/customer-sight';
// One rule for whose an advertising request is, shared with AdvertisingService.
import { ownsAdRequest } from '../advertising/advertising-access';
// Who may see a marketing material request - the request's own rule, asked rather than copied.
import { canTouchMaterialFiles } from '../material-request/material-request.rules';
import { PLANNER_ROLES } from '../marketing-center/marketing-plan.rules';
import { MARKETING_DEPARTMENT, mayWorkOnContent } from '../marketing-content/marketing-content.rules';
// Company Documents and Meetings: the record's own write rule, asked rather than copied.
import { mayManageRecords } from '../common/mgmt-records-access';
import { AuditService } from '../audit/audit.service';
import { auditQuietly } from '../audit/audit-changes';
import { PRIVATE_TASK_SELECT, maySeeTask, taskViewer } from '../task/task-private.rules';
// Materials inventory photos: the inventory's own rule, asked rather than copied.
import { DAMAGE_REF_TYPE, MATERIALS_FILE_KINDS, type MaterialsFileKind, materialsFileRefusal } from '../inventory/materials-inventory.rules';

/** Record kinds whose own service decides who counts as management; see `assertRecordAccess`. */
// `approval_request` (2026-11-18): a request is between its requester, its approver and the people
// tagged on it. An administrator who is none of those does not see it in a queue, so does not see
// its files either.
// `ad_draft` (2026-11-27): the Marketing Center's own people - marketing staff and managers - and not a closer.
// `company_document` / `meeting` (2026-11-30): everybody reads, and "management" there is
// manager/admin/super_admin or the Agency Support Manager / Businessman POSITION - never a closer.
// `marketing_content` (2026-12-30): the Content Planner's people - marketing staff, managers and the people on the item - not a closer.
const SELF_GOVERNED: readonly string[] = ['advertising_request', 'material_request', 'approval_request', 'ad_draft', 'creative_asset', 'company_document', 'meeting', 'marketing_content'];
/** The Management page's shared records, whose files follow common/mgmt-records-access.ts. */
const MGMT_RECORD_ENTITIES: readonly string[] = ['company_document', 'meeting'];
/**
 * Records whose History shows their files (owner, 2026-12-01: History on every page). Adding or
 * removing a file there is written as ONE row on the record itself - entity = the record's kind,
 * entityId = the record - so the page's and the record's History show it. Other kinds keep the
 * generic `attachment` row on removal only, as before.
 */
export const FILES_IN_RECORD_HISTORY: readonly string[] = ['company_document', 'meeting', 'posm_item', 'inventory_asset'];
/** The kinds whose files may be copied to other records of the same kind (see `copyTo`). */
export const COPYABLE: readonly string[] = ['visit_plan', 'agency_promotion'];
/**
 * The only copies onto a DIFFERENT kind of record. A promotion template's files go out with the
 * promotions made from it (owner, 2026-12-15: "Promotion template. Attach files"). One way only:
 * nothing is ever copied back onto a template.
 */
export const COPY_INTO: Readonly<Record<string, readonly string[]>> = {
  promotion_template: ['agency_promotion'],
};
/**
 * One "Create Visit Plans" request makes at most 300 plans (plan-spread.rules MAX_SPREAD_AGENCIES).
 * A promotion issued to many agencies (up to 500, audience.rules AUDIENCE_CAP) has its file copied
 * in parts of this size by the page (owner, 2026-12-15: "cannot attach file" on Create Promotion).
 */
export const MAX_COPY_TARGETS = 300;
/** Management for those kinds - the same three roles AdvertisingService and the material request rules use. */
const REQUEST_MANAGERS: readonly string[] = ['manager', 'super_admin', 'admin'];

export interface AttachmentRow {
  id: string;
  entity: string;
  entityId: string;
  name: string;
  contentType: string | null;
  size: number;
  uploadedById: string | null;
  uploadedByName?: string | null;
  createdAt: Date;
}

/**
 * Attachments on any record (owner, 2026-10-02). Files live in private storage; the stored path is
 * never handed out, so a file can only be reached through the download endpoint, which checks that
 * you can see the record it hangs off.
 */
@Injectable()
export class AttachmentsService {
  constructor(
    private readonly db: PrismaService,
    private readonly storage: StorageService,
    // Optional so the specs that build this service by hand with two arguments keep working.
    @Optional() private readonly audit?: AuditService,
  ) {}

  /** Built on first use, so the specs that construct this service with two arguments need no third. */
  private sightSvc?: CustomerSightService;
  /**
   * The team each request's person leads, read at most once per request. The controller builds a
   * fresh actor for every request, so keying on that object scopes the memory to the request: copying
   * a file to 300 plans reads the team once, not 300 times. A failed read leaves the team empty, so
   * the person is refused exactly as before; it never opens anything.
   */
  private readonly ledByActor = new WeakMap<AttachActor, Promise<string[]>>();

  private ledOf(actor: AttachActor): Promise<string[]> {
    let led = this.ledByActor.get(actor);
    if (!led) {
      this.sightSvc ??= sightServiceFor(this.db);
      led = ledEmployeeIdsOf(this.sightSvc, {
        id: actor.userId,
        // Either role counts in the shared sight, as it does for the actor everywhere in this file.
        role: actor.permanentRole ?? actor.role,
        activeRole: actor.activeRole ?? actor.role,
        employeeId: actor.employeeId,
      }).catch(() => []);
      this.ledByActor.set(actor, led);
    }
    return led;
  }

  private async assertTaskSeen(actor: AttachActor, taskId: string) {
    const task = await this.db.task.findUnique({ where: { id: taskId }, select: PRIVATE_TASK_SELECT });
    if (task?.privateOwnerId && !maySeeTask(await taskViewer(this.db, actor.userId), task)) {
      throw new ForbiddenException('This task is private');
    }
  }

  /**
   * Can this person see the record the file hangs off? Each kind answers for itself; a manager sees
   * everything. A kind with no rule of its own is refused rather than waved through — a new
   * attachable record must say who may read it before it can carry files.
   *
   * `mode` separates looking from changing. Only `visit_plan` tells them apart so far: a visit
   * attended by someone else is THEIR visit to read and the owner's to change.
   */
  private async assertRecordAccess(
    actor: AttachActor, entity: Attachable, entityId: string, mode: 'read' | 'write',
  ) {
    // The shortcut counts a CLOSER as management, which is right for visits and deals. The two
    // request kinds have their own idea of management - manager, super_admin, admin - and their
    // own rule for everybody else, so for them the shortcut is skipped and the rule below decides.
    // Before this a closer could read and attach files on any advertising or material request,
    // while the request itself answered them "not found".
    // The materials inventory's photos are decided by the inventory's roles before that shortcut:
    // a closer keeps the media list (item photos) but does not keep stock (asset and damage photos).
    if ((MATERIALS_FILE_KINDS as readonly string[]).includes(entity)) {
      return this.assertMaterialsAccess(actor, entity as MaterialsFileKind, entityId, mode);
    }
    if (isAttachManager(actor.role) && !SELF_GOVERNED.includes(entity)) {
      // ... except a task kept private from this manager: its files are as private as it is
      if (entity === 'task') await this.assertTaskSeen(actor, entityId);
      return;
    }
    // Every rule below compares the actor against an owner column, and several of those columns are
    // nullable. Without an id of their own there is nothing to compare, so they reach nothing.
    if (!actor.userId) throw new ForbiddenException('Sign in again to work with files');

    if (entity === 'visit_plan') {
      const plan = await this.db.visitPlan.findUnique({
        where: { id: entityId },
        select: { employeeId: true, attendees: { select: { employeeId: true } } },
      });
      if (!plan) throw new NotFoundException('Plan not found');
      /**
       * The SAME rule `VisitService.getPlan` uses, from visit-access.ts.
       *
       * The two drifted apart twice, and both times the symptom was identical: the page opened and
       * the files panel alone answered 403 — a wall with no way round it. The second time is in the
       * production logs as 29 forbidden requests in two days, on the current revision, because
       * `getPlan` checked only `activeRole === 'sales'` while this refused every internal role
       * except management, the owner and a recorded attendee.
       *
       * They now ask one function, so a future edit cannot reopen the gap. Reading follows the page
       * (an attachment is not more sensitive than the report it is filed against, which that page
       * already shows); WRITING is unchanged and stays with the owner, matching `submitReport`.
       */
      const access = planAccess(actor, plan);
      const allowed = mode === 'read' ? access.read : access.write;
      if (allowed) return;
      // The leader set on a team works on that team's plans, files included, as the page lets them
      // (owner, 2026-12-10). Without this a team leader opened a member's plan and the files panel
      // alone refused them, the same drift as above. The team is read only now, after their own
      // claim has said no, and once per request (see `ledOf`).
      if (await teamOpensPlan(actor, plan, mode, () => this.ledOf(actor))) return;
      throw new ForbiddenException(access.refusal ?? 'This is not your plan');
    }
    if (entity === 'task') {
      const task = await this.db.task.findUnique({
        where: { id: entityId }, select: { assignedToId: true, assigneeIds: true, createdById: true },
      });
      if (!task) throw new NotFoundException('Task not found');
      // Assignees are compared by EMPLOYEE id, the creator by USER id: the one rule, shared with the
      // Attach button on the task lists (attachments.rules.ts `onTaskForFiles`).
      if (!onTaskForFiles(actor, task)) throw new ForbiddenException('This task is not yours');
      return;
    }
    if (entity === 'conversation_log') {
      const log = await this.db.conversationLog.findUnique({
        where: { id: entityId }, select: { authorId: true },
      });
      if (!log) throw new NotFoundException('Conversation log not found');
      if (log.authorId !== actor.userId) throw new ForbiddenException('This is not your log');
      return;
    }
    if (entity === 'expense') {
      const expense = await this.db.expenseReport.findUnique({
        where: { id: entityId }, select: { employeeId: true },
      });
      if (!expense) throw new NotFoundException('Expense not found');
      // Only the person who filed it. Approvers are managers, who are already through above.
      if (!actor.employeeId || expense.employeeId !== actor.employeeId) {
        throw new ForbiddenException('This is not your expense');
      }
      return;
    }
    if (entity === 'document') {
      const doc = await this.db.documentRecord.findUnique({
        where: { id: entityId }, select: { employeeId: true, createdById: true },
      });
      if (!doc) throw new NotFoundException('Document not found');
      const mine = doc.createdById === actor.userId
        || (!!actor.employeeId && doc.employeeId === actor.employeeId);
      if (!mine) throw new ForbiddenException('This document is not yours');
      return;
    }
    if (entity === 'booking') {
      const booking = await this.db.booking.findUnique({
        where: { id: entityId }, select: { saleId: true, closerId: true, createdById: true },
      });
      if (!booking) throw new NotFoundException('Booking not found');
      // sale, closer and creator are User ids on this model, not employee ids. All three are
      // nullable on imported deals, so the actor's own id must be present before it is compared —
      // otherwise a missing id would match a missing owner and open every unassigned deal.
      const mine = !!actor.userId
        && [booking.saleId, booking.closerId, booking.createdById].includes(actor.userId);
      if (!mine) throw new ForbiddenException('This booking is not yours');
      return;
    }
    if (entity === 'advertising_request') {
      const request = await this.db.advertisingRequest.findUnique({
        where: { id: entityId }, select: { createdById: true },
      });
      if (!request) throw new NotFoundException('Request not found');
      if (REQUEST_MANAGERS.includes(actor.role ?? '')) return;
      // Whoever wrote the request, at every stage: the quote goes on while it is a draft and the
      // proof of posting after it is approved. Managers are already through above.
      if (ownsAdRequest(actor.userId, request)) return;
      throw new ForbiddenException('This request is not yours');
    }
    if (entity === 'material_request') {
      const request = await this.db.materialRequest.findUnique({
        where: { id: entityId }, select: { createdById: true },
      });
      if (!request) throw new NotFoundException('Request not found');
      // Agency Support is a POSITION, not a role, and it is the position that hands the stock
      // over - so it is the position that has the signed delivery note to attach. Deciding this
      // from the role alone would refuse the proof from the one person holding it.
      const employee = actor.employeeId
        ? await this.db.employee.findUnique({ where: { id: actor.employeeId }, select: { position: true } }).catch(() => null)
        : null;
      if (canTouchMaterialFiles({ userId: actor.userId, role: actor.role, position: employee?.position }, request)) return;
      throw new ForbiddenException('This request is not yours');
    }
    if (entity === 'approval_request') {
      const request = await this.db.approvalRequest.findUnique({
        where: { id: entityId }, select: { requesterId: true, approverId: true, ccUserIds: true },
      });
      if (!request) throw new NotFoundException('Request not found');
      // Anybody on the request reads its files; the requester and the approver add to them.
      const ok = mode === 'read' ? canSeeRequest(actor.userId, request) : canAttachToRequest(actor.userId, request);
      if (ok) return;
      throw new ForbiddenException(canSeeRequest(actor.userId, request) ? 'Only the requester or the approver can add files' : 'This request is not yours');
    }
    if (entity === 'leave_request') {
      // Managers are through above (they see the team's leave, LeaveController.list). Anyone else:
      // their own leave only - compared by STAFF id, which is what a leave request carries.
      const leave = await this.db.leaveRequest.findUnique({ where: { id: entityId }, select: { employeeId: true } });
      if (!leave) throw new NotFoundException('Leave request not found');
      if (actor.employeeId && leave.employeeId === actor.employeeId) return;
      throw new ForbiddenException('This leave request is not yours');
    }
    if (entity === 'creative_asset') {
      const c = await this.db.creativeAsset.findUnique({ where: { id: entityId }, select: { id: true } });
      if (!c) throw new NotFoundException('Creative not found');
      if ((PLANNER_ROLES as readonly string[]).includes(actor.role ?? '')) return;
      throw new ForbiddenException('Only marketing staff and managers work with the creative library');
    }
    if (entity === 'marketing_content') {
      const item = await this.db.marketingContentItem.findUnique({ where: { id: entityId }, select: { ownerId: true, designerId: true, approverId: true, createdById: true, taggedIds: true } });
      if (!item) throw new NotFoundException('Content item not found');
      if (mayWorkOnContent({ id: actor.userId, role: actor.permanentRole ?? actor.role, activeRole: actor.activeRole ?? null }, item)) return;
      // the Marketing department is the team whatever its members' role, as on the planner itself (MarketingContentService.inDepartment)
      if (actor.employeeId && (await this.db.employee.count({ where: { id: actor.employeeId, department: { code: MARKETING_DEPARTMENT } } })) > 0) return;
      throw new ForbiddenException('Only the marketing team, managers and the people on this item work with its files');
    }
    if (entity === 'ad_draft') {
      const draft = await this.db.adDraft.findUnique({ where: { id: entityId }, select: { id: true } });
      if (!draft) throw new NotFoundException('Draft not found');
      if ((PLANNER_ROLES as readonly string[]).includes(actor.role ?? '')) return;
      throw new ForbiddenException('Only marketing staff and managers work with ad drafts');
    }
    if (entity === 'company_document' || entity === 'meeting') {
      const rec = entity === 'company_document'
        ? await this.db.companyDocument.findUnique({ where: { id: entityId }, select: { deletedAt: true } })
        : await this.db.meeting.findUnique({ where: { id: entityId }, select: { deletedAt: true } });
      // A deleted record's files go with it, for reading as well as writing.
      if (!rec || rec.deletedAt) throw new NotFoundException(entity === 'meeting' ? 'Meeting not found' : 'Document not found');
      if (mode === 'read') return;
      const ok = await mayManageRecords(this.db, {
        id: actor.userId,
        role: actor.permanentRole ?? actor.role,
        activeRole: actor.activeRole ?? actor.role,
      });
      if (ok) return;
      throw new ForbiddenException('Only management, Agency Support Manager or Businessman can change these files');
    }
    // agency_promotion, promotion_template and notification_template are management records: they
    // belong to nobody in particular, so there is no owner rule to fall back on.
    throw new ForbiddenException('Only a manager can work with files on this record');
  }

  /**
   * An item of the media list, an asset, or a damage write-off (the ledger row marked `inv_damage`).
   * The record must exist; reading follows stock (everybody signed in), changing follows the
   * record's own keepers. The roles are the permanent ones, as the Inventory page decides them.
   */
  private async assertMaterialsAccess(actor: AttachActor, kind: MaterialsFileKind, entityId: string, mode: 'read' | 'write') {
    const found = kind === 'posm_item'
      ? await this.db.posmItem.findUnique({ where: { id: entityId }, select: { id: true } })
      : kind === 'inventory_asset'
      ? await this.db.invAsset.findUnique({ where: { id: entityId }, select: { id: true } })
      : await this.db.stockTransaction.findFirst({ where: { id: entityId, refType: DAMAGE_REF_TYPE }, select: { id: true } });
    if (!found) throw new NotFoundException(kind === 'posm_item' ? 'Item not found' : kind === 'inventory_asset' ? 'Asset not found' : 'Damage record not found');
    if (mode === 'read') return;
    if (!actor.userId) throw new ForbiddenException('Sign in again to work with files');
    // Agency Support is a POSITION, not a role, and it keeps the stock - as on material requests above.
    const employee = actor.employeeId
      ? await this.db.employee.findUnique({ where: { id: actor.employeeId }, select: { position: true } }).catch(() => null)
      : null;
    const refusal = materialsFileRefusal(kind, mode, { userId: actor.userId, role: actor.permanentRole ?? actor.role ?? undefined, position: employee?.position });
    if (refusal) throw new ForbiddenException(refusal);
  }

  /**
   * Customer documents past their retention period (owner, 2026-10-07 — A11: two years from upload,
   * reported for a person to act on).
   *
   * It REPORTS. Nothing here deletes, and nothing schedules a deletion: the existing
   * `DELETE /attachments/:id` is how a person removes one, with the same permission check and the
   * same audit trail as any other removal. A retention sweep that deletes on a timer is one wrong
   * date away from destroying a contract nobody can recover, and it fails silently.
   *
   * Manager-only, because it lists every customer's documents across every deal at once — a wider
   * view than the per-record rules above ever grant.
   */
  async retentionOverdue(actor: AttachActor, now = new Date()) {
    if (!isAttachManager(actor.role)) {
      throw new ForbiddenException('Only a manager can review document retention');
    }
    /**
     * The database filter is deliberately a day GENEROUS, and `isPastRetention` makes the real
     * decision below. Subtracting two years from today is not the exact inverse of adding two years
     * to the upload date across a leap day, so a single rule has to settle the boundary — and it
     * must be the same rule the report prints a due date from, or a row could be listed as overdue
     * beside a due date in the future.
     */
    const cutoff = retentionDueAt(new Date(now.getTime()), -RETENTION_YEARS);
    cutoff.setUTCDate(cutoff.getUTCDate() + 1);
    const candidates = await this.db.attachment.findMany({
      where: { entity: { in: [...CUSTOMER_DOCUMENT_ENTITIES] }, createdAt: { lt: cutoff } },
      orderBy: { createdAt: 'asc' },
      take: 500,
    });
    const rows = candidates.filter((r) => isPastRetention(r.createdAt, now));
    return {
      policy: { years: RETENTION_YEARS, countedFrom: 'upload date', action: 'reported only — a person deletes' },
      entities: [...CUSTOMER_DOCUMENT_ENTITIES],
      total: rows.length,
      // The stored path never leaves the server, here as everywhere else.
      rows: rows.map((r) => ({
        id: r.id, entity: r.entity, entityId: r.entityId, name: r.name,
        size: r.size, uploadedAt: r.createdAt,
        dueAt: retentionDueAt(r.createdAt),
        daysOverdue: -daysUntilDue(r.createdAt, now),
      })),
      note: candidates.length === 500 ? 'Showing the oldest 500 candidates. Clear these and run it again.' : undefined,
    };
  }

  async list(actor: AttachActor, entity: Attachable, entityId: string): Promise<AttachmentRow[]> {
    await this.assertRecordAccess(actor, entity, entityId, 'read');
    const rows = await this.db.attachment.findMany({
      where: { entity, entityId },
      orderBy: { createdAt: 'asc' },
    });
    const userIds = [...new Set(rows.map((r) => r.uploadedById).filter(Boolean))] as string[];
    const users = userIds.length
      ? await this.db.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } })
      : [];
    const nameOf = new Map(users.map((u) => [u.id, u.name]));
    // The stored path is never returned — it is only ever used by download() below.
    return rows.map((r) => ({
      id: r.id, entity: r.entity, entityId: r.entityId, name: r.name,
      contentType: r.contentType, size: r.size, uploadedById: r.uploadedById,
      uploadedByName: r.uploadedById ? nameOf.get(r.uploadedById) ?? null : null,
      createdAt: r.createdAt,
    }));
  }

  async add(
    actor: AttachActor, entity: Attachable, entityId: string,
    file: { buffer: Buffer; originalname: string; mimetype: string; size?: number },
  ): Promise<AttachmentRow> {
    await this.assertRecordAccess(actor, entity, entityId, 'write');
    const bytes = file.size ?? file.buffer?.length ?? 0;
    const tooBig = sizeError(bytes);
    if (tooBig) throw new BadRequestException(tooBig);

    const existing = await this.db.attachment.count({ where: { entity, entityId } });
    const tooMany = countError(existing);
    if (tooMany) throw new BadRequestException(tooMany);

    const name = safeName(file.originalname);
    const { path } = await this.storage.savePrivate({ ...file, originalname: name }, `attachments/${entity}`);
    const row = await this.db.attachment.create({
      data: {
        entity, entityId, path, name,
        contentType: file.mimetype || null,
        size: bytes,
        uploadedById: actor.userId,
      },
    });
    if (FILES_IN_RECORD_HISTORY.includes(entity)) {
      // The file's name only - never its stored path or its bytes.
      auditQuietly(() => this.audit?.log(actor.userId, 'update', entity, entityId, { note: `added the file ${row.name}`, fileAdded: row.name, attachmentId: row.id }));
    }
    return {
      id: row.id, entity: row.entity, entityId: row.entityId, name: row.name,
      contentType: row.contentType, size: row.size, uploadedById: row.uploadedById,
      createdAt: row.createdAt,
    };
  }

  /**
   * The same stored file on more records of the same kind, without sending its bytes again
   * (owner, 2026-12-12: "add option to attached files" on Create Visit Plans, where one request
   * makes a plan per agency). Uploading a 5 MB brochure to sixty plans would be sixty uploads.
   *
   * Each copy is its own row pointing at the same stored object. That is safe because nothing
   * deletes stored objects - `remove()` drops the row and leaves the object - so removing the file
   * from one plan never takes it from another.
   *
   * Every target is checked like an upload to it: the person must be able to WRITE to that record,
   * and it must have room. A target that fails is named back rather than failing the rest; the
   * source must be readable by them. Only the kinds in COPYABLE: a customer document's retention is
   * counted from when it was filed, and a copy would start that clock again.
   *
   * `intoEntity` copies onto another kind instead, only along a COPY_INTO line - a promotion
   * template's files onto the promotions made from it (2026-12-15). The same checks apply, against
   * the target kind's own rule.
   */
  async copyTo(
    actor: AttachActor, id: string, targets: unknown, intoEntity?: Attachable,
  ): Promise<{ copied: number; failed: { entityId: string; reason: string }[] }> {
    if (!Array.isArray(targets)) throw new BadRequestException('Say which records to copy the file to');
    const row = await this.db.attachment.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('File not found');
    // Onto its own kind (COPYABLE), or along one of the COPY_INTO lines - nothing else.
    const into = intoEntity ?? row.entity;
    const allowed = into === row.entity ? COPYABLE.includes(row.entity) : (COPY_INTO[row.entity] ?? []).includes(into);
    if (!allowed) {
      throw new BadRequestException(into === row.entity
        ? `Files on "${row.entity}" cannot be copied`
        : `Files on "${row.entity}" cannot be copied to "${into}"`);
    }
    await this.assertRecordAccess(actor, row.entity as Attachable, row.entityId, 'read');
    const ids = [...new Set(targets.filter((t): t is string => typeof t === 'string' && !!t.trim()))]
      .filter((t) => into !== row.entity || t !== row.entityId);
    if (ids.length > MAX_COPY_TARGETS) throw new BadRequestException(`No more than ${MAX_COPY_TARGETS} records at once`);
    if (!ids.length) return { copied: 0, failed: [] };

    const counts = await this.db.attachment.groupBy({ by: ['entityId'], where: { entity: into, entityId: { in: ids } }, _count: { _all: true } });
    const have = new Map(counts.map((c) => [c.entityId, c._count._all]));
    const failed: { entityId: string; reason: string }[] = [];
    const ok: string[] = [];
    for (const entityId of ids) {
      try {
        await this.assertRecordAccess(actor, into as Attachable, entityId, 'write');
        const full = countError(have.get(entityId) ?? 0);
        if (full) throw new BadRequestException(full);
        ok.push(entityId);
      } catch (e) {
        failed.push({ entityId, reason: (e as Error).message || 'Not allowed' });
      }
    }
    if (ok.length) {
      await this.db.attachment.createMany({
        data: ok.map((entityId) => ({
          entity: into, entityId, path: row.path, name: row.name,
          contentType: row.contentType, size: row.size, uploadedById: actor.userId,
        })),
      });
    }
    return { copied: ok.length, failed };
  }

  /** The bytes, for the download proxy. Access is checked against the record, not the file. */
  async download(actor: AttachActor, id: string) {
    const row = await this.db.attachment.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('File not found');
    await this.assertRecordAccess(actor, row.entity as Attachable, row.entityId, 'read');
    const { buffer, contentType } = await this.storage.getPrivate(row.path);
    return { buffer, contentType: row.contentType || contentType, name: row.name };
  }

  async remove(actor: AttachActor, id: string) {
    const row = await this.db.attachment.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('File not found');
    await this.assertRecordAccess(actor, row.entity as Attachable, row.entityId, 'write');
    // On the two request kinds a closer is not management - not for reading (#359), and not for
    // removing somebody else's file either: a closer who wrote a request could delete the signed
    // delivery note Agency Support attached to it.
    // On an approval request nobody is management: the approver removing the requester's quote
    // would change what they are being asked to approve. Each person removes only their own file.
    // Company Documents and Meetings: the write check above already decided - only management
    // reaches this line, and management removes any file on them.
    const err = MGMT_RECORD_ENTITIES.includes(row.entity)
      ? null
      : row.entity === 'approval_request'
      ? deleteError(actor, row.uploadedById, () => false)
      : SELF_GOVERNED.includes(row.entity)
      ? deleteError(actor, row.uploadedById, (role) => REQUEST_MANAGERS.includes(role ?? ''))
      : deleteError(actor, row.uploadedById);
    if (err) throw new ForbiddenException(err);
    // The row goes; the stored object is left in place. A file is evidence, and an accidental click
    // should not destroy it — storage is cleaned up separately if it ever needs to be.
    await this.db.attachment.delete({ where: { id } });
    // Recorded: the row is gone, so the audit log is the only place left that says who removed
    // which file from which record. Fire-and-forget - AuditService never throws.
    if (FILES_IN_RECORD_HISTORY.includes(row.entity)) {
      auditQuietly(() => this.audit?.log(actor.userId, 'update', row.entity, row.entityId, {
        note: `removed the file ${row.name}`, fileRemoved: row.name, attachmentId: row.id, uploadedById: row.uploadedById,
      }));
    } else {
      void this.audit?.log(actor.userId, 'delete', 'attachment', row.id, {
        entity: row.entity, entityId: row.entityId, name: row.name, uploadedById: row.uploadedById,
      });
    }
    return { ok: true };
  }

  /**
   * The files on many records of one kind at once, for a list page (Company Documents shows each
   * document's files). NO access check: the caller has already decided the person may read these
   * records - only call it with ids that came out of such a query. The stored path is not returned.
   */
  async filesFor(entity: Attachable, entityIds: string[]): Promise<Map<string, AttachmentRow[]>> {
    const out = new Map<string, AttachmentRow[]>();
    if (!entityIds.length) return out;
    const rows = await this.db.attachment.findMany({
      where: { entity, entityId: { in: entityIds } },
      orderBy: { createdAt: 'asc' },
    });
    const userIds = [...new Set(rows.map((r) => r.uploadedById).filter(Boolean))] as string[];
    const users = userIds.length
      ? await this.db.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } })
      : [];
    const nameOf = new Map(users.map((u) => [u.id, u.name]));
    for (const r of rows) {
      const list = out.get(r.entityId) ?? [];
      list.push({
        id: r.id, entity: r.entity, entityId: r.entityId, name: r.name,
        contentType: r.contentType, size: r.size, uploadedById: r.uploadedById,
        uploadedByName: r.uploadedById ? nameOf.get(r.uploadedById) ?? null : null,
        createdAt: r.createdAt,
      });
      out.set(r.entityId, list);
    }
    return out;
  }
}
