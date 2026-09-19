import 'reflect-metadata';
import { SocialScheduler } from '../../src/social/social.scheduler';
import { SocialError } from '../../src/social/providers/social-provider.interface';

function harness(targetOver: any = {}, providerOver: any = {}) {
  const target = {
    id: 't1', postId: 'p1', accountId: 'a1', platform: 'facebook', attempts: 0,
    adaptedBody: null, remotePostId: null, remoteUrl: null,
    post: { id: 'p1', body: 'hello', media: [], status: 'processing' },
    ...targetOver,
  };
  const prisma = {
    socialPostTarget: {
      findUnique: jest.fn().mockResolvedValue(target),
      update: jest.fn().mockResolvedValue({}),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      findMany: jest.fn().mockResolvedValue([]),
    },
    socialPost: { findMany: jest.fn().mockResolvedValue([]), update: jest.fn() },
  } as any;
  const provider = {
    publishPost: jest.fn().mockResolvedValue({ remotePostId: 'r1', remoteUrl: 'https://x/r1' }),
    refreshToken: jest.fn().mockResolvedValue({ accessToken: 'new' }),
    ...providerOver,
  };
  const providers = { get: jest.fn().mockReturnValue(provider) } as any;
  const accounts = {
    buildAuth: jest.fn().mockResolvedValue({ platform: 'facebook', auth: { accountRef: 'a1', accessToken: 'tok', refreshToken: 'ref' } }),
    persistRefreshed: jest.fn().mockResolvedValue(undefined),
  } as any;
  const posts = { recomputeStatus: jest.fn().mockResolvedValue('processing') } as any;
  const realtime = { emitChange: jest.fn() } as any;
  const svc = new SocialScheduler(prisma, providers, accounts, posts, realtime);
  return { svc, prisma, provider, providers, accounts, posts, realtime };
}

const run = (svc: SocialScheduler, id = 't1') => (svc as any).processTarget(id);
const lastUpdate = (prisma: any) => prisma.socialPostTarget.update.mock.calls.at(-1)[0].data;

describe('SocialScheduler.processTarget', () => {
  it('marks a target success on a successful publish', async () => {
    const h = harness();
    await run(h.svc);
    expect(h.provider.publishPost).toHaveBeenCalled();
    expect(lastUpdate(h.prisma)).toEqual(expect.objectContaining({ status: 'success', remotePostId: 'r1' }));
    expect(h.posts.recomputeStatus).toHaveBeenCalledWith('p1');
  });

  it('schedules a retry with backoff on a retryable error', async () => {
    const h = harness({}, { publishPost: jest.fn().mockRejectedValue(new SocialError('RATE_LIMIT', 'slow down', true)) });
    await run(h.svc);
    const data = lastUpdate(h.prisma);
    expect(data.status).toBe('retrying');
    expect(data.nextAttemptAt).toBeInstanceOf(Date);
  });

  it('marks failed on a non-retryable error', async () => {
    const h = harness({}, { publishPost: jest.fn().mockRejectedValue(new SocialError('INVALID_MEDIA', 'bad video', false)) });
    await run(h.svc);
    expect(lastUpdate(h.prisma).status).toBe('failed');
  });

  it('gives up (failed) after max attempts even if retryable', async () => {
    const h = harness({ attempts: 3 }, { publishPost: jest.fn().mockRejectedValue(new SocialError('RATE_LIMIT', 'again', true)) });
    await run(h.svc);
    expect(lastUpdate(h.prisma).status).toBe('failed');
  });

  it('is idempotent: a target already published is not re-sent', async () => {
    const h = harness({ remotePostId: 'already-there' });
    await run(h.svc);
    expect(h.accounts.buildAuth).not.toHaveBeenCalled();
    expect(h.provider.publishPost).not.toHaveBeenCalled();
    expect(lastUpdate(h.prisma)).toEqual(expect.objectContaining({ status: 'success', remotePostId: 'already-there' }));
  });

  it('refreshes the token on TOKEN_EXPIRED then schedules a retry', async () => {
    const h = harness({}, { publishPost: jest.fn().mockRejectedValue(new SocialError('TOKEN_EXPIRED', 'expired', true)) });
    await run(h.svc);
    expect(h.provider.refreshToken).toHaveBeenCalled();
    expect(h.accounts.persistRefreshed).toHaveBeenCalledWith('a1', 'new', undefined, undefined);
    expect(lastUpdate(h.prisma).status).toBe('retrying');
  });

  it('fails cleanly when the account is disconnected (no auth)', async () => {
    const h = harness();
    h.accounts.buildAuth.mockResolvedValue(null);
    await run(h.svc);
    expect(lastUpdate(h.prisma).status).toBe('failed');
    expect(h.provider.publishPost).not.toHaveBeenCalled();
  });
});
