import { ForbiddenException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { can } from '../common/role-access';
import { PrismaService } from '../prisma/prisma.service';
import { MessagingService } from '../notification/messaging.service';
import { NotificationService } from '../notification/notification.service';
import { AuditService } from '../audit/audit.service';
import { auditChanges, auditSnapshot, recordAudit } from '../audit/audit-record';

/** History (owner, 2026-12-01): the audit entity a unit request writes; its page is /price-list (Requests tab). */
export const UNIT_REQUEST_ENTITY = 'unit_request';
/** Short facts only - never the customer's name, age or nationality. */
const UNIT_REQUEST_FIELDS = ['requestType', 'project', 'room', 'status'];
const subject = (r: { requestType?: string | null; project?: string | null; room?: string | null }) =>
  ({ name: [r.requestType, r.project, r.room].filter(Boolean).join(' ') || null });

interface CreateReqDto {
  requestType?: string; unitId?: string; project?: string; room?: string;
  budget?: string; wantType?: string; location?: string;
  customerName?: string; customerAge?: string; nationality?: string;
  customerInThailand?: boolean; familyType?: string; buyerType?: string; repeatDetail?: string;
  agencyId?: string; agencyName?: string; closerId?: string; note?: string;
}

export interface UnitRequestActor { id: string; role?: string | null; activeRole?: string | null }

/** The roles that see every request (list) and so may change any of them. */
export const UNIT_REQUEST_MANAGER_ROLES = ['admin', 'super_admin', 'manager'] as const;

/**
 * Who may change a unit request - its status, notes, appointment and follow-up (owner, 2026-12-01:
 * "fix it"). The people the list already shows it to: the salesperson who made it, the closer it is
 * assigned to, or a manager (by either role, can()). Until this date PATCH /unit-requests/:id
 * checked nothing, so anybody signed in could change anybody's request.
 */
export function mayUpdateUnitRequest(
  actor: UnitRequestActor | null | undefined,
  r: { requestedById?: string | null; closerId?: string | null },
): boolean {
  if (!actor?.id) return false;
  if (r.requestedById && r.requestedById === actor.id) return true;
  if (r.closerId && r.closerId === actor.id) return true;
  return can(actor as never, UNIT_REQUEST_MANAGER_ROLES);
}

@Injectable()
export class UnitRequestService {
  private readonly logger = new Logger(UnitRequestService.name);

  constructor(
    private prisma: PrismaService,
    private messaging: MessagingService,
    private notif: NotificationService,
    @Optional() private readonly audit?: AuditService,
  ) {}

  async create(userId: string, dto: CreateReqDto) {
    const created = await this.prisma.unitRequest.create({
      data: {
        requestType: dto.requestType ?? 'hold',
        unitId: dto.unitId ?? null, project: dto.project ?? null, room: dto.room ?? null,
        budget: dto.budget ?? null, wantType: dto.wantType ?? null, location: dto.location ?? null,
        customerName: dto.customerName ?? null, customerAge: dto.customerAge ?? null, nationality: dto.nationality ?? null,
        customerInThailand: dto.customerInThailand ?? null, familyType: dto.familyType ?? null,
        buyerType: dto.buyerType ?? null, repeatDetail: dto.repeatDetail ?? null,
        agencyId: dto.agencyId ?? null, agencyName: dto.agencyName ?? null,
        requestedById: userId, closerId: dto.closerId ?? null,
        note: dto.note ?? null,
        status: dto.closerId ? 'closer_review' : 'new',
      },
    });
    recordAudit(this.audit, userId, 'create', UNIT_REQUEST_ENTITY, created.id, {
      after: { ...subject(created), ...auditSnapshot(created, UNIT_REQUEST_FIELDS) },
    });
    if (dto.closerId) await this.notifyCloser(created.id, dto.closerId, created.project, created.room, created.requestType);
    return created;
  }

  private async notifyCloser(reqId: string, closerUserId: string, project: string | null, room: string | null, type: string) {
    const label = `${type.toUpperCase()} · ${project ?? ''} ${room ?? ''}`.trim();
    await this.notif.createInAppFor('unit_request', closerUserId, '🏢 New unit request', label, 'unit_request', '/price-list?tab=requests').catch(() => {});
    const emp = await this.prisma.employee.findFirst({ where: { userId: closerUserId }, select: { id: true } }).catch(() => null);
    if (emp) {
      await this.messaging.notifyEmployeeFor('unit_request', emp.id,
        `🏢 New unit request (${type})\n${label}\nPlease prepare your best offer and help close the sale\n👉 ${process.env.APP_URL ?? 'https://agency.chaithanin.com'}/price-list`).catch(() => {});
    }
  }

  // list: managers/closers เห็นทั้งหมด; sales เห็นของตัวเอง; closer เห็นที่ถูก assign
  async list(user: { id: string; role?: string; activeRole?: string }, params: { status?: string; scope?: string }) {
    const role = user.activeRole ?? user.role ?? 'sales';
    const isManager = ['admin', 'super_admin', 'manager'].includes(role);
    const where: any = {};
    if (params.status) where.status = params.status;
    if (params.scope === 'mine') where.requestedById = user.id;
    else if (params.scope === 'assigned') where.closerId = user.id;
    else if (!isManager) where.OR = [{ requestedById: user.id }, { closerId: user.id }];
    const rows = await this.prisma.unitRequest.findMany({ where, orderBy: { createdAt: 'desc' }, take: 300 });
    // resolve the names of the sales person and the closer
    const ids = [...new Set(rows.flatMap((r) => [r.requestedById, r.closerId]).filter(Boolean) as string[])];
    const users = ids.length ? await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : [];
    const nameById = new Map(users.map((u) => [u.id, u.name]));
    /**
     * FR02 - the agency's CURRENT name.
     *
     * `agencyName` is copied onto the row when the request is raised, so renaming an agency left
     * every request already on the list showing the old name. The live name wins; the copy is kept
     * only as a fallback for a row with no agency linked, where a name was typed in by hand and
     * there is nothing to resolve it against.
     */
    const agIds = [...new Set(rows.map((r) => r.agencyId).filter(Boolean) as string[])];
    const ags = agIds.length ? await this.prisma.agency.findMany({ where: { id: { in: agIds } }, select: { id: true, name: true } }) : [];
    const agName = new Map(ags.map((a) => [a.id, a.name]));
    return rows.map((r) => ({
      ...r,
      agencyName: (r.agencyId ? agName.get(r.agencyId) : null) || r.agencyName || null,
      requestedByName: nameById.get(r.requestedById ?? '') ?? null,
      closerName: nameById.get(r.closerId ?? '') ?? null,
    }));
  }

  async assignCloser(id: string, closerId: string, userId?: string) {
    const before = await this.prisma.unitRequest.findUnique({ where: { id } }).catch(() => null);
    const r = await this.prisma.unitRequest.update({ where: { id }, data: { closerId, status: 'closer_review' } });
    recordAudit(this.audit, userId, 'assign', UNIT_REQUEST_ENTITY, id,
      auditChanges(before, { closerId, status: 'closer_review' }, ['closerId', 'status'], subject(r)));
    await this.notifyCloser(r.id, closerId, r.project, r.room, r.requestType);
    return r;
  }

  // ปรับสถานะ/บันทึกของ Closer + นัดหมาย + follow-up
  async update(id: string, dto: { status?: string; closerNote?: string; appointmentAt?: string; followUpAt?: string; note?: string }, actor?: UnitRequestActor) {
    const before = await this.prisma.unitRequest.findUnique({ where: { id } });
    if (!before) throw new NotFoundException('Request not found');
    if (!mayUpdateUnitRequest(actor, before)) {
      throw new ForbiddenException('Only the person who made this request, its closer or a manager can change it');
    }
    const userId = actor?.id;
    const data: any = {};
    if (dto.status) data.status = dto.status;
    if (dto.closerNote !== undefined) data.closerNote = dto.closerNote;
    if (dto.note !== undefined) data.note = dto.note;
    if (dto.appointmentAt !== undefined) data.appointmentAt = dto.appointmentAt ? new Date(dto.appointmentAt) : null;
    if (dto.followUpAt !== undefined) data.followUpAt = dto.followUpAt ? new Date(dto.followUpAt) : null;
    if (dto.appointmentAt && !dto.status) data.status = 'appointment_set';
    const r = await this.prisma.unitRequest.update({ where: { id }, data });
    const meta = auditChanges(before, data, ['status', 'closerNote', 'note', 'appointmentAt', 'followUpAt'], subject(r));
    if (meta.changes.length) recordAudit(this.audit, userId, 'update', UNIT_REQUEST_ENTITY, id, meta);
    // นัดหมายแล้ว → แจ้ง Sales rep เจ้าของคำขอ
    if (data.status === 'appointment_set' && r.requestedById) {
      await this.notif.createInAppFor('unit_request', r.requestedById, '📅 Appointment set', `${r.project ?? ''} ${r.room ?? ''}`.trim(), 'unit_request', '/price-list?tab=requests').catch(() => {});
    }
    return r;
  }

  // สรุปสำหรับ badge/queue
  async stats(user: { id: string; role?: string; activeRole?: string }) {
    const role = user.activeRole ?? user.role ?? 'sales';
    const isManager = ['admin', 'super_admin', 'manager'].includes(role);
    const where: any = isManager ? {} : { OR: [{ requestedById: user.id }, { closerId: user.id }] };
    const grouped = await this.prisma.unitRequest.groupBy({ by: ['status'], where, _count: { _all: true } });
    const map: Record<string, number> = {};
    for (const g of grouped) map[g.status] = g._count._all;
    return map;
  }

  // Closer hand-off note — สรุป 5 ข้อมูลให้ Closer (ตาม skill)
  handoffNote(r: any): string {
    const inTH = r.customerInThailand == null ? '' : (r.customerInThailand ? 'in Thailand' : 'overseas → video call');
    return [
      `Unit request (${r.requestType}) — ${r.project ?? ''} ${r.room ?? ''}`.trim(),
      `1) Budget: ${r.budget ?? '-'}`,
      `2) Type wanted: ${r.wantType ?? '-'}`,
      `3) Location: ${r.location ?? '-'}`,
      `4) Customer: ${[r.customerName, r.customerAge, r.nationality, r.familyType, inTH].filter(Boolean).join(', ') || '-'}`,
      `5) Buyer: ${r.buyerType ?? '-'}${r.repeatDetail ? ` (${r.repeatDetail})` : ''}`,
      r.agencyName ? `Agency: ${r.agencyName}` : '',
      r.note ? `Note: ${r.note}` : '',
    ].filter(Boolean).join('\n');
  }
}
