import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AttachmentsService } from '../attachments/attachments.service';
import { RequestUser } from '../common/current-user.decorator';
import { assertInternal } from '../common/deal-visibility';
import { mayManageRecords } from '../common/mgmt-records-access';
import { positionLabel } from '../common/staff-search';
import { FEED_ORDER, FEED_PAGE, FEED_PAGE_MAX, feedWhere } from './meeting-feed.rules';
import { MeetingQuery, meetingWhere } from './meeting-search';
import { MEETING_TYPES, isMeetingType } from './meeting-types';
import { AGENDA_TOPICS } from './meeting-week.rules';

const dayOut = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const whole = (v: string | undefined, fallback: number) => { const n = Number.parseInt(v ?? '', 10); return Number.isFinite(n) && n >= 0 ? n : fallback; };

/**
 * The meetings as a feed, for Company News. Who gets which: meeting-feed.rules.ts.
 *
 * Each one carries what its own page shows - people, agenda, topics, minutes, action items, files -
 * and nothing about the task an action item became: a task may be private to two people.
 */
@Injectable()
export class MeetingFeedService {
  constructor(private readonly prisma: PrismaService, private readonly attachments: AttachmentsService) {}

  async feed(user: RequestUser, q: MeetingQuery & { page?: string; pageSize?: string }) {
    assertInternal(user, 'The meetings');
    if (q.type && !isMeetingType(q.type)) throw new BadRequestException('Unknown meeting type');
    const all = await mayManageRecords(this.prisma, user);
    const me = all ? null : await this.prisma.employee.findFirst({ where: { userId: user.id }, select: { id: true } });
    const where = { AND: [feedWhere(all ? { all } : { all: false, employeeId: me?.id ?? null }), await meetingWhere(this.prisma, q)] };
    const pageSize = Math.min(Math.max(1, whole(q.pageSize, FEED_PAGE)), FEED_PAGE_MAX);
    const page = whole(q.page, 0);
    const [total, rows] = await Promise.all([
      this.prisma.meeting.count({ where }),
      this.prisma.meeting.findMany({
        where, orderBy: FEED_ORDER, skip: page * pageSize, take: pageSize,
        include: {
          actionItems: { where: { deletedAt: null }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] },
          agendaItems: { where: { deletedAt: null }, orderBy: { createdAt: 'asc' } },
        },
      }),
    ]);

    const employeeIds = [...new Set(rows.flatMap((m) => [...m.attendeeIds, ...m.actionItems.map((a) => a.responsibleId)]).filter(Boolean) as string[])];
    const userIds = [...new Set(rows.flatMap((m) => m.agendaItems.map((a) => a.addedById)))];
    const agencyIds = [...new Set(rows.flatMap((m) => m.agendaItems.map((a) => a.agencyId)).filter(Boolean) as string[])];
    const [employees, users, agencies, files] = await Promise.all([
      employeeIds.length ? this.prisma.employee.findMany({
        where: { id: { in: employeeIds } },
        select: { id: true, name: true, position: true, photoUrl: true, jobPosition: { select: { name: true } }, user: { select: { photoUrl: true } } },
      }) : [],
      userIds.length ? this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true, photoUrl: true } }) : [],
      agencyIds.length ? this.prisma.agency.findMany({ where: { id: { in: agencyIds } }, select: { id: true, name: true } }) : [],
      // only of the meetings just read for this person
      this.attachments.filesFor('meeting', rows.map((m) => m.id)),
    ]);
    const staff = new Map(employees.map((e) => [e.id, {
      id: e.id, name: e.name, position: e.jobPosition?.name ?? positionLabel(e.position), photoUrl: e.photoUrl || e.user?.photoUrl || null,
    }]));
    const login = new Map(users.map((u) => [u.id, u]));
    const agency = new Map(agencies.map((a) => [a.id, a.name]));

    return {
      total, page, pageSize,
      /** false: only the meetings this person attends. The page says which. */
      everyMeeting: all,
      rows: rows.map((m) => ({
        id: m.id, title: m.title, type: m.type,
        typeLabel: MEETING_TYPES.find((t) => t.key === m.type)?.label ?? 'Meeting',
        meetingDate: dayOut(m.meetingDate), startTime: m.startTime,
        agenda: m.agenda, minutes: m.minutes,
        // somebody whose staff record is gone was still there
        attendees: m.attendeeIds.map((id) => staff.get(id) ?? { id, name: 'Former staff member', position: null, photoUrl: null }),
        topics: m.agendaItems.map((a) => ({
          id: a.id, text: a.text, topicLabel: AGENDA_TOPICS.find((t) => t.key === a.topic)?.label ?? 'Other',
          agencyName: a.agencyId ? agency.get(a.agencyId) ?? null : null,
          byName: login.get(a.addedById)?.name ?? 'Former staff member', byPhoto: login.get(a.addedById)?.photoUrl ?? null,
        })),
        actionItems: m.actionItems.map((a) => ({
          id: a.id, text: a.text, dueDate: dayOut(a.dueDate),
          responsible: a.responsibleId ? staff.get(a.responsibleId) ?? { id: a.responsibleId, name: 'Former staff member', position: null, photoUrl: null } : null,
        })),
        files: (files.get(m.id) ?? []).map((f) => ({ id: f.id, name: f.name, size: f.size, contentType: f.contentType })),
      })),
    };
  }
}
