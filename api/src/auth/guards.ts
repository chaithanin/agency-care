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
import { EXPORT_REFUSAL, mayExport } from '../common/export-access';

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
  // super_admin passes every check anyway (see canActivate); listed for completeness. A manager
  // holds exactly what is listed here - there is no bypass for manager any more (2026-11-30).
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

/**
 * A write that a read-only account must still be able to make (2026-12-10).
 *
 * Only for a write about the account's own session that changes no company data: accepting the
 * daily data-property warning, without which a read-only account could never get past it, and
 * changing the account's own password from the Profile page (2026-12-11). Every other write stays
 * closed to read-only accounts.
 */
export const ALLOW_READ_ONLY_KEY = 'allowReadOnly';
export const AllowReadOnly = () => SetMetadata(ALLOW_READ_ONLY_KEY, true);

/**
 * A route that builds a file (CSV, Excel, PDF, a download) or hands over the rows a page turns into
 * one: Admin and Super admin accounts only (owner, 2027-01-01; common/export-access.ts). On top of
 * the route's own @Roles, so it can only narrow who gets in.
 */
export const EXPORT_ONLY_KEY = 'exportOnly';
export const ExportOnly = () => SetMetadata(EXPORT_ONLY_KEY, true);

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
    if (
      user?.role === 'read_only'
      && !READ_METHODS.includes(String(req.method).toUpperCase())
      && this.reflector.getAllAndOverride<boolean>(ALLOW_READ_ONLY_KEY, [context.getHandler(), context.getClass()]) !== true
    ) {
      throw new ForbiddenException('This account is read-only and cannot make changes');
    }

    // Marketing: the system administrator only, for now (owner, 2026-11-27). Before the manager
    // bypass below, which would otherwise let every manager in. Public routes (webhooks, signed
    // media links) carry no user and are not touched.
    if (user && isMarketingPath(req.originalUrl ?? req.url) && !marketingAllowed(user)) {
      throw new ForbiddenException('Marketing is open to the system administrator only for now');
    }

    // Exports, prints and downloads: Admin and Super admin accounts only (owner, 2027-01-01).
    if (this.reflector.getAllAndOverride<boolean>(EXPORT_ONLY_KEY, [context.getHandler(), context.getClass()]) === true && !mayExport(user)) {
      throw new ForbiddenException(EXPORT_REFUSAL);
    }

    if (!required || required.length === 0) return true;
    if (!user) throw new ForbiddenException('You do not have access to this section');
    // super_admin passes every role check. A manager used to as well (until 2026-11-30): that let a
    // manager through 58 routes written for administrators only - among them /users, where a manager
    // could make anyone, themselves included, a super_admin. Where a manager is meant to act, the
    // route now says so in its own @Roles; what a manager may do to an account is limited in
    // UserService (common/role-assignment.ts).
    if (user.role === 'super_admin') return true;
    // ค่าใหม่ (staff/read_only) ผ่านด่านที่เขียนด้วยชื่อเดิมได้ผ่าน ROLE_IMPLIES
    if (!userGrants(user).some((r) => (required as string[]).includes(r))) {
      throw new ForbiddenException('You do not have access to this section');
    }
    return true;
  }
}
