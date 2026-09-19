import {
  SocialProvider, Platform, PublishInput, PublishResult, OAuthStartResult, OAuthCallbackResult,
  AccountAuth, AnalyticsResult, SocialError,
} from './social-provider.interface';
import { randomBytes } from 'crypto';

// Deterministic mock provider — makes the ENTIRE pipeline testable with no real credentials.
// Behaviour is driven by keywords in the post body so tests/QA can force outcomes:
//   "MOCK_FAIL_<PLATFORM>"  → that platform FAILS (PLATFORM_ERROR, not retryable)
//   "MOCK_RETRY_<PLATFORM>" → fails RATE_LIMIT (retryable) — exercises backoff
//   "MOCK_EXPIRED"          → TOKEN_EXPIRED (retryable after refresh)
//   otherwise               → SUCCESS with a fake remote id/url
// Platform names uppercased: FACEBOOK | INSTAGRAM | TIKTOK | X.

function rid(prefix: string): string {
  return `${prefix}_${randomBytes(6).toString('hex')}`;
}

export class MockProvider implements SocialProvider {
  constructor(public readonly platform: Platform) {}

  isConfigured(): boolean { return true; } // mock is always "configured"

  buildAuthorizeUrl(redirectUri: string): OAuthStartResult {
    const state = randomBytes(16).toString('hex');
    // Point straight back at our own callback so the connect flow completes without a real IdP.
    const url = `${redirectUri}?code=mock_code_${this.platform}&state=${state}&mock=1`;
    return { url, state, codeVerifier: randomBytes(16).toString('hex') };
  }

  async exchangeCode(): Promise<OAuthCallbackResult> {
    const names: Record<Platform, { name: string; user: string }> = {
      facebook: { name: 'LOVEiT Official (Mock)', user: 'loveitofficial' },
      instagram: { name: 'LOVEiT Property (Mock)', user: 'loveitproperty' },
      tiktok: { name: 'LOVEiT (Mock)', user: 'loveit' },
      x: { name: 'LOVEiT (Mock)', user: 'loveit_x' },
    };
    const n = names[this.platform];
    return {
      accountRef: rid(`${this.platform}acct`),
      accountName: n.name,
      username: n.user,
      profileImageUrl: undefined,
      accessToken: `mock_token_${rid('t')}`,
      refreshToken: `mock_refresh_${rid('r')}`,
      tokenExpiresAt: new Date(Date.now() + 60 * 24 * 3600 * 1000),
      scopes: ['mock.publish', 'mock.read'],
      meta: { mock: true },
    };
  }

  async refreshToken(): Promise<Partial<OAuthCallbackResult>> {
    return { accessToken: `mock_token_${rid('t')}`, tokenExpiresAt: new Date(Date.now() + 60 * 24 * 3600 * 1000) };
  }

  async validateConnection(_auth: AccountAuth): Promise<boolean> { return true; }

  async publishPost(input: PublishInput): Promise<PublishResult> {
    const body = (input.body || '').toUpperCase();
    const P = this.platform.toUpperCase();
    // simulate network latency without blocking the event loop long
    await new Promise((r) => setTimeout(r, 120));

    if (body.includes(`MOCK_FAIL_${P}`)) {
      throw new SocialError('PLATFORM_ERROR', `Mock: ${this.platform} rejected the post.`, false,
        this.platform === 'tiktok' ? 'Upload an MP4 with supported dimensions.' : 'Check the content and try again.');
    }
    if (body.includes(`MOCK_RETRY_${P}`)) {
      throw new SocialError('RATE_LIMIT', `Mock: ${this.platform} rate limit hit.`, true, 'Will retry automatically.');
    }
    if (body.includes('MOCK_EXPIRED')) {
      throw new SocialError('TOKEN_EXPIRED', `Mock: ${this.platform} token expired.`, true, 'Reconnect the account.');
    }

    const id = rid(`${this.platform}post`);
    const urls: Record<Platform, string> = {
      facebook: `https://facebook.com/${input.auth.accountRef}/posts/${id}`,
      instagram: `https://instagram.com/p/${id}`,
      tiktok: `https://tiktok.com/@${input.auth.accountRef}/video/${id}`,
      x: `https://x.com/i/status/${id}`,
    };
    return { remotePostId: id, remoteUrl: urls[this.platform] };
  }

  async getAnalytics(_auth: AccountAuth, _remotePostId: string): Promise<AnalyticsResult> {
    const rand = (n: number) => Math.floor((Date.now() % (n * 7)) / 7);
    return {
      impressions: 500 + rand(4000), reach: 300 + rand(3000),
      likes: rand(400), comments: rand(80), shares: rand(60), views: rand(9000), clicks: rand(200),
      raw: { mock: true },
    };
  }
}
