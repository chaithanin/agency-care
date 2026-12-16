/**
 * สิทธิ์ของโมดูล Agency Onboarding — ตรวจฝั่ง server ทุก endpoint ไม่พึ่ง frontend
 *
 * ตารางสิทธิ์ใช้ 5 role ที่มีอยู่จริงในระบบ: System Admin / Manager /
 * Agency Support / Assigned Seller / Marketing
 * (แบบวาดไว้ 6 role แต่ "Project Manager" ไม่มีอยู่จริง — ดูหมายเหตุที่ OnboardingRole)
 *
 * ── ตัดสินจาก user.role ไม่ใช่ activeRole ──────────────────────────────
 * แบบระบุให้ใช้ activeRole แต่ในรีโปนี้ activeRole คือ "role ที่สลับอยู่" ซึ่งใช้
 * สำหรับ scope ข้อมูล ส่วน role คือสิทธิ์ถาวรที่ guard ใช้จริง (ดูคอมเมนต์ใน
 * api/src/common/current-user.decorator.ts และ @Roles ที่ใช้อยู่ 200+ จุด)
 * admin หลายคนมี activeRole=sales — ถ้าตัดสินจาก activeRole จะโดนปฏิเสธเอง
 *
 * "Agency Support" ไม่ใช่ role แต่เป็น Employee.position — ตรงกับที่
 * management.service.ts และ customer-lead.service.ts ทำอยู่
 */
import { ForbiddenException } from '@nestjs/common';
import { SUPPORT_MANAGER_POSITIONS } from '../common/positions';

/**
 * ห้า role นี้มีอยู่จริงในระบบทั้งหมด
 *
 * แบบ (mockup) วาดตารางไว้ 6 role โดยมี "Project Manager" ด้วย แต่ระบบนี้ไม่มีทั้ง
 * UserRole และ EmployeePosition ชื่อนั้น จึงตัดออก ไม่แปะคอลัมน์ที่ไม่มีวันมีคนถือสิทธิ์
 * ถ้าวันหลังมีตำแหน่ง Project Manager จริง ค่อยเพิ่ม position แล้วต่อแถวในตารางนี้
 */
export type OnboardingRole =
  | 'system_admin' | 'manager' | 'agency_support'
  | 'seller' | 'marketing' | 'viewer';

export const SUPPORT_POSITIONS: string[] = ['agency_support', ...SUPPORT_MANAGER_POSITIONS];

export interface OnboardingActor {
  userId: string;
  role: OnboardingRole;
  /** Employee id ของผู้ใช้ (ถ้ามี) — ใช้ตรวจว่าเป็น seller ที่ถูก assign หรือไม่ */
  employeeId?: string | null;
}

/** map role ในระบบ + position ของ employee → role ในตารางสิทธิ์ onboarding */
export function resolveOnboardingRole(role?: string | null, position?: string | null): OnboardingRole {
  if (role === 'super_admin' || role === 'admin') return 'system_admin';
  if (role === 'manager') return 'manager';
  if (position && SUPPORT_POSITIONS.includes(position)) return 'agency_support';
  if (role === 'marketing') return 'marketing';
  if (role === 'sales' || role === 'staff' || role === 'closer' || position === 'sales' || position === 'closer') {
    return 'seller';
  }
  return 'viewer';
}

type Cap =
  | 'reassign' | 'editProfile' | 'uploadDocument' | 'verifyDocument'
  | 'editBank' | 'verifyBank' | 'editCommunication' | 'editVenio' | 'editReport'
  | 'editMarketing' | 'editAgreement' | 'verifyAgreement' | 'editMaterials'
  | 'editVisit' | 'editActivity' | 'complete' | 'editChecklist';

/**
 * ตารางสิทธิ์ — แถวคือความสามารถ ค่าคือ role ที่ทำได้
 * System Admin ทำได้ทุกอย่าง จึงใส่ไว้ทุกแถว (เขียนตรง ๆ ให้ตารางอ่านได้เอง)
 */
const MATRIX: Record<Cap, OnboardingRole[]> = {
  reassign:          ['system_admin', 'manager'],
  // Manager on every phase (owner, 2026-11-26, a manager blocked with "Your role (manager) cannot
  // change Phase 6 items"): each phase's form and checklist is gated by one row here, and Manager
  // was on two of the seven, so a manager could watch an onboarding stall and do nothing about it.
  editProfile:       ['system_admin', 'manager', 'agency_support', 'seller'],
  uploadDocument:    ['system_admin', 'manager', 'agency_support', 'seller'],
  // ยืนยันเอกสารเป็นงานของ Agency Support (การตรวจ ไม่ใช่การกรอก — ไม่ใช่ Phase)
  verifyDocument:    ['system_admin', 'agency_support'],
  // กฎที่ 1: แก้ข้อมูลบัญชีธนาคารได้เฉพาะ System Admin (กันแก้ปลายทางการจ่ายเงิน) — kept even for Manager
  editBank:          ['system_admin'],
  verifyBank:        ['system_admin', 'agency_support'],
  editCommunication: ['system_admin', 'manager', 'seller'],
  editVenio:         ['system_admin', 'manager', 'agency_support', 'seller'],
  editReport:        ['system_admin', 'manager', 'seller'],
  editMarketing:     ['system_admin', 'manager', 'marketing'],
  editAgreement:     ['system_admin', 'manager', 'agency_support'],
  verifyAgreement:   ['system_admin', 'manager'],
  editMaterials:     ['system_admin', 'manager', 'marketing'],
  editVisit:         ['system_admin', 'manager', 'seller'],
  editActivity:      ['system_admin', 'manager', 'seller'],
  // กฎที่ 3: ปิดงานได้เฉพาะ Manager ขึ้นไป (ตรวจความครบของรายการบังคับใน service)
  complete:          ['system_admin', 'manager'],
  // The checklist topics themselves - add, rename, reorder, retire (owner, 2026-12-15, #44: managers).
  editChecklist:     ['system_admin', 'manager'],
};

export function can(actor: OnboardingActor, cap: Cap): boolean {
  return MATRIX[cap].includes(actor.role);
}

export function assertCan(actor: OnboardingActor, cap: Cap, what: string): void {
  if (!can(actor, cap)) {
    throw new ForbiddenException(`Your role (${actor.role.replace(/_/g, ' ')}) cannot ${what}`);
  }
}

/** ส่งให้ frontend ใช้ disable ปุ่ม — server ยังตรวจซ้ำทุก endpoint อยู่ดี */
export function capabilities(actor: OnboardingActor): Record<Cap, boolean> {
  const out = {} as Record<Cap, boolean>;
  for (const key of Object.keys(MATRIX) as Cap[]) out[key] = can(actor, key);
  return out;
}
