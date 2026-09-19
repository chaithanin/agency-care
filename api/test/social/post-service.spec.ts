import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import { SocialPostService } from '../../src/social/social-post.service';

const audit = () => ({ log: jest.fn().mockResolvedValue(undefined) } as any);
const realtime = () => ({ emitChange: jest.fn() } as any);

function makePrisma(post: any) {
  return {
    socialPost: {
      findUnique: jest.fn().mockResolvedValue(post),
      update: jest.fn().mockResolvedValue({}),
    },
    socialPostTarget: {
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      findMany: jest.fn().mockResolvedValue([]),
    },
  } as any;
}

const target = (over: any = {}) => ({ id: 't1', platform: 'facebook', adaptedBody: null, account: { status: 'active' }, status: 'pending', ...over });

describe('SocialPostService.publish (enqueue)', () => {
  it('enqueues targets and flips the post to processing', async () => {
    const prisma = makePrisma({ id: 'p1', status: 'draft', body: 'hello', media: [], targets: [target()] });
    const svc = new SocialPostService(prisma, audit(), realtime());
    await svc.publish('p1', 'u1');
    expect(prisma.socialPostTarget.updateMany).toHaveBeenCalled();
    expect(prisma.socialPost.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'processing' }) }));
  });

  it('is idempotent when the post is already processing (no re-enqueue)', async () => {
    const prisma = makePrisma({ id: 'p1', status: 'processing', body: 'hi', media: [], targets: [target()] });
    const svc = new SocialPostService(prisma, audit(), realtime());
    await svc.publish('p1');
    expect(prisma.socialPost.update).not.toHaveBeenCalled();
    expect(prisma.socialPostTarget.updateMany).not.toHaveBeenCalled();
  });

  it('rejects publishing with no targets', async () => {
    const prisma = makePrisma({ id: 'p1', status: 'draft', body: 'hi', media: [], targets: [] });
    const svc = new SocialPostService(prisma, audit(), realtime());
    await expect(svc.publish('p1')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('skips inactive accounts (marks failed) but still enqueues active ones', async () => {
    const prisma = makePrisma({
      id: 'p1', status: 'draft', body: 'hi', media: [],
      targets: [
        { id: 't-ok', platform: 'facebook', adaptedBody: null, account: { status: 'active' }, status: 'pending' },
        { id: 't-dead', platform: 'x', adaptedBody: null, account: { status: 'reauth_required' }, status: 'pending' },
      ],
    });
    const svc = new SocialPostService(prisma, audit(), realtime());
    await svc.publish('p1');
    const calls = prisma.socialPostTarget.updateMany.mock.calls;
    // one call fails the dead target, one enqueues the active target
    expect(calls.some((c: any[]) => c[0].data.status === 'failed' && c[0].where.id.in.includes('t-dead'))).toBe(true);
    expect(calls.some((c: any[]) => c[0].data.status === 'pending' && c[0].where.id.in.includes('t-ok'))).toBe(true);
    expect(prisma.socialPost.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'processing' }) }));
  });

  it('rejects publishing when no selected account is active', async () => {
    const prisma = makePrisma({ id: 'p1', status: 'draft', body: 'hi', media: [], targets: [target({ account: { status: 'reauth_required' } })] });
    const svc = new SocialPostService(prisma, audit(), realtime());
    await expect(svc.publish('p1')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('fails fast (does not enqueue) when a target violates platform rules', async () => {
    // Instagram target with no media → capability validation must block the whole publish.
    const prisma = makePrisma({ id: 'p1', status: 'draft', body: 'hi', media: [], targets: [target({ platform: 'instagram' })] });
    const svc = new SocialPostService(prisma, audit(), realtime());
    await expect(svc.publish('p1')).rejects.toBeTruthy();
    expect(prisma.socialPost.update).not.toHaveBeenCalled();
  });
});

describe('SocialPostService.retryFailed', () => {
  it('resets failed targets and returns to processing', async () => {
    const prisma = makePrisma({ id: 'p1', status: 'partially_published', body: 'hi', media: [], targets: [target()] });
    prisma.socialPostTarget.updateMany.mockResolvedValue({ count: 2 });
    const svc = new SocialPostService(prisma, audit(), realtime());
    await svc.retryFailed('p1');
    expect(prisma.socialPost.update).toHaveBeenCalledWith(expect.objectContaining({ data: { status: 'processing' } }));
  });

  it('throws when there is nothing failed to retry', async () => {
    const prisma = makePrisma({ id: 'p1', status: 'published', body: 'hi', media: [], targets: [target()] });
    prisma.socialPostTarget.updateMany.mockResolvedValue({ count: 0 });
    const svc = new SocialPostService(prisma, audit(), realtime());
    await expect(svc.retryFailed('p1')).rejects.toBeInstanceOf(BadRequestException);
  });
});
