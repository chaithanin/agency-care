import { can, type RoleHolder } from './role-access';

/**
 * Marketing is open to the system administrator only, for now (owner, 2026-11-27: "the marketing
 * functions: SystemAdmin sees them alone first" — super_admin only; menu, pages AND the API).
 *
 * Enforced in RolesGuard, which runs on every route after sign-in, because RolesGuard lets every
 * manager past any @Roles list — a list on each controller would not have kept managers out. To open
 * Marketing to more people later, widen MARKETING_PREVIEW_ROLES here and its twin in
 * web/src/auth/marketingAccess.ts; nothing else changes.
 *
 * What it covers: the Meta Ads Center (/marketing-center), the Meta leads and WhatsApp inbox
 * (/integrations/meta/leads, /whatsapp), Social Media (/social) and the Social Media Center
 * (/social-center). What it leaves alone: Settings › Meta (connecting the account is an
 * administrator's job), the Marketing Report under Reports, public webhooks and signed media links
 * (they carry no signed-in person, so this never runs for them), and the customer's marketing
 * consent tick.
 */
export const MARKETING_PREVIEW_ROLES = ['super_admin'] as const;

const MARKETING_PATHS: RegExp[] = [
  /^\/api\/marketing-center(\/|$)/,
  /^\/api\/integrations\/meta\/(leads|whatsapp)(\/|$)/,
  /^\/api\/social(\/|$)/,
  /^\/api\/social-center(\/|$)/,
];

/** The path of a request, without its query string. */
export function pathOf(url: string | undefined | null): string {
  return String(url ?? '').split('?')[0].split('#')[0];
}

export function isMarketingPath(url: string | undefined | null): boolean {
  const p = pathOf(url);
  return MARKETING_PATHS.some((re) => re.test(p));
}

export function marketingAllowed(user: RoleHolder | null | undefined): boolean {
  return can(user, MARKETING_PREVIEW_ROLES);
}
