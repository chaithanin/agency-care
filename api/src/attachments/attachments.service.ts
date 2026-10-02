import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import {
  type AttachActor, type Attachable, countError, deleteError, isAttachManager, safeName, sizeError,
} from './attachments.rules';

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
  ) {}

  /**
   * Can this person see the record the file hangs off? Each kind answers for itself; a manager sees
   * everything. A kind with no rule of its own is refused rather than waved through — a new
   * attachable record must say who may read it before it can carry files.
   */
  private async assertRecordAccess(actor: AttachActor, entity: Attachable, entityId: string) {
    if (isAttachManager(actor.role)) return;
    // Every rule below compares the actor against an owner column, and several of those columns are
    // nullable. Without an id of their own there is nothing to compare, so they reach nothing.
    if (!actor.userId) throw new ForbiddenException('Sign in again to work with files');

    if (entity === 'visit_plan') {
      const plan = await this.db.visitPlan.findUnique({
        where: { id: entityId }, select: { employeeId: true },
      });
      if (!plan) throw new NotFoundException('Plan not found');
      if (!actor.employeeId || plan.employeeId !== actor.employeeId) {
        throw new ForbiddenException('This is not your plan');
      }
      return;
    }
    if (entity === 'task') {
      const task = await this.db.task.findUnique({
        where: { id: entityId }, select: { assignedToId: true, assigneeIds: true },
      });
      if (!task) throw new NotFoundException('Task not found');
      const mine = !!actor.employeeId
        && (task.assignedToId === actor.employeeId || (task.assigneeIds ?? []).includes(actor.employeeId));
      if (!mine) throw new ForbiddenException('This task is not yours');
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
    // agency_promotion, promotion_template and notification_template are management records: they
    // belong to nobody in particular, so there is no owner rule to fall back on.
    throw new ForbiddenException('Only a manager can work with files on this record');
  }

  async list(actor: AttachActor, entity: Attachable, entityId: string): Promise<AttachmentRow[]> {
    await this.assertRecordAccess(actor, entity, entityId);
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
    await this.assertRecordAccess(actor, entity, entityId);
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
    return {
      id: row.id, entity: row.entity, entityId: row.entityId, name: row.name,
      contentType: row.contentType, size: row.size, uploadedById: row.uploadedById,
      createdAt: row.createdAt,
    };
  }

  /** The bytes, for the download proxy. Access is checked against the record, not the file. */
  async download(actor: AttachActor, id: string) {
    const row = await this.db.attachment.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('File not found');
    await this.assertRecordAccess(actor, row.entity as Attachable, row.entityId);
    const { buffer, contentType } = await this.storage.getPrivate(row.path);
    return { buffer, contentType: row.contentType || contentType, name: row.name };
  }

  async remove(actor: AttachActor, id: string) {
    const row = await this.db.attachment.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('File not found');
    await this.assertRecordAccess(actor, row.entity as Attachable, row.entityId);
    const err = deleteError(actor, row.uploadedById);
    if (err) throw new ForbiddenException(err);
    // The row goes; the stored object is left in place. A file is evidence, and an accidental click
    // should not destroy it — storage is cleaned up separately if it ever needs to be.
    await this.db.attachment.delete({ where: { id } });
    return { ok: true };
  }
}
