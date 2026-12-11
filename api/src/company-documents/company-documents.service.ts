import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { auditChanges, auditQuietly } from '../audit/audit-changes';
import { AttachmentsService } from '../attachments/attachments.service';
import { assertCanManageRecords, mayManageRecords } from '../common/mgmt-records-access';
import type { RequestUser } from '../common/current-user.decorator';
import { NotificationService } from '../notification/notification.service';
import { MessagingService } from '../notification/messaging.service';
import { DocumentQuery, documentWhere } from './document-search';
import { TagInput, TagState, ackCounts, documentLink, parseTagInput, tagChanges } from './document-tags.rules';

const APP_URL = () => process.env.APP_URL ?? 'https://agency.chaithanin.com';

/** A read a test fake or an older database may not have: the page still opens without it. */
const soft = <T>(run: () => Promise<T>, fallback: T): Promise<T> => Promise.resolve().then(run).catch(() => fallback);

/** A tag as the page needs it. */
type TagRow = TagState & { documentId: string; taggedAt: Date };
/** A staff member as the tags need one: the name to show, the login to tell. */
type Staff = { id: string; name: string; userId: string | null };

/**
 * What a document says about its tags. `people` - who, and when each acknowledged - is for the
 * author and management only; null for everybody else, who see the counts and their own state.
 */
export interface DocumentTags {
  requireAck: boolean;
  ack: { tagged: number; acknowledged: number };
  me: { tagged: boolean; acknowledgedAt: Date | null; waiting: boolean };
  people: { employeeId: string; name: string | null; hasLogin: boolean; taggedAt: Date; acknowledgedAt: Date | null }[] | null;
}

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
 *
 * People can be tagged on a document, and it can ask them to acknowledge it (2026-12-10) - the
 * rules are in document-tags.rules.ts. Each person tagged is told (in-app, and LINE through the
 * switched sender), a person asked sees Acknowledge, and the author and management see who has
 * acknowledged and when. Everybody else sees only how many have.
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
  private readonly logger = new Logger(CompanyDocumentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly attachments: AttachmentsService,
    // Optional so a test can build the service with the three it reads; Nest always provides them.
    @Optional() private readonly notif?: NotificationService,
    @Optional() private readonly messaging?: MessagingService,
  ) {}

  categories() {
    return DOCUMENT_CATEGORIES;
  }

  /** May this person write? For the page to hide buttons it would only see refused. */
  async access(user: RequestUser) {
    return { canManage: await mayManageRecords(this.prisma, user) };
  }

  /**
   * `waiting: 'me'` - only the documents waiting for this person's acknowledgement. `waitingForMe`
   * counts them whatever else is asked, so the page can offer the filter.
   */
  async list(user: RequestUser, q: DocumentQuery & { waiting?: string }) {
    if (q.category && !isDocumentCategory(q.category)) throw new BadRequestException('Unknown category');
    const me = await this.myEmployeeId(user);
    const base = await documentWhere(this.prisma, q, DOCUMENT_CATEGORIES);
    const where: Prisma.CompanyDocumentWhereInput = q.waiting === 'me' ? { ...base, ...this.waitingFor(me) } : base;
    const rows = await this.prisma.companyDocument.findMany({
      where, orderBy: { createdAt: 'desc' }, take: DOC_LIST_CAP + 1,
    });
    const capped = rows.length > DOC_LIST_CAP;
    const page = rows.slice(0, DOC_LIST_CAP);
    const [files, names, ctx, waitingForMe] = await Promise.all([
      this.attachments.filesFor('company_document', page.map((r) => r.id)),
      this.userNames(page.map((r) => r.createdById)),
      this.tagContext(user, page),
      me ? soft(() => this.prisma.companyDocument.count({ where: { deletedAt: null, ...this.waitingFor(me) } }), 0) : Promise.resolve(0),
    ]);
    return {
      rows: page.map((r) => this.shape(r, files.get(r.id) ?? [], names, ctx.of(r, me))),
      capped,
      cap: DOC_LIST_CAP,
      waitingForMe,
    };
  }

  async get(user: RequestUser, id: string) {
    const r = await this.load(id);
    const me = await this.myEmployeeId(user);
    const [files, names, ctx] = await Promise.all([
      this.attachments.filesFor('company_document', [r.id]),
      this.userNames([r.createdById]),
      this.tagContext(user, [r]),
    ]);
    return this.shape(r, files.get(r.id) ?? [], names, ctx.of(r, me));
  }

  async create(user: RequestUser, dto: DocumentInput & TagInput) {
    await assertCanManageRecords(this.prisma, user);
    const data = parseDocumentInput(dto);
    const tagIn = parseTagInput(dto);
    const tagged = await this.knownStaff(tagIn.tagIds ?? []);
    const row = await this.prisma.companyDocument.create({
      data: {
        title: data.title!, category: data.category!, description: data.description ?? null,
        requireAck: tagIn.requireAck ?? false,
        createdById: user.id, updatedById: user.id,
      },
    });
    const change = tagged.length ? await this.applyTags(user, row, [], tagged.map((s) => s.id), false, row.requireAck) : null;
    void this.audit.log(user.id, 'create', 'company_document', row.id, {
      title: row.title, category: row.category,
      ...(change ? { note: change.note, requireAck: row.requireAck, told: change.told } : {}),
    });
    const [names, ctx, me] = await Promise.all([this.userNames([row.createdById]), this.tagContext(user, [row]), this.myEmployeeId(user)]);
    return this.shape(row, [], names, ctx.of(row, me));
  }

  async update(user: RequestUser, id: string, dto: DocumentInput & TagInput) {
    await assertCanManageRecords(this.prisma, user);
    const before = await this.load(id);
    const data = parseDocumentInput(dto, true);
    const tagIn = parseTagInput(dto);
    const ackBefore = !!before.requireAck;
    const ackAfter = tagIn.requireAck ?? ackBefore;
    // The tags are read only when the save can change them: a plain edit of the words reads nothing more.
    const touchTags = tagIn.tagIds !== undefined || ackAfter !== ackBefore;
    const tagsBefore: TagState[] = touchTags
      ? await this.prisma.companyDocumentTag.findMany({ where: { documentId: id }, select: { employeeId: true, removedAt: true, acknowledgedAt: true } })
      : [];
    const afterIds = tagIn.tagIds !== undefined
      ? (await this.knownStaff(tagIn.tagIds)).map((s) => s.id)
      : tagsBefore.filter((t) => !t.removedAt).map((t) => t.employeeId);
    const changes = { ...data, ...(tagIn.requireAck !== undefined ? { requireAck: tagIn.requireAck } : {}) };
    const row = await this.prisma.companyDocument.update({
      where: { id }, data: { ...changes, updatedById: user.id },
    });
    const change = touchTags ? await this.applyTags(user, row, tagsBefore, afterIds, ackBefore, ackAfter) : null;
    // Only the fields that really changed, before and after; the description is clipped. Who was
    // tagged or taken off is in the same row, by name.
    const diff = auditChanges(before, changes, { keys: ['title', 'category', 'description', 'requireAck'] });
    const note = change?.note;
    if (diff.changes.length || note) {
      auditQuietly(() => this.audit.log(user.id, 'update', 'company_document', id, {
        title: row.title, ...diff, ...(note ? { note, told: change!.told } : {}),
      }));
    }
    return this.get(user, id);
  }

  /**
   * "I have read it." Only a person tagged on a document that asks for it; once - pressing again
   * keeps the first time. Recorded on the document's History, as Company News and Rules do.
   */
  async acknowledge(user: RequestUser, id: string) {
    const doc = await this.load(id);
    if (!doc.requireAck) throw new BadRequestException('This document does not ask to be acknowledged');
    const me = await this.myEmployeeId(user);
    const tag = me
      ? await this.prisma.companyDocumentTag.findUnique({ where: { documentId_employeeId: { documentId: id, employeeId: me } } })
      : null;
    if (!tag || tag.removedAt) throw new ForbiddenException('Only the people tagged on this document can acknowledge it');
    if (!tag.acknowledgedAt) {
      const done = await this.prisma.companyDocumentTag.updateMany({
        where: { id: tag.id, acknowledgedAt: null }, data: { acknowledgedAt: new Date() },
      });
      if (done.count) auditQuietly(() => this.audit.log(user.id, 'update', 'company_document', id, { title: doc.title, note: 'acknowledged' }));
    }
    return this.get(user, id);
  }

  // ── tags ─────────────────────────────────────────────────────────────────────

  /** The documents waiting for this employee to acknowledge them. Nobody: none. */
  private waitingFor(employeeId: string | null): Prisma.CompanyDocumentWhereInput {
    if (!employeeId) return { id: { in: [] } };
    return { requireAck: true, tags: { some: { employeeId, removedAt: null, acknowledgedAt: null } } };
  }

  /** The viewer's employee row, which is what a tag names. An agency login has none. */
  private async myEmployeeId(user: RequestUser): Promise<string | null> {
    if (!user?.id) return null;
    const e = await soft(() => this.prisma.employee.findFirst({ where: { userId: user.id }, select: { id: true } }), null);
    return (e as { id?: string } | null)?.id ?? null;
  }

  /** The staff of these ids that exist, in the order asked. An id nobody has is dropped, as on a meeting. */
  private async knownStaff(ids: string[]): Promise<Staff[]> {
    if (!ids.length) return [];
    const found = await this.prisma.employee.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, userId: true } });
    const by = new Map(found.map((e) => [e.id, e]));
    return ids.flatMap((i) => (by.has(i) ? [by.get(i)!] : []));
  }

  /**
   * The tags of these documents, and who may see the names on them: the author of a document, or
   * management (the people who may write documents). Read in one query for the whole page.
   */
  private async tagContext(user: RequestUser, docs: { id: string; createdById: string | null }[]) {
    const ids = docs.map((d) => d.id);
    const [tags, manager] = await Promise.all([
      ids.length
        ? soft(() => this.prisma.companyDocumentTag.findMany({
          where: { documentId: { in: ids }, removedAt: null },
          select: { documentId: true, employeeId: true, removedAt: true, acknowledgedAt: true, taggedAt: true },
          orderBy: { taggedAt: 'asc' },
        }), [] as TagRow[])
        : Promise.resolve([] as TagRow[]),
      soft(() => mayManageRecords(this.prisma, user), false),
    ]);
    const seeing = new Set(docs.filter((d) => manager || (!!user?.id && d.createdById === user.id)).map((d) => d.id));
    const named = [...new Set(tags.filter((t) => seeing.has(t.documentId)).map((t) => t.employeeId))];
    const staff = named.length
      ? await soft(() => this.prisma.employee.findMany({ where: { id: { in: named } }, select: { id: true, name: true, userId: true } }), [] as Staff[])
      : [];
    const who = new Map(staff.map((s) => [s.id, s]));
    const byDoc = new Map<string, TagRow[]>();
    for (const t of tags) byDoc.set(t.documentId, [...(byDoc.get(t.documentId) ?? []), t]);
    return {
      of: (d: { id: string; requireAck?: boolean | null }, me: string | null): DocumentTags => {
        const list = byDoc.get(d.id) ?? [];
        const mine = me ? list.find((t) => t.employeeId === me) : undefined;
        return {
          requireAck: !!d.requireAck,
          ack: ackCounts(list),
          me: {
            tagged: !!mine,
            acknowledgedAt: mine?.acknowledgedAt ?? null,
            waiting: !!mine && !!d.requireAck && !mine.acknowledgedAt,
          },
          // a person whose employee row is gone is still listed, by id, rather than silently dropped
          people: seeing.has(d.id)
            ? list.map((t) => ({
              employeeId: t.employeeId, name: who.get(t.employeeId)?.name ?? null, hasLogin: !!who.get(t.employeeId)?.userId,
              taggedAt: t.taggedAt, acknowledgedAt: t.acknowledgedAt,
            }))
            : null,
        };
      },
    };
  }

  /**
   * Make the tags of a document what the save says, and tell the people who should hear of it. New
   * people get a row; somebody taken off keeps theirs, marked removed, with their acknowledgement;
   * somebody put back has it cleared of the removal. Everybody asked to acknowledge starts the reminder
   * count again.
   */
  private async applyTags(
    user: RequestUser, doc: { id: string; title: string }, before: TagState[], afterIds: string[], ackBefore: boolean, ackAfter: boolean,
  ) {
    const { added, removed, asked } = tagChanges(before, afterIds, ackBefore, ackAfter);
    const now = new Date();
    const had = new Set(before.map((t) => t.employeeId));
    const fresh = added.filter((e) => !had.has(e));
    const back = added.filter((e) => had.has(e));
    if (fresh.length) {
      await this.prisma.companyDocumentTag.createMany({
        data: fresh.map((employeeId) => ({ documentId: doc.id, employeeId, taggedById: user.id, taggedAt: now })),
        skipDuplicates: true,
      });
    }
    if (back.length) {
      await this.prisma.companyDocumentTag.updateMany({
        where: { documentId: doc.id, employeeId: { in: back }, removedAt: { not: null } },
        data: { removedAt: null, removedById: null, taggedById: user.id, taggedAt: now },
      });
    }
    if (removed.length) {
      await this.prisma.companyDocumentTag.updateMany({
        where: { documentId: doc.id, employeeId: { in: removed }, removedAt: null },
        data: { removedAt: now, removedById: user.id },
      });
    }
    if (ackAfter && asked.length) {
      await this.prisma.companyDocumentTag.updateMany({
        where: { documentId: doc.id, employeeId: { in: asked }, acknowledgedAt: null },
        data: { ackAskedAt: now, remindersSent: [] },
      });
    }
    const staff = await this.knownStaff([...new Set([...added, ...removed, ...asked])]);
    const told = await this.tell(user, doc, staff.filter((s) => asked.includes(s.id)), ackAfter);
    const nameOf = (ids: string[]) => ids.map((i) => staff.find((s) => s.id === i)?.name ?? i).join(', ');
    const note = [
      added.length ? `tagged ${nameOf(added)}` : '',
      removed.length ? `took off ${nameOf(removed)}` : '',
      ackAfter !== ackBefore ? (ackAfter ? 'now asks to be acknowledged' : 'no longer asks to be acknowledged') : '',
    ].filter(Boolean).join('; ');
    return { added, removed, asked, told, note };
  }

  /**
   * Tell the people tagged (2026-12-10: "tagged people get a notification"): the bell, and LINE
   * through the switched sender, both under `document_tagged`. Not the person doing the tagging. A
   * person with no login has no bell, and is told on LINE if they linked it.
   */
  private async tell(user: RequestUser, doc: { id: string; title: string }, people: Staff[], ackAfter: boolean): Promise<number> {
    const others = people.filter((p) => p.userId !== user.id);
    if (!others.length) return 0;
    const by = user.name ?? 'Somebody';
    const title = ackAfter ? `📄 ${by} asks you to acknowledge a document` : `📄 ${by} tagged you on a document`;
    const link = documentLink(doc.id);
    const text = `${title}\n${doc.title}${ackAfter ? '\nPlease read it and press Acknowledge.' : ''}\n👉 ${APP_URL()}${link}`;
    for (const p of others) {
      if (p.userId) await this.notif?.createInAppFor('document_tagged', p.userId, title, doc.title, 'document_tagged', link).catch(() => null);
      await this.messaging?.notifyEmployeeFor('document_tagged', p.id, text).catch(() => null);
    }
    this.logger.log(`Document ${doc.id}: ${others.length} tagged person(s) told${ackAfter ? ', asked to acknowledge' : ''}`);
    return others.length;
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
    tags: DocumentTags,
  ) {
    return {
      id: r.id, title: r.title, category: r.category, description: r.description,
      uploadedById: r.createdById,
      uploadedByName: r.createdById ? names.get(r.createdById) ?? null : null,
      uploadedAt: r.createdAt, updatedAt: r.updatedAt,
      files,
      ...tags,
    };
  }
}
