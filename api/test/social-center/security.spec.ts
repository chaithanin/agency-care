import { SocialPostsService } from '../../src/social-center/social-posts.service';
import { SocialWorkspaceService } from '../../src/social-center/social-workspace.service';
import { SocialOfficialService } from '../../src/social-center/social-official.service';
import { SocialAccountsService } from '../../src/social-center/social-accounts.service';
import { ConflictException, ServiceUnavailableException } from '@nestjs/common';

/**
 * The independent security review of the Social Center (2026-11-27), one test per finding fixed.
 * Each names the hole it closes, so a later change that reopens it fails here by name.
 */
const u = (id: string, role: string) => ({ id, role, activeRole: role, name: id }) as any;

describe('an editor of a version never approves it (finding 2)', () => {
  function setup(post: Record<string, unknown>) {
    const p: any = { id: 'p1', mode: 'guided', approvalState: 'pending', version: 2, createdById: 'k1', title: 't', body: 'b', platforms: ['facebook'], media: [], variants: [], ...post };
    const prisma: any = {
      socialPost: { findUnique: async () => p, updateMany: async () => ({ count: 1 }) },
      marketingApproval: { findMany: async () => [], create: async () => undefined },
      user: { findMany: async () => [] },
      $transaction: async (fn: any) => fn(prisma),
    };
    return new SocialPostsService(prisma, { log: jest.fn() } as any, { createInAppFor: jest.fn(async () => undefined) } as any, {} as any);
  }
  it('a manager who edited a marketing user\'s post cannot then approve it', async () => {
    await expect(setup({ editorIds: ['m1'] }).decide(u('m1', 'manager'), 'p1', { decision: 'approved' })).rejects.toThrow(/wrote or edited this version/);
    await expect(setup({ editorIds: ['k1'] }).decide(u('m1', 'manager'), 'p1', { decision: 'approved' })).resolves.toMatchObject({ step: 1 });
  });
});

describe('tasks (findings 5 and 7)', () => {
  function setup(task: Record<string, unknown>, assigned: string[] = ['a1']) {
    const t: any = { id: 't1', accountId: 'a1', platform: 'facebook', mode: 'manual', status: 'ready', assigneeId: 'k1', ...task };
    const prisma: any = {
      socialPublishingTask: { findUnique: async () => t, updateMany: async () => ({ count: 1 }) },
      socialAccountAssignee: { findMany: async () => assigned.map((accountId) => ({ accountId })) },
      socialTaskEvent: { create: async () => undefined },
      socialAccount: { update: async () => undefined },
      socialMediaFile: { findUnique: async ({ where }: any) => ({ f_mine: { uploadedById: 'k1', kind: 'image' }, f_other: { uploadedById: 'k9', kind: 'image' }, f_video: { uploadedById: 'k1', kind: 'video' } } as any)[where.id] ?? null },
      user: { findUnique: async ({ where }: any) => ({ k2: { isActive: true, role: 'sales', activeRole: 'sales' } } as any)[where.id] ?? null },
      socialPost: { findUnique: async () => ({ id: 'p1', mode: 'guided', approvalState: 'approved', variants: [] }) },
    };
    return new SocialWorkspaceService(prisma, { log: jest.fn() } as any);
  }
  const link = 'https://www.facebook.com/nok/posts/1';
  it('an assignee whose account was taken away can no longer act on its tasks', async () => {
    await expect(setup({}, []).act(u('k1', 'marketing'), 't1', 'start', {})).rejects.toThrow(/no longer assigned/);
    await expect(setup({}).act(u('k1', 'marketing'), 't1', 'start', {})).resolves.toMatchObject({ status: 'in_progress' });
  });
  it('the screenshot must be an image the confirming person uploaded', async () => {
    await expect(setup({}).act(u('k1', 'marketing'), 't1', 'confirm', { evidenceUrl: link, evidenceFileId: 'f_other' })).rejects.toThrow(/image you uploaded/);
    await expect(setup({}).act(u('k1', 'marketing'), 't1', 'confirm', { evidenceUrl: link, evidenceFileId: 'f_video' })).rejects.toThrow(/image you uploaded/);
    await expect(setup({}).act(u('k1', 'marketing'), 't1', 'confirm', { evidenceUrl: link, evidenceFileId: 'f_mine' })).resolves.toMatchObject({ status: 'confirmed' });
  });
  it('only a manager assigns a batch to someone else, and only to a Social Center person', async () => {
    await expect(setup({}).prepare(u('k1', 'marketing'), { postId: 'p1', accountIds: ['a1'], assigneeId: 'k2' })).rejects.toThrow(/Only a manager assigns/);
    await expect(setup({}).prepare(u('m1', 'manager'), { postId: 'p1', accountIds: ['a1'], assigneeId: 'k2' })).rejects.toThrow(/marketing person or manager/);
  });
});

describe('marketing staff see their own accounts (finding 6)', () => {
  it('the account list is filtered by assignment for marketing, not for managers', async () => {
    const findMany = jest.fn(async () => []);
    const svc = new SocialAccountsService({ socialAccount: { findMany }, user: { findMany: async () => [] } } as any, {} as any);
    await svc.list(u('k1', 'marketing'), {});
    await svc.list(u('m1', 'manager'), {});
    expect((findMany.mock.calls[0] as any)[0].where.AND).toEqual([{ assignees: { some: { userId: 'k1' } } }]);
    expect((findMany.mock.calls[1] as any)[0].where.AND).toBeUndefined();
  });
});

describe('official publishing (findings 3, 4 and 8)', () => {
  function setup(write: (...a: any[]) => Promise<string>, claimOk = true) {
    process.env.INTEGRATION_TOKEN_KEY = 'a-long-enough-integration-key';
    const t: any = { id: 't1', mode: 'official', status: 'queued', attempts: 0, accountId: 'a1', platform: 'facebook', account: { accountRef: 'PAGE1' }, batch: { createdById: 'm1' }, caption: 'x', media: [] };
    const updates: any[] = [];
    const findMany = jest.fn(async () => [t]);
    const prisma: any = {
      socialPublishingTask: {
        findMany,
        updateMany: async ({ where, data }: any) => { updates.push(data); if ('claimedUntil' in data && where.OR && !claimOk) return { count: 0 }; Object.assign(t, data); return { count: 1 }; },
        update: async ({ data }: any) => { updates.push(data); Object.assign(t, data); },
      },
      socialTaskEvent: { create: async () => undefined },
      socialAccount: { update: async () => undefined },
    };
    const conn: any = { systemToken: async () => 'SYS', read: async () => ({ ok: true, body: { access_token: 'PT' } }) };
    const svc = new SocialOfficialService(prisma, { log: jest.fn() } as any, {} as any, conn, { write: jest.fn(write) } as any);
    return { svc, t, updates, findMany };
  }
  const now = Date.parse('2026-11-27T05:00:00Z');
  it('a task another run has claimed is skipped; the due query needs a live Meta account', async () => {
    const s = setup(async () => 'POST1', false);
    expect(await s.svc.publishDue(now)).toEqual({ due: 1, published: 0 });
    const where = (s.findMany.mock.calls[0] as any)[0].where;
    expect(where.account).toEqual({ connectionType: 'meta', status: 'active', deletedAt: null });
  });
  it('"being sent right now" is not a failure and not an attempt', async () => {
    const s = setup(async () => { throw new ConflictException('This is being sent to Meta right now'); });
    await s.svc.publishDue(now);
    expect(s.t).toMatchObject({ status: 'queued', attempts: 0, claimedUntil: null });
  });
  it('no answer from Meta: Failed for a person to check, never retried into a second public post', async () => {
    const s = setup(async () => { throw new ServiceUnavailableException('No answer from Meta (timeout).'); });
    await s.svc.publishDue(now);
    expect(s.t).toMatchObject({ status: 'failed', attempts: 1 });
    expect(s.t.error).toMatch(/may have been posted\. Check the Page/);
  });
  it('the media signing key is derived, never the JWT secret, and refused when too short', () => {
    const s = setup(async () => 'x');
    const a = s.svc.mediaLink('f1', now);
    process.env.INTEGRATION_TOKEN_KEY = 'short';
    process.env.JWT_ACCESS_SECRET = 'a-long-jwt-secret-that-must-never-sign-media';
    expect((s.svc as any).secret).toBe('');
    process.env.INTEGRATION_TOKEN_KEY = 'a-long-enough-integration-key';
    expect(s.svc.mediaLink('f1', now)).toBe(a);
    expect((s.svc as any).secret).not.toBe('a-long-enough-integration-key');
    delete process.env.JWT_ACCESS_SECRET;
  });
});
