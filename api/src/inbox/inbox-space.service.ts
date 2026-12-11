import { ForbiddenException, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { OnlineSaleService } from '../online-sale/online-sale.service';
import { CustomerSightService, agencySightWhere } from '../common/customer-sight';
import { WorkVisibilityService } from '../common/work-visibility';
import type { RequestUser } from '../common/current-user.decorator';
import { chatSpace, inSpace, spaceWhere, type InboxSpace, type SpaceScope } from './inbox.rules';

/** What a person sees of one space, worked out once for a request. */
export interface SpaceAccess {
  scope: SpaceScope;
  /** The chats of the space they may see. */
  where: Prisma.InboxConversationWhereInput;
  me: { employeeId: string | null; name: string | null };
}

export const CUSTOMER_CHAT_REFUSED = 'This chat is with a customer. Online Sale staff and managers answer it in the Unified Inbox';
export const AGENCY_CHAT_REFUSED = "This chat belongs to another seller's agency. Ask a manager to give it to you";

/**
 * The one gate of the Inbox's two spaces (owner, 2026-12-10), used by every route of it:
 *
 *   online   the Unified Inbox: Online Sale staff and managers, exactly as before (OnlineSaleService)
 *   agency   the Agency Inbox: managers see every agency chat; anybody else signed in sees the chats of
 *            the agencies in their sight (CustomerSightService, the same rule as the agency list) and
 *            the chats given to them. Nobody is refused: somebody with no agency sees an empty list.
 *
 * A route about one chat asks about that chat's own space, so a link to it works from either page.
 */
@Injectable()
export class InboxSpaceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly online: OnlineSaleService,
    private readonly sight: CustomerSightService,
    private readonly visibility: WorkVisibilityService,
  ) {}

  async access(user: RequestUser, space: InboxSpace): Promise<SpaceAccess> {
    if (space === 'online') {
      const me = await this.online.viewer(user); // refuses whoever is not Online Sale or a manager
      return { scope: { space }, where: spaceWhere({ space }), me };
    }
    const [s, employeeId] = await Promise.all([this.sight.sightFor(user), this.visibility.employeeIdFor(user)]);
    const [agencies, emp] = await Promise.all([
      s.all ? null : this.prisma.agency.findMany({ where: agencySightWhere(s)!, select: { id: true } }),
      employeeId ? this.prisma.employee.findUnique({ where: { id: employeeId }, select: { name: true } }) : null,
    ]);
    const scope: SpaceScope = { space, agencyIds: agencies ? agencies.map((a) => a.id) : null, employeeId };
    return { scope, where: spaceWhere(scope), me: { employeeId, name: emp?.name ?? null } };
  }

  /** May this person open this chat? Asked in the chat's own space; refused with the reason when not. */
  async assertChat(user: RequestUser, chat: { contactType: string; agencyId?: string | null; assigneeId?: string | null }): Promise<SpaceAccess> {
    const space = chatSpace(chat);
    if (space === 'online') {
      return this.access(user, 'online').catch((e) => {
        throw e instanceof ForbiddenException ? new ForbiddenException(CUSTOMER_CHAT_REFUSED) : e;
      });
    }
    const a = await this.access(user, 'agency');
    if (!inSpace(a.scope, chat)) throw new ForbiddenException(AGENCY_CHAT_REFUSED);
    return a;
  }
}
