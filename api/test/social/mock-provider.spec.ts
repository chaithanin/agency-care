import 'reflect-metadata';
import { MockProvider } from '../../src/social/providers/mock.provider';
import { SocialError, PublishInput } from '../../src/social/providers/social-provider.interface';

const input = (body: string): PublishInput => ({ body, media: [], auth: { accountRef: 'acct1', accessToken: 't' } });

async function errOf(fn: () => Promise<unknown>): Promise<SocialError> {
  try { await fn(); throw new Error('expected to throw'); } catch (e) { return e as SocialError; }
}

describe('MockProvider', () => {
  it('publishes successfully by default and returns a remote id + url', async () => {
    const p = new MockProvider('facebook');
    const res = await p.publishPost(input('hello world'));
    expect(res.remotePostId).toMatch(/facebookpost_/);
    expect(res.remoteUrl).toContain('facebook.com');
  });

  it('forces a non-retryable failure with MOCK_FAIL_<PLATFORM>', async () => {
    const e = await errOf(() => new MockProvider('tiktok').publishPost(input('please MOCK_FAIL_TIKTOK now')));
    expect(e).toBeInstanceOf(SocialError);
    expect(e.code).toBe('PLATFORM_ERROR');
    expect(e.retryable).toBe(false);
    expect(e.action).toBeTruthy();
  });

  it('forces a retryable rate-limit with MOCK_RETRY_<PLATFORM>', async () => {
    const e = await errOf(() => new MockProvider('x').publishPost(input('MOCK_RETRY_X')));
    expect(e.code).toBe('RATE_LIMIT');
    expect(e.retryable).toBe(true);
  });

  it('forces a token-expired error with MOCK_EXPIRED', async () => {
    const e = await errOf(() => new MockProvider('instagram').publishPost({ ...input('MOCK_EXPIRED'), media: [{ url: 'x', mime: 'image/jpeg', kind: 'image' }] }));
    expect(e.code).toBe('TOKEN_EXPIRED');
    expect(e.retryable).toBe(true);
  });

  it('only fails the targeted platform, not others', async () => {
    // A body that fails TikTok should still succeed on Facebook.
    await expect(new MockProvider('facebook').publishPost(input('MOCK_FAIL_TIKTOK'))).resolves.toBeTruthy();
    await expect(new MockProvider('tiktok').publishPost(input('MOCK_FAIL_TIKTOK'))).rejects.toBeInstanceOf(SocialError);
  });

  it('exchangeCode returns a connected account with a token', async () => {
    const r = await new MockProvider('facebook').exchangeCode();
    expect(r.accountRef).toBeTruthy();
    expect(r.accessToken).toContain('mock_token_');
    expect(r.scopes.length).toBeGreaterThan(0);
  });

  it('is always configured', () => {
    expect(new MockProvider('x').isConfigured()).toBe(true);
  });
});
