import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { auditQuietly } from '../audit/audit-changes';
import { PrismaService } from '../prisma/prisma.service';
import { LineService } from '../notification/line.service';
import { RequestUser } from '../common/current-user.decorator';

/** Broadcast types that are internal-only (rule 4) — may only go to the `sales` audience. */
export const INTERNAL_TYPES = ['hr', 'it', 'training'];
export const ROLE_TYPES = ['sales', 'customer', 'agency', 'partner', 'other'];
/** "All" = these three. Unclassified is deliberately excluded (rule 3). */
const ALL_ROLE_TYPES = ['sales', 'customer', 'agency'];

const MANAGER_ROLES = ['admin', 'manager', 'super_admin'];

@Injectable()
export class LineContactService {
  private readonly logger = new Logger(LineContactService.name);

  constructor(
    private prisma: PrismaService,
    private line: LineService,
    // Optional so the specs that build this service by hand keep working (History, 2026-12-01).
    @Optional() private audit?: AuditService,
  ) {}

  // ── Permissions (server-side; decided on user.role, matching this repo's convention) ──
  private isManager(user: RequestUser) {
    return MANAGER_ROLES.includes(user.role ?? '');
  }
  private async isAgencySupport(user: RequestUser) {
    const emp = await this.prisma.employee.findFirst({ where: { userId: user.id }, select: { position: true } }).catch(() => null);
    return ['agency_support', 'agency_support_manager'].includes(emp?.position ?? '');
  }
  /** Classify / link roles: Admin, Manager, Agency Support. */
  private async assertCanClassify(user: RequestUser) {
    if (this.isManager(user)) return;
    if (await this.isAgencySupport(user)) return;
    throw new ForbiddenException('Only Admin, Manager or Agency Support can classify contacts');
  }
  /** Manager/Admin only: the `sales` role, Include Unclassified, and sending to customers/agencies. */
  private assertManager(user: RequestUser, what: string) {
    if (!this.isManager(user)) throw new ForbiddenException(`Only Admin or Manager can ${what}`);
  }

  // ── Webhook hooks ─────────────────────────────────────────────────────────
  /**
   * Rule 1 — a new follower is ALWAYS Unclassified (no role rows). The single exception is
   * documented evidence of an existing binding: the lineUserId already sits on an Employee
   * (=> sales) or an Agency (=> agency). Never guess from name/picture.
   */
  async onFollow(lineUserId: string) {
    const profile = await this.line.getProfile(lineUserId).catch(() => null);
    const now = new Date();
    const contact = await this.prisma.lineContact.upsert({
      where: { lineUserId },
      create: {
        lineUserId,
        displayName: profile?.displayName ?? null,
        pictureUrl: profile?.pictureUrl ?? null,
        followedAt: now,
        lastInteractionAt: now,
        status: 'active',
      },
      // Re-follow: reactivate, never duplicate, keep history (rule 5)
      update: {
        status: 'active',
        unfollowedAt: null,
        lastInteractionAt: now,
        ...(profile?.displayName ? { displayName: profile.displayName } : {}),
        ...(profile?.pictureUrl ? { pictureUrl: profile.pictureUrl } : {}),
      },
    }).catch((e) => { this.logger.warn(`onFollow upsert failed: ${(e as Error).message}`); return null; });
    if (!contact) return null;

    // Rule 1 exception — system-evidenced bindings only.
    const [emp, agency] = await Promise.all([
      this.prisma.employee.findFirst({ where: { lineUserId }, select: { id: true } }).catch(() => null),
      this.prisma.agency.findFirst({ where: { lineUserId }, select: { id: true } }).catch(() => null),
    ]);
    if (emp) await this.ensureRole(contact.id, 'sales', { employeeId: emp.id });
    if (agency) await this.ensureRole(contact.id, 'agency', { agencyId: agency.id });
    return contact;
  }

  /** Rule 5 — unfollow never deletes: mark inactive so send history still resolves. */
  async onUnfollow(lineUserId: string) {
    await this.prisma.lineContact.updateMany({
      where: { lineUserId },
      data: { status: 'inactive', unfollowedAt: new Date() },
    }).catch(() => {});
  }

  async touch(lineUserId: string) {
    await this.prisma.lineContact.updateMany({ where: { lineUserId }, data: { lastInteractionAt: new Date() } }).catch(() => {});
  }

  /** Welcome-message quick reply. "Other" intentionally creates NO role (Unclassified = no roles). */
  async selfDeclare(lineUserId: string, choice: 'customer' | 'agency' | 'other') {
    const contact = await this.prisma.lineContact.findUnique({ where: { lineUserId }, select: { id: true } });
    if (!contact) return;
    if (choice === 'other') return; // stays Unclassified by definition
    // Self-declared, unverified: the role row is created without agencyId/leadId and tagged for review.
    await this.ensureRole(contact.id, choice, {});
    await this.prisma.lineContact.update({ where: { id: contact.id }, data: { tags: { push: 'self-declared' } } }).catch(() => {});
  }

  private async ensureRole(lineContactId: string, contactType: string, data: Record<string, unknown>, userId?: string) {
    return this.prisma.lineContactRole.upsert({
      where: { lineContactId_contactType: { lineContactId, contactType } },
      create: { lineContactId, contactType, ...data, classifiedById: userId ?? null, classifiedAt: new Date() },
      update: { ...data, classifiedById: userId ?? null, classifiedAt: new Date() },
    }).catch((e) => { this.logger.warn(`ensureRole failed: ${(e as Error).message}`); return null; });
  }

  // ── Counters (rule 8: active only; rule: groups overlap, ALL is a headcount) ──
  async counters() {
    const active = { status: 'active' };
    const [all, sales, customer, agency, unclassified] = await Promise.all([
      this.prisma.lineContact.count({ where: active }),
      this.prisma.lineContact.count({ where: { ...active, roles: { some: { contactType: 'sales' } } } }),
      this.prisma.lineContact.count({ where: { ...active, roles: { some: { contactType: 'customer' } } } }),
      this.prisma.lineContact.count({ where: { ...active, roles: { some: { contactType: 'agency' } } } }),
      this.prisma.lineContact.count({ where: { ...active, roles: { none: {} } } }),
    ]);
    return { all, sales, customer, agency, unclassified, overlapNote: 'A person can belong to more than one group, so the group totals may exceed All Contacts.' };
  }

  // ── Contacts list / detail ────────────────────────────────────────────────
  async list(q: { search?: string; type?: string; status?: string; project?: string; agencyId?: string; assignedSellerId?: string }) {
    const where: any = {};
    if (q.status) where.status = q.status;
    if (q.search?.trim()) {
      const s = q.search.trim();
      where.OR = [
        { displayName: { contains: s, mode: 'insensitive' } },
        { phone: { contains: s } },
        { email: { contains: s, mode: 'insensitive' } },
      ];
    }
    if (q.project) where.projectInterest = { has: q.project };
    if (q.type === 'unclassified') where.roles = { none: {} };
    else if (q.type) where.roles = { some: { contactType: q.type } };
    if (q.agencyId) where.roles = { ...(where.roles ?? {}), some: { ...(where.roles?.some ?? {}), agencyId: q.agencyId } };
    if (q.assignedSellerId) where.roles = { ...(where.roles ?? {}), some: { ...(where.roles?.some ?? {}), assignedSellerId: q.assignedSellerId } };

    const rows = await this.prisma.lineContact.findMany({
      where, orderBy: { followedAt: 'desc' }, take: 300, include: { roles: true },
    });
    const agencyIds = [...new Set(rows.flatMap((r) => r.roles.map((x) => x.agencyId)).filter(Boolean))] as string[];
    const agencies = agencyIds.length
      ? await this.prisma.agency.findMany({ where: { id: { in: agencyIds } }, select: { id: true, name: true } })
      : [];
    const agMap = new Map(agencies.map((a) => [a.id, a.name]));
    return rows.map((r) => ({
      id: r.id, lineUserId: r.lineUserId, displayName: r.displayName, pictureUrl: r.pictureUrl,
      phone: r.phone, email: r.email, status: r.status, tags: r.tags,
      followedAt: r.followedAt, lastInteractionAt: r.lastInteractionAt,
      // Type shows EVERY role, not just one
      types: r.roles.map((x) => x.contactType),
      company: r.roles.map((x) => (x.agencyId ? agMap.get(x.agencyId) : null)).find(Boolean) ?? null,
      unclassified: r.roles.length === 0,
    }));
  }

  async detail(id: string) {
    const c = await this.prisma.lineContact.findUnique({ where: { id }, include: { roles: true } });
    if (!c) throw new NotFoundException('Contact not found');
    const agencyIds = c.roles.map((r) => r.agencyId).filter(Boolean) as string[];
    const leadIds = c.roles.map((r) => r.customerLeadId).filter(Boolean) as string[];
    const empIds = [...c.roles.map((r) => r.employeeId), ...c.roles.map((r) => r.assignedSellerId)].filter(Boolean) as string[];
    const [agencies, leads, emps] = await Promise.all([
      agencyIds.length ? this.prisma.agency.findMany({ where: { id: { in: agencyIds } }, select: { id: true, name: true } }) : [],
      leadIds.length ? this.prisma.customerLead.findMany({ where: { id: { in: leadIds } }, select: { id: true, name: true } }) : [],
      empIds.length ? this.prisma.employee.findMany({ where: { id: { in: empIds } }, select: { id: true, name: true } }) : [],
    ]);
    const nm = (arr: { id: string; name: string }[], id?: string | null) => (id ? arr.find((x) => x.id === id)?.name ?? null : null);
    return {
      ...c,
      unclassified: c.roles.length === 0,
      roles: c.roles.map((r) => ({
        ...r,
        agencyName: nm(agencies, r.agencyId),
        customerLeadName: nm(leads, r.customerLeadId),
        employeeName: nm(emps, r.employeeId),
        assignedSellerName: nm(emps, r.assignedSellerId),
      })),
    };
  }

  /** Possible CustomerLead matches by phone (last 9 digits) or email — for the Customer role. */
  async possibleLeads(id: string) {
    const c = await this.prisma.lineContact.findUnique({ where: { id }, select: { phone: true, email: true } });
    if (!c) throw new NotFoundException('Contact not found');
    const out: { id: string; name: string; phone: string | null; matchedBy: string }[] = [];
    const digits = (c.phone ?? '').replace(/\D/g, '');
    if (digits.length >= 8) {
      const tail = digits.slice(-9);
      const rows = await this.prisma.$queryRawUnsafe<{ id: string; name: string; phone: string | null }[]>(
        `SELECT id, name, phone FROM customer_leads
         WHERE right(regexp_replace(coalesce(phone,''), '\\D', '', 'g'), 9) = $1
            OR right(regexp_replace(coalesce(mobile,''), '\\D', '', 'g'), 9) = $1 LIMIT 5`, tail,
      ).catch(() => []);
      out.push(...rows.map((r) => ({ ...r, matchedBy: 'phone' })));
    }
    if (c.email?.includes('@')) {
      const rows = await this.prisma.customerLead.findMany({
        where: { email: { equals: c.email, mode: 'insensitive' } }, select: { id: true, name: true, phone: true }, take: 5,
      }).catch(() => []);
      for (const r of rows) if (!out.some((o) => o.id === r.id)) out.push({ ...r, matchedBy: 'email' });
    }
    return out;
  }

  // ── Role management ───────────────────────────────────────────────────────
  async addRole(user: RequestUser, id: string, dto: { contactType: string; customerLeadId?: string; agencyId?: string; employeeId?: string; position?: string; assignedSellerId?: string }) {
    await this.assertCanClassify(user);
    if (!ROLE_TYPES.includes(dto.contactType)) throw new BadRequestException('Invalid contact type');
    // Rule 2 — `sales` must come from the employee directory, enforced server-side.
    if (dto.contactType === 'sales') {
      this.assertManager(user, 'set the Sales role');
      if (!dto.employeeId) throw new BadRequestException('The Sales role requires an employee');
      const emp = await this.prisma.employee.findUnique({ where: { id: dto.employeeId }, select: { id: true } });
      if (!emp) throw new BadRequestException('Employee not found');
    }
    const contact = await this.prisma.lineContact.findUnique({ where: { id }, select: { id: true } });
    if (!contact) throw new NotFoundException('Contact not found');
    await this.ensureRole(id, dto.contactType, {
      customerLeadId: dto.customerLeadId ?? null,
      agencyId: dto.agencyId ?? null,
      employeeId: dto.employeeId ?? null,
      position: dto.position ?? null,
      assignedSellerId: dto.assignedSellerId ?? null,
    }, user.id);
    // Ids and the type only - a LINE contact is a customer or an agent, so no name or number here.
    auditQuietly(() => this.audit?.log(user.id, 'update', 'line_contact', id, {
      note: `classified as ${dto.contactType}`, contactType: dto.contactType,
      customerLeadId: dto.customerLeadId ?? null, agencyId: dto.agencyId ?? null, employeeId: dto.employeeId ?? null,
    }));
    return this.detail(id);
  }

  /** Removing the last role returns the contact to Unclassified automatically (no extra state). */
  async removeRole(user: RequestUser, id: string, roleId: string) {
    await this.assertCanClassify(user);
    const gone = await this.prisma.lineContactRole.deleteMany({ where: { id: roleId, lineContactId: id } });
    if (gone.count) {
      auditQuietly(() => this.audit?.log(user.id, 'update', 'line_contact', id, { note: 'removed a role', roleId }));
    }
    return this.detail(id);
  }

  async addTag(user: RequestUser, ids: string[], tag: string) {
    await this.assertCanClassify(user);
    if (!tag.trim()) throw new BadRequestException('Tag is required');
    for (const id of ids) {
      const done = await this.prisma.lineContact.update({ where: { id }, data: { tags: { push: tag.trim() } } }).then(() => true).catch(() => false);
      if (done) auditQuietly(() => this.audit?.log(user.id, 'update', 'line_contact', id, { note: `tagged ${tag.trim().slice(0, 60)}`, tag: tag.trim().slice(0, 60) }));
    }
    return { ok: true, updated: ids.length };
  }

  // ── Audience resolution (rules 3, 4, 7, 8) ────────────────────────────────
  /**
   * Resolves an audience to DISTINCT contacts. Always queried at line_contacts level with a
   * `roles: { some }` EXISTS filter — never by iterating roles, which would duplicate sends (rule 7).
   */
  async resolveAudience(
    user: RequestUser,
    opts: { audienceType: string; audienceFilter?: any; includeUnclassified?: boolean; broadcastType?: string },
  ) {
    const { audienceType } = opts;
    // Rule 4 — internal message types may only target sales.
    if (opts.broadcastType && INTERNAL_TYPES.includes(opts.broadcastType) && audienceType !== 'sales') {
      throw new BadRequestException(`A "${opts.broadcastType}" broadcast is internal and can only be sent to Sales`);
    }
    // Rule 3 — only Manager/Admin may include Unclassified.
    if (opts.includeUnclassified) this.assertManager(user, 'include Unclassified contacts');
    // Sending to customers/agencies is Manager/Admin only.
    if (['customer', 'agency', 'all', 'custom'].includes(audienceType)) this.assertManager(user, 'send to customers or agencies');

    const f = opts.audienceFilter ?? {};
    const roleWhere: any = {};
    if (audienceType === 'custom') {
      if (f.contactTypes?.length) roleWhere.contactType = { in: f.contactTypes };
      if (f.agencyId) roleWhere.agencyId = f.agencyId;
      if (f.assignedSellerId) roleWhere.assignedSellerId = f.assignedSellerId;
    } else if (audienceType === 'all') {
      roleWhere.contactType = { in: ALL_ROLE_TYPES };
    } else {
      roleWhere.contactType = audienceType;
    }

    const base: any = { status: 'active' }; // rule 8
    if (f.language) base.language = f.language;
    if (f.projectInterest) base.projectInterest = { has: f.projectInterest };

    const clauses: any[] = [{ ...base, roles: { some: roleWhere } }];
    if (opts.includeUnclassified) clauses.push({ ...base, roles: { none: {} } });

    const contacts = await this.prisma.lineContact.findMany({
      where: { OR: clauses },
      include: { roles: { select: { contactType: true } } },
      take: 5000,
    });

    // Excluded counts for the Preview step (rule 8) — so the sender sees where people went.
    const [blocked, inactive, unclassifiedExcluded] = await Promise.all([
      this.prisma.lineContact.count({ where: { status: 'blocked' } }),
      this.prisma.lineContact.count({ where: { status: 'inactive' } }),
      opts.includeUnclassified ? Promise.resolve(0) : this.prisma.lineContact.count({ where: { status: 'active', roles: { none: {} } } }),
    ]);

    const byType: Record<string, number> = {};
    for (const c of contacts) for (const t of [...new Set(c.roles.map((r) => r.contactType))]) byType[t] = (byType[t] ?? 0) + 1;

    return {
      contacts: contacts.map((c) => ({
        id: c.id, lineUserId: c.lineUserId, displayName: c.displayName, pictureUrl: c.pictureUrl,
        matchedRoles: [...new Set(c.roles.map((r) => r.contactType))],
      })),
      total: contacts.length,
      byType,
      excluded: { blocked, inactive, unclassified: unclassifiedExcluded },
    };
  }

  /** Recipient count only — used for the live counter in step 1 / Custom Selection. */
  async audienceCount(user: RequestUser, opts: { audienceType: string; audienceFilter?: any; includeUnclassified?: boolean; broadcastType?: string }) {
    const r = await this.resolveAudience(user, opts);
    return { total: r.total, byType: r.byType, excluded: r.excluded };
  }
}
