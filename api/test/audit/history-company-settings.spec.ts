import { auditChanges, auditQuietly, readBefore, AUDIT_TEXT_MAX } from '../../src/audit/audit-changes';
import { describeAudit } from '../../src/audit-logs/describe-audit.rules';
import { CompanyDocumentsService } from '../../src/company-documents/company-documents.service';
import { AttachmentsService } from '../../src/attachments/attachments.service';
import { MeetingsService } from '../../src/meetings/meetings.service';
import { RegulationService } from '../../src/regulation/regulation.service';
import { AnnouncementService } from '../../src/announcement/announcement.service';
import { HelpRequestService } from '../../src/help-request/help-request.service';
import { TaskService } from '../../src/task/task.service';
import { TagService } from '../../src/tag/tag.service';
import { WorkflowService } from '../../src/workflow/workflow.service';
import { BroadcastController } from '../../src/broadcast/broadcast.controller';
import { LineContactService } from '../../src/line-contact/line-contact.service';
import { LineRichMenuController } from '../../src/line-rich-menu/line-rich-menu.controller';
import { DailyComplianceService } from '../../src/daily-compliance/daily-compliance.service';
import { SmartNotificationService } from '../../src/notification/smart-notification.service';
import { OutboxService } from '../../src/notification-outbox/outbox.service';
import { AuthService } from '../../src/auth/auth.service';
import { DocsService, docHistoryLine } from '../../src/docs/docs.service';
import { NOTIFICATION_EVENTS } from '../../src/notification-outbox/events';
import { PAGE_RULES, linkOf, pageEntityOf } from '../../../web/src/utils/activityHistory';

/**
 * History for the company, management and settings pages (owner, 2026-11-30, finished 2026-12-01).
 *
 * What he asked: "add here and in every page in the system - history activities logs - the running
 * list of all our staff activities, updates ... whom edit information or add new information".
 * #471 put the History button on every page; on 1 Dec about 25 modules still wrote NO audit row, so
 * their History was empty.
 *
 * What was wrong in this area:
 *   - Broadcasts, workflow templates and workflows, the LINE rich menu, LINE/Telegram/WhatsApp/WeCom
 *     links, the Notification Center switches and templates, per-role notification defaults, each
 *     person's own notification choices, the daily compliance settings, LINE contact classification
 *     and the Docs (MPA/SVA) documents wrote nothing to the shared audit log. Nobody could see who
 *     switched a notification off for the whole company.
 *   - Company Documents and Meetings: a file added to a document wrote nothing; a removed file was
 *     written as `attachment`, which neither page asks for.
 *   - Edits that were audited said little: a task edit listed every field the form re-sent (so a
 *     quick edit read as "changed everything"), a meeting edit listed field names with no values,
 *     a tag edit had no change list, deleting a regulation or an announcement recorded no title.
 *
 * What this proves, module by module: one write = one row with the right entity, action and id;
 * an edit carries only the fields that changed, before and after; a failing audit never fails the
 * write; no secret, file path, signature, message text or contact detail goes into the payload; and
 * each page opens its History on the entities written here. Negative cases throughout.
 */

type Call = [string | undefined, string, string, string | undefined, Record<string, unknown>];
function recorder() {
  const calls: Call[] = [];
  return { calls, audit: { log: jest.fn(async (...a: unknown[]) => { calls.push(a as Call); }) } };
}
/** An audit service that blows up - synchronously, the worst case. */
const brokenAudit = { log: jest.fn(() => { throw new Error('audit down'); }) };
const MANAGER = { id: 'u-boss', role: 'manager', activeRole: 'manager', name: 'Boss' } as never;
const ADMIN = { id: 'u-admin', role: 'admin', activeRole: 'admin', name: 'Admin' } as never;
const flush = () => new Promise((r) => setImmediate(r));

describe('the shared helpers', () => {
  it('auditChanges keeps only the fields that changed, before and after', () => {
    const d = auditChanges({ title: 'A', category: 'sop', description: 'same' }, { title: 'B', category: 'sop', description: 'same' });
    expect(d).toEqual({ changes: ['title'], before: { title: 'A' }, after: { title: 'B' } });
  });

  it('a field the edit did not send is not a change (negative)', () => {
    expect(auditChanges({ title: 'A', category: 'sop' }, { title: 'A' }).changes).toEqual([]);
    expect(auditChanges({ title: 'A' }, { title: undefined }).changes).toEqual([]);
  });

  it('dates and lists compare by value; long text is clipped; lengthOnly never copies the words', () => {
    expect(auditChanges({ d: new Date('2026-12-01T00:00:00Z') }, { d: new Date('2026-12-01T00:00:00Z') }).changes).toEqual([]);
    expect(auditChanges({ ids: ['b', 'a'] }, { ids: ['a', 'b'] }).changes).toEqual([]);
    const long = 'x'.repeat(500);
    expect(String(auditChanges({ t: '' }, { t: long }).after.t).length).toBeLessThanOrEqual(AUDIT_TEXT_MAX + 3);
    const secretMinutes = 'the customer Khun Somchai 081-234-5678 said ...';
    const m = auditChanges({ minutes: null }, { minutes: secretMinutes }, { lengthOnly: ['minutes'] });
    expect(m.after.minutes).toBe(`${secretMinutes.length} characters`);
    expect(JSON.stringify(m)).not.toContain('081');
  });

  it('omit drops a field entirely, not even its name', () => {
    expect(auditChanges({ token: 'a' }, { token: 'b', x: 1 }, { omit: ['token'] })).toEqual({ changes: ['x'], before: { x: null }, after: { x: 1 } });
  });

  it('auditQuietly swallows a synchronous throw and a rejected promise', async () => {
    expect(() => auditQuietly(() => { throw new Error('x'); })).not.toThrow();
    expect(() => auditQuietly(() => Promise.reject(new Error('x')))).not.toThrow();
    await flush();
  });

  it('readBefore gives null when the read fails, so the write still happens', async () => {
    await expect(readBefore(() => { throw new TypeError('findUnique is not a function'); })).resolves.toBeNull();
    await expect(readBefore(async () => { throw new Error('db'); })).resolves.toBeNull();
    await expect(readBefore(async () => ({ a: 1 }))).resolves.toEqual({ a: 1 });
  });

  it('the rows read as sentences on the History drawer', () => {
    expect(describeAudit('update', 'notification_setting', { name: 'LINE (all messages)', changes: ['isEnabled'], before: { isEnabled: true }, after: { isEnabled: false }, note: 'turned off' }))
      .toBe('Updated notification setting LINE (all messages) - isEnabled: true to false - turned off');
    expect(describeAudit('update', 'company_document', { note: 'added the file sop.pdf' })).toBe('Updated a company document - added the file sop.pdf');
  });
});

// ─── Company documents and their files ─────────────────────────────────────────
describe('Company Documents', () => {
  const doc = { id: 'd1', title: 'Q4 target', category: 'target', description: 'old', createdById: 'u1', deletedAt: null, createdAt: new Date(), updatedAt: new Date() };
  const make = (audit: unknown) => {
    const db = {
      companyDocument: { findUnique: jest.fn(async () => doc), update: jest.fn(async ({ data }: { data: object }) => ({ ...doc, ...data })) },
      user: { findMany: jest.fn(async () => []) },
    };
    return new CompanyDocumentsService(db as never, audit as never, { filesFor: async () => new Map() } as never);
  };

  it('an edit writes one row with only the changed field, before and after', async () => {
    const { calls, audit } = recorder();
    await make(audit).update(MANAGER, 'd1', { title: 'Q4 target', category: 'target', description: 'new' });
    expect(calls).toHaveLength(1);
    expect(calls[0].slice(0, 4)).toEqual(['u-boss', 'update', 'company_document', 'd1']);
    expect(calls[0][4]).toMatchObject({ changes: ['description'], before: { description: 'old' }, after: { description: 'new' } });
  });

  it('a save that changes nothing writes nothing (negative)', async () => {
    const { calls, audit } = recorder();
    await make(audit).update(MANAGER, 'd1', { title: 'Q4 target' });
    expect(calls).toEqual([]);
  });

  it('a broken audit log does not fail the edit', async () => {
    await expect(make(brokenAudit).update(MANAGER, 'd1', { title: 'New title' })).resolves.toMatchObject({ id: 'd1' });
  });

  describe('its files are in the document History', () => {
    const FILE = { id: 'f1', entity: 'company_document', entityId: 'd1', path: 'attachments/company_document/secret-path.pdf', name: 'sop.pdf', contentType: 'application/pdf', size: 10, uploadedById: 'u-other', createdAt: new Date() };
    const db = (file = FILE) => ({
      companyDocument: { findUnique: jest.fn(async () => ({ deletedAt: null })) },
      meeting: { findUnique: jest.fn(async () => ({ deletedAt: null })) },
      visitPlan: { findUnique: jest.fn(async () => null) },
      employee: { findFirst: jest.fn(async () => null) },
      attachment: {
        findUnique: jest.fn(async () => file), count: jest.fn(async () => 0),
        create: jest.fn(async () => file), delete: jest.fn(async () => ({})),
      },
    });
    const storage = { savePrivate: jest.fn(async () => ({ path: FILE.path })) };
    const upload = { buffer: Buffer.from('x'), originalname: 'sop.pdf', mimetype: 'application/pdf', size: 10 };

    it('adding a file is one row on the document, with the file name and never its stored path', async () => {
      const { calls, audit } = recorder();
      await new AttachmentsService(db() as never, storage as never, audit as never).add({ userId: 'u-boss', role: 'manager' }, 'company_document', 'd1', upload);
      expect(calls).toHaveLength(1);
      expect(calls[0].slice(0, 4)).toEqual(['u-boss', 'update', 'company_document', 'd1']);
      expect(calls[0][4]).toMatchObject({ fileAdded: 'sop.pdf' });
      expect(JSON.stringify(calls[0])).not.toContain('secret-path');
    });

    it('removing a file from a meeting is one row on the meeting', async () => {
      const { calls, audit } = recorder();
      await new AttachmentsService(db({ ...FILE, entity: 'meeting', entityId: 'm1' }) as never, storage as never, audit as never).remove({ userId: 'u-boss', role: 'manager' }, 'f1');
      expect(calls).toHaveLength(1);
      expect(calls[0].slice(0, 4)).toEqual(['u-boss', 'update', 'meeting', 'm1']);
      expect(calls[0][4]).toMatchObject({ fileRemoved: 'sop.pdf' });
    });

    it('a broken audit log does not fail the upload', async () => {
      await expect(new AttachmentsService(db() as never, storage as never, brokenAudit as never).add({ userId: 'u-boss', role: 'manager' }, 'company_document', 'd1', upload)).resolves.toMatchObject({ id: 'f1' });
    });
  });
});

// ─── Meetings ──────────────────────────────────────────────────────────────────
describe('Meetings', () => {
  const meeting = { id: 'm1', type: 'weekly', title: 'Weekly', meetingDate: new Date('2026-12-01T00:00:00Z'), startTime: '09:00', attendeeIds: [], agenda: null, minutes: 'old words', deletedAt: null };
  it('an edit says which fields changed with their values; the minutes by length only', async () => {
    const { calls, audit } = recorder();
    const db = { meeting: { findUnique: jest.fn(async () => meeting), update: jest.fn(async () => meeting) } };
    const svc = new MeetingsService(db as never, audit as never);
    jest.spyOn(svc, 'get').mockResolvedValue({} as never);
    await svc.update(MANAGER, 'm1', { title: 'Weekly sales', startTime: '09:00', minutes: 'Khun Somchai agreed to 081-111-2222' });
    expect(calls).toHaveLength(1);
    expect(calls[0].slice(0, 4)).toEqual(['u-boss', 'update', 'meeting', 'm1']);
    const meta = calls[0][4] as { changes: string[]; before: Record<string, unknown>; after: Record<string, unknown> };
    expect(meta.changes.sort()).toEqual(['minutes', 'title']);
    expect(meta.after.title).toBe('Weekly sales');
    expect(JSON.stringify(meta)).not.toContain('081-111');
  });
});

// ─── Regulations and announcements ─────────────────────────────────────────────
describe('Regulations and company news', () => {
  const realtime = { emitChange: jest.fn() };

  it('deleting a regulation records its title', async () => {
    const { calls, audit } = recorder();
    const db = { regulation: { findUnique: jest.fn(async () => ({ id: 'r1', title: 'Dress code', category: 'hr' })), update: jest.fn(async () => ({})) } };
    await new RegulationService(db as never, audit as never, realtime as never, {} as never, {} as never, {} as never, {} as never, {} as never).remove(ADMIN, 'r1');
    expect(calls).toEqual([['u-admin', 'delete', 'regulation', 'r1', expect.objectContaining({ title: 'Dress code' })]]);
  });

  const annDb = () => ({
    announcement: { findUnique: jest.fn(async () => ({ title: 'Year-end party', category: 'event', status: 'published', authorId: 'u-boss' })), delete: jest.fn(async () => ({})) },
    announcementRead: { upsert: jest.fn(async () => ({})) },
    announcementInteraction: { create: jest.fn(async () => ({})), findFirst: jest.fn(async () => null), delete: jest.fn() },
  });
  const ann = (db: unknown, audit: unknown) => new AnnouncementService(db as never, audit as never, realtime as never, { createInAppFor: jest.fn(async () => true) } as never, {} as never, {} as never, {} as never);

  it('deleting an announcement (a hard delete) still records what it was', async () => {
    const { calls, audit } = recorder();
    await ann(annDb(), audit).remove(ADMIN, 'a1');
    expect(calls).toEqual([['u-admin', 'delete', 'announcement', 'a1', expect.objectContaining({ title: 'Year-end party' })]]);
  });

  it('acknowledging is recorded; a comment is recorded without its words; a like is not (negative)', async () => {
    const { calls, audit } = recorder();
    const svc = ann(annDb(), audit);
    const kate = { id: 'u-kate', role: 'sales', name: 'Kate' } as never;
    await svc.acknowledge(kate, 'a1');
    await svc.interact(kate, 'a1', 'comment', 'call me on 089-999-0000');
    await svc.interact(kate, 'a1', 'like');
    expect(calls.map((c) => [c[0], c[1], c[2], c[3], c[4].note])).toEqual([
      ['u-kate', 'update', 'announcement', 'a1', 'acknowledged'],
      ['u-kate', 'update', 'announcement', 'a1', 'commented'],
    ]);
    expect(JSON.stringify(calls)).not.toContain('089-999');
  });
});

// ─── Help requests ─────────────────────────────────────────────────────────────
describe('Help requests', () => {
  it('a comment is one row naming the request, never the words', async () => {
    const { calls, audit } = recorder();
    const db = {
      helpRequest: { findUnique: jest.fn(async () => ({ id: 'h1', subject: 'Printer broken', requesterId: 'u-kate', acceptedById: 'u-it', status: 'accepted' })) },
      helpRequestEvent: { create: jest.fn(async () => ({})) },
    };
    const svc = new HelpRequestService(db as never, audit as never, { emitChange: jest.fn() } as never, {} as never, {} as never, {} as never, {} as never);
    (svc as unknown as { notifyUsers: jest.Mock }).notifyUsers = jest.fn(async () => undefined);
    await svc.comment({ id: 'u-kate', role: 'sales', name: 'Kate' } as never, 'h1', 'my password is hunter2');
    expect(calls).toEqual([['u-kate', 'update', 'help_request', 'h1', { title: 'Printer broken', note: 'commented' }]]);
    expect(JSON.stringify(calls)).not.toContain('hunter2');
  });
});

// ─── Tasks (#466 edits on /tasks) ──────────────────────────────────────────────
describe('Tasks edited on /tasks', () => {
  const task = {
    id: 't1', title: 'Call agency', description: null, status: 'pending', priority: 'medium', tag: null, reason: null,
    customerName: null, dueDate: new Date('2026-12-05T00:00:00Z'), assignedToId: 'e-boss', assigneeIds: ['e-boss'],
    createdById: 'u-boss', type: 'manual', agencyId: null, workflowInstanceId: null, workflowStep: null, startedAt: null,
    assignedTo: { teamId: null },
  };
  const make = (audit: unknown) => {
    const db = {
      task: { findUnique: jest.fn(async () => task), update: jest.fn(async ({ data }: { data: object }) => ({ ...task, ...data })) },
      employee: { findFirst: jest.fn(async () => ({ id: 'e-boss', teamId: null })) },
    };
    return new TaskService(db as never, { get: () => undefined } as never, {} as never, audit as never, {} as never, {} as never, {} as never);
  };

  it('a quick edit that re-sends the same values writes no row (negative)', async () => {
    const { calls, audit } = recorder();
    await make(audit).update(MANAGER, 't1', { title: 'Call agency', priority: 'medium', dueDate: '2026-12-05' } as never);
    expect(calls).toEqual([]);
  });

  it('a real change is one row with that field only, before and after', async () => {
    const { calls, audit } = recorder();
    await make(audit).update(MANAGER, 't1', { title: 'Call agency', priority: 'high' } as never);
    expect(calls).toHaveLength(1);
    expect(calls[0].slice(0, 4)).toEqual(['u-boss', 'update', 'task', 't1']);
    expect(calls[0][4]).toMatchObject({ title: 'Call agency', changes: ['priority'], before: { priority: 'medium' }, after: { priority: 'high' } });
    // the drawer can read it as one sentence
    expect(describeAudit('update', 'task', calls[0][4])).toBe('Updated task Call agency - priority: medium to high');
  });

  it('a broken audit log does not fail the edit', async () => {
    await expect(make(brokenAudit).update(MANAGER, 't1', { priority: 'high' } as never)).resolves.toMatchObject({ priority: 'high' });
  });
});

// ─── Tags ──────────────────────────────────────────────────────────────────────
describe('Tags', () => {
  it('a colour change records the colour only', async () => {
    const { calls, audit } = recorder();
    const before = { id: 'g1', key: 'vip', label: 'VIP', color: '#111111', scope: 'both', isActive: true, sortOrder: 0 };
    const db = {
      tag: {
        findUnique: jest.fn(async () => before), update: jest.fn(async () => ({})),
        findUniqueOrThrow: jest.fn(async () => ({ ...before, color: '#222222' })),
      },
    };
    await new TagService(db as never, audit as never).update('g1', { color: '#222222' } as never, 'u-boss');
    expect(calls).toHaveLength(1);
    expect(calls[0][4]).toMatchObject({ name: 'VIP', changes: ['color'], before: { color: '#111111' }, after: { color: '#222222' } });
  });
});

// ─── Workflows ─────────────────────────────────────────────────────────────────
describe('Workflows', () => {
  const tpl = { id: 'w1', name: 'Onboard agency', category: 'agency', description: null, isActive: true, steps: [{ title: 'Call' }, { title: 'Visit' }] };
  const db = () => ({
    workflowTemplate: {
      create: jest.fn(async ({ data }: { data: object }) => ({ id: 'w1', ...data })), findUnique: jest.fn(async () => tpl),
      update: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({ ...tpl, ...Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined)) })),
    },
    workflowInstance: { findUnique: jest.fn(async () => ({ id: 'i1', name: 'Onboard ABC' })), delete: jest.fn(async () => ({})) },
    task: { deleteMany: jest.fn(async () => ({ count: 2 })), updateMany: jest.fn(async () => ({ count: 1 })) },
  });
  const make = (d: unknown, audit: unknown) => new WorkflowService(d as never, {} as never, {} as never, {} as never, audit as never);

  it('template created, renamed and deleted: one row each, by the person', async () => {
    const { calls, audit } = recorder();
    const svc = make(db(), audit);
    await svc.createTemplate('u-boss', { name: 'Onboard agency', steps: [{ title: 'Call' } as never] });
    await svc.updateTemplate('w1', { name: 'Onboard new agency' }, 'u-boss');
    await svc.deleteTemplate('w1', 'u-boss');
    expect(calls.map((c) => c.slice(0, 4))).toEqual([
      ['u-boss', 'create', 'workflow_template', 'w1'],
      ['u-boss', 'update', 'workflow_template', 'w1'],
      ['u-boss', 'delete', 'workflow_template', 'w1'],
    ]);
    expect(calls[1][4]).toMatchObject({ changes: ['name'], before: { name: 'Onboard agency' }, after: { name: 'Onboard new agency' } });
  });

  it('a template whose steps were edited records "steps", not the steps themselves', async () => {
    const { calls, audit } = recorder();
    await make(db(), audit).updateTemplate('w1', { steps: [{ title: 'Call' }, { title: 'Meet' }] as never }, 'u-boss');
    expect(calls[0][4]).toMatchObject({ changes: ['steps'] });
    expect(JSON.stringify(calls[0][4])).not.toContain('Meet');
  });

  it('cancelling a running workflow is recorded with what it removed', async () => {
    const { calls, audit } = recorder();
    await make(db(), audit).deleteInstance('i1', 'u-boss');
    expect(calls).toEqual([['u-boss', 'delete', 'workflow_instance', 'i1', { name: 'Onboard ABC', removedTasks: 2, keptCompletedTasks: 1 }]]);
  });

  it('a broken audit log does not fail the template', async () => {
    await expect(make(db(), brokenAudit).createTemplate('u-boss', { name: 'x', steps: [] })).resolves.toMatchObject({ id: 'w1' });
  });
});

// ─── Broadcast and LINE contacts ───────────────────────────────────────────────
describe('Broadcast', () => {
  const bc = { id: 'b1', title: 'Year-end promo', type: 'promotion', audienceType: 'agency', status: 'draft', content: 'Hello', recipientIds: ['e1'], sentCount: 0 };
  const db = () => {
    const rows = {
      broadcast: {
        create: jest.fn(async () => bc), findUnique: jest.fn(async () => bc), findUniqueOrThrow: jest.fn(async () => bc),
        update: jest.fn(async ({ data }: { data: object }) => ({ ...bc, ...data })), delete: jest.fn(async () => bc),
        updateMany: jest.fn(async () => ({ count: 1 })), // the status allowed it
      },
      broadcastLog: { create: jest.fn(async () => ({})) },
      broadcastTemplate: { create: jest.fn(async () => ({ id: 'bt1', name: 'Promo', type: 'promotion' })) },
    };
    return { ...rows, $transaction: async (work: (tx: typeof rows) => unknown) => work(rows) };
  };
  const sender = { sendBroadcast: jest.fn(async () => ({ ok: true, sentCount: 40, failedCount: 2, status: 'sent' })) };

  it('every action is one row by the person who did it', async () => {
    const { calls, audit } = recorder();
    const rows = db();
    const ctl = new BroadcastController(rows as never, sender as never, {} as never, audit as never);
    await ctl.create({ title: 'Year-end promo' } as never, 'u-ann');
    await ctl.update('b1', { title: 'Year-end promo', content: 'Hello again, call 081-000-0000' } as never, 'u-ann');
    await ctl.approve('b1', 'u-boss');
    await ctl.reject('b1', 'wrong price', 'u-boss');
    await ctl.cancel('b1', 'u-ann');
    await ctl.send('b1', 'u-ann');
    await ctl.remove('b1', 'u-ann');
    await ctl.createTemplate({ name: 'Promo' } as never, 'u-ann');
    expect(calls.map((c) => c.slice(0, 4))).toEqual([
      ['u-ann', 'create', 'broadcast', 'b1'],
      ['u-ann', 'update', 'broadcast', 'b1'],
      ['u-boss', 'approve', 'broadcast', 'b1'],
      ['u-boss', 'update', 'broadcast', 'b1'],
      ['u-ann', 'update', 'broadcast', 'b1'],
      ['u-ann', 'update', 'broadcast', 'b1'],
      ['u-ann', 'delete', 'broadcast', 'b1'],
      ['u-ann', 'create', 'broadcast_template', 'bt1'],
    ]);
    // the edit: only the content changed, and by length - the message itself is not copied
    expect(calls[1][4]).toMatchObject({ changes: ['content'] });
    expect(JSON.stringify(calls[1][4])).not.toContain('081-000');
    expect(calls[3][4]).toMatchObject({ reason: 'wrong price' });
    expect(calls[5][4]).toMatchObject({ note: 'sent now', sentCount: 40, failedCount: 2 });
  });

  it('a broken audit log does not fail the broadcast', async () => {
    const ctl = new BroadcastController(db() as never, sender as never, {} as never, brokenAudit as never);
    await expect(ctl.create({ title: 'x' } as never, 'u-ann')).resolves.toMatchObject({ id: 'b1' });
  });

  it('classifying a LINE contact records the type and ids, never a name or number', async () => {
    const { calls, audit } = recorder();
    const d = { lineContact: { findUnique: jest.fn(async () => ({ id: 'c1' })) } };
    const svc = new LineContactService(d as never, {} as never, audit as never);
    (svc as unknown as { ensureRole: jest.Mock }).ensureRole = jest.fn(async () => undefined);
    (svc as unknown as { detail: jest.Mock }).detail = jest.fn(async () => ({ displayName: 'Khun A', phone: '0812345678' }));
    await svc.addRole(MANAGER, 'c1', { contactType: 'customer', customerLeadId: 'cl1' });
    expect(calls).toEqual([['u-boss', 'update', 'line_contact', 'c1', expect.objectContaining({ contactType: 'customer', customerLeadId: 'cl1' })]]);
    expect(JSON.stringify(calls)).not.toMatch(/Khun A|0812345678/);
  });
});

// ─── LINE rich menu and the person's own messaging links ───────────────────────
describe('LINE rich menu and connections', () => {
  it('publishing, syncing and taking down a menu are recorded; a sync already running is not (negative)', async () => {
    const { calls, audit } = recorder();
    const svc = {
      publish: jest.fn(async () => ({ audience: 'staff', richMenuId: 'rm-new', replaced: 'rm-old' })),
      reconcile: jest.fn().mockResolvedValueOnce({ linked: 3, unlinked: 1, skipped: 0 }).mockResolvedValueOnce({ skipped: 'already running' }),
      remove: jest.fn(async () => ({ audience: 'staff', removed: true })),
    };
    const ctl = new LineRichMenuController(svc as never, audit as never);
    await ctl.publish({ id: 'u-boss' } as never, 'staff' as never);
    await ctl.sync({ id: 'u-boss' } as never);
    await ctl.sync({ id: 'u-boss' } as never);
    await ctl.remove('staff' as never, { id: 'u-boss' } as never);
    expect(calls.map((c) => c.slice(0, 4))).toEqual([
      ['u-boss', 'update', 'line_rich_menu', 'staff'],
      ['u-boss', 'update', 'line_rich_menu', 'sync'],
      ['u-boss', 'delete', 'line_rich_menu', 'staff'],
    ]);
  });

  it('unlinking LINE is recorded on the employee, without the LINE user id', async () => {
    const { calls, audit } = recorder();
    const db = {
      user: { findUnique: jest.fn(async () => ({ id: 'u-kate', employee: { id: 'e-kate' } })) },
      employee: { findUnique: jest.fn(async () => ({ lineUserId: 'U1234567890abcdef' })), update: jest.fn(async () => ({})) },
    };
    const auth = new AuthService(db as never, {} as never, {} as never, { refreshFor: jest.fn(async () => undefined) } as never, audit as never);
    await auth.unlinkLine('u-kate');
    expect(calls).toEqual([['u-kate', 'delete', 'messaging_link', 'e-kate', expect.objectContaining({ channel: 'LINE' })]]);
    expect(JSON.stringify(calls)).not.toContain('U1234567890abcdef');
  });
});

// ─── Notification switches, role defaults, personal choices, daily compliance ──
describe('Notification settings', () => {
  const gate = { invalidate: jest.fn(), isOn: jest.fn(async () => true) };
  const smart = (db: unknown, audit: unknown) => new SmartNotificationService(db as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never, gate as never, audit as never);

  it('switching a notification off for everyone: who, which one, before and after', async () => {
    const { calls, audit } = recorder();
    const db = { notificationSetting: { findUnique: jest.fn(async () => ({ notifType: 'confirm_appointment', isEnabled: true })), update: jest.fn(async () => ({})) } };
    await smart(db, audit).updateSetting('confirm_appointment', { isEnabled: false }, 'u-admin');
    expect(calls).toHaveLength(1);
    expect(calls[0].slice(0, 4)).toEqual(['u-admin', 'update', 'notification_setting', 'confirm_appointment']);
    expect(calls[0][4]).toMatchObject({
      name: 'Appointment Reminders (1 day / 2 h / 30 min)', note: 'turned off',
      changes: ['isEnabled'], before: { isEnabled: true }, after: { isEnabled: false },
    });
  });

  it('saving the same state again writes nothing (negative); a broken audit log does not fail the switch', async () => {
    const { calls, audit } = recorder();
    const db = { notificationSetting: { findUnique: jest.fn(async () => ({ isEnabled: true })), update: jest.fn(async () => ({ ok: 1 })) } };
    await smart(db, audit).updateSetting('confirm_appointment', { isEnabled: true }, 'u-admin');
    expect(calls).toEqual([]);
    await expect(smart(db, brokenAudit).updateSetting('confirm_appointment', { isEnabled: false }, 'u-admin')).resolves.toEqual({ ok: 1 });
  });

  it('a role default set and cleared: one row each, the three ticks only', async () => {
    const { calls, audit } = recorder();
    const key = NOTIFICATION_EVENTS[0].key;
    const db = {
      notificationRoleDefault: {
        findUnique: jest.fn(async () => ({ system: true, line: true, email: false })),
        upsert: jest.fn(async () => ({})), deleteMany: jest.fn(async () => ({ count: 1 })),
      },
    };
    const svc = new OutboxService(db as never, {} as never, {} as never, gate as never, audit as never);
    await svc.setRoleDefault('sales', key, { system: true, line: false, email: false, extra: 'x' } as never, 'u-admin');
    await svc.clearRoleDefault('sales', key, 'u-admin');
    expect(calls.map((c) => c.slice(0, 4))).toEqual([
      ['u-admin', 'update', 'notification_role_default', `sales:${key}`],
      ['u-admin', 'delete', 'notification_role_default', `sales:${key}`],
    ]);
    expect(calls[0][4]).toMatchObject({ changes: ['line'], before: { line: true }, after: { line: false } });
    expect(JSON.stringify(calls[0][4])).not.toContain('extra');
  });

  it('a person changing their own choice is recorded as theirs', async () => {
    const { calls, audit } = recorder();
    const key = NOTIFICATION_EVENTS[0].key;
    const db = { notificationUserPref: { findUnique: jest.fn(async () => null), upsert: jest.fn(async () => ({})) } };
    await new OutboxService(db as never, {} as never, {} as never, gate as never, audit as never).setUserPref('u-boss', 'manager', key, { system: true, line: true, email: false });
    expect(calls).toHaveLength(1);
    expect(calls[0].slice(0, 4)).toEqual(['u-boss', 'update', 'notification_user_pref', key]);
  });

  it('daily compliance settings: switching the check on is recorded with before and after', async () => {
    const { calls, audit } = recorder();
    const db = { dailyPlanningComplianceSetting: { findUnique: jest.fn(async () => ({ id: 'singleton', enabled: false, minSales: 3 })), upsert: jest.fn(async () => ({ id: 'singleton', enabled: true })) } };
    const svc = new DailyComplianceService(db as never, {} as never, {} as never, {} as never, audit as never);
    await svc.updateSettings({ enabled: true, minSales: 3 }, 'u-boss');
    expect(calls).toEqual([['u-boss', 'update', 'daily_compliance_settings', 'singleton', expect.objectContaining({ changes: ['enabled'], before: { enabled: false }, after: { enabled: true } })]]);
  });
});

// ─── Docs (MPA / SVA documents) ────────────────────────────────────────────────
describe('Docs', () => {
  it('each action of the document trail becomes one readable History line', () => {
    expect(docHistoryLine('create', { docNumber: 'MPA-2026-12-001', docType: 'mpa' })).toEqual({ action: 'create', meta: { code: 'MPA-2026-12-001', docType: 'mpa' } });
    expect(docHistoryLine('status_change', { from: 'review', to: 'approved' }).action).toBe('approve');
    expect(docHistoryLine('employee_sign').meta).toEqual({ note: 'signed as employee' });
    expect(docHistoryLine('row_deleted', { rowId: 'r1' }).meta).toEqual({ note: 'deleted a row' });
  });

  it('a signature is recorded as signed - the signature image never reaches either log', async () => {
    const { calls, audit } = recorder();
    const trail: unknown[] = [];
    const db = {
      documentRecord: { findUnique: jest.fn(async () => ({ id: 'doc1', status: 'signing', requiredSigners: ['employee', 'supervisor'] })), update: jest.fn() },
      docSignature: { findFirst: jest.fn(async () => null), create: jest.fn(async () => ({ id: 's1' })), findMany: jest.fn(async () => [{ signerType: 'employee' }]) },
      docAuditLog: { create: jest.fn(async (a: unknown) => { trail.push(a); return {}; }) },
    };
    await new DocsService(db as never, audit as never).addSignature('doc1', 'u-kate', { signerType: 'employee', signatureData: 'data:image/png;base64,SIGNATUREBYTES' });
    expect(calls).toEqual([['u-kate', 'update', 'document_record', 'doc1', { note: 'signed as employee' }]]);
    expect(JSON.stringify([calls, trail])).not.toContain('SIGNATUREBYTES');
  });

  it('rows added on a document are now recorded, by the person', async () => {
    const { calls, audit } = recorder();
    const db = {
      documentRecord: { findUnique: jest.fn(async () => ({ id: 'doc1', status: 'draft' })) },
      docRow: { count: jest.fn(async () => 0), create: jest.fn(async () => ({ id: 'row1' })) },
      docAuditLog: { create: jest.fn(async () => ({})) },
    };
    await new DocsService(db as never, audit as never).addRow('doc1', { label: 'Site visit' }, 'u-boss');
    expect(calls).toEqual([['u-boss', 'update', 'document_record', 'doc1', { note: 'added a row' }]]);
  });

  it('a broken document trail does not fail adding a row', async () => {
    const db = { documentRecord: { findUnique: jest.fn(async () => ({ id: 'doc1', status: 'draft' })) }, docRow: { count: jest.fn(async () => 0), create: jest.fn(async () => ({ id: 'row1' })) }, docAuditLog: { create: jest.fn(async () => { throw new Error('down'); }) } };
    await expect(new DocsService(db as never, brokenAudit as never).addRow('doc1', {}, 'u-boss')).resolves.toEqual({ id: 'row1' });
  });
});

// ─── The pages ─────────────────────────────────────────────────────────────────
describe('each page opens its History on the entities written above', () => {
  const on = (p: string) => pageEntityOf(p)?.entities ?? [];
  it.each([
    ['/broadcast', ['broadcast', 'broadcast_template', 'line_contact']],
    ['/workflows', ['workflow_template', 'workflow_instance']],
    ['/docs', ['document_record']],
    ['/line-rich-menu', ['line_rich_menu']],
    ['/line-connection', ['messaging_link']],
    ['/line-link', ['messaging_link']],
    ['/notification-center', ['notification_setting', 'notification_template']],
    ['/notification-settings', ['notification_user_pref']],
    ['/notification-role-defaults', ['notification_role_default']],
    ['/daily-compliance-settings', ['daily_compliance_settings']],
    ['/settings/tags', ['tag']],
  ])('%s', (path, entities) => {
    expect(on(path)).toEqual(entities);
  });

  it('a document opens on that document; its create page does not (negative)', () => {
    expect(pageEntityOf('/docs/doc1')?.record).toEqual({ id: 'doc1', entities: ['document_record'] });
    expect(pageEntityOf('/docs/doc1/print')?.record?.id).toBe('doc1');
    expect(pageEntityOf('/docs/new')?.record).toBeNull();
  });

  it('read-only pages stay on All activity: the settings launcher, the blueprint, the workflow board, the LINE checker', () => {
    for (const p of ['/settings', '/blueprint', '/workflow-board', '/workflow-board/original', '/line-checker', '/notifications']) {
      expect(pageEntityOf(p)).toBeNull();
    }
    // and a look-alike path is not swallowed by the /line rule
    expect(on('/line-checker')).toEqual([]);
  });

  it('entries open the page they belong to', () => {
    expect(linkOf('document_record', 'doc1')).toBe('/docs/doc1');
    expect(linkOf('broadcast', 'b1')).toBe('/broadcast');
    expect(linkOf('notification_setting', 'confirm_appointment')).toBe('/notification-center');
    expect(linkOf('notification_role_default', 'sales:x')).toBe('/notification-role-defaults');
    expect(linkOf('daily_compliance_settings', 'singleton')).toBe('/daily-compliance-settings');
    expect(linkOf('workflow_instance', 'i1')).toBe('/workflows');
    expect(linkOf('line_rich_menu', 'staff')).toBe('/line-rich-menu');
    expect(linkOf('tag', 'g1')).toBe('/settings/tags');
  });

  it('the rules for these pages come before the catch-all "none" rule', () => {
    const idx = (p: string) => PAGE_RULES.findIndex((r) => r.re.test(p));
    const none = PAGE_RULES.findIndex((r) => r.entities.length === 0 && r.re.test('/broadcast'));
    expect(idx('/broadcast')).toBeLessThan(none);
  });
});
