import { Injectable, Logger, Optional } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { RequestUser } from '../common/current-user.decorator';
import { SureMdmClient } from './suremdm.client';
import { businessDayStart, dayRangeFilter } from '../common/day-range';
import { loadAgencyNumbers, loadAgencyPhoneIndex } from './agency-phone-index';
import { buildAgencyPhoneIndex } from './agency-phone-match.rules';
import { sharedNumbers } from './shared-numbers.rules';
import { matchCallToAgency, otherPartyNumber, ourSideNumber } from './agency-phone-match.rules';
import { foldCallGroups } from './call-stats.rules';
import { AuditService } from '../audit/audit.service';
import { recordAudit } from '../audit/audit-record';

/**
 * Audit entity for the History drawer on /calls (owner, 2026-12-01). A row says a call was logged
 * (direction, status, length, which lead or agency) - never the phone numbers, the contact's name,
 * the recording or the AI transcript and summary. The hourly SureMDM sync is a system job and
 * writes nothing; the "Sync now" button records one summary row for the person who pressed it.
 */
export const CALL_HISTORY_ENTITY = 'call_history';

/** The list and statistics filters (all optional). */
export interface CallQuery {
  leadId?: string; agencyId?: string; direction?: string; status?: string;
  employeeId?: string; deviceName?: string; from?: string; to?: string; search?: string;
}

/**
 * #4 P2 — CRM Calling. Logs calls now; AI fields (transcript/summary/keyPoints/followUp/actionItems)
 * are populated later by the AI pipeline. Telephony provider (browser WebRTC / Twilio / manual) plugs in
 * via `provider` + `externalCallId` without schema changes.
 */
@Injectable()
export class CallingService {
  private readonly logger = new Logger('CallingService');

  constructor(private prisma: PrismaService, private sure: SureMdmClient, @Optional() private readonly audit?: AuditService) {}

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
  /** `userId` is set when a person pressed "Sync now"; the hourly job passes none and is not logged. */
  async syncFromSureMdm(userId?: string) {
    const only = process.env.SUREMDM_DEVICE_ID;
    const devices = only
      ? [{ id: only, name: process.env.SUREMDM_DEVICE_NAME || only, phone: null as string | null }]
      : await this.sureDevices();
    const employees = await this.prisma.employee.findMany({ select: { id: true, name: true } }).catch(() => []);
    // The agency each call was with, by phone number (agency-phone-match.rules.ts). The devices' own
    // numbers are ours, never an agency's. If the index cannot be read, calls still sync - unlinked.
    const index = await loadAgencyPhoneIndex(this.prisma, devices.map((d) => d.phone)).catch((e) => {
      this.logger.warn(`SureMDM sync: agency phone numbers could not be read, calls are synced unlinked: ${String(e).slice(0, 160)}`);
      return null;
    });

    let total = 0, created = 0, updated = 0, skipped = 0, linked = 0;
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
        const agencyId = matchCallToAgency(index, data);
        const ex = await this.prisma.callHistory.findFirst({ where: { externalCallId: extId }, select: { id: true, agencyId: true } }).catch(() => null);
        if (ex) {
          // An existing link is never overwritten or cleared - only an unlinked row gains one.
          const link = !ex.agencyId && agencyId ? { agencyId } : {};
          await this.prisma.callHistory.update({ where: { id: ex.id }, data: { ...data, ...link } }).catch(() => { skipped++; });
          updated++;
          if (link.agencyId) linked++;
        } else {
          await this.prisma.callHistory.create({ data: { ...data, agencyId } as never }).catch(() => { skipped++; });
          created++;
          if (agencyId) linked++;
        }
      }
    }
    if (userId) {
      recordAudit(this.audit, userId, 'update', CALL_HISTORY_ENTITY, undefined, {
        via: 'suremdm_sync', note: `synced ${total} calls from ${devices.length} devices`,
        after: { devices: devices.length, total, created, updated, skipped, linked },
      });
    }
    return { devices: devices.length, total, created, updated, skipped, linked, perDevice };
  }

  private async myEmployeeId(userId: string) {
    const e = await this.prisma.employee.findFirst({ where: { userId }, select: { id: true } }).catch(() => null);
    return e?.id ?? null;
  }

  /** Log a call (start or completed). Returns the created record. */
  async log(user: RequestUser, dto: any) {
    const employeeId = await this.myEmployeeId(user.id);
    const direction = dto.direction === 'inbound' ? 'inbound' : 'outbound';
    const fromNumber = dto.fromNumber || null;
    const toNumber = dto.toNumber || null;
    // An agency the caller names is kept as given; otherwise the number decides, by the one rule.
    const agencyId = dto.agencyId
      || matchCallToAgency(await loadAgencyPhoneIndex(this.prisma).catch(() => null), { direction, fromNumber, toNumber });
    // What was said, written by the person who made a call by hand (Log a call, an agency's Call
    // button). The form always sent it and nothing kept it. It goes in `summary`, the call's
    // summary field - a hand-logged call has no recording for anything else to summarise.
    const provider = dto.provider || 'manual';
    const note = provider === 'manual' && typeof dto.note === 'string' ? dto.note.trim().slice(0, 2000) : '';
    const call = await this.prisma.callHistory.create({
      data: {
        leadId: dto.leadId || null, agencyId: agencyId || null, employeeId,
        direction,
        fromNumber, toNumber,
        status: dto.status || 'completed',
        startedAt: dto.startedAt ? new Date(dto.startedAt) : new Date(),
        endedAt: dto.endedAt ? new Date(dto.endedAt) : null,
        durationSec: dto.durationSec != null ? Number(dto.durationSec) || null : null,
        recordingUrl: dto.recordingUrl || null,
        provider, externalCallId: dto.externalCallId || null,
        ...(note ? { summary: note } : {}),
        createdById: user.id,
      },
    });
    recordAudit(this.audit, user.id, 'create', CALL_HISTORY_ENTITY, call.id, {
      after: {
        direction: call.direction, status: call.status, durationSec: call.durationSec ?? null,
        leadId: call.leadId ?? null, agencyId: call.agencyId ?? null, provider: call.provider,
      },
    });
    return call;
  }

  /**
   * List calls with filters. Sales see their own; managers see everyone.
   * Filters (all optional): leadId, agencyId, direction, status, employeeId, deviceName,
   * from/to (date range on call time), search (number or contact name). Rows are decorated
   * with employeeName so the report shows who handled each call.
   */
  async list(user: RequestUser, q: CallQuery & { limit?: string }) {
    const where = await this.callWhere(user, q);

    const rows = await this.prisma.callHistory.findMany({
      where, orderBy: [{ startedAt: 'desc' }, { createdAt: 'desc' }],
      take: Math.min(Number(q.limit ?? 500), 5000),
    });
    return this.decorate(rows);
  }

  /**
   * Call statistics (owner, 2026-11-19): EVERY call the caller may see in the range - not the
   * newest 5,000 the list returns - counted per person x direction x status, with talk time and how
   * many carry an AI summary. The page folds these groups (web/src/utils/callStats.ts) into its
   * figures and the "who calls the most" table, applying its own filters to them.
   *
   * person = the device name, else the employee's name, else 'Unknown': the label the page's
   * Person / Device filter uses, so clicking a row filters the list to exactly those calls.
   */
  async stats(user: RequestUser, q: CallQuery) {
    const where = await this.callWhere(user, q);
    const by = ['deviceName', 'employeeId', 'direction', 'status'] as const;
    const [all, ai] = await Promise.all([
      this.prisma.callHistory.groupBy({ by: [...by], where, _count: { _all: true }, _sum: { durationSec: true } }),
      this.prisma.callHistory.groupBy({
        by: [...by], _count: { _all: true },
        where: { AND: [where, { OR: [{ summary: { not: null } }, { transcript: { not: null } }] }] },
      }),
    ]);
    const empIds = [...new Set(all.map((g) => g.employeeId).filter(Boolean) as string[])];
    const emps = empIds.length
      ? await this.prisma.employee.findMany({ where: { id: { in: empIds } }, select: { id: true, name: true } }).catch(() => [])
      : [];
    const nameOf = new Map(emps.map((e) => [e.id, e.name]));
    return { groups: foldCallGroups(all, ai, nameOf) };
  }

  /**
   * Numbers on more than one agency, with the unlinked calls waiting on each (owner, 2026-11-19).
   * Built from the SAME index the sync links with (our devices excluded the same way), so a number
   * on this list is exactly a number the rule refuses to guess on. Managers only (controller).
   */
  async sharedAgencyNumbers() {
    const unlinked = await this.prisma.callHistory.findMany({
      where: { agencyId: null },
      select: { direction: true, fromNumber: true, toNumber: true, startedAt: true },
    });
    const loaded = await loadAgencyNumbers(this.prisma, unlinked.map(ourSideNumber));
    const index = buildAgencyPhoneIndex(loaded);
    const ids = [...new Set([...index.contested.values()].flatMap((s) => [...s]))];
    const agencies = ids.length
      ? await this.prisma.agency.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, code: true } })
      : [];
    const rows = sharedNumbers({ index, numbers: loaded.numbers, unlinkedCalls: unlinked, agencies });
    return { rows, callsWaiting: rows.reduce((n, r) => n + r.calls, 0) };
  }

  /** The filter both the list and the statistics use - one scoping rule, so they cannot disagree. */
  private async callWhere(user: RequestUser, q: CallQuery) {
    const isMgr = ['manager', 'super_admin', 'admin'].includes(user.role ?? user.activeRole ?? '');
    const where: any = {};
    if (q.leadId) where.leadId = q.leadId;
    if (q.agencyId) where.agencyId = q.agencyId;
    if (q.direction) where.direction = q.direction;
    if (q.status) where.status = q.status;
    if (q.deviceName) where.deviceName = { contains: q.deviceName, mode: 'insensitive' };
    // A call day is a BANGKOK day (owner, 2026-11-19 - the statistics now pick a day / week /
    // month / year). startedAt is an instant and the page shows it in Bangkok time, so midnight UTC
    // put every call made between 00:00 and 07:00 under the day before the one on screen. The
    // dates are still checked by dayRangeFilter (a bad or backwards range is a 400); only the
    // instants it bounds move to the start of the Bangkok day, as scheduling already does.
    const started = dayRangeFilter(q.from, q.to);
    if (started) {
      where.startedAt = {
        ...(started.gte ? { gte: businessDayStart(started.gte) } : {}),
        ...(started.lt ? { lt: businessDayStart(started.lt) } : {}),
      };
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
    return where;
  }

  private async decorate(rows: Awaited<ReturnType<PrismaService['callHistory']['findMany']>>) {
    const empIds = [...new Set(rows.map((r) => r.employeeId).filter(Boolean) as string[])];
    const emps = empIds.length
      ? await this.prisma.employee.findMany({ where: { id: { in: empIds } }, select: { id: true, name: true } }).catch(() => [])
      : [];
    const nameOf = new Map(emps.map((e) => [e.id, e.name]));

    // The agency: the call's stored link, else the one agency rule (agency-phone-match.rules.ts) -
    // the same rule the sync and the back-fill write with, so this page cannot show a different
    // agency from the one the agency page counts. It replaced "last 8 digits, first agency wins",
    // which picked one of two agencies that share a number. Leads are still matched by last 8 digits.
    const last8 = (v?: string | null) => { const d = (v ?? '').replace(/\D/g, ''); return d.length >= 8 ? d.slice(-8) : ''; };
    const [agencies, leads, index] = await Promise.all([
      this.prisma.agency.findMany({ select: { id: true, name: true, code: true } }).catch(() => []),
      this.prisma.customerLead.findMany({
        where: { OR: [{ phone: { not: null } }, { mobile: { not: null } }] },
        select: { id: true, name: true, phone: true, mobile: true },
      }).catch(() => []),
      loadAgencyPhoneIndex(this.prisma, rows.map(ourSideNumber)).catch(() => null),
    ]);
    const agencyById = new Map(agencies.map((a) => [a.id, { id: a.id, name: a.name, code: a.code ?? null }]));
    const leadByPhone = new Map<string, { id: string; name: string }>();
    for (const l of leads) for (const p of [l.phone, l.mobile]) { const k = last8(p); if (k && !leadByPhone.has(k)) leadByPhone.set(k, { id: l.id, name: l.name }); }

    return rows.map((r) => {
      const other = otherPartyNumber(r);
      const k = last8(other);
      const agId = r.agencyId ?? matchCallToAgency(index, r);
      const ag = agId ? agencyById.get(agId) : undefined;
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
  async saveAi(id: string, dto: any, userId?: string) {
    const saved = await this.prisma.callHistory.update({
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
    // Which AI fields were attached - their text is never copied.
    const changes = ['transcript', 'summary', 'keyPoints', 'followUp', 'actionItems', 'recordingUrl'].filter((k) => dto?.[k] != null);
    if (userId && changes.length) recordAudit(this.audit, userId, 'update', CALL_HISTORY_ENTITY, id, { changes });
    return saved;
  }
}
