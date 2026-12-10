import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { auditQuietly } from '../audit/audit-changes';
import { PrismaService } from '../prisma/prisma.service';
import { LineService } from '../notification/line.service';
import { RequestUser } from '../common/current-user.decorator';
import { isLineUserId } from '../line-rich-menu/rich-menu.definitions';
import { CustomerSightService } from '../common/customer-sight';
import { sightIds, sightService, type SightIds } from '../common/sight-ids';

/** Broadcast types that are internal-only (rule 4) — may only go to the `sales` audience. */
export const INTERNAL_TYPES = ['hr', 'it', 'training'];
export const ROLE_TYPES = ['sales', 'customer', 'agency', 'partner', 'other'];
/** "All" = these three. Unclassified is deliberately excluded (rule 3). */
const ALL_ROLE_TYPES = ['sales', 'customer', 'agency'];

const MANAGER_ROLES = ['admin', 'manager', 'super_admin'];

export interface AudienceFilter {
  contactTypes?: string[]; agencyId?: string; assignedSellerId?: string; language?: string; projectInterest?: string;
}
export interface AudienceOptions {
  audienceType: string; // sales | customer | agency | all | custom
  audienceFilter?: Record<string, unknown> | null;
  includeUnclassified?: boolean;
  broadcastType?: string;
}
/** Does this audience include that kind of contact? */
const asksFor = (type: string, audienceType: string, f: AudienceFilter) => audienceType === type || audienceType === 'all'
  || (audienceType === 'custom' && (!f.contactTypes?.length || f.contactTypes.includes(type)));
/** One LINE account in an audience. `id` is for the screen; the two record ids say who they are. */
export interface AudiencePerson {
  id: string; lineContactId: string | null; employeeId: string | null;
  lineUserId: string; displayName: string | null; pictureUrl: string | null; matchedRoles: string[];
}

@Injectable()
export class LineContactService {
  private readonly logger = new Logger(LineContactService.name);

  constructor(
    private prisma: PrismaService,
    private line: LineService,
    // Optional so the specs that build this service by hand keep working (History, 2026-12-01).
    @Optional() private audit?: AuditService,
  ) {}

  private sightSvc?: CustomerSightService;
  private get sight(): CustomerSightService {
    return (this.sightSvc ??= sightService(this.prisma));
  }

  /**
   * Which LINE contacts a person may read (owner, 2026-12-10 — common/customer-sight.ts). A manager:
   * every one. Anyone else: only the contacts linked to a customer or an agency in their sight. A
   * contact linked to nobody (Unclassified), or only to staff, is nobody's customer or agency, and is
   * left to the managers who classify it — the safe side of an open question, flagged to the owner.
   * These used to be every follower's phone and email, and the customers matched to them, for anybody.
   */
  private async contactSight(user: RequestUser): Promise<{ ids: SightIds; where: Record<string, unknown> | null }> {
    const ids = await sightIds(this.prisma, await this.sight.sightFor(user));
    if (ids.all) return { ids, where: null };
    return { ids, where: { roles: { some: { OR: [{ customerLeadId: { in: ids.leadIds } }, { agencyId: { in: ids.agencyIds } }] } } } };
  }

  /** Refuse a contact outside the sight; an id that does not exist is "not found". */
  private async assertContact(user: RequestUser, id: string): Promise<SightIds> {
    const { ids, where } = await this.contactSight(user);
    if (!where) return ids;
    const seen = await this.prisma.lineContact.findFirst({ where: { AND: [{ id }, where] }, select: { id: true } });
    if (seen) return ids;
    const exists = await this.prisma.lineContact.findUnique({ where: { id }, select: { id: true } });
    if (!exists) throw new NotFoundException('Contact not found');
    throw new ForbiddenException('This LINE contact is not linked to a customer or an agency of yours.');
  }

  // ── Permissions (server-side; decided on user.role, matching this repo's convention) ──
  private isManager(user: Pick<RequestUser, 'role'>) {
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
  private assertManager(user: Pick<RequestUser, 'role'>, what: string) {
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
  async list(user: RequestUser, q: { search?: string; type?: string; status?: string; project?: string; agencyId?: string; assignedSellerId?: string }) {
    const where: any = {};
    const { ids, where: inSight } = await this.contactSight(user);
    // in an AND, so the type / agency / seller filters on `roles` cannot replace it
    if (inSight) where.AND = [inSight];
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
    // the company shown is an agency in sight: another agency on the same person stays unnamed
    const agencyIds = ([...new Set(rows.flatMap((r) => r.roles.map((x) => x.agencyId)).filter(Boolean))] as string[])
      .filter((id) => ids.all || ids.agencyIds.includes(id));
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

  /** One contact, for a person who may read it; `user` absent = an internal caller that already checked. */
  async detail(id: string, user?: RequestUser) {
    const ids: SightIds = user ? await this.assertContact(user, id) : { all: true };
    const c = await this.prisma.lineContact.findUnique({ where: { id }, include: { roles: true } });
    if (!c) throw new NotFoundException('Contact not found');
    // another seller's customer or agency on the same person is not named
    const agencyIds = (c.roles.map((r) => r.agencyId).filter(Boolean) as string[]).filter((x) => ids.all || ids.agencyIds.includes(x));
    const leadIds = (c.roles.map((r) => r.customerLeadId).filter(Boolean) as string[]).filter((x) => ids.all || ids.leadIds.includes(x));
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
  async possibleLeads(id: string, user: RequestUser) {
    // only for a contact the person may read, and only customers in their sight (owner, 2026-12-10)
    const ids = await this.assertContact(user, id);
    const inSight = (leadId: string) => ids.all || ids.leadIds.includes(leadId);
    const c = await this.prisma.lineContact.findUnique({ where: { id }, select: { phone: true, email: true } });
    if (!c) throw new NotFoundException('Contact not found');
    const out: { id: string; name: string; phone: string | null; matchedBy: string }[] = [];
    const digits = (c.phone ?? '').replace(/\D/g, '');
    if (digits.length >= 8) {
      const tail = digits.slice(-9);
      // the sight goes into the query, so the five found are five of theirs
      const rows = await this.prisma.$queryRawUnsafe<{ id: string; name: string; phone: string | null }[]>(
        `SELECT id, name, phone FROM customer_leads
         WHERE (right(regexp_replace(coalesce(phone,''), '\\D', '', 'g'), 9) = $1
            OR right(regexp_replace(coalesce(mobile,''), '\\D', '', 'g'), 9) = $1)
           ${ids.all ? '' : 'AND id = ANY($2::text[])'} LIMIT 5`,
        ...(ids.all ? [tail] : [tail, ids.leadIds]),
      ).catch(() => []);
      out.push(...rows.filter((r) => inSight(r.id)).map((r) => ({ ...r, matchedBy: 'phone' })));
    }
    if (c.email?.includes('@')) {
      const rows = await this.prisma.customerLead.findMany({
        where: { email: { equals: c.email, mode: 'insensitive' }, ...(ids.all ? {} : { id: { in: ids.leadIds } }) },
        select: { id: true, name: true, phone: true }, take: 5,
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
  /** Rules 3 and 4, and "customers and agencies are written to by Manager/Admin only". Throws when refused. */
  assertMayTarget(user: Pick<RequestUser, 'role'>, opts: AudienceOptions) {
    const { audienceType } = opts;
    // Rule 4 — internal message types may only target sales.
    if (opts.broadcastType && INTERNAL_TYPES.includes(opts.broadcastType) && audienceType !== 'sales') {
      throw new BadRequestException(`A "${opts.broadcastType}" broadcast is internal and can only be sent to Sales`);
    }
    // Rule 3 — only Manager/Admin may include Unclassified.
    if (opts.includeUnclassified) this.assertManager(user, 'include Unclassified contacts');
    // Sending to customers/agencies is Manager/Admin only.
    if (['customer', 'agency', 'all', 'custom'].includes(audienceType)) this.assertManager(user, 'send to customers or agencies');
  }

  /** The audience, for a person allowed to write to it. The count, the preview and the send all end here. */
  async resolveAudience(user: Pick<RequestUser, 'role'>, opts: AudienceOptions) {
    this.assertMayTarget(user, opts);
    return this.findAudience(opts);
  }

  /**
   * Resolves an audience to DISTINCT people. It checks nothing: callers go through `resolveAudience`,
   * or have called `assertMayTarget` for the person behind the send. Contacts are queried at line_contacts level with a
   * `roles: { some }` EXISTS filter — never by iterating roles, which would duplicate sends (rule 7).
   *
   * Staff and agencies who linked LINE themselves are added (2026-12-07): `onFollow` is the only
   * thing that gives a contact the Sales or Agency role, and it runs when somebody ADDS the bot —
   * usually before they link, and never for anyone linked before this table existed. So "Sales"
   * resolved to one person while the old staff send reached everybody linked. The link itself is
   * the evidence rule 1 asks for. One entry per LINE account, whichever way it was found.
   */
  async findAudience(opts: AudienceOptions) {
    const { audienceType } = opts;
    const f = (opts.audienceFilter ?? {}) as AudienceFilter;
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
    if (asksFor('sales', audienceType, f)) {
      // Somebody who left the company keeps their contact, and its Sales role: internal messages go to
      // Sales only. They stay in the audience if they are also a customer or an agency.
      // Asked as "works here now", so a deleted staff record counts as gone too.
      const staff = await this.prisma.employee.findMany({ where: { isActive: true }, select: { id: true } });
      roleWhere.OR = [{ contactType: { not: 'sales' } }, { employeeId: null }, { employeeId: { in: staff.map((e) => e.id) } }];
    }

    const base: any = { status: 'active' }; // rule 8
    if (f.language) base.language = f.language;
    if (f.projectInterest) base.projectInterest = { has: f.projectInterest };

    const clauses: any[] = [{ ...base, roles: { some: roleWhere } }];
    if (opts.includeUnclassified) clauses.push({ ...base, roles: { none: {} } });

    const [contacts, linked] = await Promise.all([
      this.prisma.lineContact.findMany({
        where: { OR: clauses },
        include: { roles: { select: { contactType: true } } },
        take: 5000,
      }),
      this.linkedPeople(audienceType, f),
    ]);

    const people = new Map<string, AudiencePerson>();
    for (const c of contacts) {
      people.set(c.lineUserId, {
        id: c.id, lineContactId: c.id, employeeId: null, lineUserId: c.lineUserId, displayName: c.displayName, pictureUrl: c.pictureUrl,
        matchedRoles: [...new Set(c.roles.map((r) => r.contactType))],
      });
    }
    if (linked.length) {
      // A linked person who blocked or left the bot is still blocked (rule 8), so their contact decides.
      const known = await this.prisma.lineContact.findMany({
        where: { lineUserId: { in: linked.map((p) => p.lineUserId) } },
        select: { id: true, lineUserId: true, status: true, displayName: true, pictureUrl: true },
      });
      const byLine = new Map(known.map((k) => [k.lineUserId, k]));
      for (const p of linked) {
        const contact = byLine.get(p.lineUserId);
        if (contact && contact.status !== 'active') continue;
        const had = people.get(p.lineUserId);
        people.set(p.lineUserId, {
          id: had?.id ?? contact?.id ?? `${p.role}:${p.recordId}`,
          lineContactId: had?.lineContactId ?? contact?.id ?? null,
          employeeId: p.role === 'sales' ? p.recordId : had?.employeeId ?? null,
          lineUserId: p.lineUserId,
          displayName: had?.displayName ?? contact?.displayName ?? p.name,
          pictureUrl: had?.pictureUrl ?? contact?.pictureUrl ?? null,
          matchedRoles: [...new Set([...(had?.matchedRoles ?? []), p.role])],
        });
      }
    }
    const list = [...people.values()];

    // Excluded counts for the Preview step (rule 8) — so the sender sees where people went.
    const [blocked, inactive, unclassifiedExcluded] = await Promise.all([
      this.prisma.lineContact.count({ where: { status: 'blocked' } }),
      this.prisma.lineContact.count({ where: { status: 'inactive' } }),
      opts.includeUnclassified ? Promise.resolve(0) : this.prisma.lineContact.count({
        // somebody reached through their own link is not left out, whatever their contact says
        where: { status: 'active', roles: { none: {} }, lineUserId: { notIn: linked.map((p) => p.lineUserId) } },
      }),
    ]);

    const byType: Record<string, number> = {};
    for (const c of list) for (const t of c.matchedRoles) byType[t] = (byType[t] ?? 0) + 1;

    return { contacts: list, total: list.length, byType, excluded: { blocked, inactive, unclassified: unclassifiedExcluded } };
  }

  /**
   * Active staff and agencies with their own LINE link, when the audience asks for that group. The
   * language, project and seller filters describe a contact, so a filter like that leaves these
   * people to the contact query alone.
   */
  private async linkedPeople(audienceType: string, f: AudienceFilter) {
    if (f.language || f.projectInterest || (audienceType === 'custom' && f.assignedSellerId)) return [];
    const agencyId = audienceType === 'custom' ? f.agencyId : undefined;
    const [staff, agencies] = await Promise.all([
      asksFor('sales', audienceType, f) && !agencyId
        ? this.prisma.employee.findMany({ where: { lineUserId: { not: null }, isActive: true }, select: { id: true, name: true, lineUserId: true } })
        : [],
      asksFor('agency', audienceType, f)
        ? this.prisma.agency.findMany({ where: { lineUserId: { not: null }, ...(agencyId ? { id: agencyId } : {}) }, select: { id: true, name: true, lineUserId: true } })
        : [],
    ]);
    return [
      ...staff.map((e) => ({ role: 'sales', recordId: e.id, name: e.name, lineUserId: (e.lineUserId ?? '').trim() })),
      ...agencies.map((a) => ({ role: 'agency', recordId: a.id, name: a.name ?? null, lineUserId: (a.lineUserId ?? '').trim() })),
      // an employee record can hold a blank or hand-typed value, which LINE refuses
    ].filter((p) => isLineUserId(p.lineUserId));
  }

  /** Recipient count only — used for the live counter in step 1 / Custom Selection. */
  async audienceCount(user: RequestUser, opts: AudienceOptions) {
    const r = await this.resolveAudience(user, opts);
    return { total: r.total, byType: r.byType, excluded: r.excluded };
  }
}
