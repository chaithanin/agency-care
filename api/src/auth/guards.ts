import {
  CanActivate,
  ExecutionContext,
  Injectable,
  SetMetadata,
  ForbiddenException,
  createParamDecorator,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';

export const CurrentUser = createParamDecorator(
  (field: string | undefined, ctx: ExecutionContext) => {
    const { user } = ctx.switchToHttp().getRequest();
    return field ? user?.[field] : user;
  },
);
import { AuthGuard } from '@nestjs/passport';
import { UserRole } from '@prisma/client';
import { isMarketingPath, marketingAllowed } from '../common/marketing-preview';

// ---- @Public() ทำให้ route ไม่ต้อง auth ----
export const IS_PUBLIC_KEY = 'isPublic';
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
  constructor(private reflector: Reflector) {
    super();
  }

  canActivate(context: ExecutionContext) {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;
    return super.canActivate(context);
  }
}

// ---- @Roles('admin') role-based access ----
export const ROLES_KEY = 'roles';
export const Roles = (...roles: UserRole[]) => SetMetadata(ROLES_KEY, roles);

/**
 * System Role ชุดใหม่ครอบคลุมสิทธิ์ของค่าเดิมอะไรบ้าง
 *
 * @Roles() ถูกใช้อยู่ 200+ จุดและอ้างชื่อ role เดิม การเปลี่ยนชื่อทั้งชุดพร้อมกัน
 * = คนเข้าระบบไม่ได้ทันที จึงย้ายด้วยวิธี "ค่าใหม่ครอบคลุมค่าเดิม" แทน
 * ค่าเดิมยังใช้ได้ตามปกติ ค่าใหม่ใช้ได้เลยโดยไม่ต้องแก้ endpoint
 */
export const ROLE_IMPLIES: Record<string, string[]> = {
  // manager / super_admin ผ่านทุกด่านอยู่แล้ว (ดู canActivate) — ใส่ไว้ให้ครบความหมาย
  super_admin: ['super_admin', 'admin', 'manager', 'closer', 'sales', 'hr', 'marketing', 'staff'],
  admin: ['admin', 'closer', 'sales', 'hr', 'marketing', 'staff'],
  manager: ['manager', 'closer', 'sales', 'staff'],
  // ชุดใหม่
  staff: ['staff', 'sales'],
  read_only: ['read_only', 'sales'], // เห็นเท่าที่ sales เห็น แต่เขียนไม่ได้ (บล็อกด้านล่าง)
  agency_user: ['agency_user'], // บัญชีภายนอก — ยังไม่เปิดให้เข้าเมนูภายใน
  // ค่าเดิม (ยังใช้งานได้ระหว่างช่วงย้าย)
  closer: ['closer', 'sales', 'staff'],
  sales: ['sales', 'staff'],
  hr: ['hr', 'staff'],
  marketing: ['marketing', 'staff'],
};

/**
 * สิทธิ์ที่มาจาก "แผนก" ไม่ใช่ role
 *
 * เดิม HR/Marketing เป็น role ซึ่งผิดหลัก (มันคือแผนก) พอย้ายคนกลุ่มนี้ไปเป็น Staff
 * สิทธิ์ประกาศข่าว/โปรโมชันจะหายไป จึงให้แผนกเป็นตัวให้สิทธิ์แทน
 */
export const DEPARTMENT_GRANTS: Record<string, string[]> = {
  HR: ['hr'],
  MARKETING: ['marketing'],
};

/** role นี้ถือสิทธิ์อะไรได้บ้าง */
export function roleGrants(role?: string): string[] {
  if (!role) return [];
  return ROLE_IMPLIES[role] ?? [role];
}

/** สิทธิ์ทั้งหมดของผู้ใช้ = จาก role + จากแผนก */
export function userGrants(user?: { role?: string; deptCode?: string }): string[] {
  if (!user) return [];
  return [...roleGrants(user.role), ...(DEPARTMENT_GRANTS[user.deptCode ?? ''] ?? [])];
}

/** Read Only ห้ามเขียน — ปิดทุก method ที่ไม่ใช่การอ่าน */
const READ_METHODS = ['GET', 'HEAD', 'OPTIONS'];

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<UserRole[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const req = context.switchToHttp().getRequest();
    const { user } = req;

    // Read Only เขียนอะไรไม่ได้เลย ไม่ว่า endpoint นั้นจะเปิดให้ใครก็ตาม
    if (user?.role === 'read_only' && !READ_METHODS.includes(String(req.method).toUpperCase())) {
      throw new ForbiddenException('This account is read-only and cannot make changes');
    }

    // Marketing: the system administrator only, for now (owner, 2026-11-27). Before the manager
    // bypass below, which would otherwise let every manager in. Public routes (webhooks, signed
    // media links) carry no user and are not touched.
    if (user && isMarketingPath(req.originalUrl ?? req.url) && !marketingAllowed(user)) {
      throw new ForbiddenException('Marketing is open to the system administrator only for now');
    }

    if (!required || required.length === 0) return true;
    if (!user) throw new ForbiddenException('You do not have access to this section');
    // manager and super_admin bypass all role checks
    if (user.role === 'manager' || user.role === 'super_admin') return true;
    // ค่าใหม่ (staff/read_only) ผ่านด่านที่เขียนด้วยชื่อเดิมได้ผ่าน ROLE_IMPLIES
    if (!userGrants(user).some((r) => (required as string[]).includes(r))) {
      throw new ForbiddenException('You do not have access to this section');
    }
    return true;
  }
}
