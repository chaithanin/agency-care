import { Injectable, Optional } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { auditChanges, auditSnapshot, recordAudit } from '../audit/audit-changes';

/** Audit entity for a project (History on /projects, owner 2026-12-01). */
export const PROJECT_ENTITY = 'project';
/**
 * The fields a History row compares. Links are listed so an edit says WHICH link changed; the long
 * texts (pitch, facilities, payment plan) are compared too but only their names are recorded, and
 * the bank account is never copied (audit-changes drops it).
 */
const PROJECT_FIELDS = [
  'name', 'nameTh', 'location', 'developer', 'status', 'priceRange', 'sortOrder', 'isActive',
  'marketingLink', 'photoLink', 'brochureLink', 'videoLink', 'virtualTourLink', 'floorPlanLink', 'unitPlanLink',
  'mapLink', 'webpageLink', 'draftContractLink', 'bankAccount', 'paymentPlan', 'facilities', 'pitch',
];

type ProjectInput = {
  name?: string; nameTh?: string; location?: string; developer?: string; status?: string;
  priceRange?: string; marketingLink?: string; photoLink?: string; brochureLink?: string;
  pitch?: string; sortOrder?: number; isActive?: boolean;
  videoLink?: string; virtualTourLink?: string; floorPlanLink?: string; unitPlanLink?: string;
  mapLink?: string; webpageLink?: string; draftContractLink?: string; bankAccount?: string;
  paymentPlan?: string; facilities?: string;
};

@Injectable()
export class ProjectService {
  constructor(
    private prisma: PrismaService,
    @Optional() private readonly audit?: AuditService,
  ) {}

  list(q?: string) {
    return this.prisma.project.findMany({
      where: q ? { OR: [{ name: { contains: q, mode: 'insensitive' } }, { location: { contains: q, mode: 'insensitive' } }] } : {},
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });
  }

  async create(data: ProjectInput, userId?: string) {
    const row = await this.prisma.project.create({ data: { name: data.name ?? 'Untitled', ...clean(data) } });
    recordAudit(this.audit, userId, 'create', PROJECT_ENTITY, row.id, { after: auditSnapshot(row, ['name', 'location', 'developer', 'status']) });
    return row;
  }

  async update(id: string, data: ProjectInput, userId?: string) {
    const before = await this.prisma.project.findUnique({ where: { id } });
    const row = await this.prisma.project.update({ where: { id }, data: clean(data) });
    const meta = auditChanges(before, row, PROJECT_FIELDS, { name: row.name });
    if (meta.changes.length) recordAudit(this.audit, userId, 'update', PROJECT_ENTITY, id, meta);
    return row;
  }

  async remove(id: string, userId?: string) {
    const row = await this.prisma.project.delete({ where: { id } });
    recordAudit(this.audit, userId, 'delete', PROJECT_ENTITY, id, { before: auditSnapshot(row, ['name', 'location', 'status']) });
    return row;
  }
}

// เก็บเฉพาะ field ที่ส่งมา (ไม่ทับด้วย undefined)
function clean(d: ProjectInput) {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(d)) if (v !== undefined && k !== 'name') out[k] = v;
  if (d.name !== undefined) out.name = d.name;
  return out;
}
