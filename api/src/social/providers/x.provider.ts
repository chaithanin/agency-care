import { BaseProvider } from './base.provider';
import {
  SocialProvider, Platform, PublishInput, PublishResult, OAuthStartResult, OAuthCallbackResult,
  AccountAuth, AnalyticsResult, SocialError,
} from './social-provider.interface';
import { randomBytes, createHash } from 'crypto';

// X (Twitter) API v2 with OAuth 2.0 PKCE. Writing tweets/media requires a PAID API tier.
// VERIFY against https://developer.x.com/en/docs/x-api. Media upload still uses v1.1
// (https://upload.twitter.com/1.1/media/upload.json) and is left as a follow-up (see publishPost).
const ID = 'SOCIAL_X_CLIENT_ID';
const SECRET = 'SOCIAL_X_CLIENT_SECRET';

function pkce() {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

export class XProvider extends BaseProvider implements SocialProvider {
  readonly platform: Platform = 'x';
  isConfigured(): boolean { return this.configured(ID, SECRET); }

  buildAuthorizeUrl(redirectUri: string): OAuthStartResult {
    if (!this.isConfigured()) this.notConfigured('X');
    const state = randomBytes(16).toString('hex');
    const { verifier, challenge } = pkce();
    const scope = 'tweet.read tweet.write users.read offline.access';
    const url = `https://twitter.com/i/oauth2/authorize?` + this.form({
      response_type: 'code', client_id: process.env[ID], redirect_uri: redirectUri, scope, state,
      code_challenge: challenge, code_challenge_method: 'S256',
    });
    return { url, state, codeVerifier: verifier };
  }

  private basicAuth(): string {
    return 'Basic ' + Buffer.from(`${process.env[ID]}:${process.env[SECRET]}`).toString('base64');
  }

  async exchangeCode(code: string, redirectUri: string, codeVerifier?: string): Promise<OAuthCallbackResult> {
    if (!this.isConfigured()) this.notConfigured('X');
    const tok = await this.http<{ access_token: string; refresh_token?: string; expires_in?: number }>(
      'https://api.twitter.com/2/oauth2/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: this.basicAuth() },
        body: this.form({ code, grant_type: 'authorization_code', redirect_uri: redirectUri, code_verifier: codeVerifier }),
      });
    const me = await this.http<{ data: { id: string; name: string; username: string } }>(
      'https://api.twitter.com/2/users/me?user.fields=profile_image_url', {
        headers: { Authorization: `Bearer ${tok.access_token}` },
      });
    return {
      accountRef: me.data.id, accountName: me.data.name, username: me.data.username,
      accessToken: tok.access_token, refreshToken: tok.refresh_token,
      tokenExpiresAt: tok.expires_in ? new Date(Date.now() + tok.expires_in * 1000) : undefined,
      scopes: ['tweet.write'], meta: { userId: me.data.id },
    };
  }

  async refreshToken(auth: AccountAuth): Promise<Partial<OAuthCallbackResult>> {
    if (!auth.refreshToken) throw new SocialError('AUTH_ERROR', 'No refresh token for X account.', false, 'Reconnect the account.');
    const tok = await this.http<{ access_token: string; refresh_token?: string; expires_in?: number }>(
      'https://api.twitter.com/2/oauth2/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: this.basicAuth() },
        body: this.form({ refresh_token: auth.refreshToken, grant_type: 'refresh_token' }),
      });
    return { accessToken: tok.access_token, refreshToken: tok.refresh_token,
      tokenExpiresAt: tok.expires_in ? new Date(Date.now() + tok.expires_in * 1000) : undefined };
  }

  async validateConnection(auth: AccountAuth): Promise<boolean> {
    try { await this.http('https://api.twitter.com/2/users/me', { headers: { Authorization: `Bearer ${auth.accessToken}` } }); return true; }
    catch { return false; }
  }

  async publishPost(input: PublishInput): Promise<PublishResult> {
    if (!this.isConfigured()) this.notConfigured('X');
    if (input.media.length) {
      // Media requires the v1.1 chunked upload → media_ids. Implement in a media pass.
      throw new SocialError('INVALID_MEDIA', 'X media upload is not enabled yet in this build.', false,
        'Post text-only to X for now, or wait for the media-upload pass.');
    }
    const r = await this.http<{ data: { id: string } }>('https://api.twitter.com/2/tweets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${input.auth.accessToken}` },
      body: JSON.stringify({ text: input.body }),
    });
    return { remotePostId: r.data.id, remoteUrl: `https://x.com/i/status/${r.data.id}` };
  }

  async getAnalytics(_auth: AccountAuth, _remotePostId: string): Promise<AnalyticsResult> {
    // Tweet metrics need the paid analytics scope; returns empty until enabled.
    return {};
  }
}
