import { InboxService } from '../../src/inbox/inbox.service';
import { InboxBoardService } from '../../src/inbox/inbox-board.service';
import { InboxHistoryService } from '../../src/inbox/inbox-history.service';
import { InboxIntakeService } from '../../src/inbox/inbox-intake.service';
import { InboxFileService } from '../../src/inbox/inbox-file.service';
import { InboxRespondIoService } from '../../src/inbox/inbox-respondio.service';
import { InboxSpaceService } from '../../src/inbox/inbox-space.service';
import { CustomerSightService } from '../../src/common/customer-sight';
import { WorkVisibilityService } from '../../src/common/work-visibility';
import { OnlineSaleService } from '../../src/online-sale/online-sale.service';
import { TaskService } from '../../src/task/task.service';
import { MetaWhatsAppService } from '../../src/integrations/meta/meta-whatsapp.service';
import { MetaMessagingService } from '../../src/integrations/meta/meta-messaging.service';
import { LineAccountService } from '../../src/line-account/line-account.service';
import { MemoryDb } from './memory-db';

/**
 * The Unified Inbox with everything real except the database, the files and the outside world.
 * `sent` is what would have left the building: LINE pushes and notifications.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
export const NUMBER = '15550001111';
export const PAGE = '700700';
export const INSTA = '800800';

export const PEOPLE = {
  user: [
    { id: 'u-mgr', name: 'Mali Manager', role: 'manager' }, { id: 'u-ont', name: 'Ont Online', role: 'sales' }, { id: 'u-sal', name: 'Sak Sales', role: 'sales' }, { id: 'u-noemp', name: 'Super Admin', role: 'super_admin' },
  ],
  employee: [
    { id: 'e-mgr', name: 'Mali Manager', userId: 'u-mgr', position: null }, { id: 'e-ont', name: 'Ont Online', userId: 'u-ont', position: 'online_sale' },
    { id: 'e-sal', name: 'Sak Sales', userId: 'u-sal', position: 'sales' }, { id: 'e-gone', name: 'Gon Left', position: 'sales', isActive: false },
  ],
  metaAsset: [
    { kind: 'whatsapp_number', metaId: NUMBER, parentId: 'waba1', name: 'Sales line', label: null, enabled: true, visible: true },
    { kind: 'page', metaId: PAGE, name: 'Test Page', label: null, enabled: true, visible: true },
    { kind: 'instagram', metaId: INSTA, parentId: PAGE, name: 'test.insta', label: null, enabled: true, visible: true },
  ],
};
export const as = (id: string) => { const u = PEOPLE.user.find((x) => x.id === id)!; return { ...u, activeRole: u.role } as any; };

export function world(seed: Record<string, Record<string, unknown>[]> = {}, opts: { scopes?: string[]; env?: Record<string, string>; ai?: boolean } = {}) {
  const db = new MemoryDb({ ...PEOPLE, ...seed });
  const prisma = db as any;
  const sent = { line: [] as { to: string; text: string }[], lineFrom: [] as { token: string; to: string; text: string }[], notices: [] as { event: string; users: string[]; title: string; link?: string }[], changed: [] as (string | undefined)[] };
  const settled: Promise<unknown>[] = [];
  const audit = { log: (userId: string | undefined, action: string, entity: string, entityId?: string, metadata?: unknown) => { const p = db.auditLog.create({ data: { userId: userId ?? null, action, entity, entityId: entityId ?? null, metadata: metadata ?? null } }); settled.push(p); return p; } } as any;
  const outbox = { emit: async (event: string, users: string[], m: { title: string; link?: string }) => { sent.notices.push({ event, users, title: m.title, link: m.link }); return users.length; } } as any;
  const customers = { update: async (id: string, data: object) => db.customerLead.update({ where: { id }, data }) } as any;
  const line = {
    enabled: true, token: 'line-token', fails: '', pushText: async (to: string, text: string) => { if (line.fails) return false; sent.line.push({ to, text }); return true; }, takeLastError: () => line.fails, getProfile: async () => null,
    getBotInfo: async () => ({ userId: `U${'0'.repeat(32)}`, displayName: 'Agency Care' }),
    pushTextWithToken: async (token: string, to: string, text: string) => { if (line.fails) return false; sent.lineFrom.push({ token, to, text }); return true; },
  } as any;
  const conn = {
    version: 'v25.0', profile: {} as Record<string, unknown>, templates: [] as unknown[],
    grantedScopes: async () => opts.scopes ?? ['pages_messaging', 'instagram_manage_messages'], systemToken: async () => 'system-token',
    read: async () => ({ ok: true, body: conn.profile }), readAll: async () => ({ ok: true, rows: conn.templates }),
  } as any;
  const bytes = new Map<string, Buffer>();
  const storage = { savePrivate: async (f: { buffer: Buffer }, prefix: string) => { const path = `${prefix}/${bytes.size + 1}`; bytes.set(path, f.buffer); return { path }; }, getPrivate: async (p: string) => ({ buffer: bytes.get(p)! }) } as any;
  const notif = { createInAppFor: async (event: string, userId: string, title: string, _body: string, _type: string, link: string) => { sent.notices.push({ event, users: [userId], title, link }); } } as any;
  const config = { get: (k: string) => (opts.ai && k === 'GEMINI_API_KEY' ? 'ai-key' : undefined) } as any;

  const lineAccounts = new LineAccountService(prisma, audit, line);
  const intake = new InboxIntakeService(prisma, { emitChange: (_: string, meta?: { conversationId: string }) => sent.changed.push(meta?.conversationId) } as any, line, lineAccounts);
  const tasks = new TaskService(prisma, config, {} as any, audit, {} as any, notif, {} as any);
  const wa = new MetaWhatsAppService(prisma, audit, conn, tasks, intake);
  const dm = new MetaMessagingService(prisma, conn, intake);
  const online = new OnlineSaleService(prisma, outbox, audit, customers);
  const files = new InboxFileService(prisma, storage, line, wa, intake, lineAccounts);
  const rio = new InboxRespondIoService(prisma, intake);
  const visibility = new WorkVisibilityService(prisma);
  const spaces = new InboxSpaceService(prisma, online, new CustomerSightService(prisma, visibility), visibility);
  const inbox = new InboxService(prisma, config, audit, outbox, online, customers, tasks, line, conn, wa, dm, intake, files, rio, spaces, lineAccounts);
  const board = new InboxBoardService(prisma, online, inbox, intake, rio, spaces);
  const history = new InboxHistoryService(prisma, spaces);
  return { db, sent, line, conn, bytes, intake, rio, tasks, wa, dm, online, files, inbox, board, history, spaces, audit, lineAccounts, settle: async () => { await Promise.all(settled); } };
}

const HOUR = 3600_000;
export const ago = (hours: number) => new Date(Date.now() - hours * HOUR);

/** A chat as the channels leave it, with one message from them an hour ago. */
export function chat(id: string, x: Record<string, unknown> = {}) {
  return { id, channel: 'line', accountId: 'line', contactId: `U-${id}`, name: `Person ${id}`, lastAt: ago(1), lastInAt: ago(1), lastText: 'Hello', lastDirection: 'in', ...x };
}
