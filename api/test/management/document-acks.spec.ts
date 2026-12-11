import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { CompanyDocumentsService } from '../../src/company-documents/company-documents.service';
import { DocumentAckRemindersService } from '../../src/company-documents/document-ack-reminders.service';
import {
  MAX_DOCUMENT_TAGS, ackCounts, ackReminderRound, documentLink, parseTagInput, tagChanges,
} from '../../src/company-documents/document-tags.rules';
import { NOTIFICATIONS } from '../../src/notification-gate/registry';

/**
 * Management > Documents > Add document (2026-12-10, screenshot 48): "the author can tag people.
 * Tagged people get a notification and must acknowledge the document. The author, and managers,
 * see who has acknowledged and who has not."
 */

const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', ...p), 'utf8');

type Row = Record<string, any>;

const MANAGER = { id: 'u-boss', name: 'Nina', role: 'manager', activeRole: 'manager' } as never;
const SALES = { id: 'u-anna', name: 'Anna', role: 'sales', activeRole: 'sales' } as never;
const OTHER_SALES = { id: 'u-ben', name: 'Ben', role: 'sales', activeRole: 'sales' } as never;

const STAFF: Row[] = [
  { id: 'e-boss', name: 'Nina', userId: 'u-boss', position: 'manager' },
  { id: 'e-anna', name: 'Anna', userId: 'u-anna', position: 'sales' },
  { id: 'e-ben', name: 'Ben', userId: 'u-ben', position: 'sales' },
  { id: 'e-cook', name: 'Cook', userId: null, position: 'staff' },
];
const tag = (employeeId: string, over: Row = {}): Row => ({
  id: `t-${employeeId}`, documentId: 'd1', employeeId, taggedAt: new Date('2026-12-10T03:00:00Z'),
  removedAt: null, acknowledgedAt: null, ackAskedAt: null, remindersSent: [], ...over,
});

describe('the rules', () => {
  it('a list of staff ids, each once; "Must acknowledge" is on or off', () => {
    expect(parseTagInput({ tagIds: [' e-anna', 'e-anna', '', 'e-ben'], requireAck: true })).toEqual({ tagIds: ['e-anna', 'e-ben'], requireAck: true });
    expect(parseTagInput({})).toEqual({});
    expect(parseTagInput({ tagIds: [] })).toEqual({ tagIds: [] });
  });

  it('NEGATIVE - not a list, not text, too many, or a switch that is not on/off', () => {
    expect(() => parseTagInput({ tagIds: 'e-anna' })).toThrow(BadRequestException);
    expect(() => parseTagInput({ tagIds: [1] })).toThrow(/list of staff/);
    expect(() => parseTagInput({ tagIds: Array.from({ length: MAX_DOCUMENT_TAGS + 1 }, (_, i) => `e${i}`) })).toThrow(/Up to/);
    expect(() => parseTagInput({ requireAck: 'yes' })).toThrow(/on or off/);
  });

  it('a save: who is added, who is taken off, and who is told', () => {
    const before = [tag('e-anna'), tag('e-ben')].map((t) => ({ employeeId: t.employeeId, removedAt: null, acknowledgedAt: null }));
    expect(tagChanges(before, ['e-anna', 'e-cook'], true, true)).toEqual({ added: ['e-cook'], removed: ['e-ben'], asked: ['e-cook'] });
  });

  it('the document starts asking: everybody on it who has not acknowledged is asked, not only the new', () => {
    const before = [
      { employeeId: 'e-anna', removedAt: null, acknowledgedAt: null },
      { employeeId: 'e-ben', removedAt: null, acknowledgedAt: new Date() },
    ];
    expect(tagChanges(before, ['e-anna', 'e-ben', 'e-cook'], false, true).asked).toEqual(['e-cook', 'e-anna']);
    // already asking: the people already on it are not told again (NEGATIVE)
    expect(tagChanges(before, ['e-anna', 'e-ben', 'e-cook'], true, true).asked).toEqual(['e-cook']);
  });

  it('somebody taken off and put back is tagged anew; one who acknowledged is not asked again', () => {
    const before = [
      { employeeId: 'e-anna', removedAt: new Date(), acknowledgedAt: null },
      { employeeId: 'e-ben', removedAt: new Date(), acknowledgedAt: new Date() },
    ];
    expect(tagChanges(before, ['e-anna', 'e-ben'], true, true)).toEqual({ added: ['e-anna', 'e-ben'], removed: [], asked: ['e-anna'] });
  });

  it('counts only the people on it now', () => {
    expect(ackCounts([
      { employeeId: 'a', removedAt: null, acknowledgedAt: new Date() },
      { employeeId: 'b', removedAt: null, acknowledgedAt: null },
      { employeeId: 'c', removedAt: new Date(), acknowledgedAt: new Date() },
    ])).toEqual({ tagged: 2, acknowledged: 1 });
  });

  it('reminders on day 1, 3 and 7 after being asked, as Rules & Regulations', () => {
    const asked = new Date('2026-12-10T03:00:00Z');
    const after = (h: number) => new Date(asked.getTime() + h * 3_600_000);
    expect(ackReminderRound(asked, after(23))).toBeNull();
    expect(ackReminderRound(asked, after(24))).toBe('d1');
    expect(ackReminderRound(asked, after(71))).toBe('d1');
    expect(ackReminderRound(asked, after(72))).toBe('d3');
    expect(ackReminderRound(asked, after(24 * 7))).toBe('d7');
    expect(ackReminderRound(asked, after(24 * 30))).toBe('d7');
  });

  it('every message opens the document on the Documents page', () => {
    expect(documentLink('d1')).toBe('/management/documents?open=d1');
  });
});

/** A database for the service: one document and its tags, and every write recorded. */
function make(doc: Row = { id: 'd1', title: 'Q4 SOP', category: 'sop', description: null, requireAck: false, createdById: 'u-boss', createdAt: new Date(), updatedAt: new Date(), deletedAt: null }, tags: Row[] = []) {
  const writes: { op: string; args: Row }[] = [];
  const state = { doc: { ...doc }, tags: tags.map((t) => ({ ...t })) };
  const matches = (t: Row, where: Row) => Object.entries(where).every(([k, v]) => {
    if (v && typeof v === 'object' && 'in' in (v as Row)) return ((v as Row).in as unknown[]).includes(t[k]);
    if (v && typeof v === 'object' && 'not' in (v as Row)) return t[k] !== (v as Row).not;
    return t[k] === v;
  });
  const prisma = {
    employee: {
      findFirst: jest.fn(async (a: Row) => {
        const e = STAFF.find((s) => s.userId === a.where.userId);
        return e ? (a.select?.position ? { position: e.position } : { id: e.id }) : null;
      }),
      findMany: jest.fn(async (a: Row) => STAFF.filter((s) => a.where.id.in.includes(s.id))),
    },
    companyDocument: {
      findUnique: jest.fn(async () => state.doc),
      findMany: jest.fn(async () => [state.doc]),
      count: jest.fn(async () => 0),
      create: jest.fn(async (a: Row) => { writes.push({ op: 'doc.create', args: a }); state.doc = { ...state.doc, id: 'd1', createdAt: new Date(), updatedAt: new Date(), ...a.data }; return state.doc; }),
      update: jest.fn(async (a: Row) => { writes.push({ op: 'doc.update', args: a }); state.doc = { ...state.doc, ...a.data }; return state.doc; }),
    },
    companyDocumentTag: {
      findMany: jest.fn(async (a: Row) => state.tags.filter((t) => matches(t, { ...(a.where.documentId?.in ? { documentId: a.where.documentId } : { documentId: a.where.documentId }), ...(a.where.removedAt === null ? { removedAt: null } : {}) }))),
      findUnique: jest.fn(async (a: Row) => state.tags.find((t) => t.documentId === a.where.documentId_employeeId.documentId && t.employeeId === a.where.documentId_employeeId.employeeId) ?? null),
      createMany: jest.fn(async (a: Row) => { writes.push({ op: 'tag.createMany', args: a }); for (const d of a.data) state.tags.push(tag(d.employeeId, d)); return { count: a.data.length }; }),
      updateMany: jest.fn(async (a: Row) => {
        writes.push({ op: 'tag.updateMany', args: a });
        const hit = state.tags.filter((t) => matches(t, a.where));
        for (const t of hit) Object.assign(t, a.data);
        return { count: hit.length };
      }),
    },
    user: { findMany: jest.fn(async () => [{ id: 'u-boss', name: 'Nina' }]) },
  };
  const audit = { log: jest.fn(async () => undefined) };
  const attachments = { filesFor: jest.fn().mockResolvedValue(new Map()) };
  const notif = { createInAppFor: jest.fn(async () => ({ id: 'n' })) };
  const messaging = { notifyEmployeeFor: jest.fn(async () => ({ line: true })) };
  const svc = new CompanyDocumentsService(prisma as never, audit as never, attachments as never, notif as never, messaging as never);
  return { svc, prisma, writes, state, audit, notif, messaging };
}

describe('tagging people when a document is added', () => {
  it('a row per person, everybody asked, and each told - in-app and LINE under document_tagged - except the author', async () => {
    const { svc, writes, notif, messaging, state } = make();
    const out = await svc.create(MANAGER, { title: 'Q4 SOP', category: 'sop', tagIds: ['e-anna', 'e-boss', 'e-cook', 'e-gone'], requireAck: true });
    expect(writes.find((w) => w.op === 'doc.create')!.args.data).toMatchObject({ requireAck: true });
    // an id nobody has is dropped, as on a meeting
    expect(writes.find((w) => w.op === 'tag.createMany')!.args.data.map((d: Row) => d.employeeId)).toEqual(['e-anna', 'e-boss', 'e-cook']);
    expect(state.tags.filter((t) => t.ackAskedAt).map((t) => t.employeeId)).toEqual(['e-anna', 'e-boss', 'e-cook']);
    // the bell for the ones with a login, not the author; LINE for everybody but the author
    expect(notif.createInAppFor.mock.calls.map((c: unknown[]) => [c[0], c[1], c[4], c[5]])).toEqual([['document_tagged', 'u-anna', 'document_tagged', '/management/documents?open=d1']]);
    expect((notif.createInAppFor.mock.calls[0] as unknown[])[2]).toBe('📄 Nina asks you to acknowledge a document');
    expect(messaging.notifyEmployeeFor.mock.calls.map((c: unknown[]) => [c[0], c[1]])).toEqual([['document_tagged', 'e-anna'], ['document_tagged', 'e-cook']]);
    expect(out).toMatchObject({ requireAck: true, ack: { tagged: 3, acknowledged: 0 } });
  });

  it('without "Must acknowledge" the people are told, and nobody is asked or reminded', async () => {
    const { svc, notif, state } = make();
    await svc.create(MANAGER, { title: 'Q4 SOP', category: 'sop', tagIds: ['e-anna'], requireAck: false });
    expect(state.tags[0].ackAskedAt).toBeNull();
    expect((notif.createInAppFor.mock.calls[0] as unknown[])[2]).toBe('📄 Nina tagged you on a document');
  });

  it('nobody tagged: no tag is written and nobody is told (NEGATIVE)', async () => {
    const { svc, writes, notif, messaging } = make();
    await svc.create(MANAGER, { title: 'Q4 SOP', category: 'sop' });
    expect(writes.filter((w) => w.op.startsWith('tag.'))).toEqual([]);
    expect(notif.createInAppFor).not.toHaveBeenCalled();
    expect(messaging.notifyEmployeeFor).not.toHaveBeenCalled();
  });

  it('plain sales cannot tag - the document itself is refused', async () => {
    const { svc, writes } = make();
    await expect(svc.create(SALES, { title: 'x', category: 'sop', tagIds: ['e-ben'] })).rejects.toBeInstanceOf(ForbiddenException);
    expect(writes).toEqual([]);
  });
});

describe('changing the tags on an edit', () => {
  it('taking somebody off keeps their row, marked removed, and the History names who', async () => {
    const { svc, writes, audit, notif } = make(undefined, [tag('e-anna'), tag('e-ben')]);
    await svc.update(MANAGER, 'd1', { tagIds: ['e-anna'] });
    const off = writes.find((w) => w.op === 'tag.updateMany' && w.args.data.removedAt)!;
    expect(off.args.where).toMatchObject({ documentId: 'd1', employeeId: { in: ['e-ben'] }, removedAt: null });
    expect(off.args.data).toMatchObject({ removedById: 'u-boss' });
    expect(notif.createInAppFor).not.toHaveBeenCalled();
    expect(audit.log).toHaveBeenCalledWith('u-boss', 'update', 'company_document', 'd1', expect.objectContaining({ note: 'took off Ben' }));
  });

  it('switching "Must acknowledge" on asks everybody on it who has not acknowledged', async () => {
    const { svc, notif, state, audit } = make(undefined, [tag('e-anna'), tag('e-ben', { acknowledgedAt: new Date('2026-12-09T03:00:00Z') })]);
    await svc.update(MANAGER, 'd1', { requireAck: true });
    expect(state.doc.requireAck).toBe(true);
    expect(notif.createInAppFor.mock.calls.map((c: unknown[]) => c[1])).toEqual(['u-anna']);
    expect(state.tags.find((t) => t.employeeId === 'e-anna')!.ackAskedAt).toBeInstanceOf(Date);
    expect(audit.log).toHaveBeenCalledWith('u-boss', 'update', 'company_document', 'd1', expect.objectContaining({
      changes: ['requireAck'], note: 'now asks to be acknowledged',
    }));
  });

  it('an edit of the words alone reads and writes no tag (NEGATIVE)', async () => {
    const { svc, prisma, writes } = make(undefined, [tag('e-anna')]);
    await svc.update(MANAGER, 'd1', { description: 'new words' });
    expect(writes.filter((w) => w.op.startsWith('tag.'))).toEqual([]);
    // the only tag read is the one that builds the answer, for the page
    expect(prisma.companyDocumentTag.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.companyDocumentTag.findMany.mock.calls[0][0].where).toMatchObject({ removedAt: null });
  });
});

describe('acknowledging', () => {
  const asking = { id: 'd1', title: 'Q4 SOP', category: 'sop', description: null, requireAck: true, createdById: 'u-boss', createdAt: new Date(), updatedAt: new Date(), deletedAt: null };

  it('a person tagged presses it: the time is stored once, and the History says so', async () => {
    const { svc, writes, audit, state } = make(asking, [tag('e-anna', { ackAskedAt: new Date() })]);
    const out = await svc.acknowledge(SALES, 'd1');
    expect(writes.filter((w) => w.op === 'tag.updateMany').map((w) => w.args.where)).toEqual([{ id: 't-e-anna', acknowledgedAt: null }]);
    expect(state.tags[0].acknowledgedAt).toBeInstanceOf(Date);
    expect(audit.log).toHaveBeenCalledWith('u-anna', 'update', 'company_document', 'd1', { title: 'Q4 SOP', note: 'acknowledged' });
    expect(out.me).toMatchObject({ tagged: true, waiting: false });
  });

  it('pressing again keeps the first time and writes nothing (NEGATIVE)', async () => {
    const first = new Date('2026-12-10T05:00:00Z');
    const { svc, writes, audit } = make(asking, [tag('e-anna', { acknowledgedAt: first })]);
    const out = await svc.acknowledge(SALES, 'd1');
    expect(writes).toEqual([]);
    expect(audit.log).not.toHaveBeenCalled();
    expect(out.me.acknowledgedAt).toEqual(first);
  });

  it('NEGATIVE - somebody not tagged, or taken off, cannot; nor on a document that does not ask', async () => {
    await expect(make(asking, [tag('e-anna')]).svc.acknowledge(OTHER_SALES, 'd1')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(make(asking, [tag('e-anna', { removedAt: new Date() })]).svc.acknowledge(SALES, 'd1')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(make({ ...asking, requireAck: false }, [tag('e-anna')]).svc.acknowledge(SALES, 'd1')).rejects.toThrow(/does not ask/);
  });
});

describe('who sees what', () => {
  const asking = { id: 'd1', title: 'Q4 SOP', category: 'sop', description: null, requireAck: true, createdById: 'u-boss', createdAt: new Date(), updatedAt: new Date(), deletedAt: null };
  const acked = new Date('2026-12-10T05:00:00Z');
  const tags = [tag('e-anna', { acknowledgedAt: acked }), tag('e-ben'), tag('e-cook')];

  it('management sees each person, with when they acknowledged, and "x of y"', async () => {
    const { svc } = make(asking, tags);
    const { rows } = await svc.list(MANAGER, {});
    expect(rows[0].ack).toEqual({ tagged: 3, acknowledged: 1 });
    expect(rows[0].people).toEqual([
      expect.objectContaining({ employeeId: 'e-anna', name: 'Anna', hasLogin: true, acknowledgedAt: acked }),
      expect.objectContaining({ employeeId: 'e-ben', name: 'Ben', acknowledgedAt: null }),
      expect.objectContaining({ employeeId: 'e-cook', name: 'Cook', hasLogin: false, acknowledgedAt: null }),
    ]);
  });

  it('a person tagged sees the count and their own state, never the names', async () => {
    const { svc } = make(asking, tags);
    const { rows } = await svc.list(OTHER_SALES, {});
    expect(rows[0]).toMatchObject({ ack: { tagged: 3, acknowledged: 1 }, me: { tagged: true, waiting: true, acknowledgedAt: null }, people: null });
  });

  it('the author sees the names even without a management role', async () => {
    const { svc } = make({ ...asking, createdById: 'u-anna' }, tags);
    const { rows } = await svc.list(SALES, {});
    expect(rows[0].people).toHaveLength(3);
  });

  it('"Waiting for me" asks the database for the documents my tag has not answered', async () => {
    const { svc, prisma } = make(asking, tags);
    await svc.list(OTHER_SALES, { waiting: 'me' });
    expect(prisma.companyDocument.findMany.mock.calls[0][0].where).toMatchObject({
      deletedAt: null, requireAck: true, tags: { some: { employeeId: 'e-ben', removedAt: null, acknowledgedAt: null } },
    });
    expect(prisma.companyDocument.count.mock.calls[0][0].where).toMatchObject({ deletedAt: null, requireAck: true });
  });

  it('an account with no employee row has nothing waiting (NEGATIVE)', async () => {
    const { svc, prisma } = make(asking, tags);
    const out = await svc.list({ id: 'u-agency', role: 'agency' } as never, { waiting: 'me' });
    expect(prisma.companyDocument.findMany.mock.calls[0][0].where).toMatchObject({ id: { in: [] } });
    expect(out.waitingForMe).toBe(0);
  });
});

describe('the reminder job', () => {
  const now = new Date('2026-12-14T03:00:00Z'); // 10:00 Bangkok
  const gate = (on = true) => ({ isOn: jest.fn(async () => on) });
  const doc = (id: string, title: string) => ({ id, title });
  const make = (rows: Row[], on = true) => {
    const updateMany = jest.fn(async () => ({ count: 1 }));
    const findMany = jest.fn(async () => rows);
    const prisma = {
      companyDocumentTag: { findMany, updateMany },
      employee: { findMany: jest.fn(async () => [{ id: 'e-anna', userId: 'u-anna' }, { id: 'e-cook', userId: null }]) },
    };
    const notif = { createInAppFor: jest.fn(async () => null) };
    const messaging = { notifyEmployeeFor: jest.fn(async () => null) };
    const g = gate(on);
    return { svc: new DocumentAckRemindersService(prisma as never, notif as never, messaging as never, g as never), findMany, updateMany, notif, messaging, g };
  };

  it('switched off: nothing is read, sent or recorded', async () => {
    const { svc, findMany, notif, g } = make([], false);
    await expect(svc.remind(now)).resolves.toMatchObject({ disabled: true });
    expect(g.isOn).toHaveBeenCalledWith('document_ack_reminder');
    expect(findMany).not.toHaveBeenCalled();
    expect(notif.createInAppFor).not.toHaveBeenCalled();
  });

  it('reads only people asked who have not acknowledged, on documents that still ask and are not deleted', async () => {
    const { svc, findMany } = make([]);
    await svc.remind(now);
    expect((findMany.mock.calls[0] as unknown as Row[])[0].where).toEqual({
      removedAt: null, acknowledgedAt: null, ackAskedAt: { not: null }, document: { deletedAt: null, requireAck: true },
    });
  });

  it('one message a person for all their documents, each round recorded once', async () => {
    const { svc, notif, messaging, updateMany } = make([
      { id: 't1', employeeId: 'e-anna', ackAskedAt: new Date('2026-12-13T03:00:00Z'), remindersSent: [], document: doc('d1', 'Q4 SOP') }, // day 1
      { id: 't2', employeeId: 'e-anna', ackAskedAt: new Date('2026-12-07T03:00:00Z'), remindersSent: ['d1', 'd3'], document: doc('d2', 'Price list') }, // day 7
      { id: 't3', employeeId: 'e-anna', ackAskedAt: new Date('2026-12-11T03:00:00Z'), remindersSent: ['d1', 'd3'], document: doc('d3', 'Already done') }, // d3 sent
      { id: 't4', employeeId: 'e-cook', ackAskedAt: new Date('2026-12-13T03:00:00Z'), remindersSent: [], document: doc('d1', 'Q4 SOP') },
      { id: 't5', employeeId: 'e-anna', ackAskedAt: new Date('2026-12-14T01:00:00Z'), remindersSent: [], document: doc('d4', 'Today') }, // not a day yet
    ]);
    await expect(svc.remind(now)).resolves.toEqual({ people: 2, documents: 3 });
    // Anna: one bell entry naming both documents, opening the "waiting for me" list
    expect(notif.createInAppFor.mock.calls).toEqual([
      ['document_ack_reminder', 'u-anna', '🔔 Please acknowledge', '2 documents: Q4 SOP, Price list', 'document_tagged', '/management/documents?waiting=me'],
    ]);
    // Cook has no login: LINE only, opening the one document
    expect(messaging.notifyEmployeeFor.mock.calls.map((c: unknown[]) => [c[0], c[1]])).toEqual([['document_ack_reminder', 'e-anna'], ['document_ack_reminder', 'e-cook']]);
    expect(String((messaging.notifyEmployeeFor.mock.calls[1] as unknown[])[2])).toContain('/management/documents?open=d1');
    expect(updateMany.mock.calls.map((c: unknown[]) => (c[0] as Row))).toEqual([
      { where: { id: { in: ['t1'] } }, data: { remindersSent: { push: 'd1' } } },
      { where: { id: { in: ['t2'] } }, data: { remindersSent: { push: 'd7' } } },
      { where: { id: { in: ['t4'] } }, data: { remindersSent: { push: 'd1' } } },
    ]);
  });

  it('only reminds: the job writes nothing but the rounds it sent', () => {
    const body = SRC('api', 'src', 'company-documents', 'document-ack-reminders.service.ts');
    expect(body.match(/this\.prisma\.[a-zA-Z]+\.(create|update|upsert|delete|createMany|updateMany|deleteMany)\(/g)).toEqual(['this.prisma.companyDocumentTag.updateMany(']);
    expect(body).toMatch(/data: \{ remindersSent: \{ push: round \} \}/);
  });

  it('runs at 10:00 Bangkok under the cron lease, like every scheduled job', () => {
    const body = SRC('api', 'src', 'company-documents', 'document-ack-reminders.service.ts');
    expect(body).toMatch(/@Cron\('0 10 \* \* \*', \{ timeZone: 'Asia\/Bangkok' \}\)\s*\n\s*@CatchCron\(\)/);
  });
});

describe('switches, storage and the page', () => {
  it('both notifications are on the Notification Center, each with its own switch', () => {
    for (const key of ['document_tagged', 'document_ack_reminder']) {
      expect(NOTIFICATIONS.find((n) => n.key === key)).toMatchObject({ kind: 'auto', defaultOn: true });
    }
  });

  it('the table and the column are made at start-up, additive only, and the model is in the schema', () => {
    const prisma = SRC('api', 'src', 'prisma', 'prisma.service.ts');
    expect(prisma).toContain('ALTER TABLE "company_documents" ADD COLUMN IF NOT EXISTS "require_ack" BOOLEAN NOT NULL DEFAULT false');
    expect(prisma).toContain('CREATE TABLE IF NOT EXISTS "company_document_tags"');
    expect(prisma).toContain("this.logger.log('Document tag and acknowledgement tables ready')");
    // after the documents table, which the tags reference
    expect(prisma.indexOf('await this.ensureDocumentTags();')).toBeGreaterThan(prisma.indexOf('await this.ensureMgmtDocumentsAndMeetings();'));
    const schema = SRC('api', 'prisma', 'schema.prisma');
    expect(schema).toMatch(/model CompanyDocumentTag \{[\s\S]*?@@unique\(\[documentId, employeeId\]\)[\s\S]*?@@map\("company_document_tags"\)/);
    expect(schema).toMatch(/requireAck\s+Boolean\s+@default\(false\) @map\("require_ack"\)/);
  });

  it('the reminder service is provided, with the notifications it sends through', () => {
    const mod = SRC('api', 'src', 'company-documents', 'company-documents.module.ts');
    expect(mod).toContain('providers: [CompanyDocumentsService, DocumentAckRemindersService]');
    expect(mod).toContain('NotificationModule');
  });

  it('the page: tag people and groups, the switch, Acknowledge, and the tags sent only when known', () => {
    const page = SRC('web', 'src', 'pages', 'management', 'DocumentsPage.tsx');
    expect(page).toContain('label="Tag people"');
    expect(page).toContain('<StaffGroupPicker');
    expect(page).toContain('Must acknowledge');
    expect(page).toContain('api.post(`/company-documents/${d.id}/acknowledge`)');
    expect(page).toContain("const knowsTags = !doc || doc.people !== null;");
    expect(page).toContain('const tags = knowsTags ? { tagIds, requireAck } : {};');
    expect(page).toContain('acknowledged`}');
  });
});
