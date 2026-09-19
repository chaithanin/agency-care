# SOCIAL_MEDIA_AUDIT.md
**Agency Care — System Audit for the Social Media Management / Social Publisher feature**
Date: 2026-08-10 · Author: Engineering · Status: STEP 1–2 complete (repo + GCP audit)

> Purpose: before writing any code, establish exactly what already exists in Agency Care so the new
> Social Media module **reuses** infrastructure and does **not** duplicate auth, roles, DB, storage,
> notifications, scheduling, or deployment. Every path below was verified against the live repo at
> `D:\github\agency-care`.

---

## 0. Executive summary

Agency Care is a **NestJS 10 + Prisma 5 + PostgreSQL** API and a **React 18 + MUI 6 + Vite** SPA, built
into a **single Docker container** and deployed to **Google Cloud Run** (`agency-care`, project
`gtg-crm-499607`, region `asia-east2`). It is **single-tenant** and **single-instance**
(`min/max-instances=1`).

The Social Media module can reuse almost everything it needs — auth, roles, audit, Prisma, GCS storage,
notifications, Gemini, and an in-process cron scheduler. **Three prompt assumptions do not match reality
and are adapted below** (org model, permission strings, Pub/Sub queue).

### Reuse decision table
| Need | Exists? | Reuse | Location |
|---|---|---|---|
| Auth (JWT) | ✅ | Global `JwtAuthGuard` | `api/src/auth/` |
| Roles | ✅ | `@Roles(UserRole…)` + `RolesGuard` | `api/src/auth/guards.ts` |
| Fine-grained gate | ✅ | in-service `EmployeePosition` check | `api/src/common/positions.ts` |
| Audit log | ✅ | `AuditService.log()` | `api/src/audit/audit.service.ts` |
| DB + migrations | ✅ | inline SQL in `applyPendingMigrations()` + schema.prisma | `api/src/prisma/prisma.service.ts` |
| Media storage | ✅ | `StorageService.save()/savePrivate()` (GCS) | `api/src/storage/storage.service.ts` |
| Notifications | ✅ | `NotificationService.createInApp()` | `api/src/notification/notification.service.ts` |
| Realtime UI refresh | ✅ | `RealtimeGateway.emitChange('social', …)` | `api/src/realtime/realtime.gateway.ts` |
| AI (Gemini) | ✅ (private) | extract shared helper from `analytics.service.ts` | `api/src/analytics/analytics.service.ts` |
| Job queue / retry | ⚠️ pattern only | DB outbox + `@Cron` sweep (no broker) | `api/src/integration/ctn-outbox.service.ts` |
| Scheduled dispatch | ✅ | per-minute `@Cron` dispatcher | `api/src/broadcast/broadcast.scheduler.ts` |
| Secrets | ✅ | Secret Manager via `--set-secrets` | `deploy.ps1` |
| Org / company / tenant | ❌ | **does not exist** — single tenant | — |
| Permission strings (`social.view`) | ❌ | **does not exist** — role-enum based | — |
| Pub/Sub / Cloud Tasks / Redis | ❌ | **not installed** — use DB outbox + cron | — |

---

## 1. Existing architecture

- **Monorepo** (`pnpm-workspace.yaml`): `api/` (NestJS), `web/` (React/Vite), `shared/`.
  > ⚠️ A stale duplicate tree exists at `agency-care/agency-care/api` — **ignore it**. The deployed tree is `D:\github\agency-care\api`.
- **One container** (`Dockerfile`): builds web → `cp web/dist api/public`, so the API serves the SPA via `ServeStaticModule` (excludes `/api/*`). Runtime `CMD ["./startup.sh"]`.
- **`startup.sh`**: appends `connection_limit=1&pool_timeout=15` to `DATABASE_URL`, then `node dist/main.js`. Migrations run at boot in `onModuleInit` (no `prisma migrate`).

## 2. Backend structure

- **Global prefix** `/api` (`main.ts` `setGlobalPrefix('api')`). A `@Controller('social')` → `/api/social`.
- **Global `ValidationPipe`**: `{ whitelist: true, transform: true, forbidNonWhitelisted: true }`. → either use DTOs where every field has a validation decorator, or follow the dominant convention `@Body() body: Record<string, unknown>`.
- **Global guards** (registered as `APP_GUARD` in `auth.module.ts`): `JwtAuthGuard` then `RolesGuard`. Every route is protected by default; opt out with `@Public()`.
- **No custom exception filters / interceptors / response envelope.** Throw Nest `BadRequestException` / `NotFoundException` / `ForbiddenException`; return plain objects.
- **Module pattern** (e.g. `deals/`): `*.module.ts`, `*.controller.ts`, `*.service.ts`, optional `*.scheduler.ts`. Import `PrismaModule` (not global) + any non-global module (e.g. `NotificationModule`). `AuditModule` and `RealtimeModule` are `@Global` — inject without importing.
- **Realtime**: `RealtimeGateway.emitChange(resource, meta)` emits one global socket event `data:changed`; the web `useRealtime` hook refetches by `resource`. Convention: resource string = feature name.
- **~90 feature modules already exist** under `api/src` (incl. `automation`, `broadcast`, `notification`, `analytics`, `storage`, `audit`, `integration`). New module registers in `app.module.ts` `imports: [...]`.

## 3. Database

- **Schema**: `api/prisma/schema.prisma`. **Migration mechanism**: `api/src/prisma/prisma.service.ts` → `applyPendingMigrations()` fires idempotent `this.$executeRawUnsafe('CREATE TABLE IF NOT EXISTS …' / 'ALTER TABLE … ADD COLUMN IF NOT EXISTS …')`, each `.catch(() => {})`, under a 180s timeout. **You must add both**: (a) the raw SQL block (physical table) and (b) the matching `model` in schema.prisma (typed client).
- **Conventions**: snake_case tables/columns; `TEXT` PK named `"<table>_pkey"`; `created_at/updated_at TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP`; arrays/attachments as `JSONB DEFAULT '[]'`; FKs `ON DELETE CASCADE`. Enum value adds run **outside** a txn: `ALTER TYPE "X" ADD VALUE IF NOT EXISTS '…'`.
- Closest templates for a feed-like feature: `announcements` / `promotions` (feed + reads + attachments).

## 4. Authentication & Authorization (REUSE — do not rebuild)

- **JWT**: `auth/jwt.strategy.ts`, secret `JWT_ACCESS_SECRET`. `req.user` (`RequestUser`, `common/current-user.decorator.ts`): `id, email, name, role, activeRole, additionalRoles, isImpersonated, employeeId?`. **Note**: `employeeId` is often NOT on the token — resolve live via `prisma.employee.findFirst({ where: { userId } })`.
- **`UserRole` enum** (schema): `manager, super_admin, admin, closer, sales, hr, marketing, staff, read_only, agency_user`. `manager`/`super_admin` bypass `@Roles`. `ROLE_IMPLIES` lets newer roles satisfy legacy ones; `DEPARTMENT_GRANTS` gives `hr`/`marketing` by `deptCode`; `read_only` blocked on non-GET.
- **`EmployeePosition` enum**: `sales, closer, agency_support, agency_support_manager, businessman`. Positions are checked **in-service** (e.g. `visit.service.deletePlan` → `isSupportManagerPosition(emp?.position)`), never via guard.
- **No permission-string catalog.** → The prompt's `social.view / social.publish / …` map onto `@Roles(...)` + optional in-service position checks (see §Adaptations).
- **No organization/company/tenant model.** → `social_accounts` are owned by a user (`connected_by`) and gated by role; there is no `organization_id` to scope on (see §Adaptations).

## 5. Audit log (REUSE)

- Model `AuditLog` → table `audit_logs` (`userId?, action, entity, entityId?, ip?, metadata Json?, createdAt`). `AuditAction` enum: `create, update, delete, communication, login, impersonate, assign, unassign, restore, approve`.
- Writer `AuditService.log(userId, action, entity, entityId?, metadata?)` (`@Global`, fire-and-forget). Reader `GET /api/audit-logs` (`@Roles('manager','super_admin','admin')`). → Social actions use `entity: 'social_post' | 'social_account'`, `action: 'create'|'update'|'delete'|'communication'`. **Never log tokens** in `metadata`.

## 6. Media storage (REUSE)

- `StorageService` (`@Global`): `save(file, prefix)` → **public** URL (`GCS_BUCKET`); `savePrivate(file, prefix)` → `{ path }` (private, `GCS_PRIVATE_BUCKET`); `getPrivate(path)`. Falls back to local disk if unset. ADC auth on Cloud Run.
- Upload endpoints use `@UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits }))` + `@UploadedFile()`; DB stores a JSON descriptor `{ path|url, name, mime/type, size }` in a `JSONB` column. → Social media images/videos use the **public** bucket so platforms can fetch a renderable URL.

## 7. Notifications & Realtime (REUSE)

- `NotificationService.createInApp(userId, title, body, type, link)` → DB row + live socket toast (`emitToUser`) + web push, one call. `pushMessage(lineUserId, text)` for LINE. Import `NotificationModule` to inject.

## 8. AI / Gemini (REUSE with a small refactor)

- Only implementation: `analytics.service.ts` `callGemini()` using `@google/genai` `GoogleGenAI`. Config: `ANALYTICS_PROVIDER` (default `gemini`), `GEMINI_API_KEY` **or** `GEMINI_VERTEX=true` + `GCP_PROJECT`/`VERTEX_LOCATION`, `GEMINI_MODEL` (default `gemini-2.5-flash`). It is **private and hardwired to an insights JSON schema**. → Extract a reusable `GeminiService.generateText(system, prompt)` (or a shared helper) reusing the same env config; do not import `AnalyticsService` directly.

## 9. Scheduling & job queue (REUSE the DB-outbox pattern)

- **In-process `@Cron`** (`@nestjs/schedule`, `ScheduleModule.forRoot()`), 35+ jobs. Timezone is the literal `'Asia/Bangkok'` in `@Cron({ timeZone })` (Cloud Run is UTC); **no TZ env var**.
- **Two ready patterns**:
  - Scheduled dispatch → `broadcast.scheduler.ts` (`@Cron('0 * * * * *')`, sweeps rows with `scheduledAt <= now`, dedupes via `lastRunAt`).
  - Outbox / retry queue → `ctn-outbox.service.ts` (`@Cron(EVERY_30_SECONDS)`, sweeps an outbox table, tracks attempted/delivered/failed).
- **No broker**: no Pub/Sub, Cloud Tasks, BullMQ, or Redis anywhere. → The publisher queue is a `social_post_targets` table swept by a `@Cron` worker (§Adaptations). This gives async (non-blocking) per-target jobs, retry/backoff, idempotency, and partial success **without new infra**.

## 10. GCP resources (existing)

- **Cloud Run** `agency-care` (single container, web+api), `asia-east2`, project `gtg-crm-499607`, `512Mi`/`1 CPU`, **`min/max-instances=1`** (socket.io has no Redis adapter; crons are in-process — scaling out needs the ROADMAP Redis+Cloud-Scheduler migration).
- **Cloud SQL** `gtg-crm-499607:asia-east2:agency-care-db` (f1-micro; Prisma pool=1).
- **Cloud Storage** `GCS_BUCKET` (public) + `GCS_PRIVATE_BUCKET` (private).
- **Secret Manager** via `--set-secrets`: `agency-database-url`, `agency-jwt-access`, `agency-jwt-refresh`, `agency-maps-key`, `ctn-sso-private-key`, `ctn-webhook-secret` (+ optional `agency-gemini-key`, `agency-line-token`).
- **Deploy**: `gcloud run deploy agency-care --source . --project gtg-crm-499607 --region asia-east2` (from repo root; the Dockerfile builds in-cloud). ⚠️ `deploy.ps1` resets `--min-instances 0` and `--set-env-vars` — **deploy without those flags** to preserve runtime config.
- **No Pub/Sub, no Cloud Tasks, no Cloud Scheduler, no Memorystore** currently provisioned.

## 11. Existing reusable frontend components

- `web/src/components/Layout.tsx` (nav + top bar; Ctrl+K palette, notification bell), `theme/ThemeContext`, `api/client.ts` (`api.get/post…`, `errMsg`), `realtime/realtime.ts` (`useRealtime`), `components/toast.tsx`, `EmptyState.tsx`, `Skeletons.tsx`, `FilePreview.tsx`, `ColumnsMenu`/`BulkBar`/`InlineEdit`, `hooks/useDraft.ts`, `hooks/useTablePrefs.ts`, `AuthContext`. Routes are lazy-loaded in `App.tsx`. → The Social Media pages reuse all of these; add lazy routes + one nav entry.

## 12. Missing components (to be built)

- `social_*` tables + Prisma models.
- `SocialProvider` interface + per-platform adapters (Facebook, Instagram, TikTok, X) + **Mock** adapter.
- OAuth connect/callback controller (per platform) with CSRF `state`.
- Token storage encrypted at rest (Secret Manager or app-level AES-GCM) — never to frontend/logs.
- Post composer + multi-target publish endpoint that **enqueues** per-target jobs.
- `@Cron` publisher worker (outbox sweep) with retry/backoff + idempotency + rate-limit manager.
- Scheduled-post dispatcher `@Cron`.
- Capability matrix + per-platform media validation.
- Gemini content-adaptation helper.
- Analytics fetch/store.
- Frontend: Dashboard, Accounts, Composer (multi-account), Preview, Post History/Detail, Analytics, Calendar.

## 13. Potential conflicts / risks

1. **Single instance** — scheduled posts silently don't fire if a `deploy.ps1` run drops `min-instances` to 0. Mitigation: deploy without env/scale flags; document.
2. **`forbidNonWhitelisted`** — social endpoints must use DTOs or `Record<string,unknown>`.
3. **f1-micro DB** — the outbox `@Cron` sweep must be light (indexed `status/scheduled_at`, small batches) to avoid connection pressure.
4. **Token security** — the largest risk. Tokens must be encrypted and never leave the backend. Add explicit log/response scrubbing.
5. **Platform API access is the true blocker** (see §14).

## 14. External blockers (NOT solvable in code)

Real publishing requires developer apps + reviewed API access that **only the account owner can create**:
| Platform | Needs | Typical lead time |
|---|---|---|
| Facebook + Instagram | Meta app, Business verification, **App Review** for `pages_manage_posts`, `instagram_content_publish`; IG must be a **Business/Creator** account linked to a Page | days–weeks |
| TikTok | TikTok for Developers app, **Content Posting API** access (audit), often domain verification | days–weeks |
| X (Twitter) | X Developer app, **paid API tier** for write/media (v2), OAuth 2.0 PKCE | hours–days + billing |

→ Implication: we build the full pipeline against a **Mock provider** now (fully testable), and flip each platform to real once its `*_CLIENT_ID/SECRET` and reviewed scopes exist. We will **not** fake real publishing or report a platform PASS until tested against its real/sandbox API.

## 15. Recommended implementation (summary)

Build a single `social` NestJS module + `web/src/pages/social/*`, reusing all infra above. Queue = `social_post_targets` outbox swept by `@Cron`. Auth = `@Roles(...)`. Storage = public GCS. AI = extracted Gemini helper. Mock-first, real-per-platform behind Secret-Manager credentials. Full phasing in `SOCIAL_MEDIA_IMPLEMENTATION_PLAN.md`.

## 16. Adaptations to the master prompt (reuse over rebuild)

These deviate from the prompt **because the prompt's rule #2 (“reuse existing architecture”) and #3/#4 (“don’t build new auth/role systems”) take precedence** over its illustrative schema:
1. **`organization_id` dropped** from `social_accounts` — no org model exists (single tenant). Ownership = `connected_by (userId)`; visibility gated by role. If multi-company is ever added, it belongs on the core `User/Employee` models first, not here.
2. **`social.*` permission strings → `@Roles(...)`** + in-service `EmployeePosition` checks. No new permission catalog (none exists to extend).
3. **Pub/Sub / Cloud Tasks → DB outbox + `@Cron` worker.** Same guarantees (async, per-target, retry, idempotency, partial success) with zero new infra, honoring the single-instance constraint. Pub/Sub remains the documented future scale-out (already in `ROADMAP.md`).
4. **Migrations** use the repo's inline-SQL mechanism, not `prisma migrate` (which this project never runs).
