import { Body, Controller, Get, Param, Post, Query, Res, UseFilters, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { Roles, ExportOnly } from '../auth/guards';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { AuditService } from '../audit/audit.service';
import { InvitationsService, Invitee } from './invitations.service';
import { EventsReportsService, toCsv, toXlsx, Col } from './reports.service';
import { ownerScope } from './events.scope';
import { PrismaService } from '../prisma/prisma.service';
import { EvtErrorFilter } from './events.filter';
import { EventsEnabledGuard } from './events.enabled';
import { bad, forbidden } from './events.util';
import { date, str } from './events.dto';

const FORMATS = ['json', 'csv', 'xlsx'] as const;
const fmtOf = (v?: string) => { const f = v ?? 'json'; if (!(FORMATS as readonly string[]).includes(f)) throw bad('VALIDATION', 'format must be json, csv or xlsx'); return f as typeof FORMATS[number]; };

const inviteeOf = (b: any): Invitee => ({
  guestId: str(b.guestId, 'guestId', { max: 64, optional: true }), fullName: str(b.fullName, 'fullName', { max: 120, optional: true }), phone: str(b.phone, 'phone', { max: 20, optional: true }),
  email: str(b.email, 'email', { max: 200, optional: true }), company: str(b.company, 'company', { max: 160, optional: true }),
  categoryId: str(b.categoryId, 'categoryId', { max: 64, optional: true }) ?? null, categoryCode: str(b.categoryCode, 'categoryCode', { max: 30, optional: true }),
});

/**
 * Sales-side: invitations / RSVP / funnel, plus reports. Visible to every logged-in role, but a user only ever gets rows
 * they own (closers: their team), and exports are limited to managers/admins (audited).
 */
@UseGuards(EventsEnabledGuard)
@UseFilters(EvtErrorFilter)
@Controller('events')
export class EventsSalesController {
  constructor(private inv: InvitationsService, private reports: EventsReportsService, private prisma: PrismaService, private audit: AuditService) {}

  // ---- invitations (own scope)
  @Get(':id/invitations')
  list(@CurrentUser() u: RequestUser, @Param('id') id: string, @Query('status') status?: string) { return this.inv.list(u, id, status); }

  @Roles('staff') @Post(':id/invitations')
  async create(@CurrentUser() u: RequestUser, @Param('id') id: string, @Body() b: any) {
    const owner = await this.inv.resolveOwner(u, b.salesOwnerId ?? null);
    const r = await this.inv.create(id, inviteeOf(b), owner, b.send === true);
    void this.audit.log(u.id, 'create', 'evt_invitation', r.id, { eventId: id, send: b.send === true });
    return r;
  }

  @Roles('staff') @Post(':id/invitations/bulk')
  async bulk(@CurrentUser() u: RequestUser, @Param('id') id: string, @Body() b: any) {
    if (!Array.isArray(b.rows)) throw bad('VALIDATION', 'rows must be a list');
    const r = await this.inv.bulk(u, id, b.rows.map(inviteeOf), b.salesOwnerId ?? null, b.send === true);
    void this.audit.log(u.id, 'create', 'evt_invitation_bulk', id, { created: r.created, duplicates: r.duplicates, errors: r.errors.length });
    return r;
  }

  /** Staff may record an RSVP given by phone, but only on invitations inside their own scope. */
  @Roles('staff') @Post('invitations/:iid/rsvp')
  async rsvp(@CurrentUser() u: RequestUser, @Param('iid') iid: string, @Body() b: any) {
    const scope = await ownerScope(this.prisma, u);
    if (scope) {
      const inv = await this.prisma.evtInvitation.findUnique({ where: { id: iid }, select: { salesOwnerId: true } });
      if (!inv || !inv.salesOwnerId || !scope.includes(inv.salesOwnerId)) throw forbidden();
    }
    await this.inv.rsvp(iid, b.response);
    return { ok: true };
  }

  // ---- dashboard / funnel (scoped)
  @Get(':id/metrics')
  async metrics(@CurrentUser() u: RequestUser, @Param('id') id: string) { return this.reports.metrics(id, await ownerScope(this.prisma, u)); }

  /** People behind a dashboard number (click-through). Same scope + masking as /metrics. */
  @Get(':id/metrics/detail')
  async metricsDetail(@CurrentUser() u: RequestUser, @Param('id') id: string, @Query() q: Record<string, string>) {
    return this.reports.drill(u, id, String(q.kind ?? ''), q.ownerId || undefined, q.owner === 'none');
  }

  @Get(':id/reports/sales')
  sales(@CurrentUser() u: RequestUser, @Param('id') id: string) { return this.reports.sales(u, id); }

  // ---- reports (managers/admins; exports audited)
  @ExportOnly()
  @Roles('admin') @Get('reports/compare')
  async compare(@CurrentUser() u: RequestUser, @Query() q: any, @Res() res: Response) {
    const format = fmtOf(q.format);
    const rows = await this.reports.compare(date(q.from, 'from', true), date(q.to, 'to', true));
    const cols: Col[] = ['code', 'name', 'status', 'starts_at', 'capacity', 'invitations', 'attendees', 'checked_in', 'walkin_regs', 'attendance_rate'].map((k) => ({ key: k, header: k }));
    return this.send(res, u, format, 'event-comparison', cols, rows, 'compare');
  }

  @ExportOnly()
  @Roles('admin') @Get(':id/reports/attendance')
  async attendance(@CurrentUser() u: RequestUser, @Param('id') id: string, @Query() q: any, @Res() res: Response) {
    const format = fmtOf(q.format);
    const rows = await this.reports.attendance(u, { eventId: id, category: q.category, ownerId: q.ownerId, status: q.status, from: date(q.from, 'from', true), to: date(q.to, 'to', true) });
    const cols: Col[] = ['event', 'attendee', 'registrant', 'phone', 'email', 'category', 'company', 'agency', 'sales_owner', 'invitation_date', 'registration_date', 'channel', 'attendance_status', 'checked_in_at'].map((k) => ({ key: k, header: k }));
    return this.send(res, u, format, `attendance-${id.slice(0, 8)}`, cols, rows, 'attendance');
  }

  private async send(res: Response, u: RequestUser, format: string, name: string, cols: Col[], rows: Record<string, unknown>[], what: string) {
    if (format === 'json') return res.json(rows);
    void this.audit.log(u.id, 'create', 'evt_report_export', undefined, { report: what, format, rows: rows.length });
    if (format === 'csv') {
      return res.setHeader('content-type', 'text/csv; charset=utf-8').setHeader('content-disposition', `attachment; filename="${name}.csv"`).send(toCsv(cols, rows));
    }
    return res.setHeader('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .setHeader('content-disposition', `attachment; filename="${name}.xlsx"`).send(await toXlsx(cols, rows));
  }
}
