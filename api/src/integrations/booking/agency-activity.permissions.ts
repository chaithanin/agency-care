import { userGrants } from '../../auth/guards';
import { AGENCY_SUPPORT_DEPT } from './discount-request.service';

/**
 * ใครดูหน้าคำขอส่วนลด / กิจกรรมเอเจนซี่ / รายงานได้ (docs/AGENCY_QUOTATION_DISCOUNT_REQUIREMENTS.md "ผู้ใช้และสิทธิ์")
 * - ผู้อนุมัติ: role admin / closer (รวม manager / super_admin ที่ผ่านทุกด่าน) — ตัดสินคำขอได้ด้วย @Roles('admin', 'closer')
 * - แผนก Agency Support: ดูได้ทั้งหมด แต่ตัดสินคำขอไม่ได้ (เว้นแต่ role เป็น admin/closer)
 * ตัดสินจาก user.role (role ถาวร) ไม่ใช่ activeRole ตาม CONTRIBUTING.md
 */
export function canViewAgencyActivity(user?: { role?: string; deptCode?: string } | null): boolean {
  if (!user) return false;
  if (user.role === 'manager' || user.role === 'super_admin') return true;
  if (user.deptCode === AGENCY_SUPPORT_DEPT) return true;
  const grants = userGrants(user);
  return grants.includes('admin') || grants.includes('closer');
}

export function canDecideDiscount(user?: { role?: string; deptCode?: string } | null): boolean {
  if (!user) return false;
  if (user.role === 'manager' || user.role === 'super_admin') return true;
  const grants = userGrants(user);
  return grants.includes('admin') || grants.includes('closer');
}
