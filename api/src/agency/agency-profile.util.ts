/**
 * ข้อมูล agency หัวข้อ 3-6 ที่ต้องมีครบ
 *
 * ใช้ที่เดียวกันทั้งตอนสร้าง agency ใหม่ และตอนตรวจก่อนวางแผนใน Agency Activity Matrix
 * ถ้าเพิ่มเงื่อนไข ให้แก้ที่นี่ที่เดียว ไม่งั้นสองที่จะเริ่มไม่ตรงกัน
 */

export interface AgencyProfileFields {
  email?: string | null;
  ownerName?: string | null;
  isNewAgency?: boolean | null;
  lastSaleDate?: Date | string | null;
  lastUnitsSold?: number | null;
  totalUnitsSold?: number | null;
  officeType?: string | null;
  province?: string | null;
  zone?: string | null;
  address?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  photos?: unknown;
  numSalesAgents?: number | null;
  existingRelationship?: string | null;
  facebook?: string | null;
  instagram?: string | null;
  tiktok?: string | null;
  linkedin?: string | null;
  otherSocial?: string | null;
}

export const OFFICE_TYPES = ['physical_office', 'booth', 'non_physical'] as const;
export const OFFICE_TYPE_LABEL: Record<string, string> = {
  physical_office: 'Physical Office', booth: 'Booth', non_physical: 'Non-Physical Office',
};
export const RELATIONSHIP_VALUES = ['have', 'no_have'] as const;

const filled = (v: unknown) => v !== null && v !== undefined && String(v).trim() !== '';

/** คืนรายการที่ยังขาด — ว่าง = ครบ */
export function missingAgencyProfile(a: AgencyProfileFields): string[] {
  const missing: string[] = [];

  // 1-2. Contact — ต้องติดต่อ agency ได้ก่อนวางแผน
  if (!filled(a.email)) missing.push('Email');
  if (!filled(a.ownerName)) missing.push('Owner / Contact Person');

  // 3. Sales Performance — agency ใหม่ยังไม่มีประวัติการขาย จึงข้ามให้
  if (!a.isNewAgency) {
    if (!filled(a.lastSaleDate)) missing.push('Last Sale Date');
    if (a.lastUnitsSold === null || a.lastUnitsSold === undefined) missing.push('Last Units Sold');
    if (a.totalUnitsSold === null || a.totalUnitsSold === undefined) missing.push('Total Units Sold');
  }

  // 4. Office — ต้องเลือกประเภทก่อน แล้วกรอกให้ครบ
  //    Non-Physical Office ไม่มีที่ตั้งจริง จึงไม่บังคับ address/พิกัด
  if (!OFFICE_TYPES.includes((a.officeType ?? '') as never)) missing.push('Office Type');
  if (!filled(a.province)) missing.push('Province');
  if (!filled(a.zone)) missing.push('Zone');
  // Coordinates are NOT required (owner, 2026-09-28). Requiring them blocked Sales from planning
  // visits and writing reports for the ~250 agencies that never had a location recorded, while
  // check-in itself already works without GPS (it stores `no_gps` for a manager to review).
  // Coordinates are still tracked, and filled in on the Location Verification page.
  if (a.officeType && a.officeType !== 'non_physical') {
    if (!filled(a.address)) missing.push('Address');
  }

  // 5. Agency Photos + marketing
  const photos = Array.isArray(a.photos) ? a.photos : [];
  if (photos.length < 1) missing.push('Agency Photos (at least 1)');
  if (a.numSalesAgents === null || a.numSalesAgents === undefined) missing.push('Number of Sales Agents');

  // 6. Existing Project / Relationship — เลือก Have แล้วต้องมีรายละเอียดอย่างน้อย 1 รายการ
  if (!RELATIONSHIP_VALUES.includes((a.existingRelationship ?? '') as never)) {
    missing.push('Existing Project / Relationship');
  } else if (a.existingRelationship === 'have') {
    const details = [a.facebook, a.instagram, a.tiktok, a.linkedin, a.otherSocial];
    if (!details.some(filled)) missing.push('At least one relationship detail');
  }

  return missing;
}

export function isAgencyProfileComplete(a: AgencyProfileFields): boolean {
  return missingAgencyProfile(a).length === 0;
}
