/**
 * ค่าคงที่ของโมดูล Agency Promotion
 * แยกไฟล์ไว้เพราะ PrismaService ต้องใช้ตอน seed ชุดเงื่อนไขมาตรฐาน
 */

/** ประเภทโปรโมชัน — ค่า custom ให้กรอกชื่อเองในช่อง customType */
export const PROMOTION_TYPES = [
  'cash_bonus',
  'additional_commission',
  'fixed_commission',
  'cash_back',
  'special_unit',
  'marketing_support',
  'custom',
] as const;
export type PromotionType = (typeof PROMOTION_TYPES)[number];

export const PROMOTION_TYPE_LABEL: Record<string, string> = {
  cash_bonus: 'Cash Bonus',
  additional_commission: 'Additional Commission',
  fixed_commission: 'Fixed Commission',
  cash_back: 'Cash Back',
  special_unit: 'Special Unit Incentive',
  marketing_support: 'Marketing Support',
  custom: 'Custom Offer',
};

/** หน่วยของข้อเสนอ — text = ข้อความอิสระ ไม่ต้องมีตัวเลข */
export const OFFER_UNITS = ['THB', '%', 'unit', 'text'] as const;

export const PROMOTION_STATUSES = [
  'draft',
  'pending_approval',
  'upcoming',
  'active',
  'expired',
  'cancelled',
] as const;

/** สถานะที่ระบบคำนวณเองจากวันที่ (อีกสามสถานะเป็นการตัดสินใจของคน) */
export const AUTO_STATUSES = ['upcoming', 'active', 'expired'] as const;

/** role ที่อนุมัติ/เผยแพร่/ยกเลิกได้ */
export const APPROVER_ROLES = ['manager', 'super_admin', 'admin', 'closer'];
/** role ที่ดูแล template กับเงื่อนไขกลาง */
export const ADMIN_ROLES = ['manager', 'super_admin', 'admin'];

export const STANDARD_PROMOTION_TERMS = [
  'This promotion is valid only for the dates stated above.',
  'The Agency will receive the promotion after the customer deposit/payment requirements are completed in full.',
  'The agreement is between the Agent and Chaithanin Co., Ltd. and/or its relevant subsidiary companies.',
  'Confidential information must not be distributed to any unauthorized party.',
  'Any change to this promotion requires prior written approval from the Developer.',
].map((line) => `• ${line}`).join('\n');

/**
 * ค่าแบรนด์ของเอกสาร — override ได้จาก Master Data (category = promotion_branding)
 * หรือจาก env เพื่อไม่ต้องฝังรูปไว้ใน component
 */
export interface DocumentBranding {
  companyName: string;
  companyNameTh: string;
  companyLogo: string;
  footerLogo: string;
  documentBorder: string;
  projectLogos: string[];
  brandPrimaryColor: string;
  brandSecondaryColor: string;
  address: string;
  website: string;
}

export const DEFAULT_BRANDING: DocumentBranding = {
  companyName: process.env.PROMO_COMPANY_NAME ?? 'Chaithanin',
  companyNameTh: process.env.PROMO_COMPANY_NAME_TH ?? 'บริษัท ชัยธานิน จำกัด',
  companyLogo: process.env.PROMO_COMPANY_LOGO ?? '',
  footerLogo: process.env.PROMO_FOOTER_LOGO ?? '',
  documentBorder: process.env.PROMO_DOC_BORDER ?? '',
  projectLogos: (process.env.PROMO_PROJECT_LOGOS ?? '').split(',').map((s) => s.trim()).filter(Boolean),
  brandPrimaryColor: process.env.PROMO_BRAND_PRIMARY ?? '#1F3864',
  brandSecondaryColor: process.env.PROMO_BRAND_SECONDARY ?? '#B98C2F',
  address: process.env.PROMO_COMPANY_ADDRESS ?? '',
  website: process.env.PROMO_COMPANY_WEBSITE ?? 'www.globaltopgroup.com',
};

/** ข้อความแสดงผลของข้อเสนอหนึ่งรายการ เช่น "THB 100,000 Cash Bonus" */
export function offerDisplayText(o: {
  offerType: string;
  offerValue?: unknown;
  offerUnit?: string | null;
  currency?: string | null;
  description?: string | null;
}): string {
  const label = PROMOTION_TYPE_LABEL[o.offerType] ?? o.offerType;
  const num = o.offerValue == null ? null : Number(o.offerValue);
  if (o.offerUnit === 'text' || num == null || Number.isNaN(num)) {
    return o.description?.trim() || label;
  }
  const amount = num.toLocaleString('en-US', { maximumFractionDigits: 2 });
  if (o.offerUnit === '%') return `${label} +${amount}%`;
  if (o.offerUnit === 'unit') return `${amount} ${label}`;
  return `${o.currency ?? 'THB'} ${amount} ${label}`;
}
