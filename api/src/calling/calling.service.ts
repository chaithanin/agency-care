import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { RequestUser } from '../common/current-user.decorator';
import { SureMdmClient } from './suremdm.client';

/**
 * #4 P2 — CRM Calling. Logs calls now; AI fields (transcript/summary/keyPoints/followUp/actionItems)
 * are populated later by the AI pipeline. Telephony provider (browser WebRTC / Twilio / manual) plugs in
 * via `provider` + `externalCallId` without schema changes.
 */
@Injectable()
export class CallingService {
  constructor(private prisma: PrismaService, private sure: SureMdmClient) {}

  private str(v: unknown): string | null { return v == null ? null : String(v).trim() || null; }

  /** SureMDM connection status (no secrets). */
  sureStatus() {
    return {
      connected: this.sure.connected,
      baseUrl: this.sure.baseUrl || null,
      apiKeySet: !!this.sure.apiKey,
      /**
       * Whether SureMDM refused this instance's credentials, so "connected but not syncing" can be
       * told apart from "never configured" (2026-10-08). The hourly job stops after the first
       * refusal, so without this the only sign would be syncing silently never happening.
       */
      credentialsRejected: this.sure.credentialsRejected,
      credentialsRejectedSince: this.sure.credentialsRejectedSince?.toISOString() ?? null,
      credentialsRejectedMessage: this.sure.credentialsRejectedMessage || null,
    };
  }

  /** List SureMDM devices (POST /api/device, ID=AllDevices). Returns [{ id, name, phone }]. */
  async sureDevices(): Promise<Array<{ id: string; name: string; phone: string | null }>> {
    const raw: any = await this.sure.post('api/device', {
      ID: 'AllDevices', IsSearch: false, Limit: Number(process.env.SUREMDM_DEVICE_LIMIT || 500),
      SearchColumns: ['DeviceName'], SearchValue: '', SortColumn: 'DeviceName', SortOrder: 'asc',
    });
    const rows: any[] = Array.isArray(raw) ? raw : (raw?.rows ?? []);
    return rows.map((r) => ({ id: this.str(r.DeviceID) ?? '', name: this.str(r.DeviceName) ?? '', phone: this.str(r.PhoneNumber) }))
      .filter((d) => d.id);
  }

  /**
   * Probe a SureMDM endpoint to inspect the real shape. Defaults to the device list;
   * pass a full path like `api/calllog/<deviceGuid>` to inspect one device's call logs.
   */
  async sureProbe(path: string, params: Record<string, string> = {}) {
    if (!path || path === 'api/device/calllog') {
      const devices = await this.sureDevices();
      return { path: 'api/device', count: devices.length, sample: devices.slice(0, 5), hint: 'call logs live at GET api/calllog/{DeviceID}' };
    }
    const raw: any = await this.sure.get(path, params);
    const rows: any[] = Array.isArray(raw) ? raw : (raw?.rows ?? raw?.data ?? raw?.result ?? []);
    return { path, count: rows.length, fields: rows[0] ? Object.keys(rows[0]) : [], sample: rows.slice(0, 3), envelopeKeys: Array.isArray(raw) ? null : Object.keys(raw ?? {}) };
  }

  /** Cache employees once per sync to map a SureMDM device name → employeeId (best-effort by name token). */
  private async matchDeviceToEmployee(deviceName: string, employees: Array<{ id: string; name: string | null }>): Promise<string | null> {
    if (!deviceName) return null;
    // device names look like "Wit-Account(AR)" / "Osman-Sales" → the person token is before the first "-" or "("
    const token = deviceName.split(/[-(]/)[0].trim().toLowerCase();
    if (!token) return null;
    const hit = employees.find((e) => (e.name ?? '').toLowerCase().split(/\s+/).some((w) => w === token || w.startsWith(token)));
    return hit?.id ?? null;
  }

  /**
   * Pull call logs from SureMDM → upsert into call_history by externalCallId.
   * CONFIRMED via live console traffic + direct API:
   *   devices : POST /api/device { ID:'AllDevices', ... } → rows[].DeviceID / DeviceName / PhoneNumber
   *   calls   : GET  /api/calllog/{DeviceID} → { rows: [{ ID, CallType, Name, PhoneNumber, Date, Duration }] }
   * Set SUREMDM_DEVICE_ID to sync a single device; otherwise every enrolled device is swept.
   */
  async syncFromSureMdm() {
    const only = process.env.SUREMDM_DEVICE_ID;
    const devices = only
      ? [{ id: only, name: process.env.SUREMDM_DEVICE_NAME || only, phone: null as string | null }]
      : await this.sureDevices();
    const employees = await this.prisma.employee.findMany({ select: { id: true, name: true } }).catch(() => []);

    let total = 0, created = 0, updated = 0, skipped = 0;
    const perDevice: Array<{ device: string; calls: number }> = [];

    for (const dev of devices) {
      const raw: any = await this.sure.get(`api/calllog/${encodeURIComponent(dev.id)}`).catch(() => null);
      const rows: any[] = Array.isArray(raw) ? raw : (raw?.rows ?? raw?.data ?? []);
      perDevice.push({ device: dev.name, calls: rows.length });
      const employeeId = await this.matchDeviceToEmployee(dev.name, employees);

      for (const r of rows) {
        total++;
        const extId = this.str(r.ID ?? r.id);
        if (!extId) { skipped++; continue; }
        const type = String(r.CallType ?? '').toLowerCase();
        const direction = type.includes('incoming') ? 'inbound' : 'outbound';
        const status = type.includes('miss') ? 'missed' : type.includes('reject') ? 'rejected' : 'completed';
        const other = this.str(r.PhoneNumber);
        const data = {
          direction,
          fromNumber: direction === 'inbound' ? other : dev.phone,
          toNumber: direction === 'inbound' ? dev.phone : other,
          contactName: this.str(r.Name) === 'N/A' ? null : this.str(r.Name),
          deviceName: dev.name,
          status,
          durationSec: r.Duration != null ? Number(r.Duration) || null : null,
          startedAt: r.Date ? new Date(r.Date) : null,
          employeeId,
          provider: 'suremdm',
          externalCallId: extId,
        };
        const ex = await this.prisma.callHistory.findFirst({ where: { externalCallId: extId }, select: { id: true } }).catch(() => null);
        if (ex) { await this.prisma.callHistory.update({ where: { id: ex.id }, data }).catch(() => { skipped++; }); updated++; }
        else { await this.prisma.callHistory.create({ data: data as never }).catch(() => { skipped++; }); created++; }
      }
    }
    return { devices: devices.length, total, created, updated, skipped, perDevice };
  }

  private async myEmployeeId(userId: string) {
    const e = await this.prisma.employee.findFirst({ where: { userId }, select: { id: true } }).catch(() => null);
    return e?.id ?? null;
  }

  /** Log a call (start or completed). Returns the created record. */
  async log(user: RequestUser, dto: any) {
    const employeeId = await this.myEmployeeId(user.id);
    return this.prisma.callHistory.create({
      data: {
        leadId: dto.leadId || null, agencyId: dto.agencyId || null, employeeId,
        direction: dto.direction === 'inbound' ? 'inbound' : 'outbound',
        fromNumber: dto.fromNumber || null, toNumber: dto.toNumber || null,
        status: dto.status || 'completed',
        startedAt: dto.startedAt ? new Date(dto.startedAt) : new Date(),
        endedAt: dto.endedAt ? new Date(dto.endedAt) : null,
        durationSec: dto.durationSec != null ? Number(dto.durationSec) || null : null,
        recordingUrl: dto.recordingUrl || null,
        provider: dto.provider || 'manual', externalCallId: dto.externalCallId || null,
        createdById: user.id,
      },
    });
  }

  /**
   * List calls with filters. Sales see their own; managers see everyone.
   * Filters (all optional): leadId, agencyId, direction, status, employeeId, deviceName,
   * from/to (date range on call time), search (number or contact name). Rows are decorated
   * with employeeName so the report shows who handled each call.
   */
  async list(user: RequestUser, q: {
    leadId?: string; agencyId?: string; direction?: string; status?: string;
    employeeId?: string; deviceName?: string; from?: string; to?: string; search?: string; limit?: string;
  }) {
    const isMgr = ['manager', 'super_admin', 'admin'].includes(user.role ?? user.activeRole ?? '');
    const where: any = {};
    if (q.leadId) where.leadId = q.leadId;
    if (q.agencyId) where.agencyId = q.agencyId;
    if (q.direction) where.direction = q.direction;
    if (q.status) where.status = q.status;
    if (q.deviceName) where.deviceName = { contains: q.deviceName, mode: 'insensitive' };
    if (q.from || q.to) {
      where.startedAt = {};
      if (q.from) where.startedAt.gte = new Date(q.from);
      if (q.to) where.startedAt.lte = new Date(`${q.to}T23:59:59.999Z`);
    }
    if (q.search) {
      const s = q.search.trim();
      where.OR = [
        { toNumber: { contains: s } },
        { fromNumber: { contains: s } },
        { contactName: { contains: s, mode: 'insensitive' } },
      ];
    }
    // managers may filter by a specific employee; sales are always scoped to themselves
    if (!isMgr) where.employeeId = await this.myEmployeeId(user.id);
    else if (q.employeeId) where.employeeId = q.employeeId;

    const rows = await this.prisma.callHistory.findMany({
      where, orderBy: [{ startedAt: 'desc' }, { createdAt: 'desc' }],
      take: Math.min(Number(q.limit ?? 500), 5000),
    });
    const empIds = [...new Set(rows.map((r) => r.employeeId).filter(Boolean) as string[])];
    const emps = empIds.length
      ? await this.prisma.employee.findMany({ where: { id: { in: empIds } }, select: { id: true, name: true } }).catch(() => [])
      : [];
    const nameOf = new Map(emps.map((e) => [e.id, e.name]));

    // Map each call's phone number to an existing Agency (first) or Lead/Customer (by last 8 digits).
    const last8 = (v?: string | null) => { const d = (v ?? '').replace(/\D/g, ''); return d.length >= 8 ? d.slice(-8) : ''; };
    const [agencies, leads] = await Promise.all([
      this.prisma.agency.findMany({ select: { id: true, name: true, code: true, phone: true, whatsapp: true } }).catch(() => []),
      this.prisma.customerLead.findMany({
        where: { OR: [{ phone: { not: null } }, { mobile: { not: null } }] },
        select: { id: true, name: true, phone: true, mobile: true },
      }).catch(() => []),
    ]);
    const agencyByPhone = new Map<string, { id: string; name: string; code: string | null }>();
    for (const a of agencies) for (const p of [a.phone, a.whatsapp]) { const k = last8(p); if (k && !agencyByPhone.has(k)) agencyByPhone.set(k, { id: a.id, name: a.name, code: a.code ?? null }); }
    const leadByPhone = new Map<string, { id: string; name: string }>();
    for (const l of leads) for (const p of [l.phone, l.mobile]) { const k = last8(p); if (k && !leadByPhone.has(k)) leadByPhone.set(k, { id: l.id, name: l.name }); }

    return rows.map((r) => {
      const other = r.direction === 'inbound' ? r.fromNumber : r.toNumber;
      const k = last8(other);
      const ag = k ? agencyByPhone.get(k) : undefined;
      const ld = !ag && k ? leadByPhone.get(k) : undefined;
      return {
        ...r,
        employeeName: r.employeeId ? nameOf.get(r.employeeId) ?? null : null,
        matchedType: ag ? 'agency' : ld ? 'lead' : null,
        matchedName: ag ? (ag.code ? `${ag.name} (${ag.code})` : ag.name) : ld?.name ?? null,
        matchedAgencyId: ag?.id ?? null,
        matchedLeadId: ld?.id ?? null,
      };
    });
  }

  /** Attach AI results (transcript/summary/key points/follow-up/action items) to a call. */
  async saveAi(id: string, dto: any) {
    return this.prisma.callHistory.update({
      where: { id },
      data: {
        transcript: dto.transcript ?? undefined,
        summary: dto.summary ?? undefined,
        keyPoints: (dto.keyPoints ?? undefined) as never,
        followUp: dto.followUp ?? undefined,
        actionItems: (dto.actionItems ?? undefined) as never,
        recordingUrl: dto.recordingUrl ?? undefined,
      },
    });
  }
}
