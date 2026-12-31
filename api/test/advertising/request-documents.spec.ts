import { readFileSync } from 'fs';
import { join } from 'path';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { ownsAdRequest } from '../../src/advertising/advertising-access';
import { AD_REQUEST_ENTITY, AdvertisingService } from '../../src/advertising/advertising.service';
import { AttachmentsService } from '../../src/attachments/attachments.service';
import { ATTACHABLE } from '../../src/attachments/attachments.rules';

/**
 * Documents on an advertising support request (2026-11-18).
 *
 * Asked for from the list page, by somebody looking at an APPROVED request: "add a place here to
 * upload documents for reference and status". A place existed (FR16, 2026-10-13), and could not
 * be reached:
 *
 *   1. It was in the edit form only, and the edit form opens only for a draft. An approved
 *      request had nowhere to look at its files, let alone add the proof of posting the control
 *      was labelled with.
 *   2. `advertising_request` was on the list of records that can carry files with no rule for
 *      whose they were. It fell through to "only a manager can work with files on this record",
 *      so the person who wrote a request was refused on their own request.
 *   3. Nothing on the list said which requests had documents.
 */

type Row = Record<string, any>;

// ─── whose request it is ──────────────────────────────────────────────────────

describe('whose an advertising request is', () => {
  it('whoever created it', () => {
    expect(ownsAdRequest('u1', { createdById: 'u1' })).toBe(true);
    expect(ownsAdRequest('u2', { createdById: 'u1' })).toBe(false);
  });

  it('nobody, when either side is missing - a request with no creator is not everybody\'s', () => {
    expect(ownsAdRequest(null, { createdById: null })).toBe(false);
    expect(ownsAdRequest(undefined, { createdById: undefined })).toBe(false);
    expect(ownsAdRequest('', { createdById: '' })).toBe(false);
    expect(ownsAdRequest('u1', { createdById: null })).toBe(false);
    expect(ownsAdRequest('u1', null)).toBe(false);
    expect(ownsAdRequest(null, { createdById: 'u1' })).toBe(false);
  });

  it('the name the files are stored under is one the attachments store accepts', () => {
    expect(ATTACHABLE).toContain(AD_REQUEST_ENTITY);
  });
});

// ─── files: who may read, add and remove ──────────────────────────────────────

function files(opts: { requests?: Row[]; attachments?: Row[] } = {}) {
  const requests = opts.requests ?? [{ id: 'r1', createdById: 'u-anna' }];
  const attachments = (opts.attachments ?? []).map((a) => ({ ...a }));
  const saved: Row[] = [];
  let seq = 0;
  const db = {
    advertisingRequest: { findUnique: async ({ where }: { where: Row }) => requests.find((r) => r.id === where.id) ?? null },
    attachment: {
      findMany: async ({ where }: { where: Row }) => attachments.filter((a) => a.entity === where.entity && a.entityId === where.entityId),
      count: async ({ where }: { where: Row }) => attachments.filter((a) => a.entity === where.entity && a.entityId === where.entityId).length,
      create: async ({ data }: { data: Row }) => { const a = { id: `f${++seq}`, createdAt: new Date('2026-11-18T03:00:00Z'), ...data }; attachments.push(a); return a; },
      findUnique: async ({ where }: { where: Row }) => attachments.find((a) => a.id === where.id) ?? null,
      delete: async ({ where }: { where: Row }) => { attachments.splice(attachments.findIndex((a) => a.id === where.id), 1); return {}; },
    },
    user: { findMany: async () => [{ id: 'u-anna', name: 'Anna' }] },
  };
  const storage = {
    savePrivate: async (f: Row, dir: string) => { saved.push({ name: f.originalname, dir }); return { path: `${dir}/${f.originalname}` }; },
    getPrivate: async () => ({ buffer: Buffer.from('x'), contentType: 'application/pdf' }),
  };
  return { svc: new AttachmentsService(db as never, storage as never), attachments, saved };
}

const ANNA = { userId: 'u-anna', role: 'sales', employeeId: 'e-anna' };   // wrote the request
const BOB = { userId: 'u-bob', role: 'sales', employeeId: 'e-bob' };      // did not
const MGR = { userId: 'u-mgr', role: 'manager', employeeId: 'e-mgr' };
const pdf = (name = 'quote.pdf') => ({ buffer: Buffer.from('pdf'), originalname: name, mimetype: 'application/pdf', size: 3 });
const E = 'advertising_request' as const;

describe('files on an advertising request', () => {
  it('the person who wrote the request can attach to it - they were refused before', async () => {
    const w = files();
    const row = await w.svc.add(ANNA, E, 'r1', pdf());
    expect(row).toMatchObject({ entity: 'advertising_request', entityId: 'r1', name: 'quote.pdf', uploadedById: 'u-anna' });
    expect(w.saved).toEqual([{ name: 'quote.pdf', dir: 'attachments/advertising_request' }]);
  });

  it('and can read what is on it, and open a file', async () => {
    const w = files({ attachments: [{ id: 'f0', entity: E, entityId: 'r1', path: 'p', name: 'proof.jpg', size: 9, uploadedById: 'u-mgr', createdAt: new Date() }] });
    expect((await w.svc.list(ANNA, E, 'r1')).map((r) => r.name)).toEqual(['proof.jpg']);
    await expect(w.svc.download(ANNA, 'f0')).resolves.toMatchObject({ name: 'proof.jpg' });
  });

  it('at every stage: the rule does not look at the stage at all', async () => {
    // The proof of posting is attached after approval; the rule reads `createdById` and nothing else.
    for (const stage of ['draft', 'marketing', 'approved', 'running', 'completed', 'rejected']) {
      const w = files({ requests: [{ id: 'r1', createdById: 'u-anna', stage }] });
      await expect(w.svc.add(ANNA, E, 'r1', pdf())).resolves.toMatchObject({ entityId: 'r1' });
    }
  });

  it('somebody else\'s request is refused - to read, to attach, to open and to remove', async () => {
    const w = files({ attachments: [{ id: 'f0', entity: E, entityId: 'r1', path: 'p', name: 'quote.pdf', size: 9, uploadedById: 'u-anna', createdAt: new Date() }] });
    await expect(w.svc.list(BOB, E, 'r1')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(w.svc.add(BOB, E, 'r1', pdf())).rejects.toThrow('This request is not yours');
    await expect(w.svc.download(BOB, 'f0')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(w.svc.remove(BOB, 'f0')).rejects.toBeInstanceOf(ForbiddenException);
    expect(w.attachments).toHaveLength(1);
    expect(w.saved).toHaveLength(0);
  });

  it('a manager works with the files on any request, as before', async () => {
    const w = files();
    await expect(w.svc.add(MGR, E, 'r1', pdf('approval-memo.pdf'))).resolves.toMatchObject({ uploadedById: 'u-mgr' });
    await expect(w.svc.list(MGR, E, 'r1')).resolves.toHaveLength(1);
  });

  it('a request that does not exist is a 404, not a refusal', async () => {
    await expect(files().svc.list(ANNA, E, 'nope')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('a request with no creator is nobody\'s but management\'s', async () => {
    const w = files({ requests: [{ id: 'r1', createdById: null }] });
    await expect(w.svc.list(ANNA, E, 'r1')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(w.svc.list(MGR, E, 'r1')).resolves.toEqual([]);
  });

  it('the owner removes a file they attached, and not one a manager attached', async () => {
    const w = files({ attachments: [
      { id: 'mine', entity: E, entityId: 'r1', path: 'p', name: 'a.pdf', size: 1, uploadedById: 'u-anna', createdAt: new Date() },
      { id: 'theirs', entity: E, entityId: 'r1', path: 'p', name: 'b.pdf', size: 1, uploadedById: 'u-mgr', createdAt: new Date() },
    ] });
    await expect(w.svc.remove(ANNA, 'mine')).resolves.toEqual({ ok: true });
    await expect(w.svc.remove(ANNA, 'theirs')).rejects.toThrow('You can only remove a file you attached yourself');
    expect(w.attachments.map((a) => a.id)).toEqual(['theirs']);
  });

  it('control: a record kind with no rule of its own is still manager-only', async () => {
    // What `advertising_request` used to fall through to. The fix added a rule for one kind; it
    // did not loosen the fall-through for the others.
    await expect(files().svc.list(ANNA, 'agency_promotion', 'p1')).rejects.toThrow('Only a manager can work with files on this record');
  });
});

// ─── the list says which requests have documents ──────────────────────────────

function ads(opts: { rows?: Row[]; counts?: Row[]; countFails?: boolean } = {}) {
  const rows = opts.rows ?? [
    { id: 'r1', requestNo: 'AD-1', agencyId: 'ag1', stage: 'approved', createdById: 'u-anna' },
    { id: 'r2', requestNo: 'AD-2', agencyId: 'ag1', stage: 'draft', createdById: 'u-anna' },
  ];
  const grouped: Row[] = [];
  const prisma = {
    advertisingRequest: { findMany: async ({ where }: { where: Row }) => rows.filter((r) => !where.createdById || r.createdById === where.createdById) },
    agency: { findMany: async () => [{ id: 'ag1', name: 'World Class', code: 'C001645' }] },
    attachment: {
      groupBy: async (args: Row) => {
        grouped.push(args);
        if (opts.countFails) throw new Error('database is away');
        return (opts.counts ?? [{ entityId: 'r1', _count: { _all: 3 } }]).filter((c) => args.where.entityId.in.includes(c.entityId));
      },
    },
  };
  return { svc: new AdvertisingService(prisma as never, {} as never), grouped };
}

const manager = { id: 'u-mgr', role: 'manager' } as never;
const anna = { id: 'u-anna', role: 'sales' } as never;

describe('the list of requests', () => {
  it('carries how many documents each one has, and 0 for one with none', async () => {
    const list = await ads().svc.list(manager, {});
    expect(list.map((r: Row) => [r.requestNo, r.fileCount])).toEqual([['AD-1', 3], ['AD-2', 0]]);
  });

  it('asks once for the page - the requests listed, this kind of record, grouped', async () => {
    const w = ads();
    await w.svc.list(manager, {});
    expect(w.grouped).toEqual([{
      by: ['entityId'],
      where: { entity: 'advertising_request', entityId: { in: ['r1', 'r2'] } },
      _count: { _all: true },
    }]);
  });

  it('counts only for what the caller may list: a salesperson is not told about other people\'s', async () => {
    const w = ads({ rows: [
      { id: 'r1', requestNo: 'AD-1', agencyId: 'ag1', stage: 'approved', createdById: 'u-anna' },
      { id: 'r9', requestNo: 'AD-9', agencyId: 'ag1', stage: 'approved', createdById: 'u-bob' },
    ], counts: [{ entityId: 'r1', _count: { _all: 1 } }, { entityId: 'r9', _count: { _all: 5 } }] });
    const list = await w.svc.list(anna, {});
    expect(list.map((r: Row) => r.requestNo)).toEqual(['AD-1']);
    expect(w.grouped[0].where.entityId.in).toEqual(['r1']);
  });

  it('no requests, no query', async () => {
    const w = ads({ rows: [] });
    expect(await w.svc.list(manager, {})).toEqual([]);
    expect(w.grouped).toHaveLength(0);
  });

  it('a failed count costs the column, not the list', async () => {
    const list = await ads({ countFails: true }).svc.list(manager, {});
    expect(list.map((r: Row) => [r.requestNo, r.fileCount])).toEqual([['AD-1', 0], ['AD-2', 0]]);
  });

  it('the rest of each row is what it was', async () => {
    const [first] = await ads().svc.list(manager, {});
    expect(first).toMatchObject({ id: 'r1', stageLabel: expect.any(String), agency: { name: 'World Class', code: 'C001645' } });
  });
});

// ─── the page ─────────────────────────────────────────────────────────────────

describe('the Advertising Support Requests page', () => {
  const page = readFileSync(join(__dirname, '../../../web/src/pages/AdvertisingRequestsPage.tsx'), 'utf8');
  const detail = page.slice(page.indexOf('function DetailDialog('));
  const component = readFileSync(join(__dirname, '../../../web/src/components/Attachments.tsx'), 'utf8');

  it('shows the documents on the request itself, keyed by the request', () => {
    expect(detail).toContain('<Attachments entity="advertising_request" id={req.id}');
  });

  it('at every stage - the control is not inside the approved-only lifecycle block', () => {
    const at = detail.indexOf('<Attachments entity="advertising_request" id={req.id}');
    const lifecycle = detail.indexOf("{['approved', 'running', 'completed'].includes(req.stage) && <LifecyclePanel");
    expect(at).toBeGreaterThan(0);
    expect(lifecycle).toBeGreaterThan(at);
    // and nothing between the dialog's opening and the control makes it conditional on a stage
    const line = detail.slice(detail.lastIndexOf('\n', at), at);
    expect(line).not.toContain('req.stage');
  });

  it('lets the owner and management change them; everybody else gets no button to be refused by', () => {
    expect(detail).toContain('readOnly={!(isOwner || isMgr)}');
  });

  it('the list has a Documents column fed by the count', () => {
    expect(page).toContain("['Request No.', 'Agency', 'Campaign', 'Budget', 'Stage', 'Documents', 'Date']");
    expect(page).toContain('label={r.fileCount}');
    // seven columns now: the placeholders that span the table have to agree
    expect(page).toContain('<TableSkeleton rows={5} cols={7} />');
    expect(page).toContain('<TableCell colSpan={7} sx={{ p: 0 }}>');
    expect(page).toContain('<NoMatchRow query={query} cols={7}');
    expect(page).not.toContain('cols={6}');
  });

  it('the count on the list follows an upload or a removal without a reload', () => {
    expect(page).toContain('onFilesChanged={load}');
    expect(detail).toContain('onChanged={onFilesChanged}');
    expect(component).toContain('load(); onChanged?.();');
    expect(component.match(/onChanged\?\.\(\)/g)).toHaveLength(2); // after an upload, after a removal
  });

  it('the edit form keeps its own control for a draft', () => {
    expect(page).toContain('<Attachments entity="advertising_request" id={initial.id}');
  });
});

// ─── a closer is not management on a request (2026-11-18) ────────────────────

describe('a closer and the files on a request', () => {
  /**
   * The attachments store counts a closer as management - right for visits and deals. The
   * request services do not: a closer opening somebody else's advertising request is told it does
   * not exist. The files answered them anyway. Now the request's own rule decides.
   */
  const CLOSER = { userId: 'u-clo', role: 'closer', employeeId: 'e-clo' };
  const att = (createdById: string) => files({ requests: [{ id: 'r1', createdById }], attachments: [{ id: 'f0', entity: E, entityId: 'r1', path: 'p', name: 'quote.pdf', size: 9, uploadedById: createdById, createdAt: new Date() }] });

  it('cannot read, open or attach on somebody else\'s advertising request', async () => {
    const w = att('u-anna');
    await expect(w.svc.list(CLOSER, E, 'r1')).rejects.toThrow('This request is not yours');
    await expect(w.svc.download(CLOSER, 'f0')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(w.svc.add(CLOSER, E, 'r1', pdf())).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('can on their own', async () => {
    await expect(att('u-clo').svc.list(CLOSER, E, 'r1')).resolves.toHaveLength(1);
  });

  it('management still can on any request', async () => {
    for (const role of ['manager', 'super_admin', 'admin']) {
      await expect(att('u-anna').svc.list({ userId: 'u-x', role }, E, 'r1')).resolves.toHaveLength(1);
    }
  });

  it('control: on a visit a closer is still management - the shortcut is kept for everything else', () => {
    const s = readFileSync(join(__dirname, '../../src/attachments/attachments.service.ts'), 'utf8');
    expect(s).toContain('if (isAttachManager(actor.role) && !SELF_GOVERNED.includes(entity)) {');
    // 2026-11-18: approval_request joined the list (test/approvals/approval-request-tags.spec.ts);
    // 2026-12-30: marketing_content joined it (the Content Planner's own rule, test/marketing-content);
    // a visit is still not on it, which is what this control is about
    expect(s).toContain("const SELF_GOVERNED: readonly string[] = ['advertising_request', 'material_request', 'approval_request', 'ad_draft', 'creative_asset', 'company_document', 'meeting', 'marketing_content'];");
    expect(s).not.toMatch(/SELF_GOVERNED: readonly string\[\] = \[[^\]]*'visit_plan'/);
  });
});

// ─── review of 2026-11-18, findings 4 and 5 ───────────────────────────────────

describe('removing a file on a request', () => {
  const CLOSER = { userId: 'u-clo', role: 'closer', employeeId: 'e-clo' };
  const withFiles = () => files({
    requests: [{ id: 'r1', createdById: 'u-clo' }],
    attachments: [
      { id: 'mine', entity: E, entityId: 'r1', path: 'p', name: 'draft.pdf', size: 1, uploadedById: 'u-clo', createdAt: new Date() },
      { id: 'theirs', entity: E, entityId: 'r1', path: 'p', name: 'approved-quote.pdf', size: 1, uploadedById: 'u-mgr', createdAt: new Date() },
    ],
  });

  it('a closer who wrote the request may remove their own file, and NOT the one a manager attached', async () => {
    const w = withFiles();
    await expect(w.svc.remove(CLOSER, 'mine')).resolves.toEqual({ ok: true });
    await expect(w.svc.remove(CLOSER, 'theirs')).rejects.toThrow('You can only remove a file you attached yourself');
    expect(w.attachments.map((a) => a.id)).toEqual(['theirs']);
  });

  it('management may remove any file on it', async () => {
    const w = withFiles();
    await expect(w.svc.remove({ userId: 'u-x', role: 'admin' }, 'theirs')).resolves.toEqual({ ok: true });
  });
});

describe('who is management on an advertising request', () => {
  const svcFor = () => {
    const rows = [
      { id: 'r1', requestNo: 'AD-1', agencyId: 'ag1', stage: 'marketing', createdById: 'u-anna', approvals: [] },
      { id: 'r2', requestNo: 'AD-2', agencyId: 'ag1', stage: 'draft', createdById: 'u-bob', approvals: [] },
    ];
    const prisma = {
      advertisingRequest: { findMany: async ({ where }: { where: Row }) => rows.filter((r) => !where.createdById || r.createdById === where.createdById) },
      agency: { findMany: async () => [] },
      attachment: { groupBy: async () => [] },
    };
    return new AdvertisingService(prisma as never, {} as never);
  };

  it('a salesperson who also holds manager and has switched to it sees every request - the page already shows them Approve', async () => {
    const list = await svcFor().list({ id: 'u-bob', role: 'sales', activeRole: 'manager' } as never, {});
    expect(list.map((r: Row) => r.requestNo)).toEqual(['AD-1', 'AD-2']);
  });

  it('by both roles a salesperson sees their own', async () => {
    const list = await svcFor().list({ id: 'u-bob', role: 'sales', activeRole: 'sales' } as never, {});
    expect(list.map((r: Row) => r.requestNo)).toEqual(['AD-2']);
  });
});
