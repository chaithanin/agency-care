// เกณฑ์ "ลงทะเบียนข้อมูลครบ" ของ lead — ใช้ทั้งคอลัมน์ในหน้า Customers และหน้า Leads Registration Report
// ครบ = มีชื่อ + ช่องทางติดต่อ + เลขบัตร/ภาษี + ประเภท lead + แหล่งที่มา + ผู้ดูแล

export interface LeadLike {
  name?: string | null;
  phone?: string | null; mobile?: string | null; email?: string | null;
  nationalId?: string | null;
  leadType?: string | null;
  source?: string | null;
  ownerIds?: string[] | null; ownerName?: string | null;
}

export const REGISTRATION_FIELDS = ['Name', 'Contact', 'National ID', 'Lead Type', 'Source', 'Owner'] as const;
export type RegistrationField = (typeof REGISTRATION_FIELDS)[number];

const has = (v?: string | null) => !!(v && String(v).trim());

/** คืนว่าข้อมูล lead ครบไหม + รายการช่องที่ยังขาด */
export function leadRegistration(l: LeadLike): { complete: boolean; missing: RegistrationField[] } {
  const missing: RegistrationField[] = [];
  if (!has(l.name)) missing.push('Name');
  if (!(has(l.phone) || has(l.mobile) || has(l.email))) missing.push('Contact');
  if (!has(l.nationalId)) missing.push('National ID');
  if (!has(l.leadType)) missing.push('Lead Type');
  if (!has(l.source)) missing.push('Source');
  if (!((l.ownerIds && l.ownerIds.length > 0) || has(l.ownerName))) missing.push('Owner');
  return { complete: missing.length === 0, missing };
}
