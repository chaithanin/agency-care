import { BaseProvider } from './base.provider';
import {
  SocialProvider, Platform, PublishInput, PublishResult, OAuthStartResult, OAuthCallbackResult,
  AccountAuth, AnalyticsResult, SocialError,
} from './social-provider.interface';
import { randomBytes } from 'crypto';

// Instagram (Business/Creator) content publishing via the Facebook Graph API. Requires a Meta app with
// instagram_content_publish + instagram_basic + pages_show_list (App Review) and an IG account linked to
// a Facebook Page. VERIFY against https://developers.facebook.com/docs/instagram-api/guides/content-publishing.
const GRAPH = 'https://graph.facebook.com/v21.0';
const ID = 'SOCIAL_IG_CLIENT_ID';        // usually the same Meta app as Facebook
const SECRET = 'SOCIAL_IG_CLIENT_SECRET';

export class InstagramProvider extends BaseProvider implements SocialProvider {
  readonly platform: Platform = 'instagram';
  isConfigured(): boolean { return this.configured(ID, SECRET); }

  buildAuthorizeUrl(redirectUri: string): OAuthStartResult {
    if (!this.isConfigured()) this.notConfigured('Instagram');
    const state = randomBytes(16).toString('hex');
    const scope = 'instagram_basic,instagram_content_publish,pages_show_list,business_management';
    const url = `https://www.facebook.com/v21.0/dialog/oauth?` + this.form({
      client_id: process.env[ID], redirect_uri: redirectUri, state, scope, response_type: 'code',
    });
    return { url, state };
  }

  async exchangeCode(code: string, redirectUri: string): Promise<OAuthCallbackResult> {
    if (!this.isConfigured()) this.notConfigured('Instagram');
    const tok = await this.http<{ access_token: string }>(
      `${GRAPH}/oauth/access_token?` + this.form({
        client_id: process.env[ID], client_secret: process.env[SECRET], redirect_uri: redirectUri, code,
      }));
    // Resolve the IG business account behind the first Page.
    const pages = await this.http<{ data: Array<{ id: string; name: string; access_token: string }> }>(
      `${GRAPH}/me/accounts?` + this.form({ access_token: tok.access_token }));
    const page = pages.data?.[0];
    if (!page) throw new SocialError('PERMISSION_DENIED', 'No Facebook Page found.', false, 'Link an IG Business account to a Page.');
    const ig = await this.http<{ instagram_business_account?: { id: string; username?: string } }>(
      `${GRAPH}/${page.id}?` + this.form({ fields: 'instagram_business_account{id,username,profile_picture_url}', access_token: page.access_token }));
    const acct = ig.instagram_business_account;
    if (!acct) throw new SocialError('PERMISSION_DENIED', 'No Instagram Business account linked to this Page.', false,
      'Convert the IG account to Business/Creator and link it to the Page.');
    return {
      accountRef: acct.id, accountName: acct.username ?? 'Instagram', username: acct.username,
      accessToken: page.access_token, scopes: ['instagram_content_publish'], meta: { igUserId: acct.id, pageId: page.id },
    };
  }

  async refreshToken(auth: AccountAuth): Promise<Partial<OAuthCallbackResult>> { return { accessToken: auth.accessToken }; }

  async validateConnection(auth: AccountAuth): Promise<boolean> {
    try { await this.http(`${GRAPH}/${auth.accountRef}?` + this.form({ fields: 'id', access_token: auth.accessToken })); return true; }
    catch { return false; }
  }

  async publishPost(input: PublishInput): Promise<PublishResult> {
    if (!this.isConfigured()) this.notConfigured('Instagram');
    const { accountRef, accessToken } = input.auth;
    const image = input.media.find((m) => m.kind === 'image');
    const video = input.media.find((m) => m.kind === 'video');
    if (!image && !video) throw new SocialError('INVALID_CONTENT', 'Instagram requires an image or video.', false, 'Attach media.');

    // Step 1 — create a media container.
    const containerParams: Record<string, string | undefined> = { caption: input.body, access_token: accessToken };
    if (video) { containerParams.media_type = 'REELS'; containerParams.video_url = video.url; }
    else { containerParams.image_url = image!.url; }
    const container = await this.http<{ id: string }>(`${GRAPH}/${accountRef}/media`, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: this.form(containerParams),
    });

    // Step 2 — publish it. (Video containers may need polling on status_code=FINISHED; VERIFY per docs.)
    const pub = await this.http<{ id: string }>(`${GRAPH}/${accountRef}/media_publish`, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: this.form({ creation_id: container.id, access_token: accessToken }),
    });
    return { remotePostId: pub.id, remoteUrl: `https://www.instagram.com/p/${pub.id}` };
  }

  async getAnalytics(auth: AccountAuth, remotePostId: string): Promise<AnalyticsResult> {
    try {
      const r = await this.http<{ data: Array<{ name: string; values: Array<{ value: number }> }> }>(
        `${GRAPH}/${remotePostId}/insights?` + this.form({ metric: 'impressions,reach,likes,comments,shares', access_token: auth.accessToken }));
      const pick = (n: string) => r.data?.find((d) => d.name === n)?.values?.[0]?.value ?? 0;
      return { impressions: pick('impressions'), reach: pick('reach'), likes: pick('likes'), comments: pick('comments'), shares: pick('shares'), raw: r as any };
    } catch { return {}; }
  }
}
