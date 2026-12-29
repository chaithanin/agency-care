import { HomeService } from '../../src/home/home.service';
import {
  mergeFiles, mergePhotoKeys, officeVisitPhotoKeys, planFiles, planPhotoKey, taskMedia, uniqueRefs,
} from '../../src/home/feed-media.rules';

/**
 * Every Home feed card shows the photos and files of what it is about (owner, 2026-12-27).
 *
 * The report, with a phone screenshot of three cards and not one photo: "The photo of the activities
 * need to show also here or the attached file" - Taisa's "Follow Up — Thai Lux Pattaya Co.,Ltd." task
 * ("send a professional photos of show room"), Harry's "Updated an office visit" for Mr. Phyo, and
 * Harry's "Planned a Call plan for 28 Dec.". A card showed only public photos its own row carried;
 * the private ones, the plans' five places and every file were left out (feed-media.rules.ts).
 */

describe('the photos and files a card shows', () => {
  it('an office visit: the form’s public photos and the Visits page’s private ones, each once', () => {
    const keys = officeVisitPhotoKeys('OV1', [
      { url: 'https://cdn/a.jpg', name: 'a.jpg' },
      { path: 'office-visits/OV1/b.jpg', name: 'b.jpg' },
      { path: 'office-visits/OV1/b.jpg' },
      // both: the private path is the photo
      { path: 'office-visits/OV1/c.jpg', url: 'https://cdn/old-c.jpg' },
      'https://cdn/d.jpg', null, 7, { name: 'nothing to show' },
    ]);
    expect(keys).toEqual([
      'https://cdn/a.jpg', 'office-visit:OV1:office-visits/OV1/b.jpg', 'office-visit:OV1:office-visits/OV1/c.jpg', 'https://cdn/d.jpg',
    ]);
    expect(officeVisitPhotoKeys('OV1', null)).toEqual([]);
  });

  it('a plan’s photo is its public url or its file’s key; a stored path is never sent', () => {
    expect(planPhotoKey({ url: ' https://cdn/x.jpg ', source: 'work' })).toBe('https://cdn/x.jpg');
    expect(planPhotoKey({ attachmentId: 'a1', source: 'attachment' })).toBe('attachment:a1');
    expect(planPhotoKey({ source: 'work' })).toBeNull();
  });

  it('a plan’s files are the ones that are not pictures, from its attachments and its conversation log', () => {
    const files = planFiles('P1', {
      attachments: [
        { id: 'a1', entityId: 'P1', name: 'showroom.jpg', contentType: 'image/jpeg' },
        { id: 'a2', entityId: 'P1', name: 'price-list.pdf', contentType: 'application/pdf' },
        { id: 'a3', entityId: 'P9', name: 'other-plan.pdf', contentType: 'application/pdf' },
      ],
      conversations: [{ visitPlanId: 'P1', attachments: [{ url: 'https://cdn/chat.png', name: 'chat.png' }, { url: 'https://cdn/contract.docx', name: 'contract.docx' }] }],
    });
    expect(files).toEqual([
      { name: 'price-list.pdf', attachmentId: 'a2', type: 'application/pdf' },
      { name: 'contract.docx', url: 'https://cdn/contract.docx', type: null },
    ]);
  });

  it('a task’s files: pictures in the strip, the rest as files', () => {
    expect(taskMedia('t1', [
      { id: 'f1', entityId: 't1', name: 'room.png', contentType: 'image/png' },
      { id: 'f2', entityId: 't1', name: 'quote.pdf', contentType: 'application/pdf' },
      { id: 'f3', entityId: 't2', name: 'theirs.png', contentType: 'image/png' },
    ])).toEqual({ photos: ['attachment:f1'], files: [{ name: 'quote.pdf', attachmentId: 'f2', type: 'application/pdf' }] });
  });

  it('each photo, file and record once', () => {
    expect(mergePhotoKeys(['a', 'b'], null, ['b', 'c', ''])).toEqual(['a', 'b', 'c']);
    expect(mergeFiles([{ name: 'x', attachmentId: '1' }], [{ name: 'x again', attachmentId: '1' }, { name: 'y', url: 'u' }, { name: 'z' }]))
      .toEqual([{ name: 'x', attachmentId: '1' }, { name: 'y', url: 'u' }]);
    expect(uniqueRefs([{ kind: 'plan', id: 'P1' }, { kind: 'plan', id: 'P1' }, { kind: 'task', id: 'P1' }, null]))
      .toEqual([{ kind: 'plan', id: 'P1' }, { kind: 'task', id: 'P1' }]);
  });
});

// ── the screenshot's three cards, through the whole feed ─────────────────────────────────────────

type Rec = Record<string, any>;
const MANAGER = { id: 'u-viewer', role: 'manager' } as never;
const at = (iso: string) => new Date(iso);
const THAI_LUX = 'Thai Lux Pattaya Co.,Ltd.';
const plan = (id: string, over: Rec = {}) => ({
  id, agencyId: 'AG1', employeeId: 'e-taisa', planDate: at('2026-12-26T00:00:00Z'), actionType: null, workflowTemplate: 'routine_visit',
  communicationType: null, plannedCommunicationType: null, communicationPlatform: null, communicationPlatformOther: null,
  createdById: 'u-taisa', note: null, agency: { name: THAI_LUX }, employee: { name: 'Taisa', userId: 'u-taisa', user: { photoUrl: null } }, ...over,
});
const PLANS = [
  plan('P1'), // the visit whose report made the follow-up
  plan('P2', { planDate: at('2027-01-12T00:00:00Z') }), // the follow-up's own plan
  plan('P3', { agencyId: 'AG2', employeeId: 'e-harry', planDate: at('2026-12-28T00:00:00Z'), workflowTemplate: 'call_appointment', agency: { name: 'Rising Star - Bangkok Condo' } }),
];
const VISIT = {
  id: 'OV1', customerName: 'Mr. Phyo', agencyId: 'AG2', purpose: 'make_photo_video', visitAt: at('2026-12-26T08:00:00Z'), status: 'done',
  saleId: 'u-harry', saleIds: [], createdById: 'u-harry', deletedAt: null,
  photos: [{ url: 'https://cdn/ov-public.jpg', name: 'public.jpg' }, { path: 'office-visits/OV1/private.jpg', name: 'private.jpg' }],
};
const audit = (id: string, entity: string, entityId: string, action: string, metadata: Rec, s: number) => ({
  id, entity, entityId, action, userId: 'u-harry', createdAt: at(`2026-12-26T10:00:${String(s).padStart(2, '0')}Z`), metadata, user: { name: 'Harry', photoUrl: null },
});

function service(fail: string[] = []) {
  const asked: { model: string; op: string; args: Rec }[] = [];
  const ids = (a: Rec) => a?.where?.id?.in as string[] | undefined;
  const answer: Record<string, (a: Rec) => unknown> = {
    'task.findMany': () => [{
      id: 't9', title: `Follow Up — ${THAI_LUX}`, description: 'send a professional photos of show room', status: 'pending', type: 'auto',
      sourceType: 'seller_follow_up', sourceId: 'fu9', visitPlanId: 'P2', dueDate: at('2027-01-12T00:00:00Z'), createdById: 'u-taisa',
      assignedToId: 'e-taisa', doneAt: null, updatedAt: at('2026-12-26T11:00:00Z'), assignedTo: { name: 'Taisa', userId: 'u-taisa', user: { photoUrl: null } },
      agency: { name: THAI_LUX },
    }],
    'sellerFollowUp.findMany': () => [{ id: 'fu9', originType: 'visit_plan', originId: 'P1' }],
    'auditLog.findMany': (a) => (a.where?.action === 'create' ? [] : [
      audit('a2', 'office_visit', 'OV1', 'update', { changes: ['note', 'result', 'nextAction'] }, 2),
      audit('a1', 'visit_plan', 'P3', 'create', { after: { planDate: '2026-12-28' } }, 1),
    ]),
    'visitPlan.findMany': (a) => PLANS.filter((p) => ids(a)?.includes(p.id)),
    'officeVisit.findMany': (a) => [VISIT].filter((v) => !ids(a) || ids(a)!.includes(v.id)),
    'agency.findMany': () => [{ id: 'AG2', name: 'Rising Star - Bangkok Condo' }],
    // the plans' photos: only the read that names the plans (the feed's own check-in cards ask by person)
    'visitCheckin.findMany': (a) => (a.where?.visitPlanId?.in
      ? [{ visitPlanId: 'P1', photos: [{ url: 'https://cdn/checkin.jpg', phase: 'before', takenAt: null }] }] : []),
    'visitWorkPhoto.findMany': () => [{ visitPlanId: 'P1', url: 'https://cdn/work.jpg', caption: null, takenAt: null }],
    'attachment.findMany': (a) => (a.where?.entity === 'task'
      ? [{ id: 'f9', entityId: 't9', name: 'quotation.pdf', contentType: 'application/pdf' }]
      : [
        { id: 'p1img', entityId: 'P1', name: 'showroom.jpg', contentType: 'image/jpeg', size: 1, createdAt: null },
        { id: 'p3img', entityId: 'P3', name: 'brochure.png', contentType: 'image/png', size: 1, createdAt: null },
        { id: 'p3pdf', entityId: 'P3', name: 'price-list.pdf', contentType: 'application/pdf', size: 1, createdAt: null },
      ]),
  };
  const prisma = new Proxy({}, {
    get: (_t, model: string) => new Proxy({}, {
      get: (_m, op: string) => async (args: Rec) => {
        asked.push({ model, op, args });
        if (fail.includes(`${model}.${op}`)) throw new Error('database away');
        const f = answer[`${model}.${op}`];
        return f ? f(args) : op === 'count' ? 0 : op.endsWith('Many') ? [] : null;
      },
    }),
  });
  return { svc: new HomeService(prisma as never, {} as never, {} as never), asked };
}

describe('HomeService.feed: the screenshot’s cards show their photos and files', () => {
  it('the follow-up task: the photos of the visit it came from, and its own file', async () => {
    const { svc } = service();
    const card = (await svc.feed(MANAGER, {})).find((p: Rec) => p.id === 'task-t9');
    expect(card.photos).toEqual(['https://cdn/checkin.jpg', 'https://cdn/work.jpg', 'attachment:p1img']);
    expect(card.photoCount).toBe(3);
    expect(card.files).toEqual([{ name: 'quotation.pdf', attachmentId: 'f9', type: 'application/pdf' }]);
  });

  it('"Updated an office visit": the visit’s photos, the private one as a key the page fetches', async () => {
    const { svc } = service();
    const feed = await svc.feed(MANAGER, {});
    const edit = feed.find((p: Rec) => p.id === 'au-a2');
    expect(edit.title).toBe('Updated an office visit');
    expect(edit.photos).toEqual(['https://cdn/ov-public.jpg', 'office-visit:OV1:office-visits/OV1/private.jpg']);
    // the visit's own card shows the private one too, not only the public one
    expect(feed.find((p: Rec) => p.id === 'ov-OV1').photos).toEqual(edit.photos);
  });

  it('"Planned a Call plan": the plan’s picture in the strip, its PDF as a file', async () => {
    const { svc } = service();
    const card = (await svc.feed(MANAGER, {})).find((p: Rec) => p.id === 'au-a1');
    expect(card.photos).toEqual(['attachment:p3img']);
    expect(card.files).toEqual([{ name: 'price-list.pdf', attachmentId: 'p3pdf', type: 'application/pdf' }]);
  });

  it('read once for the cards on the page, and the bookkeeping does not reach it', async () => {
    const { svc, asked } = service();
    const feed = await svc.feed(MANAGER, {});
    const mediaPlans = asked.filter((x) => x.model === 'visitPlan' && x.args?.select?.agencyId);
    expect(mediaPlans).toHaveLength(1);
    expect(mediaPlans[0].args.where.id.in.sort()).toEqual(['P1', 'P2', 'P3']);
    expect(asked.filter((x) => x.model === 'attachment' && x.args?.where?.entity === 'task')).toHaveLength(1);
    expect(asked.filter((x) => x.model === 'attachment' && x.args?.where?.entity === 'visit_plan')).toHaveLength(1);
    for (const p of feed) expect(p).not.toHaveProperty('media');
  });

  it('a read that fails leaves the cards without those photos, never the feed without its cards', async () => {
    const { svc } = service(['attachment.findMany', 'visitPlan.findMany']);
    const feed = await svc.feed(MANAGER, {});
    expect(feed.map((p: Rec) => p.id)).toEqual(expect.arrayContaining(['task-t9', 'au-a2', 'au-a1']));
    expect(feed.find((p: Rec) => p.id === 'task-t9')).not.toHaveProperty('files');
    // the office visit's photos are on its own row and still show
    expect(feed.find((p: Rec) => p.id === 'au-a2').photos).toHaveLength(2);
  });
});
