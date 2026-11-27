import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { WINDOWS, bangkokDay, costPer } from './marketing-center.service';
import { META_CHANNELS } from './meta-capi.rules';

/**
 * Campaign results (2026-11-27, Meta Ads Management Center phase 5): Meta's figures beside what
 * Agency Care itself recorded for the people each campaign brought.
 *
 * The two are NEVER added together and never mixed in one column: "Leads (Meta)" is Meta's count;
 * "Arrived" onwards are rows in Agency Care. A campaign's outcomes are counted only through Lead Ads
 * leads that carried its campaign id. Online Leads from a Meta channel without that id are shown as
 * one Unattributed line - not guessed onto a campaign.
 *
 * Outcomes are counted per CUSTOMER, after the lead arrived: a viewing is a completed appointment or
 * an office visit; a reservation is a deal (not cancelled); a sale is a deal in Closed Deals or Sold,
 * with its selling price as revenue.
 */
@Injectable()
export class CampaignResultsService {
  constructor(private readonly prisma: PrismaService) {}

  /** For a set of customers and the moment each arrived: what happened to them afterwards. */
  private async outcomes(arrived: Map<string, Date>) {
    const ids = [...arrived.keys()];
    const none = { viewing: new Set<string>(), reserved: new Set<string>(), sold: new Set<string>(), revenue: new Map<string, number>() };
    if (!ids.length) return none;
    const [appts, visits, deals] = await Promise.all([
      this.prisma.appointment.findMany({ where: { leadId: { in: ids }, status: { in: ['completed', 'done'] } }, select: { leadId: true, apptDate: true } }),
      this.prisma.officeVisit.findMany({ where: { leadId: { in: ids } }, select: { leadId: true, visitAt: true } }),
      this.prisma.booking.findMany({ where: { leadId: { in: ids }, status: { not: 'cancelled' } }, select: { leadId: true, status: true, createdAt: true, sellingPrice: true } }),
    ]);
    // a day of slack: an appointment is stored as a DATE, and the lead may have arrived the same day
    const after = (id: string | null, at: Date) => !!id && at.getTime() >= (arrived.get(id)?.getTime() ?? Infinity) - 86_400_000;
    for (const a of appts) if (after(a.leadId, a.apptDate)) none.viewing.add(a.leadId!);
    for (const v of visits) if (after(v.leadId, v.visitAt)) none.viewing.add(v.leadId!);
    for (const d of deals) {
      if (!after(d.leadId, d.createdAt)) continue;
      none.reserved.add(d.leadId!);
      if (['completed', 'sold'].includes(d.status)) {
        none.sold.add(d.leadId!);
        none.revenue.set(d.leadId!, (none.revenue.get(d.leadId!) ?? 0) + (d.sellingPrice ?? 0));
      }
    }
    return none;
  }

  async results(daysRaw?: string) {
    const d = Number(daysRaw);
    const days = (WINDOWS as readonly number[]).includes(d) ? d : 30;
    const since = bangkokDay(-(days - 1));
    const sinceAt = new Date(`${since}T00:00:00+07:00`);

    const [spend, events, camps] = await Promise.all([
      this.prisma.metaAdInsight.groupBy({ by: ['campaignId', 'campaign', 'account'], where: { level: 'campaign', date: { gte: since } }, _sum: { spend: true, leads: true } }),
      this.prisma.metaLeadEvent.findMany({
        where: { leadCreatedAt: { gte: sinceAt }, customerLeadId: { not: null }, outcome: { notIn: ['error', 'pending'] } },
        select: { campaignId: true, customerLeadId: true, leadCreatedAt: true },
      }),
      this.prisma.metaAdObject.findMany({ where: { level: 'campaign' }, select: { metaId: true, name: true, account: true } }),
    ]);
    const nameOf = new Map(camps.map((c) => [c.metaId, c]));

    // customers per campaign, each at the first moment they arrived through it
    const byCampaign = new Map<string, Map<string, Date>>();
    const allArrived = new Map<string, Date>();
    for (const e of events) {
      if (!e.campaignId || !e.customerLeadId || !e.leadCreatedAt) continue;
      const m = byCampaign.get(e.campaignId) ?? new Map<string, Date>();
      const prev = m.get(e.customerLeadId);
      if (!prev || e.leadCreatedAt < prev) m.set(e.customerLeadId, e.leadCreatedAt);
      byCampaign.set(e.campaignId, m);
      const p2 = allArrived.get(e.customerLeadId);
      if (!p2 || e.leadCreatedAt < p2) allArrived.set(e.customerLeadId, e.leadCreatedAt);
    }
    const out = await this.outcomes(allArrived);

    const ids = new Set([...spend.map((s) => s.campaignId), ...byCampaign.keys()]);
    const rows = [...ids].map((id) => {
      const s = spend.filter((x) => x.campaignId === id);
      const spent = Math.round(s.reduce((t, x) => t + Number(x._sum.spend ?? 0), 0) * 100) / 100;
      const metaLeads = s.reduce((t, x) => t + Number(x._sum.leads ?? 0), 0);
      const people = [...(byCampaign.get(id)?.keys() ?? [])];
      const viewings = people.filter((p) => out.viewing.has(p)).length;
      const reservations = people.filter((p) => out.reserved.has(p)).length;
      const sales = people.filter((p) => out.sold.has(p)).length;
      const revenue = people.reduce((t, p) => t + (out.revenue.get(p) ?? 0), 0);
      return {
        campaignId: id, name: nameOf.get(id)?.name ?? s[0]?.campaign ?? id, account: nameOf.get(id)?.account ?? s[0]?.account ?? '',
        spend: spent, metaLeads,
        arrived: people.length, viewings, reservations, sales, revenue,
        costPerArrived: costPer(spent, people.length), costPerViewing: costPer(spent, viewings), costPerReservation: costPer(spent, reservations),
        roas: spent > 0 && revenue > 0 ? Math.round((revenue / spent) * 100) / 100 : null,
      };
    }).sort((a, b) => b.spend - a.spend || b.arrived - a.arrived);

    // Online Leads from a Meta channel in the window that no Lead Ads campaign accounts for
    const attributed = new Set(events.map((e) => e.customerLeadId).filter(Boolean) as string[]);
    const metaChannel = await this.prisma.customerLead.findMany({
      where: { createdAt: { gte: sinceAt }, onlineChannel: { in: META_CHANNELS, mode: 'insensitive' } as never },
      select: { id: true, createdAt: true },
    });
    const un = new Map(metaChannel.filter((c) => !attributed.has(c.id)).map((c) => [c.id, c.createdAt]));
    const uo = await this.outcomes(un);
    const unattributed = {
      arrived: un.size, viewings: uo.viewing.size, reservations: uo.reserved.size, sales: uo.sold.size,
      revenue: [...uo.revenue.values()].reduce((t, v) => t + v, 0),
    };

    const sum = (k: 'spend' | 'metaLeads' | 'arrived' | 'viewings' | 'reservations' | 'sales' | 'revenue') => rows.reduce((t, r) => t + r[k], 0);
    const totalSpend = Math.round(sum('spend') * 100) / 100;
    return {
      days, since, through: bangkokDay(0),
      totals: {
        spend: totalSpend, metaLeads: sum('metaLeads'), arrived: sum('arrived'), viewings: sum('viewings'),
        reservations: sum('reservations'), sales: sum('sales'), revenue: sum('revenue'),
        roas: totalSpend > 0 && sum('revenue') > 0 ? Math.round((sum('revenue') / totalSpend) * 100) / 100 : null,
      },
      campaigns: rows,
      unattributed,
    };
  }
}
