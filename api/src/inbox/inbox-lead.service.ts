import { Injectable, NotFoundException, Optional } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CustomerSightService, leadInSight } from '../common/customer-sight';
import type { RequestUser } from '../common/current-user.decorator';
import { LineAccountService } from '../line-account/line-account.service';
import { InboxRespondIoService } from './inbox-respondio.service';
import { InboxSpaceService } from './inbox-space.service';
import { LEAD_CHATS_MAX, LEAD_CHATS_ORDER, NO_SUCH_CUSTOMER, type AccountNames, type LeadChatRow, leadChat, leadChatsWhere } from './inbox-lead.rules';
import { isRespondIo } from './inbox.rules';

const ROW = {
  id: true, channel: true, accountId: true, status: true, blockedAt: true, lastAt: true, lastInAt: true, lastText: true, lastDirection: true,
} as const;

/**
 * The chats of one customer, for the chat window of a deal (inbox-lead.rules.ts says which). Only reads:
 * nothing is sent, and nothing is asked of Meta, LINE or respond.io. The window opens a chat with the
 * Inbox's own routes, which check that chat again.
 */
@Injectable()
export class InboxLeadService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly spaces: InboxSpaceService,
    private readonly sight: CustomerSightService,
    private readonly rio: InboxRespondIoService,
    @Optional() private readonly lineAccounts?: LineAccountService,
  ) {}

  /**
   * Who may ask: whoever opens the Unified Inbox (Online Sale and managers; anybody else is refused, as
   * there), and only about a customer in their sight (common/customer-sight.ts). Any other customer is
   * "not found", the same answer as one that does not exist, so nothing is told about it.
   */
  async chats(user: RequestUser, leadId: string) {
    await this.spaces.access(user, 'online');
    const [s, lead] = await Promise.all([
      this.sight.sightFor(user),
      typeof leadId === 'string' && leadId
        ? this.prisma.customerLead.findUnique({ where: { id: leadId }, select: { id: true, name: true, phone: true, mobile: true, ownerIds: true, closerIds: true, teamId: true, agencyId: true } })
        : null,
    ]);
    if (!lead || !leadInSight(s, lead)) throw new NotFoundException(NO_SUCH_CUSTOMER);
    const rows: LeadChatRow[] = await this.prisma.inboxConversation.findMany({ where: leadChatsWhere(lead.id), orderBy: LEAD_CHATS_ORDER, take: LEAD_CHATS_MAX, select: ROW });
    const names = await this.names(rows);
    return {
      customer: { id: lead.id, name: lead.name, phone: lead.phone || lead.mobile || null },
      chats: rows.map((c) => leadChat(c, names)),
    };
  }

  /** Our accounts' names, read only for the channels these chats are on. */
  private async names(rows: LeadChatRow[]): Promise<AccountNames> {
    const own = rows.filter((c) => !isRespondIo(c));
    const metaIds = [...new Set(own.filter((c) => c.channel !== 'line').map((c) => c.accountId))];
    const [respondIo, meta, line] = await Promise.all([
      rows.some(isRespondIo) ? this.rio.accounts() : new Map<number, { name: string | null }>(),
      metaIds.length ? this.prisma.metaAsset.findMany({ where: { kind: { in: ['whatsapp_number', 'page', 'instagram'] }, metaId: { in: metaIds } }, select: { kind: true, metaId: true, name: true, label: true } }) : [],
      own.some((c) => c.channel === 'line') ? this.lineAccounts?.forInbox() ?? [] : [],
    ]);
    return { respondIo, meta, line };
  }
}
