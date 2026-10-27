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

/**
 * Online Sale (owner, 2026-10-27) — a salesperson who works online instead of in the field.
 *
 * Adding a position to the enum is the easy half. The half that decides whether the feature works
 * is these two sets, because `['sales', 'closer']` was written out by hand in **21 places** across
 * the API: dashboards, KPI, notifications, assignment planning, compliance, My Day, Sale Status.
 * A new position that is not added to those lists exists on the employee form and nowhere else —
 * invisible in every report, skipped by every notification. That is this codebase's most frequent
 * bug shape, and the sets below are here so the question is answered once.
 *
 * The distinction they draw is the real content of the decision:
 */

/**
 * Positions that SELL: they own customers and deals, carry a target, count as a seller in reports,
 * and receive the notifications that follow a lead.
 *
 * Online Sale belongs here. They are a salesperson; the channel is the only difference.
 */
export const SELLING_POSITIONS = ['sales', 'closer', 'online_sale'] as const;

export function isSellingPosition(position?: string | null): boolean {
  return !!position && (SELLING_POSITIONS as readonly string[]).includes(position);
}

/**
 * Positions that VISIT AGENCIES in person: visit plans, the assignment matrix, auto-planning,
 * weekday capacity, and visit compliance.
 *
 * **Online Sale is deliberately absent.** They do not travel to agencies, so enrolling them here
 * would hand them a visit quota they cannot meet, then nag them hourly for missing it and drag
 * every team visit average down with a guaranteed zero. Excluding them is not an oversight to be
 * tidied up later — if the owner wants Online Sale to carry field visits, this constant is the one
 * line to change, and the compliance consequences arrive with it.
 */
export const FIELD_VISIT_POSITIONS = ['sales', 'closer'] as const;

export function isFieldVisitPosition(position?: string | null): boolean {
  return !!position && (FIELD_VISIT_POSITIONS as readonly string[]).includes(position);
}

/**
 * Positions that may hand a customer or an agency to ANOTHER salesperson (owner, 2026-10-27).
 *
 * This is the point of the role: online enquiries arrive in one place and somebody has to pass each
 * one to whoever will work it. Before this, assigning an agency needed role `admin` or `closer`,
 * and reassigning a customer needed `manager`/`admin`/`super_admin` — neither of which an Online
 * Sale has, since position and role are separate fields in this system.
 */
export const ASSIGNER_POSITIONS = ['online_sale'] as const;

/**
 * Does this POSITION grant the right to hand work to someone else?
 *
 * Deliberately only half of the answer, and deliberately not a `canAssign(user)` that decides the
 * whole thing. The two places that assign have different existing rules — an agency needs role
 * `admin` or `closer`, a customer needs `manager`/`admin`/`super_admin` — so one combined helper
 * would have to be their union, and using it at both sites would silently hand closers the right
 * to reassign any customer in the company. Nobody asked for that.
 *
 * So this GRANTS and never decides: each caller keeps its own role check and ORs this in. Adding it
 * therefore cannot take an existing permission away, which is the failure that would otherwise
 * lock closers out of the agency assignment screen they use every day.
 */
export function isAssignerPosition(position?: string | null): boolean {
  return !!position && (ASSIGNER_POSITIONS as readonly string[]).includes(position);
}
