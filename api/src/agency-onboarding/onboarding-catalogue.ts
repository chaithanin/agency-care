/**
 * Agency Onboarding (7 phases) — catalogue + the mandatory-item rules.
 *
 * รายการบังคับของ agency มีนิยามเดียวในระบบคือ missingAgencyProfile() ที่
 * api/src/agency/agency-profile.util.ts — ไฟล์นี้ "เรียกใช้" ตัวนั้น ไม่เขียนกฎซ้ำ
 * ถ้าเขียนซ้ำ นิยามคำว่า "ข้อมูลครบ" จะมีสองชุดที่ค่อย ๆ เพี้ยนออกจากกัน
 *
 * ตัวหารไม่คงที่: 34 ข้อบังคับเสมอ + สูงสุด 7 ข้อตามเงื่อนไข = 34–41 ข้อต่อเอเจนซี่
 *   ติ๊ก New Agency                  → ลด 3 (Last Sale Date / Last Units / Total Units)
 *   Office Type = Non-Physical       → ลด 2 (Address / Google Map Link)
 *   Existing Relationship = No Have  → ลด 1 (รายละเอียดความสัมพันธ์)
 *   บัญชีบริษัท (ไม่ใช่บัญชีส่วนตัว)   → ลด 1 (Authorization Letter)
 */
import { missingAgencyProfile, AgencyProfileFields } from '../agency/agency-profile.util';

export const ONBOARDING_PHASES: { no: number; name: string }[] = [
  { no: 1, name: 'Pre-Onboarding' },
  { no: 2, name: 'Communication Setup' },
  { no: 3, name: 'System Entry & Digital Setup' },
  { no: 4, name: 'First Communication Package' },
  { no: 5, name: 'Agreement & Formal Setup' },
  { no: 6, name: 'Post-Onboarding Support' },
  { no: 7, name: 'Relationship Maintenance' },
];

export interface ChecklistItem {
  key: string;
  label: string;
  phase: number;
  /** นับเป็นรายการบังคับ (อยู่ในตัวหารของ progress) */
  mandatory: boolean;
  /** หัวข้อย่อยในหน้าเฟส */
  section?: string;
}

/**
 * Checklist ของเฟส 2–6 — 19 ข้อที่ mandatory:true คือกลุ่ม C–G ของรายการบังคับ
 * ข้อที่ mandatory:false เป็นรายการช่วยจำ ไม่นับในตัวหาร
 */
export const CHECKLIST_ITEMS: ChecklistItem[] = [
  // ── Phase 2 · Communication Setup (5 บังคับ) ──────────────────
  { key: 'line_group_created', label: 'LINE group created', phase: 2, mandatory: true, section: 'Agency LINE Group' },
  { key: 'mem_owner', label: 'Agency Owner', phase: 2, mandatory: false, section: 'Members Checklist' },
  { key: 'mem_agency_sales', label: 'Agency Sales Team', phase: 2, mandatory: false, section: 'Members Checklist' },
  { key: 'mem_seller', label: 'Assigned Seller', phase: 2, mandatory: false, section: 'Members Checklist' },
  { key: 'mem_marketing', label: 'Marketing', phase: 2, mandatory: false, section: 'Members Checklist' },
  { key: 'mem_management', label: 'Management', phase: 2, mandatory: false, section: 'Members Checklist' },
  { key: 'mem_project_manager', label: 'Project Manager', phase: 2, mandatory: false, section: 'Members Checklist' },
  { key: 'mem_support', label: 'Agency Support', phase: 2, mandatory: false, section: 'Members Checklist' },
  { key: 'line_members_agency', label: 'Agency owner and sales team confirmed in the group', phase: 2, mandatory: true, section: 'Agency LINE Group' },
  { key: 'line_members_internal', label: 'GTG internal team complete in the group', phase: 2, mandatory: true, section: 'Agency LINE Group' },
  { key: 'seller_assigned', label: 'Assigned Seller set', phase: 2, mandatory: true, section: 'Assigned Seller' },
  { key: 'seller_briefed', label: 'Seller reviewed Agency Background', phase: 2, mandatory: true, section: 'Assigned Seller' },

  // ── Phase 3 · System Entry & Digital Setup (4 บังคับ) ─────────
  { key: 'venio_registered', label: 'Agency registered in Venio', phase: 3, mandatory: true, section: 'Venio CRM Setup' },
  { key: 'venio_docs_uploaded', label: 'Documents uploaded to Venio', phase: 3, mandatory: true, section: 'Venio CRM Setup' },
  { key: 'venio_id_recorded', label: 'Venio Agency ID recorded', phase: 3, mandatory: true, section: 'Venio CRM Setup' },
  { key: 'venio_contacts_added', label: 'Contacts added', phase: 3, mandatory: false, section: 'Venio CRM Setup' },
  { key: 'venio_social_added', label: 'Social media added', phase: 3, mandatory: false, section: 'Venio CRM Setup' },
  { key: 'venio_bank_added', label: 'Bank information added', phase: 3, mandatory: false, section: 'Venio CRM Setup' },
  { key: 'report_completed', label: 'Initial Agency Report completed', phase: 3, mandatory: true, section: 'Initial Agency Report' },

  // ── Phase 4 · First Communication Package (3 บังคับ) ──────────
  { key: 'welcome_sent', label: 'Welcome communication sent', phase: 4, mandatory: true, section: 'Welcome Communication' },
  { key: 'wc_thanks', label: 'Thank you for meeting us', phase: 4, mandatory: false, section: 'Welcome Communication' },
  { key: 'wc_intro_team', label: 'Introduce GTG Team', phase: 4, mandatory: false, section: 'Welcome Communication' },
  { key: 'wc_support', label: 'Explain support system', phase: 4, mandatory: false, section: 'Welcome Communication' },
  { key: 'wc_invite', label: 'Invite agency to work together', phase: 4, mandatory: false, section: 'Welcome Communication' },
  { key: 'marketing_package_sent', label: 'Marketing package sent', phase: 4, mandatory: true, section: 'Marketing Package' },
  { key: 'mk_photos', label: 'Project Photos', phase: 4, mandatory: false, section: 'Marketing Package' },
  { key: 'mk_videos', label: 'Project Videos', phase: 4, mandatory: false, section: 'Marketing Package' },
  { key: 'mk_albums', label: 'Project Albums', phase: 4, mandatory: false, section: 'Marketing Package' },
  { key: 'mk_links', label: 'Project Links', phase: 4, mandatory: false, section: 'Marketing Package' },
  { key: 'mk_3d', label: '3D Virtual Tour', phase: 4, mandatory: false, section: 'Marketing Package' },
  { key: 'mk_drive', label: 'Google Drive Marketing Folder', phase: 4, mandatory: false, section: 'Marketing Package' },
  { key: 'mk_saleskit', label: 'Sales Kit', phase: 4, mandatory: false, section: 'Marketing Package' },
  { key: 'mk_pricelist', label: 'Price List', phase: 4, mandatory: false, section: 'Marketing Package' },
  { key: 'mk_matrix', label: 'Matrix', phase: 4, mandatory: false, section: 'Marketing Package' },
  { key: 'share_recorded', label: 'Shared date and channel recorded', phase: 4, mandatory: true, section: 'Marketing Package' },

  // ── Phase 5 · Agreement & Formal Setup (5 บังคับ) ─────────────
  { key: 'ag_support_informed', label: 'Agency Support informed', phase: 5, mandatory: false, section: 'Agreement Checklist' },
  { key: 'ag_docs_sent', label: 'Documents sent to Agency Support', phase: 5, mandatory: true, section: 'Agreement Checklist' },
  { key: 'ag_prepared', label: 'Agreement prepared', phase: 5, mandatory: true, section: 'Agreement Checklist' },
  { key: 'ag_second_meeting', label: 'Second meeting completed', phase: 5, mandatory: true, section: 'Agreement Checklist' },
  { key: 'ag_reviewed', label: 'Agreement reviewed', phase: 5, mandatory: false, section: 'Agreement Checklist' },
  { key: 'ag_signed', label: 'Agreement signed and uploaded', phase: 5, mandatory: true, section: 'Agreement Checklist' },
  { key: 'ag_special_promotion', label: 'Special Promotion signed', phase: 5, mandatory: false, section: 'Agreement Checklist' },
  { key: 'ag_sales_plan', label: 'Sales Plan and Monthly Goal agreed', phase: 5, mandatory: true, section: 'Agreement Checklist' },
  { key: 'ag_monthly_goal', label: 'Monthly Goal defined', phase: 5, mandatory: false, section: 'Agreement Checklist' },
  { key: 'ag_venio_upload', label: 'Agreement uploaded to Venio', phase: 5, mandatory: false, section: 'Agreement Checklist' },

  // ── Phase 6 · Post-Onboarding Support (2 บังคับ) ──────────────
  { key: 'sm_sent', label: 'Sales materials delivered', phase: 6, mandatory: true, section: 'Sales Materials' },
  { key: 'sm_construction', label: 'Latest Construction Update', phase: 6, mandatory: false, section: 'Sales Materials' },
  { key: 'sm_pricelists', label: 'Price Lists', phase: 6, mandatory: false, section: 'Sales Materials' },
  { key: 'sm_availability', label: 'Availability Lists', phase: 6, mandatory: false, section: 'Sales Materials' },
  { key: 'sm_matrix', label: 'Matrix', phase: 6, mandatory: false, section: 'Sales Materials' },
  { key: 'sm_company_profile', label: 'Company Profile', phase: 6, mandatory: false, section: 'Sales Materials' },
  { key: 'sm_saleskit', label: 'Sales Kit', phase: 6, mandatory: false, section: 'Sales Materials' },
  { key: 'sm_promotions', label: 'Promotions', phase: 6, mandatory: false, section: 'Sales Materials' },
  { key: 'visit_recorded', label: 'First agency visit recorded', phase: 6, mandatory: true, section: 'Agency Visit' },
];

export const CHECKLIST_KEYS = new Set(CHECKLIST_ITEMS.map((i) => i.key));

// ── เอกสารที่ onboarding บังคับให้ครบและ "ถูกยืนยัน" ───────────
export type DocRequirement = 'always' | 'owner_personal' | 'optional';

export const ONBOARDING_DOCS: { key: string; label: string; requirement: DocRequirement }[] = [
  { key: 'company_registration', label: 'Company Registration / DBD', requirement: 'always' },
  { key: 'owner_id', label: 'Owner ID / Passport', requirement: 'always' },
  { key: 'bank_book', label: 'Bank Book', requirement: 'always' },
  { key: 'commission_auth', label: 'Commission Authorization', requirement: 'always' },
  { key: 'authorization_letter', label: 'Authorization Letter', requirement: 'owner_personal' },
  { key: 'business_card', label: 'Business Card', requirement: 'optional' },
];

export const DOC_KEYS = new Set(ONBOARDING_DOCS.map((d) => d.key));
export const DOC_STATUSES = ['missing', 'uploaded', 'under_review', 'verified', 'rejected'] as const;
export type DocStatus = (typeof DOC_STATUSES)[number];

export const BANK_ACCOUNT_TYPES = ['company', 'owner_personal'] as const;
export const AGREEMENT_STAGES = [
  'not_started', 'sent_support', 'preparing', 'waiting_signature', 'signed',
] as const;
export type AgreementStage = (typeof AGREEMENT_STAGES)[number];

// ── สถานะที่ระบบคำนวณเอง — ผู้ใช้ตั้งไม่ได้ ───────────────────
export const WAITING_AGENCY_AFTER_DAYS = 3;
export const NEED_ATTENTION_AFTER_DAYS = 7; // เงียบต่ออีก 4 วันหลัง Waiting Agency

export type OnboardingStatus =
  | 'new' | 'in_progress' | 'waiting_agency' | 'need_attention' | 'completed';

export const STATUS_LABEL: Record<OnboardingStatus, string> = {
  new: 'New',
  in_progress: 'In Progress',
  waiting_agency: 'Waiting Agency',
  need_attention: 'Need Attention',
  completed: 'Completed',
};

/**
 * สถานะคำนวณจากเหตุการณ์ล่าสุดที่ "พิสูจน์ได้ว่างานเดินจริง" มีสองอย่างเท่านั้น
 * คือ อัปโหลดเอกสารเข้า onboarding และ ติ๊ก/ปลดติ๊ก checklist — อ่านจาก audit log
 * (ข้อความใน LINE, เปิดดูหน้า, แก้โน้ต, เปลี่ยนผู้ดูแล ไม่รีเซ็ตตัวนับ)
 */
export function computeStatus(
  completedAt: Date | null | undefined,
  lastProgressAt: Date | null | undefined,
  now: Date = new Date(),
): OnboardingStatus {
  if (completedAt) return 'completed'; // เสร็จแล้วหยุดนับ → ไปอยู่ใต้ Relationship Maintenance
  if (!lastProgressAt) return 'new';
  const days = (now.getTime() - new Date(lastProgressAt).getTime()) / 86_400_000;
  if (days >= NEED_ATTENTION_AFTER_DAYS) return 'need_attention';
  if (days >= WAITING_AGENCY_AFTER_DAYS) return 'waiting_agency';
  return 'in_progress';
}

// ── รายการบังคับ ────────────────────────────────────────────────
export interface MandatoryItem {
  key: string;
  label: string;
  group: string;
  phase: number;
  /** อยู่ในตัวหารของเอเจนซี่รายนี้หรือไม่ (ข้อตามเงื่อนไขอาจไม่อยู่) */
  required: boolean;
  done: boolean;
  /** เหตุผลที่ข้อนี้เป็นข้อตามเงื่อนไข */
  conditional?: string;
}

export interface MandatorySummary {
  items: MandatoryItem[];
  /** ตัวหาร — จำนวนข้อที่บังคับสำหรับเอเจนซี่รายนี้ (34–41) */
  total: number;
  done: number;
  pct: number;
  /** ข้อที่ยังขาด (required && !done) */
  outstanding: MandatoryItem[];
}

export interface MandatoryInput {
  agency: AgencyProfileFields & { name?: string | null; phone?: string | null };
  /** docKey → status */
  docStatus: Record<string, string>;
  bank: { accountType?: string | null; accountNumber?: string | null } | null;
  /** itemKey → done */
  checklist: Record<string, boolean>;
  /**
   * The checklist topics as managers keep them (onboarding-checklist.rules.ts `activeTopics`, 2026-12-15).
   * Absent = the fixed list below, which is also what the table is seeded from.
   */
  topics?: ChecklistItem[];
}

const filled = (v: unknown) => v !== null && v !== undefined && String(v).trim() !== '';

export function buildMandatory(input: MandatoryInput): MandatorySummary {
  const { agency, docStatus, bank, checklist } = input;

  // ตัวจริงของกฎ profile — เรียกของเดิม ไม่เขียนใหม่
  const missing = new Set(missingAgencyProfile(agency));
  const notMissing = (label: string) => !missing.has(label);

  const isNew = !!agency.isNewAgency;
  const hasPhysicalOffice = !!agency.officeType && agency.officeType !== 'non_physical';
  const hasRelationship = agency.existingRelationship === 'have';
  const personalAccount = bank?.accountType === 'owner_personal';

  const items: MandatoryItem[] = [];
  const add = (
    key: string, label: string, group: string, phase: number,
    required: boolean, done: boolean, conditional?: string,
  ) => items.push({ key, label, group, phase, required, done, conditional });

  // ── A. Agency Profile — 10 เสมอ + 6 ตามเงื่อนไข ────────────────
  const A = 'A. Agency Profile';
  add('profile_name', 'Agency Name', A, 1, true, filled(agency.name));
  add('profile_owner', 'Owner / Contact Person', A, 1, true, notMissing('Owner / Contact Person'));
  add('profile_phone', 'Phone', A, 1, true, filled(agency.phone));
  add('profile_email', 'Email', A, 1, true, notMissing('Email'));
  add('profile_office_type', 'Office Type', A, 1, true, notMissing('Office Type'));
  add('profile_province', 'Province', A, 1, true, notMissing('Province'));
  add('profile_zone', 'Zone', A, 1, true, notMissing('Zone'));
  add('profile_photos', 'Agency Photo — at least 1', A, 1, true, notMissing('Agency Photos (at least 1)'));
  add('profile_sales_agents', 'Number of Sales Agents', A, 1, true, notMissing('Number of Sales Agents'));
  add('profile_relationship', 'Existing Project / Relationship', A, 1, true, notMissing('Existing Project / Relationship'));

  add('profile_last_sale_date', 'Last Sale Date', A, 1, !isNew, notMissing('Last Sale Date'), 'Only when New Agency is not ticked');
  add('profile_last_units', 'Last Units Sold', A, 1, !isNew, notMissing('Last Units Sold'), 'Only when New Agency is not ticked');
  add('profile_total_units', 'Total Units Sold', A, 1, !isNew, notMissing('Total Units Sold'), 'Only when New Agency is not ticked');
  add('profile_address', 'Address', A, 1, hasPhysicalOffice, notMissing('Address'), 'Physical Office and Booth only');
  add('profile_map', 'Google Map Link (lat/lng)', A, 1, hasPhysicalOffice,
    notMissing('Latitude') && notMissing('Longitude'), 'Physical Office and Booth only');
  add('profile_relationship_detail', 'At least one relationship detail', A, 1, hasRelationship,
    notMissing('At least one relationship detail'), 'Only when Existing Relationship is Have');

  // ── B. Documents & Bank — 5 เสมอ + 1 ตามเงื่อนไข ───────────────
  const B = 'B. Documents & Bank';
  const verified = (k: string) => docStatus[k] === 'verified';
  add('doc_company_registration', 'Company Registration / DBD — Verified', B, 1, true, verified('company_registration'));
  add('doc_owner_id', 'Owner ID / Passport — Verified', B, 1, true, verified('owner_id'));
  add('doc_bank_book', 'Bank Book — Verified', B, 1, true, verified('bank_book'));
  add('doc_commission_auth', 'Commission Authorization — Verified', B, 1, true, verified('commission_auth'));
  add('bank_details', 'Bank Account Type and account number', B, 1, true,
    filled(bank?.accountType) && filled(bank?.accountNumber));
  add('doc_authorization_letter', 'Authorization Letter', B, 1, personalAccount,
    verified('authorization_letter'), 'Only when Owner Personal Account is selected');

  // ── C–G. Checklist เฟส 2–6 — 19 ข้อบังคับเสมอ ──────────────────
  // Since 2026-12-15 managers keep the topics (any of the seven phases); the fixed list is the default.
  const GROUP_BY_PHASE: Record<number, string> = {
    1: 'Checklist (Phase 1)',
    2: 'C. Communication (Phase 2)',
    3: 'D. System Entry (Phase 3)',
    4: 'E. First Communication (Phase 4)',
    5: 'F. Agreement (Phase 5)',
    6: 'G. Post-Onboarding (Phase 6)',
    7: 'Checklist (Phase 7)',
  };
  for (const it of input.topics ?? CHECKLIST_ITEMS) {
    if (!it.mandatory) continue;
    add(it.key, it.label, GROUP_BY_PHASE[it.phase] ?? `Phase ${it.phase}`, it.phase, true, !!checklist[it.key]);
  }

  const required = items.filter((i) => i.required);
  const done = required.filter((i) => i.done).length;
  return {
    items,
    total: required.length,
    done,
    pct: required.length ? Math.round((done / required.length) * 100) : 0,
    outstanding: required.filter((i) => !i.done),
  };
}

/** เฟสปัจจุบัน — เฟสต่ำสุดที่ยังมีรายการบังคับค้างอยู่ (ครบหมด = 7) */
export function currentPhase(summary: MandatorySummary): number {
  const pending = summary.outstanding.map((i) => i.phase).filter((p) => p >= 1);
  return pending.length ? Math.min(...pending) : 7;
}
