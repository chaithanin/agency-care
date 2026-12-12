import 'reflect-metadata';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import {
  cleanAttachedPhoto, looksLikeImage, markLettersOfPlan, mergePhotos, photosOfPlans, plannedByOf, preCheckPhotos,
  type PlanPhotoRows,
} from '../../src/office-visit/visit-photos.rules';
import { VisitRecordsService } from '../../src/office-visit/visit-records.service';
import { OfficeVisitService } from '../../src/office-visit/office-visit.service';

/**
 * The Visits page (manager, 2026-12-12): a plan row shows the photos the seller really took, an
 * office visit can take one more from the page, and every row says who visited — with their face —
 * and who entered the plan.
 */

const D = (s: string) => new Date(`${s}T00:00:00.000Z`);
const EMPTY: PlanPhotoRows = { checkins: [], work: [], attachments: [], marks: [], conversations: [] };
const PLAN = { id: 'p1', agencyId: 'ag1', employeeId: 'e1', planDate: D('2026-12-10'), actionType: 'visit' };

// ── which photos belong to a plan ───────────────────────────────────────────────────────────────

describe('the photos of a planned visit', () => {
  it('gathers the check-in, work, Matrix, file and conversation photos, in that order', () => {
    const rows: PlanPhotoRows = {
      checkins: [{ visitPlanId: 'p1', photos: [{ url: 'https://x/checkin.jpg', phase: 'during' }] }],
      work: [{ visitPlanId: 'p1', url: 'https://x/work.jpg', caption: 'Brochure stand' }],
      attachments: [
        { id: 'att1', entityId: 'p1', name: 'office.png', contentType: 'image/png', size: 100 },
        { id: 'att2', entityId: 'p1', name: 'contract.pdf', contentType: 'application/pdf', size: 100 },
      ],
      marks: [{
        agencyId: 'ag1', employeeId: 'e1', date: D('2026-12-10'), activityType: 'visit', photoUrl: 'https://x/mark.jpg',
        preCheck: { ads: { done: true, photoUrl: 'https://x/ads.jpg' }, promotion: { done: false }, checkedAt: '2026-12-09' },
      }],
      conversations: [{ visitPlanId: 'p1', attachments: [{ url: 'https://x/talk.jpeg', name: 'talk.jpeg' }, { url: 'https://x/notes.docx', name: 'notes.docx' }] }],
    };
    const got = photosOfPlans([PLAN], rows).get('p1')!;
    expect(got.map((p) => [p.source, p.url ?? p.attachmentId, p.caption])).toEqual([
      ['checkin', 'https://x/checkin.jpg', 'Check-in photo (during)'],
      ['work', 'https://x/work.jpg', 'Brochure stand'],
      ['matrix', 'https://x/mark.jpg', 'Agency Matrix photo'],
      ['matrix', 'https://x/ads.jpg', 'Pre-plan check: Ads'],
      ['attachment', 'att1', 'office.png'],
      ['conversation', 'https://x/talk.jpeg', 'talk.jpeg'],
    ]);
  });

  it('a plan file is handed out by its id only, never by its private path', () => {
    const got = photosOfPlans([PLAN], { ...EMPTY, attachments: [{ id: 'att1', entityId: 'p1', name: 'a.jpg', contentType: 'image/jpeg' }] }).get('p1')!;
    expect(got[0]).toMatchObject({ attachmentId: 'att1', source: 'attachment' });
    expect(got[0].url).toBeUndefined();
  });

  it('the same photo from two places is one photo', () => {
    const rows: PlanPhotoRows = {
      ...EMPTY,
      work: [{ visitPlanId: 'p1', url: 'https://x/a.jpg' }, { visitPlanId: 'p1', url: ' https://x/a.jpg ' }],
      marks: [{ agencyId: 'ag1', employeeId: 'e1', date: '2026-12-10', activityType: 'plan', photoUrl: 'https://x/a.jpg' }],
    };
    expect(photosOfPlans([PLAN], rows).get('p1')!.map((p) => p.url)).toEqual(['https://x/a.jpg']);
    expect(mergePhotos([[{ attachmentId: 'a', source: 'attachment' }], [{ attachmentId: 'a', source: 'attachment' }], [{ source: 'work' }]])).toHaveLength(1);
  });

  it('a Matrix cell belongs to its plan only: the same agency, seller, day and letter', () => {
    const mark = (over: Record<string, unknown>) => ({ agencyId: 'ag1', employeeId: 'e1', date: D('2026-12-10'), activityType: 'visit', photoUrl: 'https://x/m.jpg', ...over });
    const photos = (m: Record<string, unknown>, plan = PLAN) => photosOfPlans([plan], { ...EMPTY, marks: [mark(m) as never] }).get(plan.id) ?? [];
    expect(photos({})).toHaveLength(1);
    expect(photos({ activityType: 'plan' })).toHaveLength(1);
    expect(photos({ agencyId: 'ag2' })).toHaveLength(0);
    expect(photos({ employeeId: 'e2' })).toHaveLength(0);
    expect(photos({ date: D('2026-12-11') })).toHaveLength(0);
    // a call plan shows its C, never the same day's P or V of a visit
    const call = { ...PLAN, id: 'p2', actionType: 'call' };
    expect(photos({ activityType: 'plan' }, call)).toHaveLength(0);
    expect(photos({ activityType: 'call' }, call)).toHaveLength(1);
  });

  it('a plan with no photo anywhere has none, and another plan\'s photos are not its own', () => {
    const rows = { ...EMPTY, work: [{ visitPlanId: 'other', url: 'https://x/a.jpg' }] };
    expect(photosOfPlans([PLAN], rows).get('p1')).toBeUndefined();
  });

  it('letters, pre-checks and pictures', () => {
    expect(markLettersOfPlan({ actionType: null })).toEqual(['plan', 'visit']);
    expect(markLettersOfPlan({ actionType: 'Routine visit' })).toEqual(['plan', 'visit']);
    expect(markLettersOfPlan({ actionType: 'visit_us' })).toEqual(['visit_us']);
    expect(preCheckPhotos({ openClose: { photoUrl: 'u' }, ads: { photoUrl: ' ' }, checkedAt: 'x' })).toEqual([{ url: 'u', label: 'Open / Close' }]);
    for (const v of [null, 'x', [], 3]) expect(preCheckPhotos(v)).toEqual([]);
    expect(looksLikeImage({ contentType: 'image/heic' })).toBe(true);
    expect(looksLikeImage({ name: 'IMG_1.JPG' })).toBe(true);
    expect(looksLikeImage({ url: 'https://x/a.webp?v=2' })).toBe(true);
    expect(looksLikeImage({ contentType: 'application/pdf', name: 'a.pdf' })).toBe(false);
  });
});

// ── who entered a plan ──────────────────────────────────────────────────────────────────────────

describe('who entered a plan', () => {
  it('the recorded creator first, then the History row, then "System" for a generator, else nothing', () => {
    expect(plannedByOf({ createdById: 'u1' }, 'u2')).toEqual({ kind: 'user', userId: 'u1' });
    expect(plannedByOf({ createdById: null }, 'u2')).toEqual({ kind: 'user', userId: 'u2' });
    expect(plannedByOf({ note: '[Yearly 2026] Visit 1/4' })).toEqual({ kind: 'system' });
    expect(plannedByOf({ note: 'AI auto-plan (balanced)' })).toEqual({ kind: 'system' });
    expect(plannedByOf({ note: 'Routine' })).toBeNull();
    expect(plannedByOf({})).toBeNull();
  });
});

// ── the list ────────────────────────────────────────────────────────────────────────────────────

const MANAGER = { id: 'm1', name: 'Manager', role: 'manager', activeRole: 'manager' } as never;
const SALES = { id: 'u1', name: 'John Smith', role: 'sales', activeRole: 'sales', employeeId: 'e1' } as never;

function listDb() {
  return {
    officeVisit: { findMany: jest.fn().mockResolvedValue([]) },
    visitPlan: { findMany: jest.fn().mockResolvedValue([]) },
    visitCheckin: { findMany: jest.fn().mockResolvedValue([]) },
    visitWorkPhoto: { findMany: jest.fn().mockResolvedValue([]) },
    attachment: { findMany: jest.fn().mockResolvedValue([]) },
    agencyActivityMark: { findMany: jest.fn().mockResolvedValue([]) },
    conversationLog: { findMany: jest.fn().mockResolvedValue([]) },
    auditLog: { findMany: jest.fn().mockResolvedValue([]) },
    agency: { findMany: jest.fn().mockResolvedValue([]) },
    agencyStaff: { findMany: jest.fn().mockResolvedValue([]) },
    user: { findMany: jest.fn().mockResolvedValue([]) },
    employee: { findMany: jest.fn().mockResolvedValue([]), findFirst: jest.fn().mockResolvedValue({ id: 'e1', position: 'sales' }) },
    project: { findMany: jest.fn().mockResolvedValue([]) },
  } as any;
}
const plan = (id: string, over: Record<string, unknown> = {}) => ({
  id, agencyId: 'ag1', employeeId: 'e1', planDate: D('2026-12-10'), status: 'pending', note: null, purpose: [], actionType: 'visit', createdById: null, report: null, ...over,
});

describe('the Visits list', () => {
  it('a plan row carries its real photos, read once for the whole page however many plans there are', async () => {
    const db = listDb();
    db.visitPlan.findMany.mockResolvedValue([plan('p1'), plan('p2'), plan('p3', { employeeId: 'e2' })]);
    db.visitWorkPhoto.findMany.mockResolvedValue([{ visitPlanId: 'p1', url: 'https://x/w1.jpg' }, { visitPlanId: 'p2', url: 'https://x/w2.jpg' }]);
    db.attachment.findMany.mockResolvedValue([{ id: 'att9', entityId: 'p1', name: 'a.jpg', contentType: 'image/jpeg' }]);

    const out = await new VisitRecordsService(db).list(MANAGER, {});
    const row = (id: string) => out.rows.find((r: any) => r.id === id) as any;
    expect(row('p1').photos.map((p: any) => p.url ?? p.attachmentId)).toEqual(['https://x/w1.jpg', 'att9']);
    expect(row('p1').photoCount).toBe(2);
    expect(row('p2').photoCount).toBe(1);
    expect(row('p3')).toMatchObject({ photos: [], photoCount: 0 });
    expect(out.counts.withPhotos).toBe(2);
    for (const m of ['visitCheckin', 'visitWorkPhoto', 'attachment', 'agencyActivityMark', 'auditLog'] as const) {
      expect(db[m].findMany).toHaveBeenCalledTimes(1);
    }
    expect(db.attachment.findMany.mock.calls[0][0].where).toEqual({ entity: 'visit_plan', entityId: { in: ['p1', 'p2', 'p3'] } });
    // the storage path of a plan file is not even read
    expect(db.attachment.findMany.mock.calls[0][0].select.path).toBeUndefined();
  });

  it('a photo source that cannot be read leaves its photos out, not the list', async () => {
    const db = listDb();
    db.visitPlan.findMany.mockResolvedValue([plan('p1')]);
    db.agencyActivityMark.findMany.mockRejectedValue(new Error('boom'));
    db.visitWorkPhoto.findMany.mockResolvedValue([{ visitPlanId: 'p1', url: 'https://x/w1.jpg' }]);
    const out = await new VisitRecordsService(db).list(MANAGER, {});
    expect((out.rows[0] as any).photoCount).toBe(1);
  });

  it('"Visited by" carries whose face to show; a plan says who entered it', async () => {
    const db = listDb();
    db.officeVisit.findMany.mockResolvedValue([{
      id: 'v1', visitAt: D('2026-12-09'), visitType: 'agency_visit', status: 'completed', saleId: null, saleIds: ['u7'], createdById: 'u1',
      agencyId: 'ag1', agencyStaffId: null, customerName: null, projectId: null, photos: [], deletedAt: null,
    }]);
    db.visitPlan.findMany.mockResolvedValue([
      plan('p1', { createdById: 'u5' }),
      plan('p2'),
      plan('p3', { note: '[Yearly 2026] Visit 2/4' }),
      plan('p4'),
    ]);
    db.auditLog.findMany.mockResolvedValue([{ entityId: 'p2', userId: 'u6' }, { entityId: 'p2', userId: 'later' }]);
    db.user.findMany.mockResolvedValue([{ id: 'u5', name: 'Nina' }, { id: 'u6', name: 'Olga' }, { id: 'u7', name: 'Toon' }, { id: 'u1', name: 'John Smith' }]);
    db.employee.findMany.mockResolvedValue([{ id: 'e1', name: 'Aleksei' }]);

    const out = await new VisitRecordsService(db).list(MANAGER, {});
    const row = (id: string) => out.rows.find((r: any) => r.id === id) as any;
    expect(row('v1')).toMatchObject({ by: 'Toon', byUserId: 'u7', byEmployeeId: null, plannedBy: null });
    expect(row('p1')).toMatchObject({ by: 'Aleksei', byEmployeeId: 'e1', byUserId: null, plannedBy: { userId: 'u5', name: 'Nina', system: false } });
    expect(row('p2').plannedBy).toEqual({ userId: 'u6', name: 'Olga', system: false });
    expect(row('p3').plannedBy).toEqual({ userId: null, name: 'System', system: true });
    expect(row('p4').plannedBy).toBeNull();
    // History is asked only about the plans with no recorded creator, all at once
    expect(db.auditLog.findMany).toHaveBeenCalledTimes(1);
    expect(db.auditLog.findMany.mock.calls[0][0].where).toMatchObject({ entity: 'visit_plan', action: 'create', entityId: { in: ['p2', 'p3', 'p4'] } });
  });

  it('"Add photo" is offered only where the reader may edit', async () => {
    const db = listDb();
    const ov = (id: string, people: Record<string, unknown>) => ({
      id, visitAt: D('2026-12-09'), visitType: 'agency_visit', status: 'completed', saleId: null, saleIds: [], createdById: null,
      agencyId: null, agencyStaffId: null, customerName: 'C', projectId: null, photos: [], deletedAt: null, ...people,
    });
    db.officeVisit.findMany.mockResolvedValue([ov('mine', { saleIds: ['u1'] }), ov('theirs', { createdById: 'u9' })]);
    db.visitPlan.findMany.mockResolvedValue([plan('p1')]);

    const sales = await new VisitRecordsService(db).list(SALES, {});
    const row = (o: any, id: string) => o.rows.find((r: any) => r.id === id);
    expect(row(sales, 'mine').canAddPhoto).toBe(true);
    expect(row(sales, 'theirs').canAddPhoto).toBe(false);
    expect(row(sales, 'p1').canAddPhoto).toBe(true);

    db.employee.findFirst.mockResolvedValue({ id: 'e1', position: 'agency_support_manager' });
    const asm = await new VisitRecordsService(db).list(SALES, {});
    expect(row(asm, 'theirs').canAddPhoto).toBe(true);

    const manager = await new VisitRecordsService(db).list(MANAGER, {});
    expect(manager.rows.every((r: any) => r.canAddPhoto)).toBe(true);
  });
});

// ── adding a photo to an office visit ───────────────────────────────────────────────────────────

describe('what may be attached', () => {
  it('only a photo just stored in the visit-photos folder', () => {
    expect(cleanAttachedPhoto({ path: 'visit-photos/1765-12.jpg', type: 'image/jpeg', name: 'a.jpg', size: 10.4, caption: ' Front ' }))
      .toEqual({ photo: { path: 'visit-photos/1765-12.jpg', type: 'image/jpeg', name: 'a.jpg', size: 10, caption: 'Front' } });
    expect(cleanAttachedPhoto({ path: 'local:visit-photos/1.png', type: 'image/png' })).toEqual({ photo: expect.objectContaining({ name: 'photo', caption: null, size: null }) });
    for (const path of ['contracts/1.pdf', 'visit-photos/../id-cards/1.jpg', 'visit-photos/a/b.jpg', 'https://x/a.jpg', '', undefined]) {
      expect(cleanAttachedPhoto({ path, type: 'image/jpeg' })).toEqual({ error: expect.any(String) });
    }
    expect(cleanAttachedPhoto({ path: 'visit-photos/1.pdf', type: 'application/pdf' })).toEqual({ error: 'Only a photo can be added here.' });
    expect(cleanAttachedPhoto(null)).toEqual({ error: expect.any(String) });
  });
});

describe('OfficeVisitService.attachPhoto', () => {
  const OWNER = { id: 'u1', name: 'John', role: 'sales', activeRole: 'sales' } as never;
  const OTHER = { id: 'u2', name: 'Jane', role: 'sales', activeRole: 'sales' } as never;
  const STORED = { path: 'visit-photos/1765-1.jpg', name: '1.jpg', type: 'image/jpeg', size: 1000, caption: null };

  function make(photosAfter: unknown[], updated = 1) {
    const db = {
      officeVisit: {
        findUnique: jest.fn()
          .mockResolvedValueOnce({ id: 'v1', createdById: 'u1', saleId: null, saleIds: [], deletedAt: null, agencyId: 'ag1' })
          .mockResolvedValue({ photos: photosAfter }),
      },
      employee: { findFirst: jest.fn().mockResolvedValue({ position: 'sales' }) },
      $executeRawUnsafe: jest.fn().mockResolvedValue(updated),
    } as any;
    const realtime = { emitChange: jest.fn() } as any;
    const audit = { log: jest.fn().mockResolvedValue(undefined) } as any;
    const svc = new OfficeVisitService(db, realtime, audit, {} as any, {} as any);
    return { svc, db, realtime, audit };
  }

  it('the person on the visit adds it in one statement that keeps the limit, and History records it', async () => {
    const after = [{ path: 'visit-photos/old.jpg' }, { ...STORED }];
    const { svc, db, audit, realtime } = make(after);
    await expect(svc.attachPhoto('v1', OWNER, STORED)).resolves.toEqual({ photos: after, photoCount: 2 });
    const [sql, json, id, max, has] = db.$executeRawUnsafe.mock.calls[0];
    expect(sql).toMatch(/UPDATE "office_visits" SET "photos" = .* \|\| \$1::jsonb/s);
    expect(sql).toMatch(/jsonb_array_length\(.*\) < \$3/s);
    expect(JSON.parse(json)[0]).toMatchObject({ path: STORED.path, type: 'image/jpeg', addedById: 'u1' });
    expect([id, max, JSON.parse(has)]).toEqual(['v1', 10, [{ path: STORED.path }]]);
    expect(realtime.emitChange).toHaveBeenCalledWith('appointments', { agencyId: 'ag1' });
    expect(audit.log).toHaveBeenCalledWith('u1', 'update', 'office_visit', 'v1', expect.objectContaining({ changes: ['photos'] }));
  });

  it('somebody not on the visit is refused before anything is written', async () => {
    const { svc, db } = make([]);
    await expect(svc.attachPhoto('v1', OTHER, STORED)).rejects.toBeInstanceOf(ForbiddenException);
    expect(db.$executeRawUnsafe).not.toHaveBeenCalled();
  });

  it('a path from another folder is refused before the visit is even read', async () => {
    const { svc, db } = make([]);
    await expect(svc.attachPhoto('v1', OWNER, { ...STORED, path: 'contracts/deal.pdf' })).rejects.toBeInstanceOf(BadRequestException);
    expect(db.officeVisit.findUnique).not.toHaveBeenCalled();
  });

  it('a full visit says so; the same photo sent twice is kept once', async () => {
    const ten = Array.from({ length: 10 }, (_, i) => ({ path: `visit-photos/${i}.jpg` }));
    const full = make(ten, 0);
    await expect(full.svc.attachPhoto('v1', OWNER, STORED)).rejects.toThrow(/up to 10 photos/);
    const twice = make([{ ...STORED }], 0);
    await expect(twice.svc.attachPhoto('v1', OWNER, STORED)).resolves.toEqual({ photos: [{ ...STORED }], photoCount: 1 });
    expect(twice.audit.log).not.toHaveBeenCalled();
  });

  it('the photo can then be opened through the visit, like any of its photos', async () => {
    const { svc } = make([]);
    (svc as any).db.officeVisit.findUnique = jest.fn().mockResolvedValue({ photos: [{ ...STORED, addedById: 'u1' }] });
    await expect(svc.photoBelongsToVisit('v1', STORED.path)).resolves.toBeTruthy();
  });
});
