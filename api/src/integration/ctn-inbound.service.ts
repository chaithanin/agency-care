/**
 * Applying booking events received from CTN Booking.
 *
 * CTN posts a signed webhook when a unit is held, a quotation moves, or a
 * booking is made or cancelled. The signature is verified by the controller; this
 * deduplicates on CTN's event id — so a redelivery after a timeout is applied
 * once — records the event, and updates the agency's sales signal.
 *
 * What it does with the event is deliberately light for now: it stamps the
 * agency's last-sale fields so the field team sees that an agency is transacting.
 * The full booking ledger is CTN's; Agency Care only needs the summary.
 */

import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

export type CtnInboundType =
  | 'unit.held'
  | 'unit.released'
  | 'quotation.created'
  | 'quotation.approved'
  | 'quotation.rejected'
  | 'booking.created'
  | 'booking.cancelled'
  | 'payment.confirmed';

const HANDLED: CtnInboundType[] = [
  'booking.created',
  'booking.cancelled',
  'quotation.approved',
  'payment.confirmed',
];

interface CtnEnvelope {
  eventId?: string;
  type?: CtnInboundType;
  occurredAt?: string;
  data?: Record<string, unknown>;
}

@Injectable()
export class CtnInboundService {
  private readonly logger = new Logger(CtnInboundService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Records and applies one verified event.
   *
   * Returns the outcome so the controller can answer appropriately: `duplicate`
   * is a 200 (already handled), `ignored` a 202 (understood, no action),
   * `processed` a 200.
   */
  async apply(envelope: CtnEnvelope): Promise<{ outcome: 'processed' | 'duplicate' | 'ignored' }> {
    if (!envelope.eventId || !envelope.type) {
      throw new Error('event_id_and_type_required');
    }
    if (!HANDLED.includes(envelope.type)) {
      return { outcome: 'ignored' };
    }

    // The unique constraint on external_event_id is the deduplication: two
    // instances receiving the same redelivery cannot both insert.
    try {
      await this.prisma.ctnInbox.create({
        data: {
          externalEventId: envelope.eventId,
          eventType: envelope.type,
          payload: (envelope.data ?? {}) as object,
        },
      });
    } catch (err) {
      if (String(err).includes('Unique constraint') || (err as { code?: string }).code === 'P2002') {
        return { outcome: 'duplicate' };
      }
      throw err;
    }

    await this.applyToAgency(envelope);
    return { outcome: 'processed' };
  }

  /** Stamps the agency's sales signal from a booking or payment event. */
  private async applyToAgency(envelope: CtnEnvelope): Promise<void> {
    const data = envelope.data ?? {};
    // CTN identifies the agency by the same code we sent it.
    const code = String(data.agencyId ?? data.agency_id ?? '').trim();
    if (!code) return;

    const agency = await this.prisma.agency.findUnique({ where: { code }, select: { id: true } });
    if (!agency) {
      this.logger.warn(`CTN ${envelope.type} for unknown agency code "${code}"`);
      return;
    }

    if (envelope.type === 'booking.created') {
      const units = Number(data.units ?? 1) || 1;
      await this.prisma.agency.update({
        where: { id: agency.id },
        data: {
          lastSaleDate: envelope.occurredAt ? new Date(envelope.occurredAt) : new Date(),
          lastUnitsSold: units,
          totalUnitsSold: { increment: units },
          sellsOurProjects: true,
        },
      });
    }
  }
}
