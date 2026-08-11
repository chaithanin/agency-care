import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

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
 */
@Injectable()
export class SearchService {
  constructor(private prisma: PrismaService) {}

  async search(q: string): Promise<SearchHit[]> {
    const term = (q ?? '').trim();
    if (term.length < 2) return [];
    const ci = { contains: term, mode: 'insensitive' as const };
    const digits = term.replace(/\D/g, '');

    const [leads, deals, agencies, projects, users] = await Promise.all([
      this.prisma.customerLead.findMany({
        where: {
          OR: [
            { name: ci }, { firstName: ci }, { lastName: ci }, { companyName: ci }, { email: ci },
            ...(digits.length >= 3 ? [{ phone: { contains: digits } }, { mobile: { contains: digits } }] : []),
          ],
        },
        select: { id: true, name: true, companyName: true, phone: true, mobile: true, primaryType: true },
        take: 8,
      }).catch(() => []),
      this.prisma.booking.findMany({
        where: { deletedAt: null, OR: [{ bookingNo: ci }, { dealName: ci }, { customerName: ci }] },
        select: { id: true, bookingNo: true, dealName: true, customerName: true, leadId: true },
        take: 8,
      }).catch(() => []),
      this.prisma.agency.findMany({
        where: { OR: [{ name: ci }, { code: ci }] },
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
