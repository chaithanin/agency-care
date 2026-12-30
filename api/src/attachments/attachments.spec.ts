import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { AttachmentsService } from './attachments.service';
import {
  ATTACHABLE, ATTACH_MAX_MB, ATTACH_MAX_PER_RECORD, countError, deleteError, isAttachable,
  isAttachManager, safeName, sizeError,
} from './attachments.rules';
import { actorOf } from './attachments.controller';

/**
 * The shared attachments piece (owner, 2026-10-02 — stage 2). "Attach a photo or a file" is asked
 * for on 17 of management's 137 lines. What matters here is that a file is never reachable by
 * someone who cannot see the record it hangs off, and that the stored path never leaves the server.
 */
const MGR = { userId: 'u-mgr', role: 'manager', employeeId: 'e-mgr' };
const SALES = { userId: 'u-anna', role: 'sales', employeeId: 'e-anna' };
const OTHER = { userId: 'u-bob', role: 'sales', employeeId: 'e-bob' };

const ROW = {
  id: 'f1', entity: 'visit_plan', entityId: 'vp1', path: 'private/attachments/visit_plan/a.jpg',
  name: 'a.jpg', contentType: 'image/jpeg', size: 1024, uploadedById: 'u-anna', createdAt: new Date(),
};

function db(over: Record<string, unknown> = {}) {
  return {
    visitPlan: { findUnique: jest.fn().mockResolvedValue({ employeeId: 'e-anna' }) },
    task: { findUnique: jest.fn().mockResolvedValue({ assignedToId: 'e-anna', assigneeIds: [] }) },
    conversationLog: { findUnique: jest.fn().mockResolvedValue({ authorId: 'u-anna' }) },
    expenseReport: { findUnique: jest.fn().mockResolvedValue({ employeeId: 'e-anna' }) },
    documentRecord: { findUnique: jest.fn().mockResolvedValue({ employeeId: 'e-anna', createdById: 'u-zoe' }) },
    booking: { findUnique: jest.fn().mockResolvedValue({ saleId: 'u-anna', closerId: null, createdById: 'u-zoe' }) },
    attachment: {
      findMany: jest.fn().mockResolvedValue([ROW]),
      findUnique: jest.fn().mockResolvedValue(ROW),
      count: jest.fn().mockResolvedValue(0),
      create: jest.fn(({ data }: any) => Promise.resolve({ ...ROW, ...data, id: 'new' })),
      delete: jest.fn().mockResolvedValue({}),
    },
    user: { findMany: jest.fn().mockResolvedValue([{ id: 'u-anna', name: 'Anna' }]) },
    ...over,
  } as any;
}
const storage = () => ({
  savePrivate: jest.fn().mockResolvedValue({ path: 'private/attachments/visit_plan/x.jpg' }),
  getPrivate: jest.fn().mockResolvedValue({ buffer: Buffer.from('x'), contentType: 'image/jpeg' }),
}) as any;
const file = (over: Record<string, unknown> = {}) =>
  ({ buffer: Buffer.alloc(10), originalname: 'photo.jpg', mimetype: 'image/jpeg', size: 10, ...over }) as never;

describe('the rules', () => {
  it('only the listed kinds of record can carry files', () => {
    // Eleven kinds (advertising_request for FR16 2026-10-13; sale_assessment for the assessment
    // FRS 2026-10-19). A help request is NOT one of them: it has its own uploader with an
    // auth-checked download, and two ways to attach a file to one record is worse than one. The
    // list is the whitelist: a kind not named here is refused by name, before any lookup, so a new
    // attachable record cannot be smuggled in by passing its table name. Spelled out in full on
    // purpose - adding a kind should require saying so here, which is what makes this a whitelist
    // rather than a note.
    expect([...ATTACHABLE]).toEqual([
      'visit_plan', 'agency_promotion', 'promotion_template', 'task', 'conversation_log',
      'expense', 'document', 'notification_template', 'booking', 'advertising_request',
      'sale_assessment', 'promotion_terms_template', 'material_request', 'approval_request', 'leave_request', 'ad_draft', 'creative_asset',
      'company_document', 'meeting',
      // materials inventory (#34): item photos, asset photos, damage photos
      'posm_item', 'inventory_asset', 'inventory_damage',
      // a Content Planner item (2026-12-30): its photos and design files
      'marketing_content',
    ]);
    expect(isAttachable('visit_plan')).toBe(true);
    expect(isAttachable('advertising_request')).toBe(true);
    expect(isAttachable('expense')).toBe(true);
    expect(isAttachable('sale_assessment')).toBe(true);
    expect(isAttachable('help_request')).toBe(false);
    expect(isAttachable('user')).toBe(false);
    expect(isAttachable('customer_lead')).toBe(false);
    expect(isAttachable('')).toBe(false);
  });

  it('a file name is made safe to store and to send back', () => {
    expect(safeName('../../etc/passwd')).toBe('passwd');
    expect(safeName('C:\\Users\\me\\report.pdf')).toBe('report.pdf');
    expect(safeName('ใบเสร็จ.jpg')).toBe('_.jpg');          // non-ASCII has broken the build before
    expect(safeName('')).toBe('file');
    expect(safeName(null)).toBe('file');
    expect(safeName('a'.repeat(300)).length).toBe(120);
  });

  it('size and count have limits, and an empty file is refused', () => {
    expect(sizeError(0)).toBe('The file is empty');
    expect(sizeError(ATTACH_MAX_MB * 1024 * 1024 + 1)).toMatch(/under 20 MB/);
    expect(sizeError(1024)).toBeNull();
    expect(countError(ATTACH_MAX_PER_RECORD)).toMatch(/Up to 20 files/);
    expect(countError(0)).toBeNull();
  });

  it('you remove your own file; a manager removes anyone’s', () => {
    expect(deleteError(SALES, 'u-anna')).toBeNull();
    expect(deleteError(SALES, 'u-bob')).toMatch(/only remove a file you attached/);
    expect(deleteError(MGR, 'u-bob')).toBeNull();
  });
});

describe('which role the decision is made on', () => {
  const req = (role?: string, activeRole?: string, employeeId?: string) =>
    ({ user: { id: 'u1', role, activeRole, employeeId } });

  it('an admin viewing the system as sales is still an admin here', () => {
    // The real shape of the problem: such an admin usually has no employeeId, so treating them as
    // sales would refuse them every management record — which is what these screens mostly hold.
    expect(actorOf(req('admin', 'sales')).role).toBe('admin');
    expect(isAttachManager(actorOf(req('admin', 'sales')).role)).toBe(true);
    expect(isAttachManager(actorOf(req('super_admin', 'sales')).role)).toBe(true);
  });

  it('a salesperson cannot talk their way up through the switched role', () => {
    // switchRole() already refuses a role the user was not granted, so this can only ever repeat
    // what they have. Asserted anyway, because this line is what decides manager access.
    expect(isAttachManager(actorOf(req('sales', 'sales')).role)).toBe(false);
    expect(actorOf(req('sales', 'closer')).role).toBe('closer'); // granted, so allowed to count
    expect(actorOf(req(undefined, undefined)).role).toBe('sales'); // no role claim at all
  });
});

describe('who can reach a file', () => {
  const svc = (d: unknown) => new AttachmentsService(d as never, storage());

  it('the owner of the plan can list and upload', async () => {
    await expect(svc(db()).list(SALES, 'visit_plan', 'vp1')).resolves.toHaveLength(1);
    await expect(svc(db()).add(SALES, 'visit_plan', 'vp1', file())).resolves.toMatchObject({ name: 'photo.jpg' });
  });

  it('someone else’s plan is refused, for listing, uploading and downloading alike', async () => {
    await expect(svc(db()).list(OTHER, 'visit_plan', 'vp1')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc(db()).add(OTHER, 'visit_plan', 'vp1', file())).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc(db()).download(OTHER, 'f1')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('a manager reaches everything', async () => {
    await expect(svc(db()).list(MGR, 'visit_plan', 'vp1')).resolves.toHaveLength(1);
    await expect(svc(db()).download(MGR, 'f1')).resolves.toMatchObject({ name: 'a.jpg' });
  });

  it('a management-only record refuses a salesperson', async () => {
    await expect(svc(db()).list(SALES, 'agency_promotion', 'ap1')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc(db()).list(MGR, 'agency_promotion', 'ap1')).resolves.toBeDefined();
  });

  it('a missing record is not found, rather than quietly empty', async () => {
    const d = db({ visitPlan: { findUnique: jest.fn().mockResolvedValue(null) } });
    await expect(svc(d).list(SALES, 'visit_plan', 'nope')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('an expense reaches the person who filed it, and nobody else at their level', async () => {
    await expect(svc(db()).list(SALES, 'expense', 'x1')).resolves.toBeDefined();
    await expect(svc(db()).list(OTHER, 'expense', 'x1')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc(db()).list(MGR, 'expense', 'x1')).resolves.toBeDefined();
  });

  it('a document reaches whom it is about and whoever drew it up', async () => {
    // employeeId e-anna is who it is about; createdById u-zoe drew it up.
    await expect(svc(db()).list(SALES, 'document', 'd1')).resolves.toBeDefined();
    const byZoe = { userId: 'u-zoe', role: 'sales', employeeId: 'e-zoe' };
    await expect(svc(db()).list(byZoe, 'document', 'd1')).resolves.toBeDefined();
    await expect(svc(db()).list(OTHER, 'document', 'd1')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('a booking reaches its sale, its closer and its creator — matched on user id, not employee id', async () => {
    await expect(svc(db()).list(SALES, 'booking', 'b1')).resolves.toBeDefined();
    await expect(svc(db()).list(OTHER, 'booking', 'b1')).rejects.toBeInstanceOf(ForbiddenException);
    const closer = { userId: 'u-cleo', role: 'sales', employeeId: 'e-cleo' };
    const d = db({ booking: { findUnique: jest.fn().mockResolvedValue({ saleId: null, closerId: 'u-cleo', createdById: null }) } });
    await expect(svc(d).list(closer, 'booking', 'b1')).resolves.toBeDefined();
    await expect(svc(d).list(OTHER, 'booking', 'b1')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('a booking with nobody on it is not reachable by a salesperson', async () => {
    // Imported deals can carry null in all three columns. A null must never match a null actor.
    const d = db({ booking: { findUnique: jest.fn().mockResolvedValue({ saleId: null, closerId: null, createdById: null }) } });
    const noUser = { userId: '', role: 'sales', employeeId: 'e-anna' };
    await expect(svc(d).list(noUser, 'booking', 'b1')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc(d).list(SALES, 'booking', 'b1')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('a notification template is management-only, like the promotion records', async () => {
    await expect(svc(db()).list(SALES, 'notification_template', 'nt1')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc(db()).list(MGR, 'notification_template', 'nt1')).resolves.toBeDefined();
  });

  it('a missing expense, document or booking is not found rather than refused', async () => {
    const none = (k: string) => db({ [k]: { findUnique: jest.fn().mockResolvedValue(null) } });
    await expect(svc(none('expenseReport')).list(SALES, 'expense', 'x')).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc(none('documentRecord')).list(SALES, 'document', 'x')).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc(none('booking')).list(SALES, 'booking', 'x')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('a task reaches its assignees, including a co-assignee', async () => {
    const d = db({ task: { findUnique: jest.fn().mockResolvedValue({ assignedToId: 'e-zoe', assigneeIds: ['e-anna'] }) } });
    await expect(svc(d).list(SALES, 'task', 't1')).resolves.toBeDefined();
    await expect(svc(d).list(OTHER, 'task', 't1')).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('uploading', () => {
  it('never returns the stored path to the browser', async () => {
    const out: any = await new AttachmentsService(db(), storage()).list(MGR, 'visit_plan', 'vp1');
    expect(out[0].path).toBeUndefined();
    expect(JSON.stringify(out)).not.toContain('private/attachments');
  });

  it('stores under the record’s own kind, with a safe name', async () => {
    const st = storage();
    await new AttachmentsService(db(), st).add(SALES, 'visit_plan', 'vp1', file({ originalname: '../x y.PDF' }));
    expect(st.savePrivate.mock.calls[0][1]).toBe('attachments/visit_plan');
    expect(st.savePrivate.mock.calls[0][0].originalname).toBe('x y.PDF');
  });

  it('refuses an oversized file and a full record before anything is stored', async () => {
    const st = storage();
    await expect(new AttachmentsService(db(), st).add(SALES, 'visit_plan', 'vp1', file({ size: 21 * 1024 * 1024 })))
      .rejects.toBeInstanceOf(BadRequestException);
    const full = db({ attachment: { ...db().attachment, count: jest.fn().mockResolvedValue(ATTACH_MAX_PER_RECORD) } });
    await expect(new AttachmentsService(full, st).add(SALES, 'visit_plan', 'vp1', file()))
      .rejects.toBeInstanceOf(BadRequestException);
    expect(st.savePrivate).not.toHaveBeenCalled();
  });

  it('removing drops the row and leaves the stored file alone', async () => {
    const d = db();
    await new AttachmentsService(d, storage()).remove(SALES, 'f1');
    expect(d.attachment.delete).toHaveBeenCalledWith({ where: { id: 'f1' } });
  });

  it('you cannot remove a file someone else attached to a record you share', async () => {
    const d = db({ attachment: { ...db().attachment, findUnique: jest.fn().mockResolvedValue({ ...ROW, uploadedById: 'u-zoe' }) } });
    await expect(new AttachmentsService(d, storage()).remove(SALES, 'f1')).rejects.toBeInstanceOf(ForbiddenException);
    expect(d.attachment.delete).not.toHaveBeenCalled();
  });
});
