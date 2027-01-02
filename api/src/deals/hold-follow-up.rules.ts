import { BadRequestException } from '@nestjs/common';
import { parseHoldRefund, type HoldRefund } from '../sales-holding/sales-holding.rules';

/**
 * Following up a deal on hold (owner, 2026-12-05):
 *
 *   "show why its still on hold? usually holding have deadline, that needs to follow, for example
 *    holding is for 1 week or 2 weeks and before its reach to the day need to follow up with customer
 *    and agency, show how many time we follow up, why is over due to send for booking?"
 *
 * The deadline is the deal's own expiry date (`bookings.expire_date`, set on the deal). These rules
 * say where a hold stands against it, and what a follow-up record must hold.
 */

export type DeadlineState = 'none' | 'ok' | 'soon' | 'today' | 'overdue';

/** How many days before the deadline a hold counts as "follow up now". */
export const SOON_DAYS = 3;

/**
 * Where a hold stands: no deadline set, fine, due within SOON_DAYS, due today, or past it.
 * `days` is the days left (positive) or over (negative); both are Bangkok calendar days.
 */
export function deadlineState(deadline: string | null, today: string): { state: DeadlineState; days: number | null } {
  if (!deadline) return { state: 'none', days: null };
  const days = Math.round((Date.parse(`${deadline}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  if (days < 0) return { state: 'overdue', days };
  if (days === 0) return { state: 'today', days };
  if (days <= SOON_DAYS) return { state: 'soon', days };
  return { state: 'ok', days };
}

export const FOLLOW_UP_WITH = ['customer', 'agency'] as const;
export type FollowUpWith = (typeof FOLLOW_UP_WITH)[number];
export const FOLLOW_UP_CHANNELS = ['call', 'line', 'meeting', 'email', 'other'] as const;
export const FOLLOW_UP_NOTE_MAX = 2000;
export const HOLD_NOTE_MAX = 1000;

/** A follow-up to record, or why not. */
export function parseFollowUp(dto: { withWhom?: unknown; channel?: unknown; note?: unknown }) {
  if (!FOLLOW_UP_WITH.includes(dto.withWhom as FollowUpWith)) {
    throw new BadRequestException('Was it with the customer or the agency?');
  }
  const channel = dto.channel === undefined || dto.channel === null || dto.channel === '' ? null : String(dto.channel);
  if (channel !== null && !(FOLLOW_UP_CHANNELS as readonly string[]).includes(channel)) {
    throw new BadRequestException('Choose how: call, LINE, meeting, email or other');
  }
  const note = typeof dto.note === 'string' ? dto.note.trim() : '';
  if (!note) throw new BadRequestException('Write what was said or agreed');
  if (note.length > FOLLOW_UP_NOTE_MAX) throw new BadRequestException(`At most ${FOLLOW_UP_NOTE_MAX} characters`);
  return { withWhom: dto.withWhom as FollowUpWith, channel, note };
}

/** The hold's own fields that may change here: why it is still on hold, its deadline, and whether its money comes back. */
export function parseHoldChange(dto: { holdNote?: unknown; expireDate?: unknown; holdRefund?: unknown }) {
  const out: { holdNote?: string | null; expireDate?: Date | null; holdRefund?: HoldRefund | null } = {};
  if (dto.holdRefund !== undefined) out.holdRefund = parseHoldRefund(dto.holdRefund);
  if (dto.holdNote !== undefined) {
    if (dto.holdNote === null) out.holdNote = null;
    else if (typeof dto.holdNote === 'string') {
      const t = dto.holdNote.trim();
      if (t.length > HOLD_NOTE_MAX) throw new BadRequestException(`At most ${HOLD_NOTE_MAX} characters`);
      out.holdNote = t || null;
    } else throw new BadRequestException('The reason must be text');
  }
  if (dto.expireDate !== undefined) {
    if (dto.expireDate === null || dto.expireDate === '') out.expireDate = null;
    else if (typeof dto.expireDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dto.expireDate)
      && new Date(`${dto.expireDate}T00:00:00.000Z`).toISOString().slice(0, 10) === dto.expireDate) {
      out.expireDate = new Date(`${dto.expireDate}T00:00:00.000Z`);
    } else throw new BadRequestException('Choose the deadline day');
  }
  if (!Object.keys(out).length) throw new BadRequestException('Nothing to change');
  return out;
}

/**
 * How many follow-ups, with whom. Recorded follow-ups on this deal, plus the calls logged with the
 * deal's customer or its agency since the deal went on hold (a call made from the phone page is a
 * follow-up too, even if nobody wrote it here). A call with both counts once, for the customer.
 */
export function countFollowUps(
  logged: Array<{ withWhom: string; createdAt: Date }>,
  calls: Array<{ leadId: string | null; agencyId: string | null; createdAt: Date }>,
  deal: { leadId: string | null; agencyId: string | null; since: Date | null },
) {
  const since = deal.since?.getTime() ?? 0;
  let customer = logged.filter((l) => l.withWhom === 'customer').length;
  let agency = logged.filter((l) => l.withWhom === 'agency').length;
  let callsCounted = 0;
  let last: number = Math.max(0, ...logged.map((l) => l.createdAt.getTime()));
  for (const c of calls) {
    if (c.createdAt.getTime() < since) continue;
    if (deal.leadId && c.leadId === deal.leadId) customer += 1;
    else if (deal.agencyId && c.agencyId === deal.agencyId) agency += 1;
    else continue;
    callsCounted += 1;
    last = Math.max(last, c.createdAt.getTime());
  }
  return { customer, agency, total: customer + agency, calls: callsCounted, lastAt: last ? new Date(last) : null };
}
