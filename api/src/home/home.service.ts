import { Injectable, NotFoundException, ForbiddenException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { RequestUser } from '../common/current-user.decorator';
import { endOfDayExclusive, parseDayUTC } from '../common/day-range';
import { SOLD_UNITS_DEFINITION, describePeriod } from '../agency/sold-units.rules';
import { canViewTeamsOverview, rollUpTeams, totalsOf } from './teams-overview.rules';

const DAY = 86400000;

@Injectable()
export class HomeService {
  constructor(private prisma: PrismaService) {}

  private async resolveEmployee(userId: string) {
    return this.prisma.employee.findFirst({ where: { userId }, select: { id: true, name: true, teamId: true } });
  }

  /** ข้อมูลที่ใช้ตัดสินว่าประกาศส่งถึง user คนนี้ไหม (ให้ตรงกับ AnnouncementService.matches) */
  private async announcementCtx(userId: string) {
    const [user, emp] = await Promise.all([
      this.prisma.user.findUnique({ where: { id: userId }, select: { role: true } }).catch(() => null),
      this.prisma.employee.findFirst({ where: { userId }, select: { position: true, teamId: true } }).catch(() => null),
    ]);
    return { userId, role: user?.role ?? '', position: emp?.position ?? null, teamId: emp?.teamId ?? null };
  }

  private announcementMatches(a: any, ctx: { userId: string; role: string; position?: string | null; teamId?: string | null }) {
    switch (a.audienceType) {
      case 'role':
        return (a.audienceRoles ?? []).some((r: string) => r === ctx.role || r === ctx.position);
      case 'team':
        return !!ctx.teamId && (a.audienceTeamIds ?? []).includes(ctx.teamId);
      case 'user':
        return (a.audienceUserIds ?? []).includes(ctx.userId);
      default:
        return true; // all
    }
  }

  /** Unified activity feed — aggregates recent events from customer records + tasks + visit reports. */
  async feed(userId: string, params: { type?: string; scope?: string; limit?: string; from?: string; to?: string }) {
    const emp = await this.resolveEmployee(userId);
    const limit = Math.min(500, Number(params.limit ?? 40));
    const type = params.type && params.type !== 'all' ? params.type : undefined;
    const posts: any[] = [];
    // ช่วงวันที่ — กรองตอนท้ายด้วย occurredAt เพราะแต่ละแหล่งใช้ชื่อคอลัมน์เวลาต่างกัน
    const fromTs = params.from ? new Date(`${params.from}T00:00:00.000Z`).getTime() : null;
    const toTs = params.to ? new Date(`${params.to}T23:59:59.999Z`).getTime() : null;

    // customer sub-records (conversation/deal/task/case/expense/quotation/...)
    if (!type || ['conversation', 'deal', 'task', 'case', 'expense', 'quotation', 'sales_order', 'contract', 'activity'].includes(type)) {
      const recs = await this.prisma.customerRecord.findMany({
        where: { ...(type ? { kind: type } : {}) },
        orderBy: { createdAt: 'desc' }, take: 200,
      });
      const leadIds = [...new Set(recs.map((r) => r.customerLeadId))];
      const leads = await this.prisma.customerLead.findMany({ where: { id: { in: leadIds } }, select: { id: true, name: true } });
      const leadMap = new Map(leads.map((l) => [l.id, l.name]));
      for (const r of recs) {
        const d: any = r.data ?? {};
        posts.push({
          id: r.id, type: r.kind,
          occurredAt: r.createdAt,
          title: d.subject || d.dealName || d.conversationType || d.contractName || d.eventName || r.kind,
          customerName: leadMap.get(r.customerLeadId) ?? '',
          description: d.description || d.note || d.callOutcome || '',
          status: r.status ?? undefined,
        });
      }
    }

    // tasks (assigned / completed)
    if (!type || ['task', 'activity'].includes(type)) {
      const tasks = await this.prisma.task.findMany({
        where: {}, orderBy: { updatedAt: 'desc' }, take: 100,
        include: {
          agency: { select: { name: true } },
          // Employee ไม่มีรูป ต้องดึงผ่าน user ที่ผูกไว้
          assignedTo: { select: { name: true, user: { select: { photoUrl: true } } } },
        },
      });
      for (const t of tasks) {
        posts.push({
          id: `task-${t.id}`, type: t.status === 'done' ? 'task_completed' : 'assigned',
          occurredAt: t.doneAt ?? t.updatedAt,
          actor: t.assignedTo?.name,
          actorPhoto: t.assignedTo?.user?.photoUrl ?? null,
          title: t.title,
          customerName: t.agency?.name ?? t.customerName ?? '',
          description: t.description ?? '',
          status: t.status,
        });
      }
    }

    // visit reports (activity)
    if (!type || type === 'activity') {
      const reports = await this.prisma.visitReport.findMany({
        where: { summary: { not: null } }, orderBy: { createdAt: 'desc' }, take: 60,
        include: {
          visitPlan: {
            include: {
              agency: { select: { name: true } },
              employee: { select: { name: true, user: { select: { photoUrl: true } } } },
            },
          },
        },
      });
      for (const r of reports) {
        posts.push({
          id: `vr-${r.id}`, type: 'activity',
          occurredAt: r.createdAt,
          actor: r.visitPlan?.employee?.name,
          actorPhoto: r.visitPlan?.employee?.user?.photoUrl ?? null,
          title: 'Site Visit',
          customerName: r.visitPlan?.agency?.name ?? '',
          description: r.summary ?? '',
        });
      }
    }

    // bookings (จองห้อง) — เชื่อมข้อมูลจาก /bookings มาแสดงใน feed
    if (!type || ['booking'].includes(type)) {
      const bookings = await this.prisma.booking.findMany({
        // ดีลที่ลบแล้ว + ข้อมูล legacy ที่ import เข้ามา ต้องไม่ขึ้น feed (ให้ตรงกับ /deals)
        where: { deletedAt: null, dataScope: { not: 'legacy' } },
        orderBy: { createdAt: 'desc' }, take: 50,
      });
      const agIds = [...new Set(bookings.map((b) => b.agencyId).filter(Boolean) as string[])];
      const saleIds = [...new Set(bookings.map((b) => b.saleId).filter(Boolean) as string[])];
      const [ags, sales] = await Promise.all([
        agIds.length ? this.prisma.agency.findMany({ where: { id: { in: agIds } }, select: { id: true, name: true } }) : [],
        saleIds.length ? this.prisma.user.findMany({ where: { id: { in: saleIds } }, select: { id: true, name: true, photoUrl: true } }) : [],
      ]);
      const agMap = new Map(ags.map((a) => [a.id, a.name]));
      const saleMap = new Map(sales.map((s) => [s.id, s.name]));
      const salePhoto = new Map(sales.map((s) => [s.id, s.photoUrl]));
      for (const b of bookings) {
        posts.push({
          id: `bk-${b.id}`, type: 'booking', occurredAt: b.createdAt,
          actor: b.saleId ? saleMap.get(b.saleId) : undefined,
          actorPhoto: b.saleId ? salePhoto.get(b.saleId) ?? null : null,
          title: `Booking · ${b.status}`,
          customerName: (b.agencyId ? agMap.get(b.agencyId) : undefined) ?? b.projectName ?? '',
          description: [b.customerName, b.unit].filter(Boolean).join(' · '),
          status: b.status,
        });
      }
    }

    // deposits (เงินจอง) — เชื่อมข้อมูลจาก /deposits มาแสดงใน feed
    if (!type || ['deposit'].includes(type)) {
      const deposits = await this.prisma.agencyDeposit.findMany({
        orderBy: { createdAt: 'desc' }, take: 50,
        include: { lead: { select: { agencyName: true } } },
      });
      for (const d of deposits) {
        posts.push({
          id: `dep-${d.id}`, type: 'deposit', occurredAt: d.createdAt,
          title: `Deposit · ${d.depositStatus}`,
          customerName: d.lead?.agencyName ?? '',
          description: `THB ${Number(d.depositAmount).toLocaleString()}${d.paymentMethod ? ' · ' + d.paymentMethod : ''}`,
          status: d.depositStatus,
        });
      }
    }

    // office visits (ลูกค้าเข้าออฟฟิศ — Walk-in/นัดหมาย/ชำระเงิน/เอกสาร/ติดตามงาน)
    if (!type || ['office_visit', 'visit'].includes(type)) {
      const ovs = await this.prisma.officeVisit.findMany({ where: { deletedAt: null }, orderBy: { visitAt: 'desc' }, take: 50 }).catch(() => [] as any[]);
      const agIds = [...new Set(ovs.map((o) => o.agencyId).filter(Boolean) as string[])];
      const saleIds = [...new Set(ovs.map((o) => o.saleId).filter(Boolean) as string[])];
      const [ags, sales] = await Promise.all([
        agIds.length ? this.prisma.agency.findMany({ where: { id: { in: agIds } }, select: { id: true, name: true } }) : [],
        saleIds.length ? this.prisma.user.findMany({ where: { id: { in: saleIds } }, select: { id: true, name: true, photoUrl: true } }) : [],
      ]);
      const agMap = new Map(ags.map((a) => [a.id, a.name]));
      const saleMap = new Map(sales.map((s) => [s.id, s.name]));
      const salePhoto = new Map(sales.map((s) => [s.id, s.photoUrl]));
      const purposeLabel: Record<string, string> = {
        walk_in: 'Walk-in', appointment: 'Appointment', payment: 'Payment',
        document: 'Document', inspection: 'Follow-up', other: 'Other',
      };
      for (const o of ovs as any[]) {
        const photoCount = Array.isArray(o.photos) ? o.photos.length : 0;
        posts.push({
          id: `ov-${o.id}`, type: 'office_visit', occurredAt: o.visitAt,
          actor: o.saleId ? saleMap.get(o.saleId) : undefined,
          actorPhoto: o.saleId ? salePhoto.get(o.saleId) ?? null : null,
          title: `Office visit · ${purposeLabel[o.purpose] ?? o.purpose}`,
          customerName: o.customerName ?? (o.agencyId ? agMap.get(o.agencyId) : '') ?? '',
          description: [o.agencyId ? agMap.get(o.agencyId) : null, o.note, photoCount ? `📷 ${photoCount} photos` : null].filter(Boolean).join(' · '),
          status: o.status,
          photoCount,
        });
      }
    }

    // Agency / Appointment / Plan activity (add / edit / delete) — everything sale/closer do in the system (from audit log)
    if (!type || ['agency', 'appointment', 'plan', 'activity'].includes(type)) {
      const entWhere = type
        ? { entity: type === 'plan' ? { in: ['visit_plan', 'plans'] } : type }
        : { entity: { in: ['agency', 'appointment', 'booking', 'office_visit', 'customer_lead', 'visit_plan', 'plans', 'agency_location'] } };
      const audits = await this.prisma.auditLog.findMany({
        where: entWhere as any,
        orderBy: { createdAt: 'desc' }, take: 150,
        include: { user: { select: { name: true, photoUrl: true } } },
      }).catch(() => [] as any[]);
      const agIds = [...new Set(audits.filter((a) => a.entity === 'agency').map((a) => a.entityId).filter(Boolean) as string[])];
      const ags = agIds.length ? await this.prisma.agency.findMany({ where: { id: { in: agIds } }, select: { id: true, name: true } }) : [];
      const agMap = new Map(ags.map((a) => [a.id, a.name]));
      const verb: Record<string, string> = { create: 'added', update: 'edited', delete: 'deleted', assign: 'assigned', unassign: 'unassigned', restore: 'restored', approve: 'approved', login: 'logged in', impersonate: 'impersonated' };
      const entLabel: Record<string, string> = { agency: 'Agency', appointment: 'Appointment', booking: 'Booking', office_visit: 'Office visit', customer_lead: 'Customer', visit_plan: 'Site Visit plan', plans: 'Plan', agency_location: 'Agency location' };
      for (const a of audits as any[]) {
        const meta: any = a.metadata ?? {};
        const name = a.entity === 'agency'
          ? (a.entityId ? agMap.get(a.entityId) : undefined)
          : (meta.agencyName || meta.customerName || meta.apptNo || '');
        const changes: string[] = Array.isArray(meta.changes) ? meta.changes : [];
        posts.push({
          id: `au-${a.id}`, type: a.entity, occurredAt: a.createdAt,
          actor: a.user?.name,
          actorPhoto: a.user?.photoUrl ?? null,
          title: `${verb[a.action] ?? a.action} ${entLabel[a.entity] ?? a.entity}`,
          customerName: name ?? '',
          description: changes.length ? `Changed: ${changes.join(', ')}` : (meta.action || ''),
          status: meta.status,
        });
      }
    }

    // Site-visit check-ins (เข้าเยี่ยม agency หน้างาน) — sale ที่เช็คอินจริง
    if (!type || ['visit', 'activity'].includes(type)) {
      const checkins = await this.prisma.visitCheckin.findMany({
        orderBy: { checkinAt: 'desc' }, take: 60,
        include: {
          employee: { select: { name: true, user: { select: { photoUrl: true } } } },
          visitPlan: { include: { agency: { select: { name: true } } } },
        },
      }).catch(() => [] as any[]);
      for (const c of checkins as any[]) {
        posts.push({
          id: `ci-${c.id}`, type: 'visit', occurredAt: c.checkinAt,
          actor: c.employee?.name,
          actorPhoto: c.employee?.user?.photoUrl ?? null,
          title: 'Site Visit check-in',
          customerName: c.visitPlan?.agency?.name ?? '',
          description: `${c.distanceMeters ?? '?'} m · ${c.gpsStatus ?? ''}`,
          status: 'done',
        });
      }
    }

    // Announcements / company news — ประกาศที่เผยแพร่แล้วและส่งถึง user คนนี้
    if (!type || ['announcement', 'news'].includes(type)) {
      const anns = await this.prisma.announcement.findMany({
        where: { status: 'published' },
        orderBy: [{ isPinned: 'desc' }, { publishedAt: 'desc' }], take: 40,
      }).catch(() => [] as any[]);
      const ctx = await this.announcementCtx(userId);
      const visible = (anns as any[]).filter((a) => {
        if (a.expiredAt && new Date(a.expiredAt).getTime() <= Date.now()) return false;
        return this.announcementMatches(a, ctx);
      });
      const authorIds = [...new Set(visible.map((a) => a.authorId).filter(Boolean))];
      const authors = authorIds.length
        ? await this.prisma.user.findMany({ where: { id: { in: authorIds } }, select: { id: true, name: true, photoUrl: true } }).catch(() => [])
        : [];
      const authorName = new Map(authors.map((u) => [u.id, u.name]));
      const authorPhoto = new Map(authors.map((u) => [u.id, u.photoUrl]));
      for (const a of visible) {
        posts.push({
          id: `ann-${a.id}`, type: 'announcement',
          occurredAt: a.publishedAt ?? a.createdAt,
          actor: authorName.get(a.authorId) ?? '',
          actorPhoto: authorPhoto.get(a.authorId) ?? null,
          title: `${a.isPinned ? '📌 ' : '📢 '}${a.title}`,
          customerName: '',
          description: a.summary ?? (a.content ? String(a.content).replace(/<[^>]*>/g, '').slice(0, 160) : ''),
          status: a.priority,
          link: `/news?id=${a.id}`,
          isPinned: a.isPinned,
        });
      }
    }

    const inRange = (fromTs == null && toTs == null)
      ? posts
      : posts.filter((p) => {
          const ts = new Date(p.occurredAt).getTime();
          if (Number.isNaN(ts)) return false;
          if (fromTs != null && ts < fromTs) return false;
          if (toTs != null && ts > toTs) return false;
          return true;
        });
    inRange.sort((a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime());
    void emp; // scope filtering hook (Me/team) — extend when owners are populated
    return inRange.slice(0, limit);
  }

  /** "Your Performance This Week" — user's counts this week. */
  async performanceWeek(userId: string) {
    const emp = await this.resolveEmployee(userId);
    const now = Date.now();
    const weekAgo = new Date(now - 7 * DAY);
    const [conversation, deal, task, activity, newCustomer] = await Promise.all([
      this.prisma.customerRecord.count({ where: { kind: 'conversation', createdAt: { gte: weekAgo } } }),
      this.prisma.customerRecord.count({ where: { kind: 'deal', createdAt: { gte: weekAgo } } }),
      emp ? this.prisma.task.count({ where: { assignedToId: emp.id, updatedAt: { gte: weekAgo } } }) : 0,
      emp ? this.prisma.visitReport.count({ where: { createdAt: { gte: weekAgo }, visitPlan: { employeeId: emp.id } } }) : 0,
      this.prisma.customerLead.count({ where: { createdAt: { gte: weekAgo } } }),
    ]);
    return { conversation, activity, newCustomer, deal, task };
  }

  /** Summary stat cards. */
  async summary(userId: string) {
    const emp = await this.resolveEmployee(userId);
    const [visit, newLeads, wonDeals, completedOrder, totalCase, sentQuotation] = await Promise.all([
      emp ? this.prisma.visitPlan.count({ where: { employeeId: emp.id, status: 'done' } }) : 0,
      this.prisma.customerLead.count({ where: { primaryType: 'lead' } }),
      this.prisma.customerRecord.count({ where: { kind: 'deal', status: 'Won' } }),
      this.prisma.customerRecord.count({ where: { kind: 'sales_order', status: 'Created' } }),
      this.prisma.customerRecord.count({ where: { kind: 'case' } }),
      this.prisma.customerRecord.count({ where: { kind: 'quotation', status: 'Created' } }),
    ]);
    return { visit, newLeads, wonDeals, completedOrder, totalCase, sentQuotation };
  }

  /** Overdue tasks for the current user. */
  async overdue(userId: string) {
    const emp = await this.resolveEmployee(userId);
    if (!emp) return [];
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const tasks = await this.prisma.task.findMany({
      where: { assignedToId: emp.id, status: { not: 'done' }, dueDate: { lt: today } },
      orderBy: { dueDate: 'asc' }, take: 20,
      include: { agency: { select: { name: true } } },
    });
    return tasks.map((t) => ({ id: t.id, title: t.title, customerName: t.agency?.name ?? t.customerName ?? '', dueDate: t.dueDate }));
  }

  /** Leaderboard by metric across sales/closers. */
  async leaderboard(metric: string, userId: string) {
    const employees = await this.prisma.employee.findMany({
      where: { isActive: true, position: { in: ['sales', 'closer'] } },
      select: { id: true, name: true, code: true, userId: true, user: { select: { photoUrl: true } } },
    });
    const monthAgo = new Date(Date.now() - 30 * DAY);
    const rows = await Promise.all(employees.map(async (e) => {
      let score = 0;
      if (metric === 'conversation') score = await this.prisma.task.count({ where: { assignedToId: e.id, tag: 'call', status: 'done', doneAt: { gte: monthAgo } } });
      else if (metric === 'won') score = await this.prisma.visitPlan.count({ where: { employeeId: e.id, status: 'done', report: { visitType: 'agency_brings_client' } } });
      else if (metric === 'closed') { const done = await this.prisma.visitPlan.count({ where: { employeeId: e.id, status: 'done' } }); const total = await this.prisma.visitPlan.count({ where: { employeeId: e.id } }); score = total ? Math.round((done / total) * 100) : 0; }
      else score = await this.prisma.visitPlan.count({ where: { employeeId: e.id, status: 'done', planDate: { gte: monthAgo } } }); // activity
      return { id: e.id, name: e.name, code: e.code, photoUrl: (e as any).user?.photoUrl ?? null, score, isMe: e.userId === userId };
    }));
    rows.sort((a, b) => b.score - a.score);
    return rows.map((r, i) => ({ ...r, rank: i + 1 }));
  }

  /** Team dashboard — per-staff Lead/Prospect/Customer + ongoing activity/task/deal/chat/quotation/salesorder + overdue summary. */
  /**
   * Per-team metrics for the Teams page (AC-08).
   *
   * Everything is attributed through the team's MEMBERS, because that is the only link a team has
   * to any of this - `Team.members` is the relation, and agencies, visits, tasks and deals all hang
   * off an employee, not off a team.
   *
   * `unitsSold` uses the same definition as everywhere else - won stages only, rentals excluded -
   * and says so, through the same rules module FR16 reads. Two definitions of "units sold" is how
   * this page and the agency page end up disagreeing, which is exactly what AC-08's acceptance
   * measures: "displayed totals match the underlying records for the same filters/date range".
   *
   * The range is half-open: `gte: from` and `lt: endOfDayExclusive(to)`. A `lte: midnight` against
   * a timestamp column drops the last day of the range, and this project has already been bitten by
   * that - see common/day-range.ts.
   */
  async teamsOverview(user: RequestUser, params: { from?: string; to?: string } = {}) {
    if (!canViewTeamsOverview(user?.role)) {
      throw new ForbiddenException('Only an Admin can view the Teams overview');
    }
    const from = parseDayUTC(params.from);
    const toExclusive = endOfDayExclusive(params.to);
    const within = (field: string) =>
      from || toExclusive
        ? { [field]: { ...(from ? { gte: from } : {}), ...(toExclusive ? { lt: toExclusive } : {}) } }
        : {};

    const [teams, members, wonStages] = await Promise.all([
      this.prisma.team.findMany({
        where: { isActive: true },
        select: { id: true, code: true, name: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.employee.findMany({
        where: { isActive: true },
        select: { id: true, userId: true, teamId: true },
      }),
      this.prisma.dealStage.findMany({ where: { isWon: true }, select: { key: true } })
        .then((r) => r.map((x) => x.key))
        .catch(() => [] as string[]),
    ]);

    const empIds = members.map((m) => m.id);
    const userIds = members.map((m) => m.userId).filter(Boolean) as string[];
    if (!empIds.length) {
      const rows = rollUpTeams(teams, members, {});
      return { rows, totals: totalsOf(rows), soldUnitsDefinition: SOLD_UNITS_DEFINITION, period: describePeriod(params.from, params.to) };
    }

    const [assignments, visits, appts, tasksPending, tasksDone, deals] = await Promise.all([
      this.prisma.agencyAssignment.findMany({
        where: { employeeId: { in: empIds }, isActive: true },
        select: { employeeId: true, agencyId: true },
      }),
      this.prisma.visitPlan.groupBy({
        by: ['employeeId'],
        where: { employeeId: { in: empIds }, status: 'done', ...within('planDate') },
        _count: { _all: true },
      }),
      this.prisma.appointment.groupBy({
        by: ['saleId'],
        where: { saleId: { in: userIds }, deletedAt: null, ...within('apptDate') },
        _count: { _all: true },
      }),
      this.prisma.task.groupBy({
        by: ['assignedToId'],
        where: { assignedToId: { in: empIds }, status: { not: 'done' }, ...within('createdAt') },
        _count: { _all: true },
      }),
      this.prisma.task.groupBy({
        by: ['assignedToId'],
        where: { assignedToId: { in: empIds }, status: 'done', ...within('createdAt') },
        _count: { _all: true },
      }),
      // Deals are attributed by the agency's assigned seller, because a booking carries an agency,
      // not an employee. One query, grouped in memory, rather than one per team.
      this.prisma.booking.findMany({
        where: { deletedAt: null, agencyId: { not: null }, ...within('createdAt') },
        select: { agencyId: true, status: true, unitCount: true, dealType: true },
      }),
    ]);

    const agenciesByEmployee = new Map<string, Set<string>>();
    const employeesByAgency = new Map<string, string[]>();
    for (const a of assignments) {
      if (!agenciesByEmployee.has(a.employeeId)) agenciesByEmployee.set(a.employeeId, new Set());
      agenciesByEmployee.get(a.employeeId)!.add(a.agencyId);
      const list = employeesByAgency.get(a.agencyId) ?? [];
      list.push(a.employeeId);
      employeesByAgency.set(a.agencyId, list);
    }

    const unitsSoldByEmployee = new Map<string, number>();
    const unitsHoldingByEmployee = new Map<string, number>();
    for (const d of deals) {
      if (!d.agencyId) continue;
      // A2 - a rental is not a sold unit. Same rule as everywhere else.
      if (d.dealType === 'rental') continue;
      const owners = employeesByAgency.get(d.agencyId) ?? [];
      if (!owners.length) continue;
      const units = d.unitCount ?? 1;
      const target = wonStages.includes(d.status)
        ? unitsSoldByEmployee
        : d.status === 'holding_reservation' ? unitsHoldingByEmployee : null;
      if (!target) continue;
      /**
       * An agency with two assigned sellers would otherwise count its units twice. The deal is
       * credited to ONE of them - the first assignment - so the team total equals the real number
       * of units. Attributing it to both would double a figure people compare against Mango.
       */
      const owner = owners[0];
      target.set(owner, (target.get(owner) ?? 0) + units);
    }

    const num = (rows: { _count: { _all: number } }[], key: string) =>
      new Map(rows.map((r) => [String((r as unknown as Record<string, unknown>)[key] ?? ''), r._count._all]));

    const rows = rollUpTeams(teams, members, {
      agenciesByEmployee,
      agencyVisitsByEmployee: num(visits, 'employeeId'),
      officeVisitsByUser: num(appts, 'saleId'),
      tasksPendingByEmployee: num(tasksPending, 'assignedToId'),
      tasksCompletedByEmployee: num(tasksDone, 'assignedToId'),
      unitsSoldByEmployee,
      unitsHoldingByEmployee,
      planByEmployee: await this.teamPlanTargets(empIds, params),
    });

    return {
      rows,
      totals: totalsOf(rows),
      soldUnitsDefinition: SOLD_UNITS_DEFINITION,
      period: describePeriod(params.from, params.to),
    };
  }

  /** Monthly plan targets for the months the range touches. No range = the current month. */
  private async teamPlanTargets(empIds: string[], params: { from?: string; to?: string }) {
    const start = params.from ? new Date(params.from) : new Date();
    const end = params.to ? new Date(params.to) : start;
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return new Map();
    const plans = await this.prisma.monthlyPlan.findMany({
      where: {
        employeeId: { in: empIds },
        OR: [{
          year: { gte: start.getUTCFullYear(), lte: end.getUTCFullYear() },
        }],
      },
      select: { employeeId: true, year: true, month: true, visitTarget: true, workDayTarget: true, newAgencyTarget: true },
    }).catch(() => [] as { employeeId: string; year: number; month: number; visitTarget: number; workDayTarget: number; newAgencyTarget: number }[]);

    const inRange = (y: number, m: number) => {
      const d = Date.UTC(y, m - 1, 1);
      return d >= Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1)
        && d <= Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), 1);
    };
    const out = new Map<string, { visitTarget: number; workDayTarget: number; newAgencyTarget: number }>();
    for (const pl of plans) {
      if (!inRange(pl.year, pl.month)) continue;
      const cur = out.get(pl.employeeId) ?? { visitTarget: 0, workDayTarget: 0, newAgencyTarget: 0 };
      cur.visitTarget += pl.visitTarget;
      cur.workDayTarget += pl.workDayTarget;
      cur.newAgencyTarget += pl.newAgencyTarget;
      out.set(pl.employeeId, cur);
    }
    return out;
  }

  async team(user: RequestUser, params: { teamId?: string; role?: string }) {
    /**
     * AC-08 - this had NO role requirement at all, so any signed-in account could read every
     * employee's lead, task, activity and deal counts by calling it directly. The page gated itself
     * in the browser only, which the change request says is not enough.
     */
    if (!canViewTeamsOverview(user?.role)) {
      throw new ForbiddenException('Only an Admin can view the Teams page');
    }
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const employees = await this.prisma.employee.findMany({
      where: { isActive: true, ...(params.teamId ? { teamId: params.teamId } : {}) },
      select: { id: true, name: true, code: true, position: true, userId: true, user: { select: { photoUrl: true } } },
      orderBy: { name: 'asc' },
    });
    const empByUser = new Map(employees.filter((e) => e.userId).map((e) => [e.userId as string, e.id]));

    const [leads, tasks, overdueTasks, plans, records] = await Promise.all([
      this.prisma.customerLead.findMany({ select: { ownerIds: true, primaryType: true } }),
      this.prisma.task.groupBy({ by: ['assignedToId'], where: { status: { not: 'done' } }, _count: { _all: true } }),
      this.prisma.task.groupBy({ by: ['assignedToId'], where: { status: { not: 'done' }, dueDate: { lt: today } }, _count: { _all: true } }),
      this.prisma.visitPlan.groupBy({ by: ['employeeId'], where: { status: 'pending' }, _count: { _all: true } }),
      this.prisma.customerRecord.findMany({ select: { kind: true, createdById: true, status: true } }),
    ]);

    const init = () => ({ lead: 0, prospect: 0, customer: 0, activity: 0, task: 0, deal: 0, chat: 0, quotation: 0, salesOrder: 0, overdueTask: 0, overdueActivity: 0, overdueDeal: 0 });
    const map = new Map(employees.map((e) => [e.id, init()]));
    for (const l of leads) for (const oid of l.ownerIds) { const m = map.get(oid); if (m) { if (l.primaryType === 'lead') m.lead++; else if (l.primaryType === 'prospect') m.prospect++; else if (l.primaryType === 'customer') m.customer++; } }
    for (const t of tasks) { const m = map.get(t.assignedToId); if (m) m.task += t._count._all; }
    for (const t of overdueTasks) { const m = map.get(t.assignedToId); if (m) m.overdueTask += t._count._all; }
    for (const p of plans) { const m = map.get(p.employeeId); if (m) m.activity += p._count._all; }
    for (const r of records) { const eid = r.createdById ? empByUser.get(r.createdById) : undefined; const m = eid ? map.get(eid) : undefined; if (!m) continue; if (r.kind === 'deal') m.deal++; else if (r.kind === 'conversation') m.chat++; else if (r.kind === 'quotation') m.quotation++; else if (r.kind === 'sales_order') m.salesOrder++; }

    let rows = employees.map((e) => ({ id: e.id, name: e.name, code: e.code, position: e.position, photoUrl: e.user?.photoUrl ?? null, ...map.get(e.id)! }));
    if (params.role) rows = rows.filter((r) => (r.position ?? '').toLowerCase().includes(params.role!.toLowerCase()));

    const summary = {
      prospectPendingDeal: rows.reduce((s, r) => s + r.prospect, 0),
      overdueActivity: rows.reduce((s, r) => s + r.overdueActivity, 0),
      overdueTask: rows.reduce((s, r) => s + r.overdueTask, 0),
      overdueDeal: rows.reduce((s, r) => s + r.overdueDeal, 0),
    };
    return { summary, rows };
  }

  /** Pending replies — unread notifications standing in for unanswered inbound. */
  async pendingReplies(userId: string) {
    const n = await this.prisma.inAppNotification.findMany({
      where: { userId, read: false }, orderBy: { createdAt: 'desc' }, take: 10,
    });
    return n.map((x) => ({ id: x.id, title: x.title, body: x.body, createdAt: x.createdAt }));
  }

  // ── รายละเอียดของรายการใน Activity Feed ────────────────────────────────
  /** ทำค่าให้อ่านออก — ค่าว่าง/วันที่/บูลีน ไม่ควรโชว์ดิบ ๆ */
  private pretty(v: unknown): string {
    if (v === null || v === undefined || v === '') return '—';
    if (typeof v === 'boolean') return v ? 'Yes' : 'No';
    if (v instanceof Date) return v.toISOString().slice(0, 16).replace('T', ' ');
    if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v)) return v.slice(0, 16).replace('T', ' ');
    if (typeof v === 'object') return JSON.stringify(v);
    return String(v);
  }

  /** แยกชื่อฟิลด์ให้อ่านง่าย: nextActionType → Next action type */
  private fieldLabel(f: string): string {
    return f.replace(/([A-Z])/g, ' $1').replace(/[_-]+/g, ' ')
      .replace(/^./, (c) => c.toUpperCase()).trim();
  }

  /**
   * คลิกรายการใน feed แล้วดูรายละเอียด
   * จุดสำคัญคือ audit log — feed บอกแค่ "Changed: outcome" แต่ของจริงมี before/after อยู่
   */
  async feedDetail(feedId: string) {
    const [prefix, ...rest] = String(feedId).split('-');
    const id = rest.join('-');
    if (!id) throw new NotFoundException('Item not found');

    if (prefix === 'au') {
      const a = await this.prisma.auditLog.findUnique({
        where: { id },
        include: { user: { select: { name: true, email: true, photoUrl: true } } },
      });
      if (!a) throw new NotFoundException('Item not found');
      const meta: any = a.metadata ?? {};
      const before: any = meta.before ?? {};
      const after: any = meta.after ?? {};
      const fields: string[] = Array.isArray(meta.changes) && meta.changes.length
        ? meta.changes
        : [...new Set([...Object.keys(before), ...Object.keys(after)])];

      // ผู้เขียน audit บางที่เก็บค่าใหม่ไว้ระดับบนสุด (meta.outcome) ไม่ได้อยู่ใน meta.after
      const changes = fields.map((f) => ({
        field: f,
        label: this.fieldLabel(f),
        before: this.pretty(before?.[f]),
        after: this.pretty(after?.[f] ?? meta?.[f]),
      }));

      // ข้อมูลอื่นที่ผู้เขียน audit แนบมา เช่น reason / nextActionAt / note
      const SKIP = new Set(['before', 'after', 'changes', 'remark', 'action', 'agencyName', 'customerName', ...fields]);
      const extras: Record<string, string> = {};
      for (const [k, v] of Object.entries(meta)) {
        if (SKIP.has(k) || v === null || v === undefined || v === '') continue;
        if (typeof v === 'object') continue;
        extras[this.fieldLabel(k)] = this.pretty(v);
      }

      // บริบทของสิ่งที่ถูกแก้ — ให้รู้ว่าแก้ของ agency ไหน วันไหน
      let context: Record<string, string> = {};
      let link: string | null = null;
      if (a.entity === 'visit_plan' && a.entityId) {
        const vp = await this.prisma.visitPlan.findUnique({
          where: { id: a.entityId },
          select: { planDate: true, status: true, actionType: true, note: true,
            agency: { select: { name: true, code: true } }, employee: { select: { name: true } } },
        }).catch(() => null);
        if (vp) {
          context = {
            Agency: vp.agency?.name ?? '—',
            'Agency code': vp.agency?.code ?? '—',
            Owner: vp.employee?.name ?? '—',
            'Plan date': vp.planDate ? vp.planDate.toISOString().slice(0, 10) : '—',
            Status: vp.status ?? '—',
            Type: vp.actionType ?? '—',
            ...(vp.note ? { Note: vp.note } : {}),
          };
          link = '/plans';
        }
      } else if (a.entity === 'agency' && a.entityId) {
        const ag = await this.prisma.agency.findUnique({
          where: { id: a.entityId }, select: { name: true, code: true, phone: true, zone: true },
        }).catch(() => null);
        if (ag) {
          context = { Agency: ag.name, Code: ag.code, Phone: ag.phone ?? '—', Zone: ag.zone ?? '—' };
          link = `/agencies?search=${encodeURIComponent(ag.name)}`;
        }
      } else if (meta.agencyName || meta.customerName) {
        context = { Name: meta.agencyName ?? meta.customerName };
      }
      context = { ...context, ...extras };

      return {
        kind: 'audit',
        action: a.action,
        entity: a.entity,
        actor: a.user?.name ?? 'System',
        actorPhoto: a.user?.photoUrl ?? null,
        occurredAt: a.createdAt,
        changes,
        context,
        link,
        remark: meta.remark ?? meta.action ?? null,
      };
    }

    // รายการที่ไม่ใช่ audit — ชี้ไปยังตัวงานจริง
    const loaders: Record<string, () => Promise<any>> = {
      task: async () => {
        const t = await this.prisma.task.findUnique({
          where: { id },
          select: { title: true, description: true, status: true, dueDate: true, createdAt: true,
            agency: { select: { name: true } }, assignedTo: { select: { name: true } } },
        });
        return t && { kind: 'task', title: t.title, occurredAt: t.createdAt, link: '/tasks',
          context: { Status: t.status ?? '—', Due: t.dueDate ? t.dueDate.toISOString().slice(0, 10) : '—',
            Agency: t.agency?.name ?? '—', 'Assigned to': t.assignedTo?.name ?? '—',
            ...(t.description ? { Details: t.description } : {}) } };
      },
      ann: async () => {
        const n = await this.prisma.announcement.findUnique({
          where: { id }, select: { title: true, summary: true, content: true, createdAt: true, priority: true },
        });
        return n && { kind: 'announcement', title: n.title, occurredAt: n.createdAt, link: '/news',
          context: { Priority: n.priority ?? '—', ...((n.summary || n.content) ? { Message: (n.summary || n.content) as string } : {}) } };
      },
    };
    const found = await loaders[prefix]?.().catch(() => null);
    if (found) return found;
    throw new NotFoundException('No extra detail for this item');
  }
}
