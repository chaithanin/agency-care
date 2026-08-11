# SOCIAL_MEDIA_IMPLEMENTATION_PLAN.md
**Agency Care — Social Media Management / Social Publisher — phased plan**
Companion to `SOCIAL_MEDIA_AUDIT.md`. Mock-first, reuse-first, single-instance-safe.

---

## Guiding principles
- **Reuse** Agency Care auth, roles, audit, Prisma, GCS, notifications, Gemini, cron (per audit).
- **Mock-first**: `SOCIAL_MEDIA_MOCK_MODE=true` makes the entire pipeline testable with **no** real platform credentials. Each platform flips to real independently once its app + secrets exist.
- **No fake “done”**: a platform is reported PASS only after a real/sandbox publish succeeds.
- **Security first**: tokens encrypted at rest, never sent to the frontend, never logged.
- **Non-blocking**: the publish HTTP call enqueues jobs and returns; a `@Cron` worker publishes each target independently → **partial success**.

## Naming & locations
- Backend module: `api/src/social/` (`social.module.ts`, `social.controller.ts`, `social-account.service.ts`, `social-post.service.ts`, `social-publish.service.ts`, `social.scheduler.ts`, `providers/` , `dto/`).
- Providers: `api/src/social/providers/{social-provider.interface.ts, base.provider.ts, facebook.provider.ts, instagram.provider.ts, tiktok.provider.ts, x.provider.ts, mock.provider.ts, provider.factory.ts, capabilities.ts}`.
- Crypto: `api/src/social/token-crypto.ts` (AES-256-GCM, key from `SOCIAL_TOKEN_KEY` secret).
- Frontend: `web/src/pages/social/{SocialDashboard,SocialAccounts,SocialCompose,SocialPosts,SocialPostDetail,SocialAnalytics,SocialCalendar}.tsx`.
- API base: `/api/social/...`.

---

## Phase 1 — Database  *(buildable now, no external deps)*
Add tables via inline SQL in `applyPendingMigrations()` **and** models in `schema.prisma`:
- `social_accounts` — `id, platform, account_ref, account_name, username, profile_image_url, status, connected_by, token_ref, token_expires_at, scopes(jsonb), meta(jsonb), created_at, updated_at, last_sync_at` *(no `organization_id` — see audit §16)*.
- `social_posts` — `id, status, body, media(jsonb), created_by, scheduled_at, timezone, idempotency_key(unique), context(jsonb), created_at, updated_at`.
- `social_post_targets` — `id, post_id(fk cascade), account_id(fk), platform, status, adapted_body, remote_post_id, remote_url, error_code, error_message, attempts, next_attempt_at, published_at`. **This is the outbox/queue.**
- `social_post_media` — optional normalized media (or keep in `social_posts.media` jsonb).
- `social_post_analytics` — `id, target_id(fk), impressions, reach, likes, comments, shares, views, clicks, fetched_at`.
- `social_oauth_states` — `id, state(unique), platform, user_id, code_verifier, redirect_uri, expires_at, created_at` (CSRF/PKCE).
- `social_audit` — reuse core `audit_logs` (entity `social_post`/`social_account`); no new table needed.
Indexes: `social_post_targets(status, next_attempt_at)`, `social_posts(status, scheduled_at)`, `social_accounts(platform, status)`.
Enums: extend `AuditAction`? No — reuse `create/update/delete/communication`. Platform/status kept as `TEXT` (validated in code) to avoid enum-migration friction.

## Phase 2 — OAuth / Account Connection  *(scaffold now; real needs credentials)*
- `GET /api/social/:platform/connect` → builds provider authorize URL, stores `social_oauth_states` row (state + PKCE verifier), returns `{ url }`. Frontend opens it.
- `GET /api/social/:platform/callback` (`@Public()`) → validates `state`, exchanges `code`→token via provider, **encrypts** token, upserts `social_accounts`, redirects to `/social/accounts`.
- CSRF via `state`; PKCE for X/TikTok; short-lived state TTL. **Never** accept a user-supplied token.
- **Blocked on**: `*_CLIENT_ID` / `*_CLIENT_SECRET` per platform (Secret Manager). Mock mode returns a fake connected account so the whole flow is testable.

## Phase 3 — Provider layer  *(buildable now)*
`interface SocialProvider { connect(); refreshToken(); disconnect(); validateConnection(); publishPost(); uploadMedia(); getPostStatus(); getAnalytics(); }`
- `base.provider.ts` (shared http, error classification, rate-limit hooks), four real adapters (implemented against official docs, guarded by mock flag), `mock.provider.ts` (deterministic success/failure/token-expired/rate-limit by input), `provider.factory.ts` (returns mock when `SOCIAL_MEDIA_MOCK_MODE` or when a platform lacks credentials).
- `capabilities.ts` — per-platform `{ text, image, video, maxChars, media constraints }`; validated **before** enqueue.
- **Error taxonomy** with `retryable`: `AUTH_ERROR, TOKEN_EXPIRED, RATE_LIMIT, INVALID_MEDIA, INVALID_CONTENT, PERMISSION_DENIED, PLATFORM_ERROR, NETWORK_ERROR, UNKNOWN_ERROR`.

## Phase 4 — Post Composer (frontend)  *(buildable now)*
`SocialCompose.tsx`: content, media upload (GCS public), platform checkboxes → account multiselect grouped by platform, per-platform adapted-content tabs (editable), AI buttons, Preview, Save Draft / Schedule / Publish Now, live “N destinations selected”.

## Phase 5 — Multi-platform publishing  *(buildable now, mock)*
`POST /api/social/posts/:id/publish` → validate capabilities per target → create one `social_post_targets` row per selected account (status `PENDING`) with an `idempotency_key` → return immediately. **No blocking loop.** Post status derives from targets: `PROCESSING → PARTIALLY_PUBLISHED / PUBLISHED / FAILED`.

## Phase 6 — Scheduler / queue worker  *(buildable now)*
- `social.scheduler.ts`:
  - `@Cron(EVERY_30_SECONDS)` **publish worker**: claim `PENDING`/`RETRYING` targets with `next_attempt_at <= now` (small batch, `SELECT … FOR UPDATE SKIP LOCKED`-style guard via status flip), call provider, update status; on retryable error set `RETRYING` + exponential backoff `next_attempt_at` (1m/5m/15m, max 3); else `FAILED` with a user-facing message.
  - `@Cron('0 * * * * *')` **schedule dispatcher**: flip `SCHEDULED` posts whose `scheduled_at <= now` to `PROCESSING` and enqueue targets.
- **RateLimitManager** (in-memory + DB token-bucket per platform/account) throttles the worker.
- **Idempotency**: unique `idempotency_key` on post; worker checks `remote_post_id` before re-publishing a target.

## Phase 7 — AI content adaptation  *(buildable now; needs `GEMINI_API_KEY`)*
Extract `GeminiService.generateText()` from `analytics.service.ts`. Endpoints: generate / rewrite / shorten / expand / translate / hashtags / CTA / **adapt-per-platform**. Guardrail: only use facts from provided context (Project/Promotion/Unit/Price from Agency Care); **never invent** price/promotion/unit data. Output labeled “AI-generated”.

## Phase 8 — Analytics  *(buildable now, mock)*
`getAnalytics()` per target → store in `social_post_analytics`; `GET /api/social/analytics` aggregates by platform/account/date. Frontend dashboard + charts (reuse `recharts`).

## Phase 9 — Permission / Audit  *(buildable now)*
`@Roles('manager','super_admin','admin','marketing','staff')` tuned per endpoint (view vs publish vs manage-accounts). Optional approval gate reusing `approvals` module if enabled. `AuditService.log()` on connect/disconnect/publish/schedule/delete — **no tokens** in metadata.

## Phase 10 — Testing  *(buildable now)*
Unit (providers, token crypto, capability validation, adapter, retry/backoff, idempotency, permission). Integration (create→enqueue→worker→status, retry-failed-only, partial success) — all in mock mode. Security (unauthorized/role, invalid OAuth state, upload validation, token non-exposure). E2E happy path against mock.

## Phase 11 — GCP deployment  *(per platform, gated)*
Create Secret Manager secrets (`social-token-key`, `social-fb-*`, `social-ig-*`, `social-tiktok-*`, `social-x-*`), add to the deploy `--set-secrets`, deploy `--source` without scale/env flags, smoke-test, **regression-test** core Agency Care flows.

---

## What is blocked on the account owner (you)
1. **Create developer apps** and provide **client id/secret** per platform (FB/IG/Meta, TikTok, X). I cannot create these.
2. Complete **App Review / API access** (Meta `instagram_content_publish`+`pages_manage_posts`; TikTok Content Posting API; X paid write tier). Real posting is impossible before this.
3. Provide a **Business/Creator IG account linked to a Facebook Page**.
4. Approve creating the Secret Manager secrets above.

## Suggested execution order for THIS project
**Now (no blockers):** Phase 1 → 3 (DB + module + provider interface + mock + capabilities) → 5 → 6 (publish endpoint + worker) → 4 (composer UI) → 9 (permissions/audit) → 10 (mock tests). This yields a **fully working publisher in mock mode**, deployed and demoable.
**After you supply credentials:** wire each real provider (Phase 2 real + Phase 3 real adapter) one platform at a time, sandbox-test, then report PASS/FAIL per platform.

## Definition of done (per the prompt’s final report)
Each of Facebook / Instagram / TikTok / X reported PASS only after a real/sandbox publish; Multi-account / Multi-platform / Scheduling / Retry / AI / Analytics / Security / Regression each verified. Until real credentials exist, the honest status is **“mock PASS, real PENDING (blocked on credentials)”**.
