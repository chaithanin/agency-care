import { Injectable } from '@nestjs/common';
import * as ExcelJS from 'exceljs';
import { PrismaService } from '../prisma/prisma.service';
import { OnlineSaleService } from '../online-sale/online-sale.service';
import { businessInstants, dayRangeFilter } from '../common/day-range';
import type { RequestUser } from '../common/current-user.decorator';
import { HISTORY_ACTION, INBOX_ENTITIES, historyDetails } from './inbox.rules';

/** The newest changes that are read; the page says so when there are more. */
const CAP = 5000;
const SIZES = [10, 25, 50, 100];
export interface HistoryQuery { from?: string; to?: string; search?: string; page?: string; size?: string }

/** Activity History of the Unified Inbox: who changed which chat, message, board or task, and to what. */
@Injectable()
export class InboxHistoryService {
  constructor(private readonly prisma: PrismaService, private readonly online: OnlineSaleService) {}

  private async rows(user: RequestUser, q: HistoryQuery) {
    await this.online.viewer(user);
    const range = businessInstants(dayRangeFilter(q.from, q.to));
    const links = await this.prisma.inboxTaskLink.findMany({ distinct: ['taskId'], select: { taskId: true }, orderBy: { createdAt: 'desc' }, take: CAP });
    const found = await this.prisma.auditLog.findMany({
      where: { ...(range ? { createdAt: range } : {}), OR: [{ entity: { in: Object.keys(INBOX_ENTITIES) } }, { entity: 'task', entityId: { in: links.map((l) => l.taskId) } }] },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: CAP,
      select: { id: true, action: true, entity: true, createdAt: true, metadata: true, user: { select: { name: true, employee: { select: { name: true } } } } },
    });
    // a WhatsApp reply is logged with the number only, so the name comes from its chat
    const numbers = [...new Set(found.filter((r) => r.entity === 'wa_message').map((r) => String((r.metadata as any)?.waId ?? '')).filter(Boolean))];
    const chats = numbers.length ? await this.prisma.inboxConversation.findMany({ where: { channel: 'whatsapp', contactId: { in: numbers } }, select: { contactId: true, name: true, customer: { select: { name: true } } } }) : [];
    const named = new Map(chats.map((c) => [c.contactId, c.customer?.name ?? c.name]));
    const s = (q.search ?? '').trim().toLowerCase();
    const rows = found.map((r) => {
      const meta = (r.metadata ?? {}) as Record<string, any>;
      const name = meta.name ?? meta.title ?? meta.after?.title ?? meta.before?.title ?? (meta.waId ? named.get(String(meta.waId)) ?? `+${meta.waId}` : null);
      return {
        id: r.id, at: r.createdAt, staff: r.user?.employee?.name ?? r.user?.name ?? 'System', activity: HISTORY_ACTION[r.action] ?? 'Changed',
        record: `${r.entity === 'task' ? 'Task' : INBOX_ENTITIES[r.entity]}${name ? `: ${name}` : ''}`,
        details: r.entity === 'wa_message' ? 'WhatsApp message sent' : historyDetails(meta),
      };
    }).filter((r) => !s || `${r.staff} ${r.activity} ${r.record} ${r.details}`.toLowerCase().includes(s));
    return { rows, capped: found.length >= CAP };
  }

  async list(user: RequestUser, q: HistoryQuery) {
    const { rows, capped } = await this.rows(user, q);
    const size = SIZES.includes(Number(q.size)) ? Number(q.size) : 25;
    const page = Math.max(1, Math.floor(Number(q.page)) || 1);
    return { total: rows.length, capped, page, size, items: rows.slice((page - 1) * size, page * size) };
  }

  async excel(user: RequestUser, q: HistoryQuery): Promise<Buffer> {
    const { rows } = await this.rows(user, q);
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Activity History');
    ws.columns = [
      { header: 'Date & time', key: 'at', width: 20 }, { header: 'Staff', key: 'staff', width: 24 }, { header: 'Activity', key: 'activity', width: 12 },
      { header: 'Record', key: 'record', width: 40 }, { header: 'Details', key: 'details', width: 80 },
    ];
    ws.getRow(1).font = { bold: true };
    // Bangkok time as text, so it reads the same on every computer
    for (const r of rows) ws.addRow({ ...r, at: new Date(r.at.getTime() + 7 * 3600_000).toISOString().slice(0, 16).replace('T', ' ') });
    return Buffer.from(await wb.xlsx.writeBuffer());
  }
}
