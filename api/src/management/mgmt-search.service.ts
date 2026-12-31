import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { RequestUser } from '../common/current-user.decorator';
import { staffDirectory, staffFound } from '../common/staff-search';
import { WorkVisibilityService } from '../common/work-visibility';
import { searchWords, shortWritten } from '../common/written-report';
import { DOCUMENT_CATEGORIES } from '../company-documents/company-documents.service';
import { documentWhere } from '../company-documents/document-search';
import { meetingWhere } from '../meetings/meeting-search';
import { MEETING_TYPES } from '../meetings/meeting-types';
import { TaskBoardService } from './task-board.service';

/** `topic`, `kind`: the chips above the task lists (owner, 2026-12-29); they narrow the tasks only. */
export interface MgmtSearchQuery { q?: string; from?: string; to?: string; topic?: string; kind?: string }

/** The first of each kind, beside its total. Tasks, documents and meetings have a page with all of them; no page lists all the staff, so more people come at once. */
export const SEARCH_ROWS = { tasks: 6, people: 40, documents: 6, meetings: 6 } as const;

/**
 * One search over Management (owner, 2026-12-08: "search box that we can search anything in this page
 * and any page in management").
 *
 * Each kind is searched by the rule of its own page, so a group and the page behind it agree:
 *
 *   tasks      task-board.service.ts     dated by the day first due, kept to the chips picked
 *   people     their name, nickname, code, position; no date, so dates alone find nobody
 *   documents  document-search.ts        dated by the day uploaded
 *   meetings   meeting-search.ts         dated by the day held
 *
 * Nobody finds here what its page would not show them. Management looks for anybody on the staff; a
 * team leader, for their own team.
 */
@Injectable()
export class MgmtSearchService {
  constructor(private prisma: PrismaService, private board: TaskBoardService, private visibility: WorkVisibilityService) {}

  async search(user: RequestUser, q: MgmtSearchQuery) {
    const words = searchWords(q.q);
    if (!words.length && !q.from?.trim() && !q.to?.trim()) throw new BadRequestException('Type a word, or choose a date');
    const staff = await staffDirectory(this.prisma);
    const dates = { from: q.from, to: q.to };
    const [docWhere, meetWhere] = await Promise.all([
      documentWhere(this.prisma, { search: q.q, ...dates }, DOCUMENT_CATEGORIES, staff),
      meetingWhere(this.prisma, { search: q.q, ...dates }, staff),
    ]);
    const [tasks, people, docTotal, docs, meetTotal, meets] = await Promise.all([
      this.board.found(user, q, staff, SEARCH_ROWS.tasks),
      words.length ? this.people(user, staffFound(staff, words)) : [],
      this.prisma.companyDocument.count({ where: docWhere }),
      this.prisma.companyDocument.findMany({ where: docWhere, orderBy: { createdAt: 'desc' }, take: SEARCH_ROWS.documents }),
      this.prisma.meeting.count({ where: meetWhere }),
      this.prisma.meeting.findMany({ where: meetWhere, orderBy: [{ meetingDate: 'desc' }, { startTime: 'desc' }], take: SEARCH_ROWS.meetings }),
    ]);
    const login = new Map(staff.filter((p) => p.userId).map((p) => [p.userId, p]));
    const person = new Map(staff.filter((p) => p.employeeId).map((p) => [p.employeeId, p]));
    return {
      tasks,
      people: {
        total: people.length,
        rows: people.slice(0, SEARCH_ROWS.people).map((p) => ({ employeeId: p.employeeId!, name: p.name, nickname: p.nickname, position: p.position, photoUrl: p.photoUrl })),
      },
      documents: {
        total: docTotal,
        rows: docs.map((d) => ({
          id: d.id, title: d.title, category: d.category, categoryLabel: DOCUMENT_CATEGORIES.find((c) => c.key === d.category)?.label ?? d.category,
          description: shortWritten(d.description, 400), uploadedAt: d.createdAt,
          uploadedById: d.createdById, uploadedByName: login.get(d.createdById)?.name ?? null, uploadedByPhoto: login.get(d.createdById)?.photoUrl ?? null,
        })),
      },
      meetings: {
        total: meetTotal,
        rows: meets.map((m) => ({
          id: m.id, title: m.title, type: m.type, typeLabel: MEETING_TYPES.find((t) => t.key === m.type)?.label ?? 'Meeting',
          meetingDate: m.meetingDate.toISOString().slice(0, 10), startTime: m.startTime,
          minutes: shortWritten(m.minutes || m.agenda, 400),
          attendees: m.attendeeIds.flatMap((id) => { const p = person.get(id); return p ? [{ id, name: p.name, photoUrl: p.photoUrl }] : []; }),
        })),
      },
    };
  }

  private async people(user: RequestUser, found: ReturnType<typeof staffFound>) {
    const active = found.filter((p) => p.employeeId && p.isActive);
    if ((await this.visibility.levelFor(user)) === 'company') return active;
    const team = new Set((await this.visibility.teamEmployeeIds(user)) ?? []);
    return active.filter((p) => team.has(p.employeeId!));
  }
}
