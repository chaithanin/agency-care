/**
 * ตำแหน่งระดับหัวหน้าฝ่ายสนับสนุน — สิทธิ์เท่ากันทุกอย่าง
 *
 * Businessman = Agency Support Manager ทุกประการ ต่างกันแค่ "ไม่ต้องมีแผนงาน"
 * (ดู PLAN_EXEMPT_POSITIONS ข้างล่าง) — ใช้ค่านี้ทุกที่ที่เคยเช็ค agency_support_manager
 * ตรง ๆ ไม่งั้นสิทธิ์สองตำแหน่งจะเริ่มไม่ตรงกัน
 */
export const SUPPORT_MANAGER_POSITIONS = ['agency_support_manager', 'businessman'] as const;

export function isSupportManagerPosition(position?: string | null): boolean {
  return !!position && (SUPPORT_MANAGER_POSITIONS as readonly string[]).includes(position);
}

/** ตำแหน่งที่ไม่บังคับเรื่องแผนงาน — ไม่เตือน ไม่แจ้งเตือน ไม่นับใน compliance */
export const PLAN_EXEMPT_POSITIONS = ['businessman'] as const;

export function isPlanExemptPosition(position?: string | null): boolean {
  return !!position && (PLAN_EXEMPT_POSITIONS as readonly string[]).includes(position);
}
