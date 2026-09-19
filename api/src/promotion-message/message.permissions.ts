/**
 * Internal / External message permissions (Baseline v1.0 · module 6) — pure.
 *
 * This is the security core of the module. The decisive rule is enforced by the
 * SHAPE of the API, not just these predicates: there is no endpoint that sends an
 * internal message externally. `assertExternalOnly` is the belt-and-braces check
 * the send path calls first, so even a crafted request cannot leak an internal
 * message out.
 *
 * Decided from user.role (not activeRole). "Agency Support" is Employee.position.
 */
import { ForbiddenException } from '@nestjs/common';
import { SUPPORT_MANAGER_POSITIONS } from '../common/positions';

export type MessageScope = 'internal' | 'external';

export interface MsgActor {
  userId: string;
  role?: string;
  position?: string | null;
}

const SUPPORT = ['agency_support', ...SUPPORT_MANAGER_POSITIONS];

const isAdmin = (a: MsgActor) => a.role === 'super_admin' || a.role === 'admin';
const isManager = (a: MsgActor) => isAdmin(a) || a.role === 'manager';
const isSales = (a: MsgActor) => ['sales', 'staff', 'closer'].includes(a.role ?? '');
const isSupport = (a: MsgActor) => !!a.position && SUPPORT.includes(a.position);
const isMarketing = (a: MsgActor) => a.role === 'marketing';
// "Management" in the brief = manager/admin, plus the support-manager / businessman positions
const isManagement = (a: MsgActor) => isManager(a) || (!!a.position && SUPPORT_MANAGER_POSITIONS.includes(a.position as never));

export const messagePerms = {
  /** Internal is visible to Sales, Agency Support and Management. External to everyone. */
  canView(a: MsgActor, scope: MessageScope): boolean {
    if (scope === 'external') return true;
    return isManagement(a) || isSales(a) || isSupport(a);
  },
  /** Internal writable by Sales, Agency Support, Manager, Admin. External by Marketing, Manager, Admin. */
  canWrite(a: MsgActor, scope: MessageScope): boolean {
    if (scope === 'internal') return isManager(a) || isSales(a) || isSupport(a);
    return isManager(a) || isMarketing(a);
  },
  /** Only Manager / Admin may send an external message out. Internal can NEVER be sent. */
  canSendExternal(a: MsgActor): boolean {
    return isManager(a);
  },
};

export function assertView(a: MsgActor, scope: MessageScope) {
  if (!messagePerms.canView(a, scope)) throw new ForbiddenException(`You cannot view ${scope} messages`);
}
export function assertWrite(a: MsgActor, scope: MessageScope) {
  if (!messagePerms.canWrite(a, scope)) throw new ForbiddenException(`You cannot write ${scope} messages`);
}

/**
 * The hard stop. An internal message has no route outward — this throws before
 * any channel is touched, so no combination of inputs can send one externally.
 */
export function assertExternalOnly(scope: string) {
  if (scope !== 'external') {
    throw new ForbiddenException('Internal messages cannot be sent to any external channel');
  }
}

export const EXTERNAL_CHANNELS = ['line', 'email', 'social'] as const;
export type ExternalChannel = (typeof EXTERNAL_CHANNELS)[number];
export function isExternalChannel(v: unknown): v is ExternalChannel {
  return typeof v === 'string' && (EXTERNAL_CHANNELS as readonly string[]).includes(v);
}
