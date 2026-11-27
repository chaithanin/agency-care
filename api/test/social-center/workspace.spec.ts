import { readFileSync } from 'fs';
import { join } from 'path';
import { SocialWorkspaceService } from '../../src/social-center/social-workspace.service';
import { evidenceProblem, openUrl, stepsFor, tally, transition } from '../../src/social-center/social-task.rules';

/**
 * Social Center phase 3 (2026-11-27): one task per account, published by a person and confirmed with
 * the post's link. A person's confirmation is never shown as Meta's.
 */
describe('a task moves only forward, and only as allowed', () => {
  it('start, confirm, fail, cancel, reopen', () => {
    expect(transition('manual', 'ready', 'start')).toEqual({ to: 'in_progress' });
    expect(transition('manual', 'in_progress', 'confirm')).toEqual({ to: 'confirmed' });
    expect(transition('manual', 'ready', 'confirm')).toEqual({ to: 'confirmed' });
    expect(transition('manual', 'confirmed', 'confirm')).toMatchObject({ refused: expect.stringMatching(/User-confirmed published cannot be confirmed/) });
    expect(transition('manual', 'confirmed', 'reopen')).toEqual({ to: 'ready' });
    expect(transition('manual', 'cancelled', 'start')).toMatchObject({ refused: expect.any(String) });
  });
  it('an official task is never confirmed by hand', () => {
    expect(transition('official', 'queued', 'confirm')).toMatchObject({ refused: expect.stringMatching(/through Meta/) });
    expect(transition('official', 'queued', 'cancel')).toEqual({ to: 'cancelled' });
  });
  it('the database itself refuses mixing the two', () => {
    const sql = readFileSync(join(__dirname, '..', '..', 'src', 'prisma', 'prisma.service.ts'), 'utf8');
    expect(sql).toContain(`CHECK ("status" <> 'published' OR "mode" = 'official')`);
    expect(sql).toContain(`CHECK ("status" <> 'confirmed' OR "mode" = 'manual')`);
  });
});

describe('the link given on confirming', () => {
  it('is required, https, on the task\'s own platform, and the post rather than the home page', () => {
    expect(evidenceProblem('facebook', '')).toMatch(/Paste the link/);
    expect(evidenceProblem('facebook', 'http://facebook.com/x/posts/1')).toMatch(/https/);
    expect(evidenceProblem('facebook', 'https://www.instagram.com/p/abc/')).toMatch(/Facebook post link/);
    expect(evidenceProblem('instagram', 'https://www.instagram.com/')).toMatch(/post itself/);
    expect(evidenceProblem('instagram', 'https://www.instagram.com/p/C0abc/')).toBeNull();
    expect(evidenceProblem('facebook', 'https://www.facebook.com/nok/posts/pfbid02x')).toBeNull();
  });
  it('the person is sent to the account\'s own page, with steps for its platform', () => {
    expect(openUrl('facebook', 'https://www.facebook.com/nok')).toBe('https://www.facebook.com/nok');
    expect(openUrl('instagram', null)).toBe('https://www.instagram.com/');
    expect(stepsFor('instagram').join(' ')).toMatch(/Copy link/);
  });
  it('tallies the brief\'s numbers', () => {
    expect(tally(['ready', 'in_progress', 'confirmed', 'failed', 'cancelled', 'published', 'queued'])).toMatchObject({ total: 7, completed: 2, pending: 3, needsAttention: 1, cancelled: 1 });
  });
});

const img = { id: 'm1', url: '/social/media/m1', mime: 'image/jpeg', kind: 'image' };
const mgr = { id: 'm1', role: 'manager', activeRole: 'manager', name: 'M' } as any;
const mkt = { id: 'k1', role: 'marketing', activeRole: 'marketing', name: 'K' } as any;

function setup(postOver: Record<string, unknown> = {}) {
  const post = { id: 'p1', mode: 'guided', approvalState: 'approved', version: 2, title: 'Dec', body: 'Villas', hashtags: '#pattaya', platforms: ['facebook', 'instagram'], media: [img], variants: [{ platform: 'instagram', accountId: 'a2', body: 'For Bee', hashtags: null }], ...postOver };
  const accounts = [
    { id: 'a1', platform: 'facebook', connectionType: 'manual', status: 'active', deletedAt: null, assignees: [{ userId: 'k1' }], profileUrl: 'https://www.facebook.com/nok' },
    { id: 'a2', platform: 'instagram', connectionType: 'manual', status: 'active', deletedAt: null, assignees: [{ userId: 'k2' }] },
    { id: 'a3', platform: 'facebook', connectionType: 'manual', status: 'inactive', deletedAt: null, assignees: [] },
    { id: 'a4', platform: 'instagram', connectionType: 'meta', status: 'active', deletedAt: null, assignees: [] },
  ];
  const tasks: any[] = [];
  const events: any[] = [];
  const acctUpdates: any[] = [];
  const prisma: any = {
    socialPost: { findUnique: async () => post },
    socialAccountMembership: { findMany: async () => [{ accountId: 'a3' }] },
    socialAccountAssignee: { findMany: async ({ where }: any) => (where.userId === 'k1' ? [{ accountId: 'a1' }] : []) },
    socialAccount: { findMany: async ({ where }: any) => accounts.filter((a) => where.id.in.includes(a.id)), update: async (x: any) => acctUpdates.push(x) },
    socialPublishingBatch: { create: async ({ data }: any) => ({ id: 'b1', ...data }) },
    socialPublishingTask: {
      createMany: async ({ data }: any) => { tasks.push(...data.map((d: any, i: number) => ({ id: `t${i + 1}`, ...d }))); },
      findUnique: async ({ where }: any) => tasks.find((t) => t.id === where.id) ?? null,
      updateMany: async ({ where, data }: any) => { const t = tasks.find((x) => x.id === where.id && x.status === where.status); if (!t) return { count: 0 }; Object.assign(t, data); return { count: 1 }; },
    },
    socialTaskEvent: { create: async ({ data }: any) => events.push(data) },
    socialMediaFile: { findUnique: async () => null },
    user: { findUnique: async () => ({ isActive: true }) },
  };
  return { svc: new SocialWorkspaceService(prisma, { log: jest.fn() } as any), tasks, events, acctUpdates };
}

describe('preparing a batch', () => {
  it('one task per account; an account that cannot take it gets a FAILED task with the reason, not silence', async () => {
    const { svc, tasks } = setup();
    const r = await svc.prepare(mgr, { postId: 'p1', accountIds: ['a1', 'a2'], groupIds: ['g1'] });
    expect(r).toMatchObject({ tasks: 3, ready: 2, failed: 1 });
    expect(tasks.find((t) => t.accountId === 'a1')).toMatchObject({ status: 'ready', mode: 'manual', caption: 'Villas\n\n#pattaya', assigneeId: 'k1' });
    expect(tasks.find((t) => t.accountId === 'a2')).toMatchObject({ status: 'ready', caption: 'For Bee\n\n#pattaya', assigneeId: 'k2' });
    expect(tasks.find((t) => t.accountId === 'a3')).toMatchObject({ status: 'failed', error: 'The account is switched off' });
  });

  it('only an approved post; marketing staff only for the accounts assigned to them', async () => {
    await expect(setup({ approvalState: 'pending' }).svc.prepare(mgr, { postId: 'p1', accountIds: ['a1'] })).rejects.toThrow(/both steps approved/);
    await expect(setup().svc.prepare(mkt, { postId: 'p1', accountIds: ['a1', 'a2'] })).rejects.toThrow(/1 of the chosen accounts are not assigned to you/);
    await expect(setup().svc.prepare(mkt, { postId: 'p1', accountIds: ['a1'] })).resolves.toMatchObject({ ready: 1 });
  });

  it('Instagram without a photo fails for Instagram and still goes to Facebook', async () => {
    const { svc, tasks } = setup({ media: [] });
    await svc.prepare(mgr, { postId: 'p1', accountIds: ['a1', 'a2'] });
    expect(tasks.find((t) => t.accountId === 'a1').status).toBe('ready');
    expect(tasks.find((t) => t.accountId === 'a2')).toMatchObject({ status: 'failed', error: expect.stringMatching(/Instagram: a post needs at least one photo/) });
  });
});

describe('publishing by hand', () => {
  it('the assignee confirms with the post link; who and when are kept; the account shows its last post', async () => {
    const { svc, tasks, events, acctUpdates } = setup();
    await svc.prepare(mgr, { postId: 'p1', accountIds: ['a1'] });
    await expect(svc.act({ ...mkt, id: 'k9' }, 't1', 'start', {})).rejects.toThrow(/assigned to someone else/);
    await svc.act(mkt, 't1', 'start', {});
    await expect(svc.act(mkt, 't1', 'confirm', {})).rejects.toThrow(/Paste the link/);
    await svc.act(mkt, 't1', 'confirm', { evidenceUrl: 'https://www.facebook.com/nok/posts/123' });
    expect(tasks[0]).toMatchObject({ status: 'confirmed', confirmedById: 'k1', evidenceUrl: 'https://www.facebook.com/nok/posts/123' });
    expect(events.map((e) => [e.fromStatus, e.toStatus])).toEqual([['ready', 'in_progress'], ['in_progress', 'confirmed']]);
    expect(acctUpdates[0]).toMatchObject({ where: { id: 'a1' } });
    await expect(svc.act(mkt, 't1', 'reopen', { note: 'wrong account' })).rejects.toThrow(/manager/);
    await svc.act(mgr, 't1', 'reopen', { note: 'posted on the wrong profile' });
    expect(tasks[0]).toMatchObject({ status: 'ready', evidenceUrl: null, confirmedById: null });
  });

  it('a failure needs a reason', async () => {
    const { svc, tasks } = setup();
    await svc.prepare(mgr, { postId: 'p1', accountIds: ['a1'] });
    await expect(svc.act(mkt, 't1', 'fail', {})).rejects.toThrow(/what went wrong/);
    await svc.act(mkt, 't1', 'fail', { note: 'Facebook asked to verify the account' });
    expect(tasks[0]).toMatchObject({ status: 'failed', error: 'Facebook asked to verify the account' });
  });
});

describe('an account connected through Meta (phase 5)', () => {
  it('is queued for Meta, never handed to a person; what Meta will not take fails with the reason', async () => {
    const a = setup();
    await a.svc.prepare(mgr, { postId: 'p1', accountIds: ['a4'] });
    expect(a.tasks[0]).toMatchObject({ mode: 'official', status: 'queued', error: null });
    const b = setup({ media: [{ id: 'm2', url: '/social/media/m2', mime: 'image/png', kind: 'image' }] });
    await b.svc.prepare(mgr, { postId: 'p1', accountIds: ['a4'] });
    expect(b.tasks[0]).toMatchObject({ mode: 'official', status: 'failed', error: expect.stringMatching(/only JPEG/) });
    await expect(a.svc.act(mgr, 't1', 'confirm', { evidenceUrl: 'https://www.instagram.com/p/x/' })).rejects.toThrow(/through Meta/);
  });
});
