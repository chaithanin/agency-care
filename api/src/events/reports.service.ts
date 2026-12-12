import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import ExcelJS from 'exceljs';
import { PrismaService } from '../prisma/prisma.service';
import { RequestUser } from '../common/current-user.decorator';
import { ownerScope } from './events.scope';
import { NOT_CANCELLED, maskEmail, maskPhone, notFound } from './events.util';

type Row = Record<string, unknown>;
export type Col = { key: string; header: string };
const idList = (ids: string[]) => Prisma.join(ids);
const PII_ROLES = ['super_admin', 'admin', 'manager'];

@Injectable()
export class EventsReportsService {
  constructor(private prisma: PrismaService) {}

  /** Live dashboard numbers. Everyone logged in sees totals; `scope` limits sales-owned figures to the viewer's own/team rows. */
  async metrics(eventId: string, scope: string[] | null) {
    const ev = (await this.prisma.$queryRaw<Row[]>`SELECT id, code, name_en, name_th, status, capacity, starts_at, ends_at FROM evt_events WHERE id = ${eventId}`)[0];
    if (!ev) throw notFound('EVENT');
    const inv = scope ? Prisma.sql`AND i.sales_owner_id IN (${idList(scope)})` : Prisma.empty;
    const reg = scope ? Prisma.sql`AND r.sales_owner_id IN (${idList(scope)})` : Prisma.empty;
    const one = async (q: Prisma.Sql) => (await this.prisma.$queryRaw<Row[]>(q))[0];
    const invites = await one(Prisma.sql`SELECT count(*)::int total, count(*) FILTER (WHERE i.delivered_at IS NOT NULL)::int delivered,
        count(*) FILTER (WHERE EXISTS (SELECT 1 FROM evt_rsvp x WHERE x.invitation_id = i.id AND x.response = 'yes'))::int rsvp_yes
      FROM evt_invitations i WHERE i.event_id = ${eventId} ${inv}`);
    const att = await one(Prisma.sql`SELECT count(DISTINCT r.id) FILTER (WHERE r.status IN ('pending','confirmed'))::int registrations,
        count(ra.id) FILTER (WHERE r.status = 'confirmed')::int attendees, count(ra.id) FILTER (WHERE r.status = 'pending')::int pending_attendees,
        count(ra.id) FILTER (WHERE r.status = 'waitlisted')::int waitlisted_attendees,
        count(ra.id) FILTER (WHERE r.status = 'confirmed' AND EXISTS (SELECT 1 FROM evt_attendance l WHERE l.attendee_id = ra.id AND l.result = 'SUCCESS'))::int checked_in,
        count(ra.id) FILTER (WHERE r.channel = 'walkin' AND r.status = 'confirmed' AND EXISTS (SELECT 1 FROM evt_attendance l WHERE l.attendee_id = ra.id AND l.result = 'SUCCESS'))::int walkins
      FROM evt_registrations r JOIN evt_attendees ra ON ra.registration_id = r.id AND ra.active WHERE r.event_id = ${eventId} ${reg}`);
    const attendees = Number(att.attendees), checkedIn = Number(att.checked_in);
    const ended = ev.status === 'completed' || new Date(ev.ends_at as string) < new Date();
    const byCategory = await this.prisma.$queryRaw<Row[]>(Prisma.sql`SELECT coalesce(c.code, 'UNSPECIFIED') category, count(ra.id)::int attendees,
        count(ra.id) FILTER (WHERE EXISTS (SELECT 1 FROM evt_attendance l WHERE l.attendee_id = ra.id AND l.result = 'SUCCESS'))::int checked_in
      FROM evt_registrations r JOIN evt_attendees ra ON ra.registration_id = r.id AND ra.active LEFT JOIN evt_categories c ON c.id = r.category_id
      WHERE r.event_id = ${eventId} AND r.status = 'confirmed' ${reg} GROUP BY 1 ORDER BY 2 DESC`);
    const sales = await this.prisma.$queryRaw<Row[]>(Prisma.sql`SELECT coalesce(u.name, 'Unassigned') owner, u.id owner_id,
        (SELECT count(*) FROM evt_invitations i WHERE i.event_id = ${eventId} AND i.sales_owner_id IS NOT DISTINCT FROM u.id)::int invited,
        count(DISTINCT r.id) FILTER (WHERE r.status IN ('pending','confirmed'))::int registered,
        count(ra.id) FILTER (WHERE r.status = 'confirmed' AND EXISTS (SELECT 1 FROM evt_attendance l WHERE l.attendee_id = ra.id AND l.result = 'SUCCESS'))::int checked_in
      FROM evt_registrations r JOIN evt_attendees ra ON ra.registration_id = r.id AND ra.active LEFT JOIN users u ON u.id = r.sales_owner_id
      WHERE r.event_id = ${eventId} ${reg} GROUP BY u.id, u.name ORDER BY registered DESC`);
    const byTime = await this.prisma.$queryRaw<Row[]>`SELECT to_char(date_bin('15 minutes', scanned_at, timestamp '2000-01-01') + interval '7 hours', 'HH24:MI') slot, count(*)::int n
      FROM evt_attendance l WHERE l.event_id = ${eventId} AND l.result = 'SUCCESS' AND ${NOT_CANCELLED} GROUP BY 1 ORDER BY 1`;
    const line = await one(Prisma.sql`SELECT count(*) FILTER (WHERE outcome = 'delivered')::int delivered, count(*) FILTER (WHERE outcome = 'failed')::int failed, count(*) FILTER (WHERE outcome = 'mock')::int mock FROM evt_notification_logs WHERE event_id = ${eventId}`);
    const attempts = await one(Prisma.sql`SELECT count(*) FILTER (WHERE l.result = 'ALREADY_CHECKED_IN' AND ${NOT_CANCELLED})::int duplicates, count(*) FILTER (WHERE l.result NOT IN ('SUCCESS','ALREADY_CHECKED_IN'))::int rejected FROM evt_attendance l WHERE l.event_id = ${eventId}`);
    const lineAttempted = Number(line.delivered) + Number(line.failed);
    return {
      event: { id: ev.id, code: ev.code, nameEn: ev.name_en, nameTh: ev.name_th, status: ev.status, capacity: ev.capacity, startsAt: ev.starts_at, endsAt: ev.ends_at },
      scoped: !!scope,
      totalInvitations: invites.total, deliveredInvitations: invites.delivered, rsvpConfirmed: invites.rsvp_yes,
      totalRegistrations: att.registrations, totalAttendees: attendees, pendingApproval: att.pending_attendees, waitlisted: att.waitlisted_attendees,
      checkedIn, walkIns: att.walkins, notCheckedIn: attendees - checkedIn, noShows: ended ? attendees - checkedIn : 0,
      attendanceRate: attendees ? Math.round((checkedIn / attendees) * 1000) / 10 : 0,
      duplicateScanAttempts: attempts.duplicates, rejectedScans: attempts.rejected,
      categoryBreakdown: byCategory, salesPerformance: sales, attendanceByTime: byTime,
      lineDelivery: { delivered: line.delivered, failed: line.failed, mock: line.mock, successRate: lineAttempted ? Math.round((Number(line.delivered) / lineAttempted) * 1000) / 10 : null },
    };
  }

  async compare(from?: Date, to?: Date) {
    const rows = await this.prisma.$queryRaw<Row[]>`SELECT e.code, e.name_en AS name, e.status, e.starts_at, e.capacity,
      count(ra.id) FILTER (WHERE r.status = 'confirmed')::int attendees,
      count(ra.id) FILTER (WHERE r.status = 'confirmed' AND EXISTS (SELECT 1 FROM evt_attendance l WHERE l.attendee_id = ra.id AND l.result = 'SUCCESS'))::int checked_in,
      count(DISTINCT r.id) FILTER (WHERE r.channel = 'walkin' AND r.status = 'confirmed')::int walkin_regs,
      (SELECT count(*) FROM evt_invitations i WHERE i.event_id = e.id)::int invitations
      FROM evt_events e LEFT JOIN evt_registrations r ON r.event_id = e.id LEFT JOIN evt_attendees ra ON ra.registration_id = r.id AND ra.active
      WHERE (${from ?? null}::timestamp IS NULL OR e.starts_at >= ${from ?? null}::timestamp) AND (${to ?? null}::timestamp IS NULL OR e.starts_at <= ${to ?? null}::timestamp)
      GROUP BY e.id ORDER BY e.starts_at DESC`;
    return rows.map((x) => ({ ...x, attendance_rate: Number(x.attendees) ? Math.round((Number(x.checked_in) / Number(x.attendees)) * 1000) / 10 : 0 }));
  }

  /** One row per attendee: the master attendance / sales-journey report. PII masked unless the viewer may see it. */
  async attendance(u: RequestUser, q: { eventId: string; category?: string; ownerId?: string; status?: string; from?: Date; to?: Date }) {
    const scope = await ownerScope(this.prisma, u);
    const mask = !PII_ROLES.includes(u.role);
    const rows = await this.prisma.$queryRaw<Row[]>(Prisma.sql`
      SELECT ev.code AS event, ra.name AS attendee, g.full_name AS registrant, coalesce(ra.phone, CASE WHEN ra.is_primary THEN g.phone END) AS phone, g.email, coalesce(c.code,'') AS category, r.company, r.agency,
             coalesce(u.name,'') AS sales_owner, i.invited_at AS invitation_date, r.created_at AS registration_date, r.channel,
             att.first_at AS checked_in_at,
             CASE WHEN r.status <> 'confirmed' THEN upper(r.status) WHEN att.first_at IS NOT NULL THEN 'CHECKED_IN'
                  WHEN ev.status = 'completed' OR ev.ends_at < now() THEN 'NO_SHOW' ELSE 'REGISTERED' END AS attendance_status
      FROM evt_attendees ra JOIN evt_registrations r ON r.id = ra.registration_id AND ra.active
      JOIN evt_events ev ON ev.id = r.event_id JOIN evt_guests g ON g.id = r.guest_id
      LEFT JOIN evt_categories c ON c.id = r.category_id LEFT JOIN users u ON u.id = r.sales_owner_id
      LEFT JOIN evt_invitations i ON i.event_id = r.event_id AND i.guest_id = r.guest_id
      LEFT JOIN LATERAL (SELECT min(scanned_at) first_at FROM evt_attendance l WHERE l.attendee_id = ra.id AND l.result = 'SUCCESS') att ON true
      WHERE r.event_id = ${q.eventId}
        ${q.category ? Prisma.sql`AND c.code = ${q.category}` : Prisma.empty} ${q.ownerId ? Prisma.sql`AND r.sales_owner_id = ${q.ownerId}` : Prisma.empty}
        ${scope ? Prisma.sql`AND r.sales_owner_id IN (${idList(scope)})` : Prisma.empty}
        ${q.from ? Prisma.sql`AND r.created_at >= ${q.from}` : Prisma.empty} ${q.to ? Prisma.sql`AND r.created_at <= ${q.to}` : Prisma.empty}
      ORDER BY r.created_at, ra.seq`);
    let out = rows.map((x) => (mask ? { ...x, phone: maskPhone(x.phone as string), email: maskEmail(x.email as string) } : x));
    if (q.status) out = out.filter((x) => x.attendance_status === q.status!.toUpperCase());
    return out;
  }

  /**
   * Who is behind a dashboard number. Same scoping and PII masking as the numbers themselves, so a sales user only drills into their own people.
   * kind: invited | rsvp | attendees | checked_in | not_checked_in | walkin | pending | waitlisted | registered | duplicate | rejected
   */
  async drill(u: RequestUser, eventId: string, kind: string, ownerId?: string, ownerNone?: boolean) {
    const KINDS = ['invited', 'rsvp', 'attendees', 'checked_in', 'not_checked_in', 'walkin', 'pending', 'waitlisted', 'registered', 'duplicate', 'rejected', 'delivered_invites'];
    if (!KINDS.includes(kind)) throw notFound('KIND');
    const scope = await ownerScope(this.prisma, u);
    const mask = !PII_ROLES.includes(u.role) && scope === null;
    const hide = (x: Row) => (mask ? { ...x, phone: maskPhone(x.phone as string), email: maskEmail(x.email as string) } : x);
    const own = (col: string) => ownerNone ? Prisma.sql`AND ${Prisma.raw(col)} IS NULL` : ownerId ? Prisma.sql`AND ${Prisma.raw(col)} = ${ownerId}` : Prisma.empty;
    const sc = (col: string) => (scope ? Prisma.sql`AND ${Prisma.raw(col)} IN (${idList(scope)})` : Prisma.empty);

    if (['invited', 'rsvp', 'delivered_invites'].includes(kind)) {
      const f = kind === 'rsvp' ? Prisma.sql`AND EXISTS (SELECT 1 FROM evt_rsvp x WHERE x.invitation_id = i.id AND x.response = 'yes')`
        : kind === 'delivered_invites' ? Prisma.sql`AND i.delivered_at IS NOT NULL` : Prisma.empty;
      const rows = await this.prisma.$queryRaw<Row[]>(Prisma.sql`
        SELECT g.full_name AS name, g.phone, g.email, g.company, coalesce(u.name,'') AS owner, i.status, i.invited_at AS at, '' AS note
        FROM evt_invitations i JOIN evt_guests g ON g.id = i.guest_id LEFT JOIN users u ON u.id = i.sales_owner_id
        WHERE i.event_id = ${eventId} ${f} ${sc('i.sales_owner_id')} ${own('i.sales_owner_id')} ORDER BY i.invited_at DESC LIMIT 2000`);
      return rows.map(hide);
    }
    if (kind === 'duplicate' || kind === 'rejected') {
      const f = kind === 'duplicate' ? Prisma.sql`l.result = 'ALREADY_CHECKED_IN' AND ${NOT_CANCELLED}` : Prisma.sql`l.result NOT IN ('SUCCESS','ALREADY_CHECKED_IN')`;
      const rows = await this.prisma.$queryRaw<Row[]>(Prisma.sql`
        SELECT coalesce(ra.name, '(unknown ticket)') AS name, g.phone, g.email, r.company, coalesce(u.name,'') AS owner, l.result AS status, l.scanned_at AS at,
               coalesce(d.name, '') AS note
        FROM evt_attendance l LEFT JOIN evt_attendees ra ON ra.id = l.attendee_id LEFT JOIN evt_registrations r ON r.id = ra.registration_id
        LEFT JOIN evt_guests g ON g.id = r.guest_id LEFT JOIN users u ON u.id = r.sales_owner_id LEFT JOIN evt_devices d ON d.id = l.device_id
        WHERE l.event_id = ${eventId} AND ${f} ${sc('r.sales_owner_id')} ${own('r.sales_owner_id')} ORDER BY l.scanned_at DESC LIMIT 2000`);
      return rows.map(hide);
    }
    const f = {
      attendees: Prisma.sql`AND r.status = 'confirmed'`,
      registered: Prisma.sql`AND r.status IN ('pending','confirmed')`,
      pending: Prisma.sql`AND r.status = 'pending'`,
      waitlisted: Prisma.sql`AND r.status = 'waitlisted'`,
      checked_in: Prisma.sql`AND r.status = 'confirmed' AND att.first_at IS NOT NULL`,
      not_checked_in: Prisma.sql`AND r.status = 'confirmed' AND att.first_at IS NULL`,
      walkin: Prisma.sql`AND r.channel = 'walkin' AND r.status = 'confirmed' AND att.first_at IS NOT NULL`,
    }[kind]!;
    const rows = await this.prisma.$queryRaw<Row[]>(Prisma.sql`
      SELECT ra.name AS name, coalesce(ra.phone, CASE WHEN ra.is_primary THEN g.phone END) AS phone, g.email, r.company, coalesce(u.name,'') AS owner,
             r.status AS status, coalesce(att.first_at, r.created_at) AS at,
             CASE WHEN ra.is_primary THEN '' ELSE 'Companion of ' || g.full_name END AS note
      FROM evt_attendees ra JOIN evt_registrations r ON r.id = ra.registration_id AND ra.active
      JOIN evt_guests g ON g.id = r.guest_id LEFT JOIN users u ON u.id = r.sales_owner_id
      LEFT JOIN LATERAL (SELECT min(scanned_at) first_at FROM evt_attendance l WHERE l.attendee_id = ra.id AND l.result = 'SUCCESS') att ON true
      WHERE r.event_id = ${eventId} ${f} ${sc('r.sales_owner_id')} ${own('r.sales_owner_id')} ORDER BY r.created_at, ra.seq LIMIT 2000`);
    return rows.map(hide);
  }

  async sales(u: RequestUser, eventId: string) {
    return (await this.metrics(eventId, await ownerScope(this.prisma, u))).salesPerformance;
  }
}

// ------------------------------------------------------------------ export formats
const csvCell = (v: unknown) => {
  let s = v == null ? '' : v instanceof Date ? v.toISOString() : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // neutralise spreadsheet formula injection
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const toCsv = (cols: Col[], rows: Row[]) => '﻿' + [cols.map((c) => csvCell(c.header)).join(','), ...rows.map((r) => cols.map((c) => csvCell(r[c.key])).join(','))].join('\r\n');

export async function toXlsx(cols: Col[], rows: Row[]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Report', { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = cols.map((c) => ({ header: c.header, key: c.key, width: Math.max(12, c.header.length + 2) }));
  ws.getRow(1).font = { bold: true };
  for (const r of rows) {
    // cells are written as plain text, never formulas: a guest named "=HYPERLINK(...)" stays inert
    ws.addRow(Object.fromEntries(cols.map((c) => { const v = r[c.key]; return [c.key, v instanceof Date ? v.toISOString() : v == null ? '' : typeof v === 'number' ? v : String(v)]; })));
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}
