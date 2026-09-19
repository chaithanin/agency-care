# SOCIAL_MEDIA_OAUTH.md
**How to make each platform publish for real.** Until these are done, that platform runs in mock mode.

## Redirect (callback) URLs to register in each developer app
Base = `https://agency.chaithanin.com`. Register **exactly** these:
- Facebook:  `https://agency.chaithanin.com/api/social/oauth/facebook/callback`
- Instagram: `https://agency.chaithanin.com/api/social/oauth/instagram/callback`
- TikTok:    `https://agency.chaithanin.com/api/social/oauth/tiktok/callback`
- X:         `https://agency.chaithanin.com/api/social/oauth/x/callback`

## Secrets to provide (I add them to Secret Manager — never paste real secrets in chat/commits)
| Platform | Secrets | Env flag to go live |
|---|---|---|
| Facebook | `SOCIAL_FB_CLIENT_ID`, `SOCIAL_FB_CLIENT_SECRET` | `SOCIAL_REAL_FACEBOOK=true` |
| Instagram | `SOCIAL_IG_CLIENT_ID`, `SOCIAL_IG_CLIENT_SECRET` (usually same Meta app as FB) | `SOCIAL_REAL_INSTAGRAM=true` |
| TikTok | `SOCIAL_TIKTOK_CLIENT_KEY`, `SOCIAL_TIKTOK_CLIENT_SECRET` | `SOCIAL_REAL_TIKTOK=true` |
| X | `SOCIAL_X_CLIENT_ID`, `SOCIAL_X_CLIENT_SECRET` | `SOCIAL_REAL_X=true` |
| (all) | `SOCIAL_TOKEN_KEY` — 32-byte base64, encrypts stored tokens | required before any real connect |

Generate the token key: `openssl rand -base64 32`.

## Per-platform setup
### Facebook (Pages)
1. developers.facebook.com → create/confirm an app (Business type).
2. Add **Facebook Login**; set the callback URL above.
3. Permissions (require **App Review**): `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`, `business_management`.
4. Add the Page(s) you'll post to; the connecting user must be a Page admin.

### Instagram (Business/Creator)
1. Same Meta app. The IG account must be **Business or Creator** and **linked to a Facebook Page**.
2. Permissions (App Review): `instagram_basic`, `instagram_content_publish`, `pages_show_list`.
3. Note: media is fetched by URL from our public GCS bucket (already configured).

### TikTok
1. developers.tiktok.com → create an app; request **Content Posting API** access (audit) with `video.publish` scope.
2. **Domain verification**: verify `agency.chaithanin.com` (or the GCS media host) so `PULL_FROM_URL` works.
3. Video only; processing is async (a follow-up pass adds status polling).

### X (Twitter)
1. developer.x.com → app with **OAuth 2.0** enabled, type = confidential client (PKCE).
2. **Paid API tier** is required to write tweets/media.
3. Scopes: `tweet.read tweet.write users.read offline.access`. Text posting works now; media upload is a follow-up.

## Go-live checklist (per platform)
1. Provide secrets → I store them in Secret Manager + add to the deploy.
2. Set `SOCIAL_TOKEN_KEY` and `SOCIAL_REAL_<PLATFORM>=true`.
3. Redeploy (`--source`, no scale/env flags).
4. In the app: **Social Media → Accounts → Connect <platform>** → complete OAuth → the account shows **LIVE**.
5. Create a test post to a single account → verify it appears on the platform → then report PASS.
