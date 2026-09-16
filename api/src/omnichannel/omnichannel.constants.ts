/**
 * Omnichannel Overview — ค่าคงที่ที่ทั้ง rollup และหน้า dashboard ใช้ร่วมกัน
 *
 * ตัวเลขทุกตัวในไฟล์นี้อิงข้อมูลจริงของ workspace ไม่ได้เดาจาก mockup
 * (สำรวจเมื่อ 2026-09-16: contact 383 · message 1,731 · channel ที่ต่อแล้ว 5 source)
 */

/** เก็บสรุปรายวันย้อนหลัง 13 เดือน — ปีเต็ม + เดือนปัจจุบัน เทียบเดือนเดียวกันปีที่แล้วได้ */
export const RETENTION_MONTHS = 13;

/**
 * ช่องทางที่หน้านี้คาดหวัง — ช่องที่ยังไม่ได้ต่อเข้า respond.io ต้องขึ้นว่า
 * "Not connected" ไม่ใช่ปล่อยเป็นศูนย์ (ศูนย์ที่ไม่ใช่ศูนย์จริงทำให้ตัดสินใจผิด)
 *
 * source ที่พบจริงตอนสำรวจ: outlook · other_email · facebook · instagram · line
 * ยังไม่พบ: whatsapp · webchat · telegram
 */
export const CHANNEL_CATALOGUE: { key: string; label: string }[] = [
  { key: 'line', label: 'LINE' },
  { key: 'facebook', label: 'Facebook' },
  { key: 'instagram', label: 'Instagram' },
  { key: 'whatsapp', label: 'WhatsApp' },
  { key: 'webchat', label: 'Website Chat' },
  { key: 'telegram', label: 'Telegram' },
  { key: 'outlook', label: 'Email — Outlook' },
  { key: 'other_email', label: 'Email — Other' },
];

export const CHANNEL_LABEL: Record<string, string> =
  Object.fromEntries(CHANNEL_CATALOGUE.map((c) => [c.key, c.label]));

/**
 * สี series — ผ่าน validator เรื่องตาบอดสีบนพื้นการ์ดจริง (#111827) มาแล้ว
 * ใช้ตามลำดับ ห้ามวนซ้ำและห้ามสลับ · สีสถานะสงวนไว้ ห้ามเอามาเป็นสี series
 */
export const SERIES_COLORS = ['#3987e5', '#d95926', '#199e70', '#c98500', '#d55181'] as const;
export const STATUS_COLORS = {
  good: '#0ca30c', warning: '#fab219', serious: '#ec835a', critical: '#d03b3b',
} as const;

/** SLA buckets สำหรับ first response */
export const SLA_BUCKETS = { fast: 5 * 60, ok: 15 * 60, slow: 30 * 60 } as const;

/**
 * lifecycle ที่ workspace ใช้จริง — ไม่ใช่ค่าจาก mockup
 * ค่าที่ไม่ใช่ lead จริงต้องตัดออกก่อนนับ ไม่งั้นตัวเลข lead จะพองขึ้นเอง
 */
export const NON_LEAD_LIFECYCLES = ['Spam / accidental', 'Test'];

/** contact_type ที่ตารางสรุปรองรับ — null = รวมทุกประเภท */
export const CONTACT_TYPES = ['customer', 'agency', 'sales'] as const;
export type ContactType = (typeof CONTACT_TYPES)[number];

export interface DailyStatRow {
  statDate: Date;
  channel: string | null;
  contactType: string | null;
  newContacts: number;
  conversationsOpened: number;
  conversationsResolved: number;
  firstResponseSumSec: number;
  firstResponseCount: number;
  responseSumSec: number;
  responseCount: number;
  resolutionSumSec: number;
  resolutionCount: number;
  within5min: number;
  within15min: number;
  over30min: number;
  awaitingReply: number;
  messagesIn: number;
  messagesOut: number;
}

/**
 * ค่าเฉลี่ยจากผลรวม/จำนวน — ห้ามเก็บค่าเฉลี่ยสำเร็จรูปในตาราง
 * เพราะค่าเฉลี่ยของค่าเฉลี่ยไม่เท่ากับค่าเฉลี่ยจริง พอรวมข้ามวันจะเพี้ยนทันที
 */
export const avg = (sum: number, count: number): number | null =>
  count > 0 ? Math.round(sum / count) : null;

/** วินาที → "4m 12s" / "1h 06m" — ใช้ทั้งใน export และ log */
export function humanSeconds(sec: number | null): string {
  if (sec === null) return '—';
  if (sec < 60) return `${sec}s`;
  if (sec < 3600) return `${Math.floor(sec / 60)}m ${String(sec % 60).padStart(2, '0')}s`;
  return `${Math.floor(sec / 3600)}h ${String(Math.floor((sec % 3600) / 60)).padStart(2, '0')}m`;
}
