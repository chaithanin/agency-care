import { Injectable, Optional, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { MERGED_STAGE } from '../../common/report-status-stage';
import { RealtimeGateway } from '../../realtime/realtime.gateway';
import { MangoClient } from './mango.client';
import { UnitHoldService } from '../../deals/unit-hold.service';
import { feedStatusOf, feedUnitWrite } from '../../deals/unit-link.rules';

/**
 * Mango ERP → Agency Care sync (PREPARED, not connected).
 *
 * Every endpoint is an idempotent upsert keyed by `externalId`. The integration stays
 * INERT until `MANGO_SYNC_TOKEN` is set in the environment — until then every call returns
 * 503 (not connected). Once connected: upsert → emitChange → socket.io pushes to screens.
 */
@Injectable()
export class MangoService {
  constructor(
    private prisma: PrismaService, private realtime: RealtimeGateway, private mango: MangoClient,
    // The booking feed writes a stage onto existing deals (upsertBookings). Optional so a bare
    // unit test can build the service without it.
    @Optional() private unitHold?: UnitHoldService,
  ) {}

  /** true once a sync token is configured (inbound push) */
  get connected(): boolean {
    return !!process.env.MANGO_SYNC_TOKEN;
  }

  /** Config status — safe to expose (no secrets), for the admin "connect" screen. */
  status() {
    return {
      outbound: {
        service: { connected: this.mango.connected, baseUrl: this.mango.baseUrl || null },
        re: { connected: this.mango.reConnected, baseUrl: this.mango.reBaseUrl || null }, // property data lives here
        tokenSet: !!this.mango.token,
        clientId: this.mango.clientId || null,
      },
      inbound: { tokenSet: !!process.env.MANGO_SYNC_TOKEN },
    };
  }

  /**
   * Probe — raw fetch a Mango endpoint to DISCOVER the real field schema before finalising mapping.
   * kind='service' (customers/chat) or 're' (units/projects/bookings). Returns first page + field names.
   */
  async probe(path: string, kind: 'service' | 're' = 'service', params: Record<string, string> = {}) {
    const raw: any = await this.mango.get(path, { skip: 0, take: 5, ...params }, kind);
    const rows: any[] = Array.isArray(raw) ? raw : (raw?.data ?? raw?.rows ?? raw?.items ?? raw?.result ?? []);
    return { base: kind, path, count: rows.length, fields: rows[0] ? Object.keys(rows[0]) : [], sample: rows.slice(0, 3), envelopeKeys: Array.isArray(raw) ? null : Object.keys(raw ?? {}) };
  }

  // ── RE (Real Estate) syncs — property data. Endpoint paths default to the expected pattern and can
  //    be overridden by env once confirmed via probe(). Field mapping is best-effort until probed. ──
  async syncUnits() {
    const path = process.env.MANGO_UNITS_PATH || 'api/Units';
    const rows = await this.mango.getAll(path, { active: 'Y' }, 're');
    const mapped = rows.map((r) => ({
      externalId: r.unit_code ?? r.unit_id ?? r.id ?? r.unit_no,
      project: r.project_name ?? r.project ?? r.project_code,
      room: r.unit_no ?? r.room ?? r.unit_code,
      building: r.building, floor: r.floor, roomType: r.room_type ?? r.unit_type,
      status: r.status ?? r.unit_status, size: r.area ?? r.size, view: r.view,
      priceTC: r.price ?? r.price_tc ?? r.selling_price, priceFQ: r.price_fq, priceTQ: r.price_tq,
      furniture: r.furniture, isPromo: r.is_promo,
    }));
    return { source: path, ...(await this.upsertUnits(mapped)) };
  }

  async syncProjects() {
    const path = process.env.MANGO_PROJECTS_PATH || 'api/Projects';
    const rows = await this.mango.getAll(path, {}, 're');
    const mapped = rows.map((r) => ({
      externalId: r.project_code ?? r.project_id ?? r.id,
      name: r.project_name ?? r.name, nameTh: r.project_name_th ?? r.name_th,
      location: r.location ?? r.province, developer: r.developer ?? r.owner,
      status: r.status, priceRange: r.price_range,
    }));
    return { source: path, ...(await this.upsertProjects(mapped)) };
  }

  async syncBookings() {
    const path = process.env.MANGO_BOOKINGS_PATH || 'api/Bookings';
    const rows = await this.mango.getAll(path, {}, 're');
    const mapped = rows.map((r) => ({
      externalId: r.booking_code ?? r.booking_no ?? r.id,
      status: r.status ?? r.booking_status,
      dealName: r.deal_name ?? r.booking_no, customerName: r.customer_name, customerPhone: r.tel ?? r.phone,
      projectName: r.project_name, unit: r.unit_no ?? r.unit_code, roomType: r.room_type,
      sellingPrice: r.selling_price ?? r.price, discount: r.discount,
      bookingFee: r.booking_fee, deposit: r.deposit, paymentMethod: r.payment_method,
    }));
    return { source: path, ...(await this.upsertBookings(mapped)) };
  }

  /**
   * Pull customers from Mango (Customer_ReadList) → upsert CustomerLead by externalRecordId.
   * Mapping is best-effort across common field names; confirm exact fields with probe() first.
   */
  async syncCustomers() {
    const rows = await this.mango.getAll('Anywhere/Master/Customer_ReadList', { field: 'customer_name', active: 'Y' });
    let created = 0, updated = 0, skipped = 0;
    for (const r of rows) {
      const extId = this.str(r.customer_code ?? r.customer_id ?? r.code ?? r.id);
      const name = this.str(r.customer_name ?? r.name);
      if (!extId || !name) { skipped++; continue; }
      const data = {
        name,
        phone: this.str(r.tel ?? r.phone ?? r.telephone),
        mobile: this.str(r.mobile ?? r.mobile_no),
        email: this.str(r.email),
        source: 'mango',
        externalRecordId: extId,
      };
      const ex = await this.prisma.customerLead.findFirst({ where: { externalRecordId: extId }, select: { id: true } }).catch(() => null);
      if (ex) { await this.prisma.customerLead.update({ where: { id: ex.id }, data }).catch(() => { skipped++; }); updated++; }
      else { await this.prisma.customerLead.create({ data: data as never }).catch(() => { skipped++; }); created++; }
    }
    this.realtime.emitChange('customer-leads');
    return { source: 'Customer_ReadList', total: rows.length, created, updated, skipped };
  }

  /** Gate every write behind the dedicated integration token (separate from user JWT). */
  assertAuth(authHeader?: string) {
    const token = process.env.MANGO_SYNC_TOKEN;
    if (!token) throw new ServiceUnavailableException('Mango integration is not connected yet (MANGO_SYNC_TOKEN not set)');
    const provided = (authHeader ?? '').replace(/^Bearer\s+/i, '').trim();
    if (!provided || provided !== token) throw new UnauthorizedException('Invalid Mango sync token');
  }

  private num(v: unknown): number | null {
    if (v == null || v === '' || v === '-') return null;
    const n = Number(String(v).replace(/[,\s]/g, ''));
    return Number.isFinite(n) ? n : null;
  }
  private str(v: unknown): string | null {
    return v == null ? null : String(v).trim() || null;
  }

  // ── Units / Price List — the realtime inventory feed (#3) ────────────────────
  async upsertUnits(rows: Record<string, unknown>[]) {
    let created = 0, updated = 0, priceChanges = 0, skipped = 0, statusKept = 0;
    for (const r of rows ?? []) {
      const externalId = this.str(r.externalId);
      const project = this.str(r.project ?? r.projectName) ?? '';
      const room = this.str(r.room ?? r.unit) ?? '';
      if (!externalId && (!project || !room)) { skipped++; continue; }
      const data = {
        building: this.str(r.building), floor: this.str(r.floor), roomType: this.str(r.roomType),
        size: this.str(r.size), view: this.str(r.view),
        priceTC: this.num(r.priceTC), priceFQ: this.num(r.priceFQ), priceTQ: this.num(r.priceTQ),
        furniture: this.str(r.furniture), note: this.str(r.note),
        isPromo: r.isPromo === true || r.isPromo === 'true',
        source: 'mango' as const,
      };
      // match by externalId first, else by natural key (project+room)
      const ex = externalId
        ? await this.prisma.unit.findFirst({ where: { externalId } })
        : (project && room ? await this.prisma.unit.findUnique({ where: { project_room: { project, room } } }).catch(() => null) : null);
      // A row that carries no status says nothing about it - a price update must not put a sold
      // room back on the list. And the ERP does not know which rooms a deal here is holding.
      // See `feedUnitWrite`.
      const incoming = feedStatusOf(r.status);
      if (ex) {
        const priceChanged = ex.priceTC !== data.priceTC || ex.priceFQ !== data.priceFQ || ex.priceTQ !== data.priceTQ;
        const rest = { ...data, ...(externalId ? { externalId } : {}) };
        // Written against the unit as it is at the moment of writing - see `applyFeedRow`.
        if (this.unitHold) {
          if ((await this.unitHold.applyFeedRow(ex, incoming, rest)).kept) statusKept++;
        } else {
          const write = feedUnitWrite(ex, incoming, true);
          if (write.kept) statusKept++;
          await this.prisma.unit.update({ where: { id: ex.id }, data: { ...rest, ...write.data } });
        }
        if (priceChanged) {
          await this.prisma.unitPriceHistory.create({ data: { unitId: ex.id, priceTC: data.priceTC, priceFQ: data.priceFQ, priceTQ: data.priceTQ, source: 'mango' } }).catch(() => {});
          priceChanges++;
        }
        updated++;
      } else {
        if (!project || !room) { skipped++; continue; } // ต้องมี natural key ตอนสร้างใหม่
        const u = await this.prisma.unit.create({ data: { project, room, externalId, ...data, ...feedUnitWrite(null, incoming, true).data } });
        await this.prisma.unitPriceHistory.create({ data: { unitId: u.id, priceTC: data.priceTC, priceFQ: data.priceFQ, priceTQ: data.priceTQ, source: 'mango' } }).catch(() => {});
        created++;
      }
    }
    this.realtime.emitChange('units');
    return { created, updated, priceChanges, skipped, statusKept };
  }

  // ── Projects ─────────────────────────────────────────────────────────────────
  async upsertProjects(rows: Record<string, unknown>[]) {
    let created = 0, updated = 0, skipped = 0;
    for (const r of rows ?? []) {
      const externalId = this.str(r.externalId);
      if (!externalId) { skipped++; continue; }
      const data = {
        name: this.str(r.name) ?? this.str(r.nameTh) ?? externalId,
        nameTh: this.str(r.nameTh), location: this.str(r.location), developer: this.str(r.developer),
        status: (this.str(r.status) ?? 'active').toLowerCase(),
        priceRange: this.str(r.priceRange), paymentPlan: this.str(r.paymentPlan), bankAccount: this.str(r.bankAccount),
        source: 'mango' as const,
      };
      const ex = await this.prisma.project.findFirst({ where: { externalId } });
      if (ex) { await this.prisma.project.update({ where: { id: ex.id }, data }); updated++; }
      else { await this.prisma.project.create({ data: { ...data, externalId } }); created++; }
    }
    this.realtime.emitChange('projects');
    return { created, updated, skipped };
  }

  // ── Bookings / Sales ─────────────────────────────────────────────────────────
  async upsertBookings(rows: Record<string, unknown>[]) {
    let created = 0, updated = 0, skipped = 0;
    const restaged: string[] = []; // existing deals whose stage this feed just wrote
    for (const r of rows ?? []) {
      const externalId = this.str(r.externalId);
      if (!externalId) { skipped++; continue; }
      const data: Record<string, unknown> = {
        // an imported row with no status is a Reservation → the merged stage carries that
        status: (this.str(r.status) ?? MERGED_STAGE).toLowerCase(),
        dealName: this.str(r.dealName), customerName: this.str(r.customerName), customerPhone: this.str(r.customerPhone),
        projectName: this.str(r.projectName), unit: this.str(r.unit), roomType: this.str(r.roomType),
        sellingPrice: this.num(r.sellingPrice), discount: this.num(r.discount),
        bookingFee: this.num(r.bookingFee), deposit: this.num(r.deposit), paymentMethod: this.str(r.paymentMethod),
      };
      const ex = await this.prisma.booking.findFirst({ where: { venioDealNo: externalId } });
      if (ex) { await this.prisma.booking.update({ where: { id: ex.id }, data }); restaged.push(ex.id); updated++; }
      else {
        const bookingNo = `MNG-${externalId}`;
        await this.prisma.booking.create({ data: { bookingNo, venioDealNo: externalId, source: 'mango', stageChangedAt: new Date(), ...data } as never }).catch(() => { skipped++; });
        created++;
      }
    }
    await this.unitHold?.syncMany(restaged, 'Mango booking feed');
    this.realtime.emitChange('deals');
    return { created, updated, skipped };
  }

  // ── Webhook — single realtime event ──────────────────────────────────────────
  async handleWebhook(event: string, payload: Record<string, unknown>) {
    const rows = [payload];
    if (event.startsWith('unit')) return this.upsertUnits(rows);
    if (event.startsWith('project')) return this.upsertProjects(rows);
    if (event.startsWith('booking') || event.startsWith('deal')) return this.upsertBookings(rows);
    return { ignored: true, event };
  }
}
