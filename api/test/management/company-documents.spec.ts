import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { ForbiddenException } from '@nestjs/common';
import { canManageRecords, mayManageRecords } from '../../src/common/mgmt-records-access';
import {
  CompanyDocumentsService, DOCUMENT_CATEGORIES, parseDocumentInput,
} from '../../src/company-documents/company-documents.service';
import { AttachmentsService } from '../../src/attachments/attachments.service';
import { ATTACHABLE } from '../../src/attachments/attachments.rules';

/**
 * Company Documents on the Management page (owner, 2026-11-30): Training, SOP, Target, Meeting
 * minutes, Others. Everybody reads and downloads; management - role manager/admin/super_admin, or
 * POSITION agency_support_manager/businessman - adds, edits and deletes. Deletes are soft and
 * written to the audit log.
 */

const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', ...p), 'utf8');

type Row = Record<string, any>;

const MANAGER = { id: 'u-boss', role: 'manager', activeRole: 'manager' } as never;
const ADMIN_VIEWING_AS_SALES = { id: 'u-admin', role: 'admin', activeRole: 'sales' } as never;
const ASM = { id: 'u-asm', role: 'sales', activeRole: 'sales' } as never;
const BUSINESSMAN = { id: 'u-biz', role: 'sales', activeRole: 'sales' } as never;
const SALES = { id: 'u-sale', role: 'sales', activeRole: 'sales' } as never;
const CLOSER = { id: 'u-closer', role: 'closer', activeRole: 'closer' } as never;

const POSITIONS: Record<string, string> = {
  'u-asm': 'agency_support_manager', 'u-biz': 'businessman', 'u-sale': 'sales', 'u-closer': 'closer',
};

function make(doc: Row | null = { id: 'd1', title: 'SOP: visits', category: 'sop', description: null, createdById: 'u-boss', createdAt: new Date(), updatedAt: new Date(), deletedAt: null }) {
  const updates: Row[] = [];
  const creates: Row[] = [];
  const audits: unknown[][] = [];
  const findMany = jest.fn().mockResolvedValue(doc ? [doc] : []);
  const prisma = {
    employee: {
      findFirst: jest.fn(async (a: Row) => ({ position: POSITIONS[a.where.userId] ?? null })),
      findMany: jest.fn().mockResolvedValue([]),
    },
    attachment: { findMany: jest.fn().mockResolvedValue([]) },
    companyDocument: {
      findUnique: jest.fn().mockResolvedValue(doc),
      findMany,
      create: jest.fn(async (a: Row) => { creates.push(a.data); return { id: 'd-new', createdAt: new Date(), updatedAt: new Date(), ...a.data }; }),
      update: jest.fn(async (a: Row) => { updates.push(a); return { ...doc, ...a.data }; }),
    },
    user: { findMany: jest.fn().mockResolvedValue([{ id: 'u-boss', name: 'Nina' }]) },
  };
  const audit = { log: jest.fn(async (...args: unknown[]) => { audits.push(args); }) };
  const attachments = { filesFor: jest.fn().mockResolvedValue(new Map()) };
  const svc = new CompanyDocumentsService(prisma as never, audit as never, attachments as never);
  return { svc, prisma, updates, creates, audits, findMany, attachments };
}

describe('who may write (common/mgmt-records-access.ts)', () => {
  it('a manager by role', () => {
    expect(canManageRecords({ role: 'manager', activeRole: 'manager' })).toBe(true);
  });

  it('either role counts - an admin whose switcher sits at sales', () => {
    expect(canManageRecords({ role: 'admin', activeRole: 'sales' })).toBe(true);
  });

  it('the Agency Support Manager and Businessman POSITIONS, though their role is sales', () => {
    expect(canManageRecords({ role: 'sales', activeRole: 'sales' }, 'agency_support_manager')).toBe(true);
    expect(canManageRecords({ role: 'sales', activeRole: 'sales' }, 'businessman')).toBe(true);
  });

  it('refuses plain sales, a closer and plain Agency Support', () => {
    expect(canManageRecords({ role: 'sales', activeRole: 'sales' }, 'sales')).toBe(false);
    expect(canManageRecords({ role: 'closer', activeRole: 'closer' }, 'closer')).toBe(false);
    expect(canManageRecords({ role: 'sales', activeRole: 'sales' }, 'agency_support')).toBe(false);
    expect(canManageRecords(null)).toBe(false);
  });

  it('only looks the position up when the role alone says no', async () => {
    const db = { employee: { findFirst: jest.fn().mockResolvedValue({ position: 'businessman' }) } };
    await expect(mayManageRecords(db, { id: 'u1', role: 'manager' })).resolves.toBe(true);
    expect(db.employee.findFirst).not.toHaveBeenCalled();
    await expect(mayManageRecords(db, { id: 'u2', role: 'sales' })).resolves.toBe(true);
    expect(db.employee.findFirst).toHaveBeenCalledWith({ where: { userId: 'u2' }, select: { position: true } });
  });
});

describe('the input', () => {
  it('the five categories the owner named, in order', () => {
    expect(DOCUMENT_CATEGORIES.map((c) => c.label)).toEqual(['Training', 'SOP', 'Target', 'Meeting minutes', 'Job description', 'Promotion', 'Others']);
  });

  it('needs a title and a known category', () => {
    expect(() => parseDocumentInput({ title: '  ', category: 'sop' })).toThrow(/title/i);
    expect(() => parseDocumentInput({ title: 'x', category: 'secret' })).toThrow(/category/i);
    expect(parseDocumentInput({ title: '  Q4 target ', category: 'target', description: '' }))
      .toEqual({ title: 'Q4 target', category: 'target', description: null });
  });

  it('an edit may change one field alone', () => {
    expect(parseDocumentInput({ description: 'new words' }, true)).toEqual({ description: 'new words' });
  });
});

describe('creating', () => {
  it.each([['manager', MANAGER], ['admin viewing as sales', ADMIN_VIEWING_AS_SALES], ['Agency Support Manager', ASM], ['Businessman', BUSINESSMAN]])(
    '%s may add a document', async (_n, who) => {
      const { svc, creates } = make();
      await svc.create(who, { title: 'Onboarding deck', category: 'training' });
      expect(creates).toHaveLength(1);
      expect(creates[0]).toMatchObject({ title: 'Onboarding deck', category: 'training' });
    });

  it.each([['plain sales', SALES], ['a closer', CLOSER]])('%s is refused, and nothing is written', async (_n, who) => {
    const { svc, creates } = make();
    await expect(svc.create(who, { title: 'x', category: 'sop' })).rejects.toBeInstanceOf(ForbiddenException);
    expect(creates).toHaveLength(0);
  });
});

describe('deleting is recorded', () => {
  it('is a SOFT delete: who and when are stored, the row is not removed', async () => {
    const { svc, updates, prisma } = make();
    await svc.remove(MANAGER, 'd1');
    expect(updates).toHaveLength(1);
    expect(updates[0].where).toEqual({ id: 'd1' });
    expect(updates[0].data.deletedById).toBe('u-boss');
    expect(updates[0].data.deletedAt).toBeInstanceOf(Date);
    expect((prisma.companyDocument as Row).delete).toBeUndefined();
  });

  it('and is written to the audit log', async () => {
    const { svc, audits } = make();
    await svc.remove(ASM, 'd1');
    expect(audits).toContainEqual(['u-asm', 'delete', 'company_document', 'd1', expect.objectContaining({ soft: true, title: 'SOP: visits' })]);
  });

  it('plain sales cannot delete', async () => {
    const { svc, updates } = make();
    await expect(svc.remove(SALES, 'd1')).rejects.toBeInstanceOf(ForbiddenException);
    expect(updates).toHaveLength(0);
  });

  it('a deleted document is gone from the list and from a direct read', async () => {
    const { svc, findMany } = make({ id: 'd1', title: 't', category: 'sop', deletedAt: new Date() });
    await svc.list(SALES, {});
    expect(findMany.mock.calls[0][0].where).toMatchObject({ deletedAt: null });
    await expect(svc.get(SALES, 'd1')).rejects.toThrow(/not found/i);
  });
});

describe('reading', () => {
  it('anyone signed in lists, with each document\'s files fetched in ONE query', async () => {
    const { svc, attachments } = make();
    const out = await svc.list(SALES, { category: 'sop', search: 'visit' });
    expect(out.rows).toHaveLength(1);
    expect(out.rows[0]).toMatchObject({ id: 'd1', uploadedByName: 'Nina', files: [] });
    expect(attachments.filesFor).toHaveBeenCalledTimes(1);
    expect(attachments.filesFor).toHaveBeenCalledWith('company_document', ['d1']);
  });
});

describe('the files are the shared attachments', () => {
  const docRow = { deletedAt: null };
  const FILE = { id: 'f1', entity: 'company_document', entityId: 'd1', path: 'p', name: 'a.pdf', contentType: 'application/pdf', size: 10, uploadedById: 'u-other', createdAt: new Date() };
  const db = (doc: Row | null = docRow) => ({
    companyDocument: { findUnique: jest.fn().mockResolvedValue(doc) },
    meeting: { findUnique: jest.fn().mockResolvedValue(null) },
    employee: { findFirst: jest.fn(async (a: Row) => ({ position: POSITIONS[a.where.userId] ?? null })) },
    attachment: {
      findMany: jest.fn().mockResolvedValue([FILE]), findUnique: jest.fn().mockResolvedValue(FILE),
      count: jest.fn().mockResolvedValue(0), create: jest.fn().mockResolvedValue(FILE), delete: jest.fn().mockResolvedValue({}),
    },
    user: { findMany: jest.fn().mockResolvedValue([]) },
  });
  const storage = { savePrivate: jest.fn().mockResolvedValue({ path: 'x' }), getPrivate: jest.fn().mockResolvedValue({ buffer: Buffer.from('x'), contentType: 'application/pdf' }) };
  const file = { buffer: Buffer.from('x'), originalname: 'sop.pdf', mimetype: 'application/pdf', size: 10 };

  it('company_document is an attachable kind', () => {
    expect((ATTACHABLE as readonly string[]).includes('company_document')).toBe(true);
  });

  it('plain sales can list and download them', async () => {
    const svc = new AttachmentsService(db() as never, storage as never);
    await expect(svc.list({ userId: 'u-sale', role: 'sales' }, 'company_document', 'd1')).resolves.toHaveLength(1);
    await expect(svc.download({ userId: 'u-sale', role: 'sales' }, 'f1')).resolves.toMatchObject({ name: 'a.pdf' });
  });

  it('plain sales and a closer cannot upload', async () => {
    const svc = new AttachmentsService(db() as never, storage as never);
    await expect(svc.add({ userId: 'u-sale', role: 'sales' }, 'company_document', 'd1', file)).rejects.toBeInstanceOf(ForbiddenException);
    // The shared shortcut counts a closer as management; on these records it must not.
    await expect(svc.add({ userId: 'u-closer', role: 'closer' }, 'company_document', 'd1', file)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('an Agency Support Manager uploads, and removes a file someone else attached - recorded', async () => {
    const audit = { log: jest.fn() };
    const d = db();
    const svc = new AttachmentsService(d as never, storage as never, audit as never);
    await expect(svc.add({ userId: 'u-asm', role: 'sales' }, 'company_document', 'd1', file)).resolves.toBeTruthy();
    await expect(svc.remove({ userId: 'u-asm', role: 'sales' }, 'f1')).resolves.toEqual({ ok: true });
    // Written on the document itself (History, 2026-12-01), so the page and the record show it.
    expect(audit.log).toHaveBeenCalledWith('u-asm', 'update', 'company_document', 'd1', expect.objectContaining({ fileRemoved: 'a.pdf', attachmentId: 'f1' }));
  });

  it('an admin whose switcher sits at sales is still management here (both roles are passed)', async () => {
    const svc = new AttachmentsService(db() as never, storage as never);
    await expect(svc.add({ userId: 'u-admin', role: 'admin', permanentRole: 'admin', activeRole: 'sales' }, 'company_document', 'd1', file)).resolves.toBeTruthy();
  });

  it('the files of a deleted document cannot be read', async () => {
    const svc = new AttachmentsService(db({ deletedAt: new Date() }) as never, storage as never);
    await expect(svc.list({ userId: 'u-sale', role: 'sales' }, 'company_document', 'd1')).rejects.toThrow(/not found/i);
  });
});

describe('the startup migration', () => {
  const PRISMA = SRC('api', 'src', 'prisma', 'prisma.service.ts');
  it('creates the table and logs that it is ready', () => {
    expect(PRISMA).toContain('CREATE TABLE IF NOT EXISTS "company_documents"');
    expect(PRISMA).toMatch(/"deleted_at" TIMESTAMP\(3\),\s*"deleted_by_id" TEXT/);
    expect(PRISMA).toContain("this.logger.log('Company documents and meetings tables ready')");
  });

  it('is actually called on boot', () => {
    expect(PRISMA).toContain('await this.ensureMgmtDocumentsAndMeetings();');
  });

  it('the model is in the Prisma schema and the module is registered', () => {
    expect(SRC('api', 'prisma', 'schema.prisma')).toContain('@@map("company_documents")');
    expect(SRC('api', 'src', 'app.module.ts')).toContain('CompanyDocumentsModule,');
  });
});

describe('the write routes have no @Roles - the position half cannot be seen by it', () => {
  const CTRL = SRC('api', 'src', 'company-documents', 'company-documents.controller.ts');
  const SVC = SRC('api', 'src', 'company-documents', 'company-documents.service.ts');
  it('every write calls the shared rule instead', () => {
    expect(CTRL).not.toContain('@Roles(');
    expect(SVC.match(/await assertCanManageRecords\(this\.prisma, user\)/g)).toHaveLength(3);
  });
});

describe('the web', () => {
  const APP = SRC('web', 'src', 'App.tsx');
  const MGMT = SRC('web', 'src', 'pages', 'management', 'mgmt.ts');
  const PAGE = SRC('web', 'src', 'pages', 'management', 'DocumentsPage.tsx');
  const ATTACH = SRC('web', 'src', 'components', 'Attachments.tsx');

  it('has the route in BOTH branches - managers and everybody else', () => {
    expect(APP.match(/<Route path="\/management\/documents" element={<MgmtDocumentsPage \/>} \/>/g)).toHaveLength(2);
  });

  it('has a Documents button on the Management page, shown to everyone', () => {
    expect(MGMT).toContain("{ to: '/management/documents', label: 'Documents', everyone: true }");
  });

  it('hides the write buttons with the mirror of the server rule', () => {
    expect(MGMT).toContain("MGMT_RECORD_ROLES = ['manager', 'admin', 'super_admin']");
    expect(MGMT).toContain("MGMT_RECORD_POSITIONS = ['agency_support_manager', 'businessman']");
    expect(PAGE).toContain('const canManage = canManageRecords(user);');
    expect(PAGE).toContain('{canManage && (');
  });

  it('uploads through the shared attachments route, not a second one', () => {
    expect(PAGE).toContain("uploadPending('company_document', data.id, files)");
    expect(PAGE).toContain('<Attachments entity="company_document"');
    expect(ATTACH).toContain("| 'company_document'");
  });
});
