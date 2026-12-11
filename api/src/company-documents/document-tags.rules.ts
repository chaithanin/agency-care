import { BadRequestException } from '@nestjs/common';
import { newlyTagged } from '../meetings/meeting-week.rules';

/**
 * People tagged on a company document, and acknowledging it (2026-12-10, Management > Documents >
 * Add document: "the author can tag people. Tagged people get a notification and must acknowledge
 * the document. The author, and managers, see who has acknowledged and who has not").
 *
 * A tag is an EMPLOYEE id - what the people pickers and "add a whole group" hold, as on a meeting.
 * Notifications and the Acknowledge button belong to a login, so a person is reached through
 * Employee.userId; somebody without a login is listed, and cannot acknowledge.
 *
 * "Must acknowledge" is the document's switch. Off, a tag only tells the person; on, the person is
 * asked to press Acknowledge, reminded on day 1, 3 and 7 after being asked (as Rules & Regulations
 * does), and the author and management see who has and who has not. An acknowledgement is kept when
 * the person is taken off the document or the switch is turned off - it happened.
 *
 * Pure, so a test can load it.
 */

/** A guard, not a policy: "Everyone" from the group picker must fit. */
export const MAX_DOCUMENT_TAGS = 500;

export interface TagInput { tagIds?: unknown; requireAck?: unknown }

/** What to store for the tags of a document, or why not. Undefined fields are left as they are. */
export function parseTagInput(dto: TagInput): { tagIds?: string[]; requireAck?: boolean } {
  const out: { tagIds?: string[]; requireAck?: boolean } = {};
  if (dto.tagIds !== undefined) {
    if (!Array.isArray(dto.tagIds) || dto.tagIds.some((x) => typeof x !== 'string')) {
      throw new BadRequestException('The people tagged must be a list of staff');
    }
    const ids = [...new Set((dto.tagIds as string[]).map((s) => s.trim()).filter(Boolean))];
    if (ids.length > MAX_DOCUMENT_TAGS) throw new BadRequestException(`Up to ${MAX_DOCUMENT_TAGS} people can be tagged on one document`);
    out.tagIds = ids;
  }
  if (dto.requireAck !== undefined) {
    if (typeof dto.requireAck !== 'boolean') throw new BadRequestException('"Must acknowledge" is on or off');
    out.requireAck = dto.requireAck;
  }
  return out;
}

/** A tag as the database holds it, as much of it as the rules read. */
export interface TagState { employeeId: string; removedAt: Date | null; acknowledgedAt: Date | null }

/**
 * What a save does to the tags. `asked` is everybody to be told now: the people newly tagged, and -
 * when the document starts asking for acknowledgement - everybody already on it, since they were only
 * told before. Somebody taken off and put back is tagged anew. Nobody who has acknowledged the
 * document already is told again: their acknowledgement stands.
 */
export function tagChanges(
  before: readonly TagState[], after: readonly string[], ackBefore: boolean, ackAfter: boolean,
): { added: string[]; removed: string[]; asked: string[] } {
  const active = before.filter((t) => !t.removedAt).map((t) => t.employeeId);
  const added = newlyTagged(active, [...after]);
  const removed = newlyTagged([...after], active);
  const kept = active.filter((id) => !removed.includes(id));
  const startsAsking = ackAfter && !ackBefore;
  const ackedBefore = new Set(before.filter((t) => t.acknowledgedAt).map((t) => t.employeeId));
  const asked = [...added, ...(startsAsking ? kept : [])].filter((id) => !ackedBefore.has(id));
  return { added, removed, asked };
}

/** Acknowledged, and asked, of the people on a document now. */
export function ackCounts(tags: readonly TagState[]): { tagged: number; acknowledged: number } {
  const active = tags.filter((t) => !t.removedAt);
  return { tagged: active.length, acknowledged: active.filter((t) => t.acknowledgedAt).length };
}

export type AckReminderRound = 'd1' | 'd3' | 'd7';

/**
 * The reminder round due for somebody asked at `askedAt`: day 1, 3 or 7, as Rules & Regulations
 * reminds. One round a day at most is sent; a round missed (the switch was off) is not caught up -
 * the next run sends only the round of that day.
 */
export function ackReminderRound(askedAt: Date, now: Date): AckReminderRound | null {
  const days = Math.floor((now.getTime() - askedAt.getTime()) / 86_400_000);
  return days >= 7 ? 'd7' : days >= 3 ? 'd3' : days >= 1 ? 'd1' : null;
}

/** The link every notification about a document opens: the Documents page, scrolled to it. */
export const documentLink = (id: string) => `/management/documents?open=${id}`;
