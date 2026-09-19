# SOCIAL_MEDIA_FINAL_REPORT.md
**Agency Care — Social Media Management / Social Publisher**
Date: 2026-08-10 · Deployed revision: `agency-care-00665` · Mode: **MOCK (default)**

> Honest status: the **full pipeline is built and running in mock mode**. **No platform is reported PASS
> for real publishing** because that requires your developer-app credentials + reviewed API access, which
> aren't wired yet. Nothing here is faked — real adapters exist but stay inactive until configured.

---

## Implemented features (mock-verified)
- Multi-platform + multi-account model (Facebook, Instagram, TikTok, X), single content → many destinations.
- Post lifecycle: Draft → Scheduled → Processing → Partially Published / Published / Failed / Cancelled.
- Per-target jobs (outbox) with independent status → **partial success** + **Retry failed only**.
- Async, non-blocking publish: HTTP enqueues; an in-process `@Cron` worker publishes (retry + exponential backoff 1/5/15 min, max 3).
- Idempotency (unique `idempotency_key`, `remote_post_id` guard), per-platform rate limiting, token refresh on expiry.
- OAuth connect/callback per platform (CSRF `state` + PKCE for X/TikTok); **mock connect** works with no credentials.
- Token encryption at rest (AES-256-GCM); tokens never sent to the frontend, never logged (redaction helper + safe projections).
- Capability matrix + pre-flight validation per platform (text/media/size/duration).
- AI assist (generate/rewrite/shorten/expand/translate/hashtags/CTA) + per-platform adaptation, grounded (no invented business facts).
- Analytics snapshots + dashboard (mock values until live).
- UI in Agency Care shell: **Social Media** nav → Dashboard / Accounts / Create Post / Posts / Analytics. Reuses theme, api client, toast, realtime.
- Permissions via existing `@Roles(...)`; audit via existing `AuditService` (no tokens logged).

## Changed / new files
**Backend** (`api/src/`): `social/` (module, controller, `social-account.service`, `social-post.service`, `social-publish` logic in post service, `social.scheduler`, `social-ai.service`, `social-analytics.service`, `token-crypto`, `providers/{interface,base,mock,facebook,instagram,tiktok,x,provider.factory,capabilities}`); `prisma/schema.prisma` (+5 models); `prisma/prisma.service.ts` (+social table SQL in `applyPendingMigrations`); `app.module.ts` (register `SocialModule`).
**Frontend** (`web/src/`): `pages/social/{SocialHub,SocialDashboard,SocialAccounts,SocialCompose,SocialPosts,SocialAnalytics,platforms}.tsx`; `App.tsx` (lazy `/social` route); `components/Layout.tsx` (nav entries).
**Docs**: `docs/social-media/{AUDIT,IMPLEMENTATION_PLAN,FINAL_REPORT,OAUTH}.md`.

## Database changes
New tables: `social_accounts`, `social_posts`, `social_post_targets`, `social_post_analytics`, `social_oauth_states`. Applied idempotently at boot (inline SQL). No changes to existing tables → **no regression risk to core data**.

## API (all under `/api/social`)
`GET summary|capabilities|accounts|posts|posts/:id|analytics|posts/:id/analytics` · `POST accounts/seed-mock|accounts/:id/test|oauth/:platform/connect|media/upload|posts|posts/:id/{publish,schedule,cancel,retry}|ai/assist|ai/adapt|posts/:id/analytics/refresh` · `GET oauth/:platform/callback` (public) · `PUT/DELETE posts/:id` · `DELETE accounts/:id`.

## Environment variables / secrets required for LIVE mode
Set as Cloud Run env/secrets (see `SOCIAL_MEDIA_OAUTH.md`):
- `SOCIAL_MEDIA_MOCK_MODE=false` (global) and/or `SOCIAL_REAL_FACEBOOK|INSTAGRAM|TIKTOK|X=true` (per platform).
- `SOCIAL_TOKEN_KEY` (**required** for real tokens — 32-byte base64; Secret Manager).
- `SOCIAL_FB_CLIENT_ID/SECRET`, `SOCIAL_IG_CLIENT_ID/SECRET`, `SOCIAL_TIKTOK_CLIENT_KEY/SECRET`, `SOCIAL_X_CLIENT_ID/SECRET`.
- Reused: `GEMINI_API_KEY` (AI), `GCS_BUCKET` (media), `APP_URL` (OAuth redirect base).
- Kill-switches: `SOCIAL_PUBLISHER_DISABLED=true` stops the worker; `SOCIAL_MEDIA_MOCK_MODE=true` forces mock.

## GCP resources
Reuses existing: Cloud Run (`agency-care`, single instance), Cloud SQL, Cloud Storage (public bucket), Secret Manager, in-process `@Cron`. **No new infra** (no Pub/Sub/Cloud Tasks needed at current scale — see audit §9/§16).

## Test results (honest)
| Area | Status |
|---|---|
| Build (api `nest build`, web `vite build`) | ✅ PASS |
| Typecheck (api + web) | ✅ PASS |
| Deploy + boot (rev 00665) | ✅ PASS (health 200, module loaded, routes 401/302, UI chunk served, no console errors, no DB errors) |
| Automated unit tests (Phase 10) | ✅ **52 tests / 8 suites PASS** (`test/social/`) — token crypto, capabilities, mock provider, provider factory, deriveStatus, publish/enqueue, worker retry/backoff/idempotency/token-refresh, OAuth-state/CSRF + token-safety |
| Full API suite (incl. existing security tests) | ✅ 77 tests / 10 suites PASS — no regression |
| Mock end-to-end (connect→compose→publish→worker→status) | ⚠️ code-complete + unit-covered; **not yet exercised through the browser with a logged-in session** |

## Per-platform / capability status
| Item | Status |
|---|---|
| Facebook | 🟡 adapter built, **real PENDING** (needs Meta app + App Review + secrets) |
| Instagram | 🟡 adapter built, **real PENDING** (Meta app + IG Business + App Review) |
| TikTok | 🟡 adapter built, **real PENDING** (Content Posting API audit; PULL_FROM_URL domain verification; media polling TODO) |
| X | 🟡 adapter built, **real PENDING** (paid API tier; text-only — media upload is a follow-up pass) |
| Multi-account | ✅ built (mock) |
| Multi-platform | ✅ built (mock) |
| Scheduling | ✅ built (mock) |
| Retry / partial success | ✅ built (mock) |
| AI | ✅ built (needs `GEMINI_API_KEY` to activate) |
| Analytics | ✅ built (mock values) |
| Security (token encryption, no-FE/no-log tokens, CSRF/PKCE, role gating, audit) | ✅ built |
| Regression (core Agency Care) | ✅ additive only; core build + boot unaffected |

## Known limitations
- Real publishing inactive until credentials + App Review (external, owner-only).
- X media upload and TikTok status-polling are follow-up passes.
- Automated test suite (Phase 10) not yet written.
- Single-instance constraint: scheduled posts rely on in-process `@Cron` (fine at current scale; scale-out needs the ROADMAP Redis + Cloud Scheduler migration).

## Deployment URL
https://agency.chaithanin.com/social

## Rollback procedure
`gcloud run services update-traffic agency-care --region asia-east2 --project gtg-crm-499607 --to-revisions=agency-care-00664=100` (previous revision). The new tables are additive and harmless if unused; no data migration to reverse.

## Next steps (to make it real, in order)
1. You: create/confirm developer apps, complete App Review/API access, provide client id/secret per platform (see `SOCIAL_MEDIA_OAUTH.md`).
2. Me: add Secret Manager secrets + `SOCIAL_TOKEN_KEY`, flip `SOCIAL_REAL_<PLATFORM>=true` one platform at a time, sandbox-test, then report PASS/FAIL per platform.
3. Me: write the Phase-10 automated test suite; add X media upload + TikTok polling.
