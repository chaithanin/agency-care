import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import { dayRangeFilter } from '../common/day-range';
import { StaffEntry, staffDirectory, staffMatching } from '../common/staff-search';
import { searchWords } from '../common/written-report';
import { MEETING_TYPES } from './meeting-types';
import { AGENDA_TOPICS } from './meeting-week.rules';

export interface MeetingQuery { type?: string; search?: string; from?: string; to?: string }

const MAX_WORDS = 8;
const keysOf = (list: readonly { key: string; label: string }[], w: string) => list.filter((x) => x.label.toLowerCase().includes(w)).map((x) => x.key);

/**
 * The meetings of a search, for the Meetings page, the Meetings side of Company News and the search on
 * Management home.
 *
 * Every word must be found somewhere in the meeting: its title and type, the agenda, the minutes, a
 * topic somebody brought (and for which department or agency), an action item, or the name of somebody
 * in it. The dates are the day of the MEETING, not the day it was typed in.
 */
export async function meetingWhere(prisma: PrismaService, q: MeetingQuery, staff?: StaffEntry[]): Promise<Prisma.MeetingWhereInput> {
  const held = dayRangeFilter(q.from?.trim(), q.to?.trim(), 'The dates');
  const words = searchWords((q.search ?? '').slice(0, 200)).slice(0, MAX_WORDS);
  const people = words.length ? staff ?? await staffDirectory(prisma) : [];
  const and = await Promise.all(words.map(async (w) => {
    const has = { contains: w, mode: 'insensitive' as const };
    const { employeeIds, userIds } = staffMatching(people, w);
    const agencies = await prisma.agency.findMany({ where: { name: has }, select: { id: true } });
    const types = keysOf(MEETING_TYPES, w);
    const topics = keysOf(AGENDA_TOPICS, w);
    const topicOr: Prisma.MeetingAgendaItemWhereInput[] = [
      { text: has },
      ...(topics.length ? [{ topic: { in: topics } }] : []),
      ...(userIds.length ? [{ addedById: { in: userIds } }] : []),
      ...(agencies.length ? [{ agencyId: { in: agencies.map((a) => a.id) } }] : []),
    ];
    const actionOr: Prisma.MeetingActionItemWhereInput[] = [
      { text: has }, ...(employeeIds.length ? [{ responsibleId: { in: employeeIds } }] : []),
    ];
    return {
      OR: [
        { title: has }, { agenda: has }, { minutes: has },
        ...(types.length ? [{ type: { in: types } }] : []),
        ...(employeeIds.length ? [{ attendeeIds: { hasSome: employeeIds } }] : []),
        { agendaItems: { some: { deletedAt: null, OR: topicOr } } },
        { actionItems: { some: { deletedAt: null, OR: actionOr } } },
      ],
    } satisfies Prisma.MeetingWhereInput;
  }));
  return {
    deletedAt: null,
    ...(q.type ? { type: q.type } : {}),
    ...(held ? { meetingDate: held } : {}),
    ...(and.length ? { AND: and } : {}),
  };
}
