import { BadRequestException, Body, Controller, Get, Injectable, NotFoundException, Param, Patch, Post, Query } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { auditChanges, auditQuietly } from '../audit/audit-changes';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { assertCanSeeDeal, assertInternal, seesEveryDeal, visibleDealIds } from '../common/deal-visibility';
import { bangkokToday } from '../common/day-range';
import { loadHoldingExtras } from './holding-extras';
import { HOLDING_STAGE_KEYS } from './holding-bucket.rules';
import { countFollowUps, deadlineState, parseFollowUp, parseHoldChange } from './hold-follow-up.rules';

/** A read a test fake or an older database may not have: the panel still opens without it. */
const soft = <T>(run: () => Promise<T>, fallback: T): Promise<T> => Promise.resolve().then(run).catch(() => fallback);
const dayOut = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);

export const HOLD_SUMMARY_MAX = 300;

type DealRow = {
  id: string; expireDate: Date | null; holdNote: string | null; holdNoteAt: Date | null; holdNoteById: string | null; holdRefund?: string | null;
  leadId: string | null; agencyId: string | null; saleId: string | null; closerId: string | null;
  stageChangedAt: Date | null; createdAt: Date; projectId?: string | null; unitIds?: string[] | null; unitId?: string | null;
};
const DEAL_SELECT = {
  id: true, expireDate: true, holdNote: true, holdNoteAt: true, holdNoteById: true, holdRefund: true, leadId: true, agencyId: true,
  saleId: true, closerId: true, stageChangedAt: true, createdAt: true,
} as const;

/**
 * The follow-up side of a deal on hold (owner, 2026-12-05: "show the staff photo face, show why its
 * still on hold ... show how many time we follow up with agency and customer ... communicate on the
 * follow up of the holding with the related team member here ... update the holding status").
 *
 * The holding rows themselves stay where they are (the report's rule, shared with CRM 360°). This
 * adds what each row needs to be followed up: the faces, the deadline and where the hold stands
 * against it, why it is still on hold, and how many follow-ups with the customer and the agency.
 * The team conversation is the deal's own feed thread (`bk-<id>`); the status change is the deal's
 * own stage move - neither is a second copy.
 *
 * Every route reads and writes only deals the caller may see (assertCanSeeDeal / visibleDealIds).
 */
@Injectable()
export class HoldFollowUpService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  /** Per deal: faces, deadline, why on hold, follow-up counts and the conversation's size. */
  async summary(user: RequestUser, idsRaw: string[]) {
    assertInternal(user, 'Holding follow-up');
    let ids = [...new Set(idsRaw.map((s) => s.trim()).filter(Boolean))];
    if (ids.length > HOLD_SUMMARY_MAX) throw new BadRequestException(`At most ${HOLD_SUMMARY_MAX} deals at once`);
    if (!ids.length) return { rows: [] };
    if (!seesEveryDeal(user)) {
      const mine = new Set(await visibleDealIds(this.prisma, user));
      ids = ids.filter((i) => mine.has(i));
    }
    const deals = (await this.prisma.booking.findMany({
      where: { id: { in: ids }, deletedAt: null }, select: { ...DEAL_SELECT, projectId: true, unitIds: true, unitId: true },
    })) as DealRow[];
    return { rows: await this.describe(deals) };
  }

  /** One deal's follow-ups, newest first: the recorded ones and the calls since it went on hold. */
  async detail(user: RequestUser, dealId: string) {
    await assertCanSeeDeal(this.prisma, user, dealId);
    const deal = (await this.prisma.booking.findUnique({ where: { id: dealId }, select: DEAL_SELECT })) as DealRow | null;
    if (!deal) throw new NotFoundException('That deal no longer exists.');
    const [row] = await this.describe([deal]);
    const since = row.since ? new Date(row.since) : null;
    const [logged, calls] = await Promise.all([
      soft(() => this.prisma.dealFollowUp.findMany({ where: { bookingId: dealId }, orderBy: { createdAt: 'desc' }, take: 200 }),
        [] as Array<{ id: string; withWhom: string; channel: string | null; note: string; byId: string; createdAt: Date }>),
      this.callsFor([deal], since),
    ]);
    const people = await this.people([...logged.map((l) => l.byId)]);
    const entries = [
      ...logged.map((l) => ({
        id: l.id, kind: 'follow_up' as const, withWhom: l.withWhom, channel: l.channel, note: l.note, at: l.createdAt,
        by: people.get(l.byId) ?? { id: l.byId, name: 'Former staff member', photoUrl: null },
      })),
      ...calls
        .filter((c) => (deal.leadId && c.leadId === deal.leadId) || (deal.agencyId && c.agencyId === deal.agencyId))
        .map((c) => ({
          id: `call-${c.id}`, kind: 'call' as const, withWhom: deal.leadId && c.leadId === deal.leadId ? 'customer' : 'agency',
          channel: 'call',
          note: [c.direction === 'inbound' ? 'Call in' : 'Call out', c.status === 'missed' ? 'missed' : null,
            c.durationSec ? `${Math.round(c.durationSec / 60)} min` : null, c.summary].filter(Boolean).join(' · '),
          at: c.createdAt, by: null,
        })),
    ].sort((a, b) => b.at.getTime() - a.at.getTime());
    return { ...row, entries };
  }

  /** Record a follow-up with the customer or the agency. */
  async addFollowUp(user: RequestUser, dealId: string, dto: { withWhom?: unknown; channel?: unknown; note?: unknown }) {
    await assertCanSeeDeal(this.prisma, user, dealId);
    const data = parseFollowUp(dto);
    const row = await this.prisma.dealFollowUp.create({ data: { bookingId: dealId, ...data, byId: user.id } });
    void this.audit.log(user.id, 'update', 'deal', dealId, { action: 'hold_follow_up', withWhom: data.withWhom, channel: data.channel });
    return { id: row.id, ...(await this.detail(user, dealId)) };
  }

  /** Why it is still on hold, and its deadline. Written to the deal's history. */
  async updateHold(user: RequestUser, dealId: string, dto: { holdNote?: unknown; expireDate?: unknown; holdRefund?: unknown }) {
    await assertCanSeeDeal(this.prisma, user, dealId);
    const change = parseHoldChange(dto);
    const before = await this.prisma.booking.findUnique({ where: { id: dealId }, select: { holdNote: true, expireDate: true, holdRefund: true } });
    if (!before) throw new NotFoundException('That deal no longer exists.');
    await this.prisma.booking.update({
      where: { id: dealId },
      data: { ...change, ...(change.holdNote !== undefined ? { holdNoteAt: new Date(), holdNoteById: user.id } : {}) },
    });
    const diff = auditChanges(
      { holdNote: before.holdNote, expireDate: dayOut(before.expireDate), holdRefund: before.holdRefund ?? null },
      {
        ...(change.holdNote !== undefined ? { holdNote: change.holdNote } : {}),
        ...(change.expireDate !== undefined ? { expireDate: dayOut(change.expireDate) } : {}),
        ...(change.holdRefund !== undefined ? { holdRefund: change.holdRefund } : {}),
      },
    );
    if (diff.changes.length) auditQuietly(() => this.audit.log(user.id, 'update', 'deal', dealId, { action: 'hold', ...diff }));
    return this.detail(user, dealId);
  }

  /**
   * The deals that left the hold in the last `days` days - sold, or cancelled and why (owner,
   * 2026-12-05: "update the holding status from holding to sold, or cancel and show why in the
   * reports"). Read from the stage history, so it does not matter which screen moved the deal.
   */
  async released(user: RequestUser, daysRaw?: string) {
    assertInternal(user, 'Holding follow-up');
    const days = Math.min(Math.max(Number(daysRaw) || 30, 1), 366);
    const since = new Date(Date.now() - days * 86_400_000);
    const stages = await soft(() => this.prisma.dealStage.findMany({ select: { key: true, label: true, isWon: true, isLost: true } }),
      [] as { key: string; label: string; isWon: boolean; isLost: boolean }[]);
    const won = stages.filter((s) => s.isWon).map((s) => s.key);
    const lost = stages.filter((s) => s.isLost).map((s) => s.key);
    if (!won.length && !lost.length) return { days, sold: 0, cancelled: 0, rows: [] };
    const moves = await soft(() => this.prisma.leadStatusHistory.findMany({
      where: { oldStage: { in: HOLDING_STAGE_KEYS }, newStage: { in: [...won, ...lost] }, changedAt: { gte: since } },
      orderBy: { changedAt: 'desc' }, take: 1000,
      select: { bookingId: true, newStage: true, reason: true, changedById: true, changedAt: true },
    }), [] as Array<{ bookingId: string; newStage: string; reason: string | null; changedById: string | null; changedAt: Date }>);
    let ids = [...new Set(moves.map((m) => m.bookingId))];
    if (!seesEveryDeal(user)) {
      const mine = new Set(await visibleDealIds(this.prisma, user));
      ids = ids.filter((i) => mine.has(i));
    }
    const deals = ids.length
      ? await soft(() => this.prisma.booking.findMany({
        where: { id: { in: ids }, deletedAt: null },
        select: { id: true, bookingNo: true, customerName: true, projectName: true, unit: true, agencyId: true, saleId: true, lostReason: true },
      }), [] as Array<{ id: string; bookingNo: string; customerName: string | null; projectName: string | null; unit: string | null; agencyId: string | null; saleId: string | null; lostReason: string | null }>)
      : [];
    const byId = new Map(deals.map((d) => [d.id, d]));
    const agencyIds = [...new Set(deals.map((d) => d.agencyId).filter(Boolean))] as string[];
    const [agencies, people] = await Promise.all([
      agencyIds.length ? soft(() => this.prisma.agency.findMany({ where: { id: { in: agencyIds } }, select: { id: true, name: true } }), [] as { id: string; name: string }[]) : [],
      this.people([...deals.map((d) => d.saleId), ...moves.map((m) => m.changedById)].filter(Boolean) as string[]),
    ]);
    const agencyName = new Map(agencies.map((a) => [a.id, a.name]));
    const seen = new Set<string>();
    const rows = moves
      .filter((m) => byId.has(m.bookingId) && !seen.has(m.bookingId) && seen.add(m.bookingId))
      .map((m) => {
        const d = byId.get(m.bookingId)!;
        const isSold = won.includes(m.newStage);
        return {
          dealId: d.id, bookingNo: d.bookingNo, outcome: isSold ? 'sold' as const : 'cancelled' as const,
          stage: stages.find((s) => s.key === m.newStage)?.label ?? m.newStage,
          // the reason given at the move; the deal's own lost reason when the move had none
          reason: isSold ? null : (m.reason || d.lostReason || null),
          at: m.changedAt, by: m.changedById ? people.get(m.changedById)?.name ?? null : null,
          customer: d.customerName, project: d.projectName, room: d.unit,
          agencyId: d.agencyId, agency: d.agencyId ? agencyName.get(d.agencyId) ?? null : null,
          sale: d.saleId ? people.get(d.saleId) ?? null : null,
        };
      });
    return { days, sold: rows.filter((r) => r.outcome === 'sold').length, cancelled: rows.filter((r) => r.outcome === 'cancelled').length, rows };
  }

  // ── helpers ──────────────────────────────────────────────────────────────
  private async describe(deals: DealRow[]) {
    if (!deals.length) return [];
    const ids = deals.map((d) => d.id);
    const extras = await loadHoldingExtras(this.prisma as never, deals);
    const sinceOf = (d: DealRow) => extras.enteredAt.get(d.id) ?? d.stageChangedAt ?? d.createdAt;
    const earliest = new Date(Math.min(...deals.map((d) => sinceOf(d).getTime())));
    const [logged, calls, comments, people] = await Promise.all([
      soft(() => this.prisma.dealFollowUp.findMany({ where: { bookingId: { in: ids } }, select: { bookingId: true, withWhom: true, createdAt: true } }),
        [] as Array<{ bookingId: string; withWhom: string; createdAt: Date }>),
      this.callsFor(deals, earliest),
      soft(() => this.prisma.feedComment.findMany({ where: { feedId: { in: ids.map((i) => `bk-${i}`) } }, select: { feedId: true } }),
        [] as Array<{ feedId: string }>),
      this.people(deals.flatMap((d) => [d.saleId, d.closerId, d.holdNoteById]).filter(Boolean) as string[]),
    ]);
    const today = bangkokToday();
    const face = (id: string | null) => (id ? people.get(id) ?? { id, name: 'Former staff member', photoUrl: null } : null);
    return deals.map((d) => {
      const since = sinceOf(d);
      const deadline = dayOut(d.expireDate);
      return {
        dealId: d.id,
        since: since.toISOString(),
        deadline,
        ...deadlineState(deadline, today),
        holdNote: d.holdNote, holdNoteAt: d.holdNoteAt, holdNoteBy: face(d.holdNoteById), holdRefund: d.holdRefund ?? null,
        followUps: countFollowUps(logged.filter((l) => l.bookingId === d.id), calls, { leadId: d.leadId, agencyId: d.agencyId, since }),
        comments: comments.filter((c) => c.feedId === `bk-${d.id}`).length,
        sale: face(d.saleId), closer: face(d.closerId),
      };
    });
  }

  private callsFor(deals: DealRow[], since: Date | null) {
    const leadIds = [...new Set(deals.map((d) => d.leadId).filter(Boolean))] as string[];
    const agencyIds = [...new Set(deals.map((d) => d.agencyId).filter(Boolean))] as string[];
    if (!leadIds.length && !agencyIds.length) return Promise.resolve([] as CallRow[]);
    return soft(() => this.prisma.callHistory.findMany({
      where: {
        OR: [...(leadIds.length ? [{ leadId: { in: leadIds } }] : []), ...(agencyIds.length ? [{ agencyId: { in: agencyIds } }] : [])],
        ...(since ? { createdAt: { gte: since } } : {}),
      },
      select: { id: true, leadId: true, agencyId: true, direction: true, status: true, durationSec: true, summary: true, createdAt: true },
      orderBy: { createdAt: 'desc' }, take: 5000,
    }) as Promise<CallRow[]>, [] as CallRow[]);
  }

  private async people(ids: string[]) {
    const unique = [...new Set(ids)];
    const rows = unique.length
      ? await soft(() => this.prisma.user.findMany({ where: { id: { in: unique } }, select: { id: true, name: true, photoUrl: true } }),
        [] as { id: string; name: string; photoUrl: string | null }[])
      : [];
    return new Map(rows.map((u) => [u.id, u]));
  }
}

type CallRow = {
  id: string; leadId: string | null; agencyId: string | null; direction: string; status: string;
  durationSec: number | null; summary: string | null; createdAt: Date;
};

/**
 * `/holds` rather than `/deals/...`: DealsController answers `GET /deals/:id`, and a sibling route
 * under the same prefix would depend on which controller Nest registers first.
 */
@Controller('holds')
export class HoldFollowUpController {
  constructor(private readonly svc: HoldFollowUpService) {}

  /** Sold or cancelled out of the hold in the last `?days=` days (default 30), with the reason. */
  @Get('released')
  released(@CurrentUser() user: RequestUser, @Query('days') days?: string) {
    return this.svc.released(user, days);
  }

  /** `?ids=a,b,c` - the deals the Holding tab is showing. */
  @Get('summary')
  summary(@CurrentUser() user: RequestUser, @Query('ids') ids?: string) {
    return this.svc.summary(user, String(ids ?? '').split(','));
  }

  @Get(':dealId')
  detail(@CurrentUser() user: RequestUser, @Param('dealId') dealId: string) {
    return this.svc.detail(user, dealId);
  }

  @Post(':dealId/follow-ups')
  addFollowUp(@CurrentUser() user: RequestUser, @Param('dealId') dealId: string, @Body() body: Record<string, unknown>) {
    return this.svc.addFollowUp(user, dealId, body ?? {});
  }

  @Patch(':dealId')
  updateHold(@CurrentUser() user: RequestUser, @Param('dealId') dealId: string, @Body() body: Record<string, unknown>) {
    return this.svc.updateHold(user, dealId, body ?? {});
  }
}
