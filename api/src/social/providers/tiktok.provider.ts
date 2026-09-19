import { BaseProvider } from './base.provider';
import {
  SocialProvider, Platform, PublishInput, PublishResult, OAuthStartResult, OAuthCallbackResult,
  AccountAuth, AnalyticsResult, SocialError,
} from './social-provider.interface';
import { randomBytes, createHash } from 'crypto';

// TikTok Content Posting API (v2). Requires a TikTok for Developers app with video.publish scope and
// Content Posting API access (audit). PULL_FROM_URL requires the media URL's domain to be verified with
// TikTok. VERIFY against https://developers.tiktok.com/doc/content-posting-api-get-started.
const AUTH = 'https://www.tiktok.com/v2/auth/authorize/';
const API = 'https://open.tiktokapis.com/v2';
const ID = 'SOCIAL_TIKTOK_CLIENT_KEY';
const SECRET = 'SOCIAL_TIKTOK_CLIENT_SECRET';

function pkce() {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('hex'); // TikTok uses hex challenge
  return { verifier, challenge };
}

export class TikTokProvider extends BaseProvider implements SocialProvider {
  readonly platform: Platform = 'tiktok';
  isConfigured(): boolean { return this.configured(ID, SECRET); }

  buildAuthorizeUrl(redirectUri: string): OAuthStartResult {
    if (!this.isConfigured()) this.notConfigured('TikTok');
    const state = randomBytes(16).toString('hex');
    const { verifier, challenge } = pkce();
    const url = `${AUTH}?` + this.form({
      client_key: process.env[ID], response_type: 'code',
      scope: 'user.info.basic,video.publish', redirect_uri: redirectUri, state,
      code_challenge: challenge, code_challenge_method: 'S256',
    });
    return { url, state, codeVerifier: verifier };
  }

  async exchangeCode(code: string, redirectUri: string, codeVerifier?: string): Promise<OAuthCallbackResult> {
    if (!this.isConfigured()) this.notConfigured('TikTok');
    const tok = await this.http<{ access_token: string; refresh_token?: string; open_id: string; expires_in?: number }>(
      `${API}/oauth/token/`, {
        method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: this.form({
          client_key: process.env[ID], client_secret: process.env[SECRET], code,
          grant_type: 'authorization_code', redirect_uri: redirectUri, code_verifier: codeVerifier,
        }),
      });
    let name = 'TikTok', username: string | undefined, avatar: string | undefined;
    try {
      const info = await this.http<{ data: { user: { display_name?: string; username?: string; avatar_url?: string } } }>(
        `${API}/user/info/?fields=display_name,username,avatar_url`, { headers: { Authorization: `Bearer ${tok.access_token}` } });
      name = info.data?.user?.display_name ?? name; username = info.data?.user?.username; avatar = info.data?.user?.avatar_url;
    } catch { /* optional */ }
    return {
      accountRef: tok.open_id, accountName: name, username, profileImageUrl: avatar,
      accessToken: tok.access_token, refreshToken: tok.refresh_token,
      tokenExpiresAt: tok.expires_in ? new Date(Date.now() + tok.expires_in * 1000) : undefined,
      scopes: ['video.publish'], meta: { openId: tok.open_id },
    };
  }

  async refreshToken(auth: AccountAuth): Promise<Partial<OAuthCallbackResult>> {
    if (!auth.refreshToken) throw new SocialError('AUTH_ERROR', 'No refresh token for TikTok.', false, 'Reconnect the account.');
    const tok = await this.http<{ access_token: string; refresh_token?: string; expires_in?: number }>(
      `${API}/oauth/token/`, {
        method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: this.form({ client_key: process.env[ID], client_secret: process.env[SECRET], grant_type: 'refresh_token', refresh_token: auth.refreshToken }),
      });
    return { accessToken: tok.access_token, refreshToken: tok.refresh_token,
      tokenExpiresAt: tok.expires_in ? new Date(Date.now() + tok.expires_in * 1000) : undefined };
  }

  async validateConnection(auth: AccountAuth): Promise<boolean> {
    try { await this.http(`${API}/user/info/?fields=open_id`, { headers: { Authorization: `Bearer ${auth.accessToken}` } }); return true; }
    catch { return false; }
  }

  async publishPost(input: PublishInput): Promise<PublishResult> {
    if (!this.isConfigured()) this.notConfigured('TikTok');
    const video = input.media.find((m) => m.kind === 'video');
    if (!video) throw new SocialError('INVALID_CONTENT', 'TikTok requires a video.', false, 'Attach an MP4 video.');
    // Direct Post — PULL_FROM_URL (the video URL's domain must be verified with TikTok).
    const init = await this.http<{ data: { publish_id: string }; error?: { code: string; message: string } }>(
      `${API}/post/publish/video/init/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=UTF-8', Authorization: `Bearer ${input.auth.accessToken}` },
        body: JSON.stringify({
          post_info: { title: input.body?.slice(0, 2200) ?? '', privacy_level: 'PUBLIC_TO_EVERYONE' },
          source_info: { source: 'PULL_FROM_URL', video_url: video.url },
        }),
      });
    if (init.error && init.error.code !== 'ok') {
      throw new SocialError('PLATFORM_ERROR', `TikTok: ${init.error.message}`, false, 'Check video format/dimensions and domain verification.');
    }
    const id = init.data?.publish_id;
    // NOTE: TikTok processing is async; a full impl polls /post/publish/status/fetch/ for the final state.
    return { remotePostId: id, remoteUrl: undefined };
  }

  async getAnalytics(_auth: AccountAuth, _remotePostId: string): Promise<AnalyticsResult> {
    return {}; // TikTok video analytics require additional scopes; enabled later.
  }
}
