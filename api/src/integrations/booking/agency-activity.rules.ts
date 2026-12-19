/**
 * กติกาของกิจกรรมเอเจนซี่จาก Booking + คำขอส่วนลด (docs/AGENCY_QUOTATION_DISCOUNT_REQUIREMENTS.md AC-01..07)
 *
 * ฟังก์ชันล้วน ไม่แตะ DB — ทุกการตัดสินใจ (ชนิด event, ตรวจ payload, ตรวจผลอนุมัติ, ลายเซ็นขาออก,
 * ผลการส่ง, ช่วงวันเวลาไทย, การรวมยอดรายงาน, CSV) จึงเขียน unit test ได้ทั้งหมด
 */
import { createHmac } from 'crypto';

// ── ชนิด event ───────────────────────────────────────────────────────────────

export const SALE_STATUS = 'Booked';
export const STATUS_CHANGED = 'booking.status_changed';

/** กิจกรรมของเอเจนซี่ที่ Booking ส่งมา (envelope เดียวกับ booking.status_changed) */
export const AGENCY_ACTIVITY_TYPES = [
  'agency.login',
  'agency.pricelist_downloaded',
  'agency.quotation_issued',
  'agency.quotation_downloaded',
  'agency.discount_requested',
] as const;
export type AgencyActivityType = (typeof AGENCY_ACTIVITY_TYPES)[number];

export function isAgencyActivityType(type: unknown): type is AgencyActivityType {
  return typeof type === 'string' && (AGENCY_ACTIVITY_TYPES as readonly string[]).includes(type);
}

/** การจองจริง = ห้องเปลี่ยนเป็น Booked จากสถานะอื่น (กติกาเดียวกับ BookingWebhookService.process) */
export function isSaleTransition(fromStatus?: string | null, toStatus?: string | null): boolean {
  return toStatus === SALE_STATUS && fromStatus !== SALE_STATUS;
}

// ── payload ─────────────────────────────────────────────────────────────────

export interface ActivityPayload {
  id: string;
  type: string;
  occurredAt?: string;
  agency?: string;
  byUser?: { id?: string; name?: string; isAgency?: boolean } | null;
  project?: string;
  room?: string | { code?: string } | null;
  quotationNo?: string;
  quota?: string;
  price?: number | string | null;
  discount?: number | string | null;
  customerName?: string;
  requestId?: string;
  requestedDiscount?: number | string | null;
  /** agency.quotation_issued: คำขอส่วนลดที่ใช้ออกใบนี้ (null = ราคามาตรฐาน) */
  discountRequestId?: string | null;
  /** download events: "pdf" | "print" */
  format?: string;
}

/** room มาได้ทั้งเป็น string (กิจกรรมเอเจนซี่) และ object { code } (booking.status_changed) */
export function roomCodeOf(room: ActivityPayload['room']): string {
  if (!room) return '';
  if (typeof room === 'string') return room.trim();
  return String(room.code ?? '').trim();
}

function num(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

function str(v: unknown, max = 300): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s ? s.slice(0, max) : null;
}

/** ค่าที่ใช้เก็บลงคอลัมน์ของ booking_events สำหรับกิจกรรมเอเจนซี่ (คอลัมน์ NOT NULL ใส่ '' แทน) */
export function activityColumns(p: ActivityPayload) {
  return {
    project: str(p.project) ?? '',
    roomCode: roomCodeOf(p.room),
    quota: str(p.quota, 50),
    price: num(p.price),
    agencyRef: str(p.agency),
  };
}

export interface DiscountRequestInput {
  requestId: string;
  quotationNo: string | null;
  project: string;
  roomCode: string;
  quota: string | null;
  standardPrice: number | null;
  requestedDiscount: number;
  customerName: string | null;
  agencyRef: string | null;
  agencyUserName: string | null;
}

/** ตรวจ payload ของ agency.discount_requested — ผิดรูปแบบคืน error (ไม่ throw: webhook ต้องไม่ตอบ 500) */
export function parseDiscountRequest(p: ActivityPayload): { ok: true; value: DiscountRequestInput } | { ok: false; error: string } {
  const requestId = str(p.requestId, 200);
  if (!requestId) return { ok: false, error: 'missing requestId' };
  const requested = num(p.requestedDiscount);
  if (requested === null || requested < 0) return { ok: false, error: 'requestedDiscount must be a number ≥ 0' };
  const rawPrice = num(p.price);
  if (rawPrice !== null && rawPrice < 0) return { ok: false, error: 'price must be ≥ 0' };
  // Booking ส่ง price = 0 เมื่อหาห้องไม่เจอ → ถือว่าไม่รู้ราคามาตรฐาน
  const price = rawPrice && rawPrice > 0 ? rawPrice : null;
  return {
    ok: true,
    value: {
      requestId,
      quotationNo: str(p.quotationNo, 100),
      project: str(p.project) ?? '',
      roomCode: roomCodeOf(p.room),
      quota: str(p.quota, 50),
      standardPrice: price,
      requestedDiscount: requested,
      customerName: str(p.customerName, 200),
      agencyRef: str(p.agency),
      agencyUserName: p.byUser?.isAgency ? str(p.byUser?.name) : null,
    },
  };
}

// ── ผลอนุมัติส่วนลด (AC-03) ─────────────────────────────────────────────────

export const DECISIONS = ['approved', 'rejected', 'adjusted'] as const;
export type Decision = (typeof DECISIONS)[number];
export type DiscountStatus = 'pending' | Decision;

export interface DecisionInput {
  decision?: unknown;
  approvedDiscount?: unknown;
  reason?: unknown;
}

export interface NormalizedDecision {
  status: Decision;
  approvedDiscount: number | null;
  reason: string | null;
}

export const MAX_REASON = 1000;
/** ขอบเขตส่วนลดที่ Booking รับ (docs/agency-activity-events.md ของ repo booking): จำนวนเต็ม 1..100,000 บาท */
export const MIN_ADJUSTED_DISCOUNT = 1;
export const MAX_ADJUSTED_DISCOUNT = 100_000;

/**
 * ตรวจผลอนุมัติ:
 * - approved = ส่วนลดเท่าที่ขอ
 * - rejected = ต้องมีเหตุผล
 * - adjusted = ตัวเลขใหม่ ไม่เกินราคามาตรฐาน (ไม่บังคับให้ ≤ ส่วนลดที่ขอ) และอยู่ในขอบเขตที่ Booking รับ
 *   (จำนวนเต็ม 1..100,000 — ส่วนลด 0 ให้ใช้ "ไม่อนุมัติ" แทน ไม่งั้น Booking ตอบ 400 และผลจะส่งไม่ถึง)
 * คำขอที่ตัดสินแล้วตัดสินซ้ำไม่ได้ (conflict)
 */
export function validateDecision(
  request: { status: string; requestedDiscount: number; standardPrice: number | null },
  input: DecisionInput,
): { ok: true; value: NormalizedDecision } | { ok: false; error: string; conflict?: boolean } {
  if (request.status !== 'pending') return { ok: false, conflict: true, error: `request is already ${request.status}` };
  const decision = typeof input.decision === 'string' ? input.decision : '';
  if (!(DECISIONS as readonly string[]).includes(decision)) return { ok: false, error: 'decision must be approved, rejected or adjusted' };
  const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
  if (reason.length > MAX_REASON) return { ok: false, error: `reason must be at most ${MAX_REASON} characters` };

  if (decision === 'rejected') {
    if (!reason) return { ok: false, error: 'reason is required when rejecting' };
    return { ok: true, value: { status: 'rejected', approvedDiscount: null, reason } };
  }
  if (decision === 'approved') {
    return { ok: true, value: { status: 'approved', approvedDiscount: request.requestedDiscount, reason: reason || null } };
  }
  const amount = typeof input.approvedDiscount === 'number' ? input.approvedDiscount : num(input.approvedDiscount);
  if (amount === null || !Number.isFinite(amount)) return { ok: false, error: 'approvedDiscount is required when adjusting' };
  if (!Number.isInteger(amount)) return { ok: false, error: 'approvedDiscount must be a whole number of baht' };
  if (amount < MIN_ADJUSTED_DISCOUNT) return { ok: false, error: 'approvedDiscount must be at least 1 — use reject for no discount' };
  if (amount > MAX_ADJUSTED_DISCOUNT) return { ok: false, error: `approvedDiscount must be at most ${MAX_ADJUSTED_DISCOUNT.toLocaleString('en-US')} (Booking limit)` };
  if (request.standardPrice !== null && request.standardPrice > 0 && amount > request.standardPrice) {
    return { ok: false, error: 'approvedDiscount must not exceed the standard price' };
  }
  return { ok: true, value: { status: 'adjusted', approvedDiscount: amount, reason: reason || null } };
}

// ── ส่งผลอนุมัติกลับ Booking ────────────────────────────────────────────────

export const DECISION_PATH = '/api/integrations/agency-care/discount-decisions';
export const AC_EVENT_ID_HEADER = 'X-AgencyCare-Event-Id';
export const AC_TIMESTAMP_HEADER = 'X-AgencyCare-Timestamp';
export const AC_SIGNATURE_HEADER = 'X-AgencyCare-Signature';

/** id ของผลอนุมัติ — คงที่ต่อคำขอ (1 คำขอตัดสินได้ครั้งเดียว) ส่งซ้ำกี่ครั้งก็เป็น id เดิม */
export function decisionEventId(requestId: string): string {
  return `decision:${requestId}`;
}

export interface DecisionBody {
  id: string;
  requestId: string;
  decision: Decision;
  approvedDiscount?: number;
  reason?: string;
  decidedBy: { id: string; name: string };
  decidedAt: string;
}

export function buildDecisionBody(r: {
  decisionEventId: string;
  requestId: string;
  status: Decision;
  approvedDiscount: number | null;
  reason: string | null;
  decidedById: string;
  decidedByName: string;
  decidedAt: Date;
}): DecisionBody {
  return {
    id: r.decisionEventId,
    requestId: r.requestId,
    decision: r.status,
    // approved: ไม่ส่งตัวเลข (Booking ใช้ส่วนลดที่ขอ) · rejected: ไม่มีตัวเลข · adjusted: ต้องส่ง
    ...(r.status === 'adjusted' && r.approvedDiscount !== null ? { approvedDiscount: r.approvedDiscount } : {}),
    ...(r.reason ? { reason: r.reason } : {}),
    decidedBy: { id: r.decidedById, name: r.decidedByName },
    decidedAt: r.decidedAt.toISOString(),
  };
}

/** ลายเซ็นแบบเดียวกับ webhook ขาเข้า: v1=<hex HMAC-SHA256(secret, "<timestamp>.<raw body>")> */
export function signPayload(secret: string, rawBody: string, nowMs: number = Date.now()): { timestamp: string; signature: string } {
  const timestamp = String(Math.floor(nowMs / 1000));
  const signature = `v1=${createHmac('sha256', secret).update(`${timestamp}.`).update(rawBody).digest('hex')}`;
  return { timestamp, signature };
}

export function decisionUrl(baseUrl: string): string {
  return `${baseUrl.trim().replace(/\/+$/, '')}${DECISION_PATH}`;
}

export const MAX_DELIVERY_ATTEMPTS = 10;

/** 1, 2, 4, 8 … นาที สูงสุด 1 ชั่วโมง */
export function deliveryBackoffMs(attempt: number): number {
  return Math.min(60_000 * 2 ** Math.max(0, attempt - 1), 60 * 60 * 1000);
}

export type DeliveryOutcome =
  | { status: 'delivered'; note?: string }
  | { status: 'decided_in_booking' | 'dead_letter'; note: string }
  | { status: 'retry'; note: string };

/**
 * แปลผลตอบของ Booking (docs/agency-activity-events.md ของ repo booking §2)
 * - 2xx ส่งสำเร็จ (ส่ง id เดิมซ้ำ Booking ก็ตอบ 200 duplicate)
 * - 409 REQUEST_NOT_PENDING: คำขอถูกตัดสินในหน้า Quotation Approvals ของ Booking ไปก่อนแล้ว
 *   → decided_in_booking หยุดส่ง (ผลของเราไม่ถูกใช้ — ไม่ใช่ความผิดพลาดของการส่ง)
 * - 409 EVENT_ID_REUSED / 404 / 400 / 401 / 4xx อื่น → dead_letter (ส่งซ้ำก็ไม่ผ่าน ให้ admin ตรวจ)
 * - 429 (ลายเซ็นผิดถี่) / 503 (Booking ยังไม่ตั้ง secret) / 5xx / network → retry ตาม backoff
 */
export function classifyDelivery(httpStatus: number | null, responseCode?: string | null, error?: string): DeliveryOutcome {
  if (httpStatus === null) return { status: 'retry', note: (error ?? 'network error').slice(0, 500) };
  if (httpStatus >= 200 && httpStatus < 300) return { status: 'delivered' };
  if (httpStatus === 409) {
    return responseCode === 'EVENT_ID_REUSED'
      ? { status: 'dead_letter', note: 'Booking answered 409 EVENT_ID_REUSED: this decision id was used for another request' }
      : { status: 'decided_in_booking', note: 'Booking answered 409: already decided in Booking (Quotation Approvals) — this decision was not applied there' };
  }
  if (httpStatus === 404) return { status: 'dead_letter', note: 'Booking answered 404: unknown request' };
  if (httpStatus === 429 || httpStatus === 503 || httpStatus >= 500) return { status: 'retry', note: `HTTP ${httpStatus}` };
  return { status: 'dead_letter', note: `HTTP ${httpStatus}${responseCode ? ` ${responseCode}` : ''}` };
}

/**
 * agency.quotation_issued ที่มี discountRequestId = คำขอนั้นได้รับอนุมัติและถูกใช้ออกใบแล้วใน Booking
 * คืนสิ่งที่ต้องอัปเดตฝั่งเรา:
 * - คำขอยัง pending (ตัดสินในหน้า Booking ซึ่งไม่ส่งผลมาหาเรา) → ปิดเป็น approved/adjusted ตามส่วนลดในใบ
 * - ตัดสินแล้ว → บันทึกแค่เลขใบที่ใช้
 */
export function closeFromIssuedQuotation(
  request: { status: string; requestedDiscount: number },
  issued: { quotationNo: string | null; discount: number | null },
): { usedQuotationNo: string | null; close?: { status: 'approved' | 'adjusted'; approvedDiscount: number | null } } {
  if (request.status !== 'pending') return { usedQuotationNo: issued.quotationNo };
  const d = issued.discount;
  const status = d === null || d === request.requestedDiscount ? 'approved' : 'adjusted';
  return { usedQuotationNo: issued.quotationNo, close: { status, approvedDiscount: d ?? request.requestedDiscount } };
}

export function discountRequestIdOf(p: ActivityPayload): string | null {
  return str(p.discountRequestId, 200);
}

export function discountOf(p: ActivityPayload): number | null {
  return num(p.discount);
}

// ── ช่วงวันเวลาไทย (Asia/Bangkok = UTC+7 ตลอดปี ไม่มี DST) ───────────────────

const BKK_OFFSET_MS = 7 * 3600_000;
const DAY_MS = 86_400_000;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MONTH_RE = /^(\d{4})-(\d{2})$/;

/** วันที่ปัจจุบันตามเวลาไทย (YYYY-MM-DD) */
export function bangkokDate(now: Date = new Date()): string {
  return new Date(now.getTime() + BKK_OFFSET_MS).toISOString().slice(0, 10);
}

/** เดือนปัจจุบันตามเวลาไทย (YYYY-MM) */
export function bangkokMonth(now: Date = new Date()): string {
  return bangkokDate(now).slice(0, 7);
}

function parseDate(s: string): number | null {
  const m = DATE_RE.exec(s);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = Date.UTC(y, mo - 1, d);
  const back = new Date(t);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return null;
  return t;
}

/** ช่วงเวลา [start, end) ของวันที่ไทย from..to (รวมทั้งสองวัน) เป็นเวลา UTC */
export function bangkokRange(from: string, to: string = from): { ok: true; start: Date; end: Date; days: number } | { ok: false; error: string } {
  const a = parseDate(from);
  const b = parseDate(to);
  if (a === null || b === null) return { ok: false, error: 'dates must be YYYY-MM-DD' };
  if (b < a) return { ok: false, error: '"to" must not be before "from"' };
  return { ok: true, start: new Date(a - BKK_OFFSET_MS), end: new Date(b + DAY_MS - BKK_OFFSET_MS), days: (b - a) / DAY_MS + 1 };
}

/** ช่วงเวลา [start, end) ของเดือนไทย YYYY-MM */
export function bangkokMonthRange(month: string): { ok: true; start: Date; end: Date } | { ok: false; error: string } {
  const m = MONTH_RE.exec(month);
  if (!m) return { ok: false, error: 'month must be YYYY-MM' };
  const y = Number(m[1]);
  const mo = Number(m[2]);
  if (mo < 1 || mo > 12) return { ok: false, error: 'month must be YYYY-MM' };
  return { ok: true, start: new Date(Date.UTC(y, mo - 1, 1) - BKK_OFFSET_MS), end: new Date(Date.UTC(y, mo, 1) - BKK_OFFSET_MS) };
}

// ── รวมยอดต่อเอเจนซี่ (AC-04, AC-07) ────────────────────────────────────────

export const ACTIVITY_METRICS = [
  'logins', 'priceListDownloads', 'quotationsIssued', 'quotationsDownloaded', 'discountRequests', 'bookings',
] as const;
export type ActivityMetric = (typeof ACTIVITY_METRICS)[number];

const METRIC_OF_TYPE: Record<AgencyActivityType, ActivityMetric> = {
  'agency.login': 'logins',
  'agency.pricelist_downloaded': 'priceListDownloads',
  'agency.quotation_issued': 'quotationsIssued',
  'agency.quotation_downloaded': 'quotationsDownloaded',
  'agency.discount_requested': 'discountRequests',
};

/** แถวนับจาก booking_events (groupBy agencyId, agencyRef, type) — bookings ส่งมาเป็น type = STATUS_CHANGED ที่กรองเฉพาะการจองแล้ว */
export interface EventCountRow {
  agencyId: string | null;
  agencyRef: string | null;
  type: string;
  count: number;
  first?: Date | null;
  last?: Date | null;
}

/** แถวนับจาก agency_discount_requests (groupBy agencyId, agencyRef, status) */
export interface DiscountCountRow {
  agencyId: string | null;
  agencyRef: string | null;
  status: string;
  count: number;
}

export interface AgencyActivityRow extends Record<ActivityMetric, number> {
  key: string;
  agencyId: string | null;
  agencyCode: string | null;
  agencyName: string;
  matched: boolean;
  firstLoginAt: Date | null;
  lastLoginAt: Date | null;
  lastActivityAt: Date | null;
  discount: { pending: number; approved: number; adjusted: number; rejected: number };
}

/** key ของเอเจนซี่: ที่จับคู่ได้ใช้ agencyId, ที่ยังจับคู่ไม่ได้รวมตามค่าที่ Booking ส่งมา (ไม่สนตัวพิมพ์) */
export function agencyKey(agencyId: string | null, agencyRef: string | null): string {
  return agencyId ? `id:${agencyId}` : `ref:${String(agencyRef ?? '').trim().toLowerCase() || '-'}`;
}

/**
 * รวมยอดต่อเอเจนซี่
 * - discountRequests นับจาก event (กดขอกี่ครั้ง), discount.{status} นับจากตารางคำขอ (ผลล่าสุดของแต่ละคำขอ)
 * - เรียงตามจำนวนกิจกรรมรวมมาก → น้อย แล้วตามชื่อ
 */
export function aggregateActivity(
  events: EventCountRow[],
  discounts: DiscountCountRow[],
  agencies: Map<string, { code: string | null; name: string }>,
): AgencyActivityRow[] {
  const rows = new Map<string, AgencyActivityRow>();
  const rowFor = (agencyId: string | null, agencyRef: string | null) => {
    const key = agencyKey(agencyId, agencyRef);
    let row = rows.get(key);
    if (!row) {
      const a = agencyId ? agencies.get(agencyId) : undefined;
      row = {
        key, agencyId,
        agencyCode: a?.code ?? null,
        agencyName: a?.name ?? (String(agencyRef ?? '').trim() || '(no agency)'),
        matched: !!agencyId,
        logins: 0, priceListDownloads: 0, quotationsIssued: 0, quotationsDownloaded: 0, discountRequests: 0, bookings: 0,
        firstLoginAt: null, lastLoginAt: null, lastActivityAt: null,
        discount: { pending: 0, approved: 0, adjusted: 0, rejected: 0 },
      };
      rows.set(key, row);
    }
    return row;
  };
  const minDate = (a: Date | null, b?: Date | null) => (!b ? a : !a || b < a ? b : a);
  const maxDate = (a: Date | null, b?: Date | null) => (!b ? a : !a || b > a ? b : a);

  for (const e of events) {
    const metric: ActivityMetric | undefined = e.type === STATUS_CHANGED ? 'bookings' : METRIC_OF_TYPE[e.type as AgencyActivityType];
    if (!metric) continue;
    const row = rowFor(e.agencyId, e.agencyRef);
    row[metric] += e.count;
    if (metric === 'logins') {
      row.firstLoginAt = minDate(row.firstLoginAt, e.first);
      row.lastLoginAt = maxDate(row.lastLoginAt, e.last);
    }
    row.lastActivityAt = maxDate(row.lastActivityAt, e.last);
  }
  for (const d of discounts) {
    if (!['pending', 'approved', 'adjusted', 'rejected'].includes(d.status)) continue;
    const row = rowFor(d.agencyId, d.agencyRef);
    row.discount[d.status as keyof AgencyActivityRow['discount']] += d.count;
  }
  const total = (r: AgencyActivityRow) => ACTIVITY_METRICS.reduce((s, m) => s + r[m], 0);
  return [...rows.values()].sort((a, b) => total(b) - total(a) || a.agencyName.localeCompare(b.agencyName));
}

export function activityTotals(rows: AgencyActivityRow[]) {
  const totals = { agencies: rows.length, logins: 0, priceListDownloads: 0, quotationsIssued: 0, quotationsDownloaded: 0, discountRequests: 0, bookings: 0, discount: { pending: 0, approved: 0, adjusted: 0, rejected: 0 } };
  for (const r of rows) {
    for (const m of ACTIVITY_METRICS) totals[m] += r[m];
    for (const k of Object.keys(totals.discount) as (keyof typeof totals.discount)[]) totals.discount[k] += r.discount[k];
  }
  return totals;
}

// ── CSV (AC-07) ─────────────────────────────────────────────────────────────

function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? '' : String(v);
  // กันสูตร Excel (CSV injection) — ชื่อเอเจนซี่มาจากภายนอก
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

export const MONTHLY_CSV_HEADERS = [
  'Month', 'Agency Code', 'Agency', 'Matched', 'Logins', 'Price List Downloads', 'Quotations Issued', 'Quotations Downloaded',
  'Discount Requests', 'Discount Pending', 'Discount Approved', 'Discount Adjusted', 'Discount Rejected', 'Bookings',
];

/** CSV ของรายงานรายเดือน — มี BOM ให้ Excel อ่านภาษาไทยได้ */
export function monthlyCsv(month: string, rows: AgencyActivityRow[]): string {
  const lines = [MONTHLY_CSV_HEADERS.map(csvCell).join(',')];
  for (const r of rows) {
    lines.push([
      month, r.agencyCode ?? '', r.agencyName, r.matched ? 'yes' : 'no', r.logins, r.priceListDownloads, r.quotationsIssued,
      r.quotationsDownloaded, r.discountRequests, r.discount.pending, r.discount.approved, r.discount.adjusted, r.discount.rejected, r.bookings,
    ].map(csvCell).join(','));
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}
