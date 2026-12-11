import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import type { RequestUser } from '../common/current-user.decorator';
import { CustomerSightService, agencySightWhere, leadSightWhere } from '../common/customer-sight';
import { dealSightWhere, sightIds, sightService } from '../common/sight-ids';

export interface SearchHit {
  type: 'customer' | 'deal' | 'agency' | 'project' | 'user';
  id: string;
  title: string;
  subtitle: string;
  link: string;
}

/**
 * Global search (Ctrl+K command palette). Instant partial-match across the entities a
 * sales/manager searches by — customers, deals, agencies, projects, sales names.
 * Read-only; detail pages enforce their own permissions on click-through.
 *
 * Customers, deals and agencies are the caller's SIGHT (owner, 2026-12-10 — common/customer-sight.ts):
 * a manager finds every one; anyone else only their own customers and agencies, their team's if they
 * lead one, and those of the deals they are on. It used to hand every seller every customer's name
 * and phone, so a refused profile could still be read off the search box. Projects and staff names
 * are not customers and stay company-wide.
 */
@Injectable()
export class SearchService {
  constructor(private prisma: PrismaService) {}

  private sightSvc?: CustomerSightService;
  private get sight(): CustomerSightService {
    return (this.sightSvc ??= sightService(this.prisma));
  }

  async search(q: string, user: RequestUser): Promise<SearchHit[]> {
    const term = (q ?? '').trim();
    if (term.length < 2) return [];
    const ci = { contains: term, mode: 'insensitive' as const };
    const digits = term.replace(/\D/g, '');

    // in an AND entry, so the search's own OR can never replace it
    const sight = await this.sight.sightFor(user);
    const inLeads = leadSightWhere(sight);
    const inAgencies = agencySightWhere(sight);
    const inDeals = dealSightWhere(await sightIds(this.prisma, sight));
    const leadWhere: Prisma.CustomerLeadWhereInput = {
      AND: [
        {
          OR: [
            { name: ci }, { firstName: ci }, { lastName: ci }, { companyName: ci }, { email: ci },
            ...(digits.length >= 3 ? [{ phone: { contains: digits } }, { mobile: { contains: digits } }] : []),
          ],
        },
        ...(inLeads ? [inLeads] : []),
      ],
    };

    const [leads, deals, agencies, projects, users] = await Promise.all([
      this.prisma.customerLead.findMany({
        where: leadWhere,
        select: { id: true, name: true, companyName: true, phone: true, mobile: true, primaryType: true },
        take: 8,
      }).catch(() => []),
      this.prisma.booking.findMany({
        where: { deletedAt: null, AND: [{ OR: [{ bookingNo: ci }, { dealName: ci }, { customerName: ci }] }, ...(inDeals ? [inDeals] : [])] },
        select: { id: true, bookingNo: true, dealName: true, customerName: true, leadId: true },
        take: 8,
      }).catch(() => []),
      this.prisma.agency.findMany({
        where: { AND: [{ OR: [{ name: ci }, { code: ci }] }, ...(inAgencies ? [inAgencies] : [])] },
        select: { id: true, name: true, code: true },
        take: 6,
      }).catch(() => []),
      this.prisma.project.findMany({
        where: { name: ci },
        select: { id: true, name: true },
        take: 6,
      }).catch(() => []),
      this.prisma.user.findMany({
        where: { name: ci, isActive: true },
        select: { id: true, name: true, role: true },
        take: 5,
      }).catch(() => []),
    ]);

    const hits: SearchHit[] = [
      ...leads.map((l): SearchHit => ({
        type: 'customer', id: l.id, title: l.name,
        subtitle: [l.companyName, l.phone || l.mobile, l.primaryType].filter(Boolean).join(' · ') || 'Customer',
        link: `/customers/${l.id}`,
      })),
      ...deals.map((d): SearchHit => ({
        type: 'deal', id: d.id, title: d.dealName || d.customerName || d.bookingNo,
        subtitle: `Deal ${d.bookingNo}`,
        link: d.leadId ? `/customers/${d.leadId}` : '/deals',
      })),
      ...agencies.map((a): SearchHit => ({
        type: 'agency', id: a.id, title: a.name,
        subtitle: a.code ? `Agency · ${a.code}` : 'Agency',
        link: `/agencies/${a.id}`,
      })),
      ...projects.map((p): SearchHit => ({
        type: 'project', id: p.id, title: p.name, subtitle: 'Project', link: '/projects',
      })),
      ...users.map((u): SearchHit => ({
        type: 'user', id: u.id, title: u.name, subtitle: `Sales · ${u.role}`, link: `/deals?owner=${u.id}`,
      })),
    ];
    return hits;
  }
}
