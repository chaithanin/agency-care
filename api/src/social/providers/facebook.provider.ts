import { BaseProvider } from './base.provider';
import {
  SocialProvider, Platform, PublishInput, PublishResult, OAuthStartResult, OAuthCallbackResult,
  AccountAuth, AnalyticsResult, SocialError,
} from './social-provider.interface';
import { randomBytes } from 'crypto';

// Facebook Pages via Graph API. Requires a Meta app with pages_manage_posts + pages_read_engagement
// (App Review). VERIFY endpoints/version against https://developers.facebook.com/docs/graph-api before go-live.
const GRAPH = 'https://graph.facebook.com/v21.0';
const ID = 'SOCIAL_FB_CLIENT_ID';
const SECRET = 'SOCIAL_FB_CLIENT_SECRET';

export class FacebookProvider extends BaseProvider implements SocialProvider {
  readonly platform: Platform = 'facebook';
  isConfigured(): boolean { return this.configured(ID, SECRET); }

  buildAuthorizeUrl(redirectUri: string): OAuthStartResult {
    if (!this.isConfigured()) this.notConfigured('Facebook');
    const state = randomBytes(16).toString('hex');
    const scope = 'pages_show_list,pages_manage_posts,pages_read_engagement,business_management';
    const url = `https://www.facebook.com/v21.0/dialog/oauth?` + this.form({
      client_id: process.env[ID], redirect_uri: redirectUri, state, scope, response_type: 'code',
    });
    return { url, state };
  }

  async exchangeCode(code: string, redirectUri: string): Promise<OAuthCallbackResult> {
    if (!this.isConfigured()) this.notConfigured('Facebook');
    const tok = await this.http<{ access_token: string; expires_in?: number }>(
      `${GRAPH}/oauth/access_token?` + this.form({
        client_id: process.env[ID], client_secret: process.env[SECRET], redirect_uri: redirectUri, code,
      }));
    // Pick the first managed Page. A production flow lets the user choose which Page to connect.
    const pages = await this.http<{ data: Array<{ id: string; name: string; access_token: string }> }>(
      `${GRAPH}/me/accounts?` + this.form({ access_token: tok.access_token }));
    const page = pages.data?.[0];
    if (!page) throw new SocialError('PERMISSION_DENIED', 'No Facebook Page found for this user.', false,
      'Grant access to a Page you manage during login.');
    return {
      accountRef: page.id, accountName: page.name, username: page.name,
      accessToken: page.access_token, // long-lived Page token
      scopes: ['pages_manage_posts'], meta: { pageId: page.id },
    };
  }

  async refreshToken(auth: AccountAuth): Promise<Partial<OAuthCallbackResult>> {
    return { accessToken: auth.accessToken }; // Page tokens are long-lived; re-auth to rotate.
  }

  async validateConnection(auth: AccountAuth): Promise<boolean> {
    try { await this.http(`${GRAPH}/${auth.accountRef}?` + this.form({ fields: 'id', access_token: auth.accessToken })); return true; }
    catch { return false; }
  }

  async publishPost(input: PublishInput): Promise<PublishResult> {
    if (!this.isConfigured()) this.notConfigured('Facebook');
    const { accountRef, accessToken } = input.auth;
    const image = input.media.find((m) => m.kind === 'image');
    if (image) {
      const r = await this.http<{ id?: string; post_id?: string }>(`${GRAPH}/${accountRef}/photos`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: this.form({ url: image.url, caption: input.body, access_token: accessToken }),
      });
      const id = r.post_id ?? r.id!;
      return { remotePostId: id, remoteUrl: `https://facebook.com/${id}` };
    }
    const r = await this.http<{ id: string }>(`${GRAPH}/${accountRef}/feed`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: this.form({ message: input.body, access_token: accessToken }),
    });
    return { remotePostId: r.id, remoteUrl: `https://facebook.com/${r.id}` };
  }

  async getAnalytics(auth: AccountAuth, remotePostId: string): Promise<AnalyticsResult> {
    try {
      const r = await this.http<{ data: Array<{ name: string; values: Array<{ value: number }> }> }>(
        `${GRAPH}/${remotePostId}/insights?` + this.form({
          metric: 'post_impressions,post_impressions_unique,post_reactions_by_type_total',
          access_token: auth.accessToken,
        }));
      const pick = (n: string) => r.data?.find((d) => d.name === n)?.values?.[0]?.value ?? 0;
      return { impressions: pick('post_impressions'), reach: pick('post_impressions_unique'), raw: r as any };
    } catch { return {}; }
  }
}
