import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { auditChanges, auditQuietly } from '../audit/audit-changes';
import { AttachmentsService } from '../attachments/attachments.service';
import { assertCanManageRecords, mayManageRecords } from '../common/mgmt-records-access';
import type { RequestUser } from '../common/current-user.decorator';

/**
 * Company Documents on the Management page (owner, 2026-11-30).
 *
 * A document is a title, a category and a description; its files are shared attachments
 * (entity `company_document`, attachments.service.ts), so upload, private storage, size limits and
 * the auth-gated download are the ones every other record uses.
 *
 * Everybody signed in reads. Writing - create, edit, delete, and the files - is the one rule in
 * common/mgmt-records-access.ts. Delete is soft (deletedAt + deletedById) and also written to the
 * audit log.
 */
export const DOCUMENT_CATEGORIES = [
  { key: 'training', label: 'Training' },
  { key: 'sop', label: 'SOP' },
  { key: 'target', label: 'Target' },
  { key: 'meeting_minutes', label: 'Meeting minutes' },
  // owner, 2026-11-30: two more shelves
  { key: 'job_description', label: 'Job description' },
  { key: 'promotion', label: 'Promotion' },
  { key: 'others', label: 'Others' },
] as const;
export type DocumentCategory = (typeof DOCUMENT_CATEGORIES)[number]['key'];

export const isDocumentCategory = (v: unknown): v is DocumentCategory =>
  typeof v === 'string' && DOCUMENT_CATEGORIES.some((c) => c.key === v);

export const DOC_TITLE_MAX = 200;
export const DOC_DESCRIPTION_MAX = 5000;
/** A list page, not an archive export. Past this the page says so instead of summing a cap. */
export const DOC_LIST_CAP = 500;

export interface DocumentInput { title?: unknown; category?: unknown; description?: unknown }

/** Pure, so it can be tested: what to store, or why not. `partial` for an edit. */
export function parseDocumentInput(dto: DocumentInput, partial = false): {
  title?: string; category?: DocumentCategory; description?: string | null;
} {
  const out: { title?: string; category?: DocumentCategory; description?: string | null } = {};
  if (!partial || dto.title !== undefined) {
    const title = typeof dto.title === 'string' ? dto.title.trim() : '';
    if (!title) throw new BadRequestException('Please enter a title');
    if (title.length > DOC_TITLE_MAX) throw new BadRequestException(`The title must be under ${DOC_TITLE_MAX} characters`);
    out.title = title;
  }
  if (!partial || dto.category !== undefined) {
    if (!isDocumentCategory(dto.category)) throw new BadRequestException('Please choose a category');
    out.category = dto.category;
  }
  if (dto.description !== undefined) {
    const d = typeof dto.description === 'string' ? dto.description.trim() : '';
    if (d.length > DOC_DESCRIPTION_MAX) throw new BadRequestException(`The description must be under ${DOC_DESCRIPTION_MAX} characters`);
    out.description = d || null;
  }
  return out;
}

@Injectable()
export class CompanyDocumentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly attachments: AttachmentsService,
  ) {}

  categories() {
    return DOCUMENT_CATEGORIES;
  }

  /** May this person write? For the page to hide buttons it would only see refused. */
  async access(user: RequestUser) {
    return { canManage: await mayManageRecords(this.prisma, user) };
  }

  async list(_user: RequestUser, q: { category?: string; search?: string }) {
    const where: Record<string, unknown> = { deletedAt: null };
    if (q.category) {
      if (!isDocumentCategory(q.category)) throw new BadRequestException('Unknown category');
      where.category = q.category;
    }
    const search = (q.search ?? '').trim().slice(0, 100);
    if (search) {
      where.OR = [
        { title: { contains: search, mode: 'insensitive' } },
        { description: { contains: search, mode: 'insensitive' } },
      ];
    }
    const rows = await this.prisma.companyDocument.findMany({
      where: where as never,
      orderBy: { createdAt: 'desc' },
      take: DOC_LIST_CAP + 1,
    });
    const capped = rows.length > DOC_LIST_CAP;
    const page = rows.slice(0, DOC_LIST_CAP);
    const [files, names] = await Promise.all([
      this.attachments.filesFor('company_document', page.map((r) => r.id)),
      this.userNames(page.map((r) => r.createdById)),
    ]);
    return {
      rows: page.map((r) => this.shape(r, files.get(r.id) ?? [], names)),
      capped,
      cap: DOC_LIST_CAP,
    };
  }

  async get(_user: RequestUser, id: string) {
    const r = await this.load(id);
    const [files, names] = await Promise.all([
      this.attachments.filesFor('company_document', [r.id]),
      this.userNames([r.createdById]),
    ]);
    return this.shape(r, files.get(r.id) ?? [], names);
  }

  async create(user: RequestUser, dto: DocumentInput) {
    await assertCanManageRecords(this.prisma, user);
    const data = parseDocumentInput(dto);
    const row = await this.prisma.companyDocument.create({
      data: {
        title: data.title!, category: data.category!, description: data.description ?? null,
        createdById: user.id, updatedById: user.id,
      },
    });
    void this.audit.log(user.id, 'create', 'company_document', row.id, { title: row.title, category: row.category });
    return this.shape(row, [], await this.userNames([row.createdById]));
  }

  async update(user: RequestUser, id: string, dto: DocumentInput) {
    await assertCanManageRecords(this.prisma, user);
    const before = await this.load(id);
    const data = parseDocumentInput(dto, true);
    const row = await this.prisma.companyDocument.update({
      where: { id }, data: { ...data, updatedById: user.id },
    });
    // Only the fields that really changed, before and after; the description is clipped.
    const diff = auditChanges(before, data, { keys: ['title', 'category', 'description'] });
    if (diff.changes.length) {
      auditQuietly(() => this.audit.log(user.id, 'update', 'company_document', id, { title: row.title, ...diff }));
    }
    return this.get(user, id);
  }

  /**
   * Soft delete: the row stays, with who and when, and is hidden from every list. Its files stay
   * in the attachments table and in storage, unreachable while the document is deleted
   * (attachments.service.ts refuses a deleted record) - restoring is one UPDATE, nothing re-uploaded.
   */
  async remove(user: RequestUser, id: string) {
    await assertCanManageRecords(this.prisma, user);
    const before = await this.load(id);
    await this.prisma.companyDocument.update({
      where: { id }, data: { deletedAt: new Date(), deletedById: user.id },
    });
    void this.audit.log(user.id, 'delete', 'company_document', id, {
      title: before.title, category: before.category, soft: true,
    });
    return { ok: true };
  }

  private async load(id: string) {
    const r = await this.prisma.companyDocument.findUnique({ where: { id } });
    if (!r || r.deletedAt) throw new NotFoundException('Document not found');
    return r;
  }

  private async userNames(ids: (string | null)[]) {
    const unique = [...new Set(ids.filter(Boolean))] as string[];
    if (!unique.length) return new Map<string, string>();
    const users = await this.prisma.user.findMany({ where: { id: { in: unique } }, select: { id: true, name: true } });
    return new Map(users.map((u) => [u.id, u.name]));
  }

  private shape(
    r: { id: string; title: string; category: string; description: string | null; createdById: string | null; createdAt: Date; updatedAt: Date },
    files: unknown[],
    names: Map<string, string>,
  ) {
    return {
      id: r.id, title: r.title, category: r.category, description: r.description,
      uploadedById: r.createdById,
      uploadedByName: r.createdById ? names.get(r.createdById) ?? null : null,
      uploadedAt: r.createdAt, updatedAt: r.updatedAt,
      files,
    };
  }
}
