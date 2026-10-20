import html2canvas from 'html2canvas';
import { jsPDF } from 'jspdf';

// ── ชนิดข้อมูลที่ใช้ร่วมกันทั้งโมดูล ──────────────────────────────────────
export interface PromotionOffer {
  id?: string;
  offerType: string;
  offerValue?: number | null;
  offerUnit?: string | null;
  currency?: string | null;
  description?: string | null;
  displayText?: string;
}

export interface PromotionProject {
  id?: string;
  projectId?: string | null;
  projectName: string;
}

export interface PromotionAuditLog {
  id: string;
  action: string;
  userName?: string | null;
  fieldName?: string | null;
  oldValue?: string | null;
  newValue?: string | null;
  createdAt: string;
}

export interface AgencyPromotion {
  id: string;
  promotionNumber: string;
  agencyId: string;
  agency?: { id: string; code?: string; name: string; ownerName?: string | null; phone?: string | null; email?: string | null };
  title: string;
  subtitle?: string | null;
  promotionType: string;
  customType?: string | null;
  /** A6 — promotions do not stack unless this one is the deliberate exception. */
  stackable?: boolean;
  startDate: string;
  endDate: string;
  status: PromotionStatus;
  termsMode: string;
  terms?: string | null;
  internalNote?: string | null;
  careNote?: string | null;
  approvalNote?: string | null;
  contactPerson?: string | null;
  contactPhone?: string | null;
  contactEmail?: string | null;
  agencySignerName?: string | null;
  offeredByName?: string | null;
  agencySignatureUrl?: string | null;
  companySignatureUrl?: string | null;
  offers: PromotionOffer[];
  projects: PromotionProject[];
  offerSummary?: string;
  projectNames?: string[];
  daysLeft: number;
  expiringSoon?: boolean;
  createdBy?: { id: string; name: string } | null;
  approvedBy?: { id: string; name: string } | null;
  approvedAt?: string | null;
  publishedAt?: string | null;
  cancelledAt?: string | null;
  cancelReason?: string | null;
  createdAt: string;
  updatedAt: string;
  auditLogs?: PromotionAuditLog[];
}

export type PromotionStatus =
  | 'draft' | 'pending_approval' | 'upcoming' | 'active' | 'expired' | 'cancelled';

export interface DocumentBranding {
  companyName: string;
  companyNameTh: string;
  companyLogo: string;
  footerLogo: string;
  documentBorder: string;
  projectLogos?: string[];
  brandPrimaryColor: string;
  brandSecondaryColor: string;
  address: string;
  website: string;
}

export const FALLBACK_BRANDING: DocumentBranding = {
  companyName: 'Chaithanin',
  companyNameTh: '',
  companyLogo: '',
  footerLogo: '',
  documentBorder: '',
  projectLogos: [],
  brandPrimaryColor: '#1F3864',
  brandSecondaryColor: '#B98C2F',
  address: '',
  website: 'www.globaltopgroup.com',
};

// ── ป้ายกำกับ ────────────────────────────────────────────────────────────
export const PROMOTION_TYPES = [
  'cash_bonus', 'additional_commission', 'fixed_commission', 'cash_back',
  'special_unit', 'marketing_support', 'custom',
] as const;

export const TYPE_LABEL: Record<string, string> = {
  cash_bonus: 'Cash Bonus',
  additional_commission: 'Additional Commission',
  fixed_commission: 'Fixed Commission',
  cash_back: 'Cash Back',
  special_unit: 'Special Unit Incentive',
  marketing_support: 'Marketing Support',
  custom: 'Custom Offer',
};

export const OFFER_UNITS = ['THB', '%', 'unit', 'text'] as const;

export const STATUS_META: Record<PromotionStatus, { label: string; color: string }> = {
  draft: { label: 'Draft', color: '#94A3B8' },
  pending_approval: { label: 'Pending Approval', color: '#A78BFA' },
  upcoming: { label: 'Upcoming', color: '#3B82F6' },
  active: { label: 'Active', color: '#22C55E' },
  expired: { label: 'Expired', color: '#EF4444' },
  cancelled: { label: 'Cancelled', color: '#6B7280' },
};

/** ข้อความข้อเสนอ เช่น "THB 100,000 Cash Bonus" — ตรรกะเดียวกับฝั่ง API */
export function offerText(o: PromotionOffer): string {
  if (o.displayText) return o.displayText;
  const label = TYPE_LABEL[o.offerType] ?? o.offerType;
  const num = o.offerValue == null ? null : Number(o.offerValue);
  if (o.offerUnit === 'text' || num == null || Number.isNaN(num)) {
    return o.description?.trim() || label;
  }
  const amount = num.toLocaleString('en-US', { maximumFractionDigits: 2 });
  if (o.offerUnit === '%') return `${label} +${amount}%`;
  if (o.offerUnit === 'unit') return `${amount} ${label}`;
  return `${o.currency ?? 'THB'} ${amount} ${label}`;
}

/** 15 September 2026 — รูปแบบบนเอกสารทางการ */
export function longDate(d?: string | null): string {
  if (!d) return '—';
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) return '—';
  return dt.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
}

export function shortDate(d?: string | null): string {
  if (!d) return '—';
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) return '—';
  return dt.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

export function validityText(p: { startDate: string; endDate: string }) {
  return `${longDate(p.startDate)} – ${longDate(p.endDate)}`;
}

/** TLJ_Real_Estate_Promotion_AGP-2026-0001.pdf */
export function pdfFilename(p: { agency?: { name: string } | null; promotionNumber: string }) {
  const agency = (p.agency?.name ?? 'Agency').replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '_');
  return `${agency}_Promotion_${p.promotionNumber}.pdf`;
}

/** ยังแก้ไขได้ไหม — ใช้ซ่อนปุ่มเท่านั้น สิทธิ์จริงตรวจซ้ำที่เซิร์ฟเวอร์ */
export function canEditPromotion(status: PromotionStatus, role: string) {
  if (status === 'cancelled') return false;
  if (status === 'expired') return ['manager', 'super_admin', 'admin'].includes(role);
  if (status === 'upcoming' || status === 'active') {
    return ['manager', 'super_admin', 'admin', 'closer'].includes(role);
  }
  return true;
}

export const isApprover = (role: string) =>
  ['manager', 'super_admin', 'admin', 'closer'].includes(role);
export const isPromotionAdmin = (role: string) =>
  ['manager', 'super_admin', 'admin'].includes(role);

/**
 * แปลงจดหมาย A4 บนหน้าจอเป็นไฟล์ PDF ขนาด A4 แนวตั้ง
 * แมปความกว้างจริงของเอกสาร (หน่วย mm) ลงกระดาษแล้วจัดกึ่งกลาง — ถ้าสเกลเต็ม 210 mm
 * เอกสารจะสูงเกินหน้าจนถูกตัดเป็นหลายหน้า
 */
const PX_PER_MM = 96 / 25.4;
const A4_W = 210;
const A4_H = 297;

export async function exportLetterToPdf(elementId: string, filename: string) {
  const el = document.getElementById(elementId);
  if (!el) throw new Error('Could not find the document to convert to PDF.');

  const canvas = await html2canvas(el, {
    scale: 2, useCORS: true, allowTaint: true, logging: false, backgroundColor: '#ffffff',
  });

  // ความกว้างจริงบนจอ → มิลลิเมตร (เผื่อขอบซ้ายขวาให้เท่ากัน)
  const widthMm = Math.min(el.getBoundingClientRect().width / PX_PER_MM, A4_W - 10);
  const x = (A4_W - widthMm) / 2;
  const pxPerMm = canvas.width / widthMm;
  const heightMm = canvas.height / pxPerMm;

  const pdf = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' });
  const topMm = heightMm <= A4_H - 12 ? (A4_H - heightMm) / 2 : 6;

  if (heightMm <= A4_H - 10) {
    pdf.addImage(canvas.toDataURL('image/jpeg', 0.92), 'JPEG', x, topMm, widthMm, heightMm);
  } else {
    // เนื้อหายาวเกินหนึ่งหน้า — ตัดตามความสูงหน้ากระดาษ
    const sliceH = Math.floor((A4_H - 12) * pxPerMm);
    let y = 0;
    let first = true;
    while (y < canvas.height) {
      const h = Math.min(sliceH, canvas.height - y);
      const part = document.createElement('canvas');
      part.width = canvas.width;
      part.height = h;
      part.getContext('2d')?.drawImage(canvas, 0, y, canvas.width, h, 0, 0, canvas.width, h);
      if (!first) pdf.addPage();
      pdf.addImage(part.toDataURL('image/jpeg', 0.92), 'JPEG', x, 6, widthMm, h / pxPerMm);
      first = false;
      y += h;
    }
  }
  pdf.save(filename);
}
