import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ReadTally } from '../common/partial-read';
import { bangkokToday, businessInstants, dayRangeFilter } from '../common/day-range';
import { respondIoHidden } from '../common/feature-flags';
import { READS_EVERYTHING, readLeadBriefs } from '../common/lead-brief';
import type { RequestUser } from '../common/current-user.decorator';
import { seenBy } from '../task/task-private.rules';
import { OnlineSaleService } from './online-sale.service';
import { ONLINE_BASE } from './online-sale.rules';
import { OnlineLeadRulesService } from './lead-rules.service';
import { readLastContacts } from './last-contact';
import { journeySql, type JourneyRow } from './lead-journey';
import { teamTable, type TeamFacts } from './team-performance.rules';

/** More online leads than the team gets in a quarter; the page says when a period has more. */
const TEAM_CAP = 5000;

/**
 * The Team part of the Online Dashboard (2026-12-10): each person of the online team over the days
 * chosen. The figures and what they mean: team-performance.rules.ts. Reads the leads once and then
 * five grouped statements over all of them (the briefs read in parts of 2,000), never one per lead.
 * Who may read it: the dashboard's own rule (OnlineSaleService.viewer).
 */
@Injectable()
export class OnlineTeamService {
  private readonly logger = new Logger(OnlineTeamService.name);

  constructor(private readonly prisma: PrismaService, private readonly online: OnlineSaleService, private readonly rules: OnlineLeadRulesService) {}

  async team(user: RequestUser, q: { from?: string; to?: string }) {
    await this.online.viewer(user);
    const now = new Date();
    const asked = businessInstants(dayRangeFilter(q?.from, q?.to)) ?? {};
    const range = { ...asked, gte: asked.gte ?? new Date((asked.lt ?? now).getTime() - 30 * 86_400_000) };
    const s = await this.rules.stored();
    // before the rules are saved the team is everybody who may be given leads, as the Rules page shows it
    const ids = s.saved ? s.rules.team : (await this.rules.people()).map((p) => p.id);
    const people = ids.length ? await this.prisma.employee.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, isActive: true } }) : [];
    const members = people.map((p) => ({ id: p.id, name: p.name, left: !p.isActive })).sort((a, b) => a.name.localeCompare(b.name));

    const leads = members.length ? await this.prisma.customerLead.findMany({
      where: { ...ONLINE_BASE, ownerIds: { hasSome: members.map((m) => m.id) }, OR: [{ originalCreatedAt: range }, { originalCreatedAt: null, createdAt: range }] },
      select: { id: true, ownerIds: true, status: true, createdAt: true, originalCreatedAt: true, responseDueAt: true, firstContactedAt: true, lastContactedAt: true },
      orderBy: { id: 'asc' },
      take: TEAM_CAP,
    }) : [];
    const leadIds = leads.map((l) => l.id);
    const showRespondIo = !respondIoHidden();
    const reads = new ReadTally(this.logger, 'Online team');
    const facts: TeamFacts = { briefs: new Map(), journeys: new Map(), last: new Map(), won: new Map() };
    if (leadIds.length) {
      const q = journeySql(leadIds, now, bangkokToday(now), showRespondIo);
      const [briefs, journeys, last, won] = await Promise.all([
        reads.of('how each lead was given and its next plan', (async () => readLeadBriefs(this.prisma, leadIds, { seenTasks: await seenBy(this.prisma, user.id), reader: READS_EVERYTHING }))(), null),
        reads.of('the contacts and appointments', this.prisma.$queryRawUnsafe<JourneyRow[]>(q.sql, ...q.params), null),
        reads.of('the last contacts', readLastContacts(this.prisma, leads, [], now, showRespondIo), null),
        reads.of('the deals won', this.wonDeals(leadIds), null),
      ]);
      facts.briefs = briefs;
      facts.journeys = journeys ? new Map(journeys.map((j) => [j.lead_id, j])) : null;
      facts.last = last;
      facts.won = won;
    }
    return {
      from: range.gte, to: (range as { lt?: Date }).lt ?? null,
      teamSaved: s.saved, capped: leads.length >= TEAM_CAP,
      ...teamTable(members, leads, facts, now),
      ...reads.status,
    };
  }

  /** Deals in a won stage, per lead; a cancelled, deleted or legacy deal is no deal. */
  private async wonDeals(leadIds: string[]): Promise<Map<string, number>> {
    const won = (await this.prisma.dealStage.findMany({ where: { isWon: true }, select: { key: true } })).map((s) => s.key);
    if (!won.length) return new Map();
    const deals = await this.prisma.booking.findMany({
      where: { leadId: { in: leadIds }, deletedAt: null, NOT: { dataScope: 'legacy' }, status: { in: won } },
      select: { leadId: true },
    });
    const out = new Map<string, number>();
    for (const d of deals) if (d.leadId) out.set(d.leadId, (out.get(d.leadId) ?? 0) + 1);
    return out;
  }
}
