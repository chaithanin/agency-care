/**
 * Whose meetings the Meetings side of Company News shows (owner, 2026-12-08: "if we click we can see
 * feeds of our meetings of sales"). Pure.
 *
 *   management   every meeting: whoever may write them (common/mgmt-records-access.ts) - a manager,
 *                admin or super admin, and the Agency Support Manager and Businessman positions
 *   anyone else  the meetings they attend - a team leader too
 *   no staff record, or an agency's own login: none
 *
 * The list on /management/meetings is not changed by this: it is open to every member of staff and
 * shows titles and figures. The feed lays out what was said, so it starts from the people who were there.
 */
import type { Prisma } from '@prisma/client';

export type FeedScope = { all: true } | { all: false; employeeId: string | null };

/** The scope as a filter: put it inside an `AND` with the search. */
export function feedWhere(scope: FeedScope): Prisma.MeetingWhereInput {
  if (scope.all) return {};
  return scope.employeeId ? { attendeeIds: { has: scope.employeeId } } : { id: { in: [] } };
}

export const FEED_PAGE = 10;
export const FEED_PAGE_MAX = 50;

/** Newest first: the day, then the hour, then the one written last. */
export const FEED_ORDER = [{ meetingDate: 'desc' }, { startTime: 'desc' }, { createdAt: 'desc' }, { id: 'asc' }] satisfies Prisma.MeetingOrderByWithRelationInput[];
