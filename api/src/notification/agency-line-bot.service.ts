import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { businessDay } from '../common/day-range';
import { LineService } from './line.service';
import { NotificationService } from './notification.service';
import {
  AGENCY_HELP_TEXT, AGENCY_LINK_HELP_TEXT, POSTBACK, agencyPromotionsText, availableUnitsText,
  salesContactText, shouldAlertSeller,
} from '../line-rich-menu/rich-menu.definitions';

/**
 * Answers the agency rich menu inside LINE. Agencies have no app login, so each button is a
 * postback the bot replies to with real data for the agency behind this LINE user.
 */
@Injectable()
export class AgencyLineBotService {
  private readonly logger = new Logger(AgencyLineBotService.name);
  /** agencyId → last time its sales contact was alerted (max-instances=1, so in-memory is enough). */
  private readonly lastAlert = new Map<string, number>();

  constructor(private db: PrismaService, private line: LineService, private notif: NotificationService) {}

  handles(action: string | null): boolean {
    return !!action && (Object.values(POSTBACK) as string[]).includes(action);
  }

  /** Returns the reply text for a rich-menu postback. */
  async reply(action: string, lineUserId: string): Promise<string> {
    if (action === POSTBACK.agencyLinkHelp) return AGENCY_LINK_HELP_TEXT;

    const agency = await this.db.agency.findFirst({ where: { lineUserId }, select: { id: true, name: true } });
    if (!agency) return AGENCY_LINK_HELP_TEXT; // tapped an old agency menu after being unlinked

    switch (action) {
      case POSTBACK.agencyPromotions: return this.promotions(agency);
      case POSTBACK.agencyUnits: return this.units();
      case POSTBACK.agencyContact: return this.contact(agency);
      default: return AGENCY_HELP_TEXT;
    }
  }

  private async promotions(agency: { id: string; name: string }) {
    const today = businessDay().dateKey; // Bangkok's date — the UTC one is yesterday until 07:00
    const promos = await this.db.agencyPromotion.findMany({
      where: { agencyId: agency.id, status: 'active', startDate: { lte: today }, endDate: { gte: today } },
      orderBy: { endDate: 'asc' },
      select: { title: true, subtitle: true, startDate: true, endDate: true, contactPerson: true, contactPhone: true },
    });
    return agencyPromotionsText(agency.name, promos);
  }

  private async units() {
    const [available, hot] = await Promise.all([
      this.db.unit.groupBy({ by: ['project'], where: { status: 'available' }, _count: { _all: true } }),
      this.db.unit.groupBy({ by: ['project'], where: { status: 'available', isPromo: true }, _count: { _all: true } }),
    ]);
    const hotMap = new Map(hot.map((h) => [h.project, h._count._all]));
    return availableUnitsText(available.map((a) => ({ project: a.project, available: a._count._all, hotDeals: hotMap.get(a.project) ?? 0 })));
  }

  /** Tell the agency who their sales contact is, and alert that seller (at most once an hour). */
  private async contact(agency: { id: string; name: string }) {
    const assignments = await this.db.agencyAssignment.findMany({
      where: { agencyId: agency.id, isActive: true },
      select: { employee: { select: { id: true, name: true, phone: true, userId: true, isActive: true } } },
    });
    const sellers = assignments.map((a) => a.employee).filter((e) => e.isActive);

    const now = Date.now();
    const alert = shouldAlertSeller(this.lastAlert.get(agency.id), now);
    if (alert) {
      this.lastAlert.set(agency.id, now);
      const title = 'Agency asked to be contacted';
      const body = `${agency.name} tapped "Contact My Sales" in LINE. Please get in touch.`;
      const link = `/agencies/${agency.id}`;
      if (sellers.length) {
        for (const s of sellers) {
          if (s.userId) await this.notif.createInAppFor('agency_contact_sales', s.userId, title, body, 'agency_contact_request', link).catch(() => {});
          const emp = await this.db.employee.findUnique({ where: { id: s.id }, select: { lineUserId: true } }).catch(() => null);
          if (emp?.lineUserId) await this.line.pushTextFor('agency_contact_sales', emp.lineUserId, `📞 ${title}\n${body}`).catch(() => false);
        }
      } else {
        // nobody assigned — tell the managers so the request isn't lost
        const managers = await this.db.user.findMany({ where: { isActive: true, role: { in: ['manager', 'admin', 'super_admin'] } }, select: { id: true } });
        for (const m of managers) await this.notif.createInAppFor('agency_contact_sales', m.id, title, `${body} No sales contact is assigned to this agency.`, 'agency_contact_request', link).catch(() => {});
      }
      this.logger.log(`Agency contact request → ${sellers.length || 'managers'} notified`);
    }
    return salesContactText(agency.name, sellers.map((s) => ({ name: s.name, phone: s.phone })), alert);
  }
}
