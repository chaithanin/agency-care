import { CanActivate, ExecutionContext, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { assertInternal } from './deal-visibility';

/**
 * Keeps EXTERNAL agency logins out of a whole controller in one line.
 *
 * The codebase already says this is the intent — `EXTERNAL_ROLES` is documented as "no access to
 * internal payment, commission or visit data at all", and `guards.ts` notes of `agency_user`:
 * "บัญชีภายนอก — ยังไม่เปิดให้เข้าเมนูภายใน". But the intent was enforced only where somebody
 * remembered to call `assertInternal` inside a service: five files in the whole API.
 *
 * `RolesGuard` does not cover the gap, by design: it returns true when a handler requires no roles,
 * and 39 of the 44 routes on VisitController require none. Role-by-role `@Roles` lists would also
 * be the wrong tool here — the question is not "which internal roles", it is "internal at all",
 * and a list has to be kept in step with every new role (`staff`, `read_only` and `agency_user`
 * were all added later).
 *
 * Deliberately one-directional: it only ever REFUSES external accounts. It grants nothing, so
 * adding it to a controller cannot widen anyone's access, and every internal role passes it
 * untouched. That is what makes it safe to apply to an entire controller at once.
 *
 * ── Why only VisitController carries it ───────────────────────────────────────
 *
 * A survey on 2026-10-08 found 91 of 96 controllers with neither this guard nor an `assertInternal`
 * in their service. The owner's decision was to leave them for now, out of the current scope.
 *
 * So the gap is known, not overlooked — and DO NOT sweep the rest without being asked. "Safe on one
 * controller" is not "safe on all of them": `/auth` must stay open to external accounts or an agency
 * user cannot sign in at all, and whether any other module is meant to serve them is a question per
 * controller, not a global answer. Visits was fenced because production logs showed the hole being
 * reached, which is a different standard of evidence from "this file has no @Roles".
 */

export const INTERNAL_SECTION = 'internalSection';

/** Names the section in the refusal, so the message says what was refused. */
export const InternalSection = (name: string) => SetMetadata(INTERNAL_SECTION, name);

@Injectable()
export class InternalOnlyGuard implements CanActivate {
  constructor(private reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const section = this.reflector.getAllAndOverride<string>(INTERNAL_SECTION, [
      context.getHandler(),
      context.getClass(),
    ]) ?? 'This section';
    const { user } = context.switchToHttp().getRequest();
    assertInternal(user, section);
    return true;
  }
}
