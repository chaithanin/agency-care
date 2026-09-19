# Architecture — Agency Care Enterprise

## Overview

Agency Care is a CRM + field-sales platform for a real-estate sales org. It's a **pnpm monorepo** with a NestJS API and a React PWA, deployed as a **single Docker container** on Google Cloud Run (the API serves the built web bundle in production).

```
┌─────────────────────────────────────────────────────────┐
│  Browser / Mobile PWA (React + MUI + Vite)               │
│   • JWT in memory/refresh · socket.io client · LIFF      │
└───────────────┬─────────────────────────────────────────┘
                │ HTTPS  (agency.chaithanin.com)
┌───────────────▼─────────────────────────────────────────┐
│  Cloud Run: agency-care  (asia-east2, min=max=1)         │
│  ┌───────────────────────────────────────────────────┐  │
│  │ NestJS API (/api/*)                                │  │
│  │  • ~72 feature modules (RBAC via RolesGuard)       │  │
│  │  • RealtimeGateway (socket.io, @Global)            │  │
│  │  • @Cron schedulers (in-process)                   │  │
│  │  • Prisma → PostgreSQL                             │  │
│  │  • serves web/dist as static                       │  │
│  └───────────────────────────────────────────────────┘  │
└───────┬──────────────┬──────────────┬───────────────────┘
        │              │              │
   Cloud SQL      GCS buckets    External APIs
   (Postgres)    (uploads)       LINE · Telegram · WhatsApp ·
                                 WeCom · SureMDM · Venio · Mango · Gemini
```

## Layers

### Frontend (`web/`)
- **React 18 + MUI 6 + Vite 5 + react-router**, built as a PWA (installable, GPS, camera, Web Push).
- Auth state in `AuthContext`; API via an `axios` client (`web/src/api/client.ts`) that attaches the JWT.
- **Real-time**: `useRealtime(resources, cb)` subscribes to socket.io `data:changed` events (300ms debounce) → refetches. Wired into board/calendar/appointment pages.
- **i18n**: forced English base + Google Translate widget (20 languages). Do not hardcode Thai in UI/reports.

### Backend (`api/`)
- **NestJS 10 + Prisma 5**. Each domain is a Nest **module** (controller + service + module). ~72 controllers.
- **Global providers**: `PrismaService`, `StorageService` (GCS), `RealtimeGateway` (`emitChange(resource)`), `ScheduleModule` (crons).
- **Guards**: `JwtAuthGuard` (skipped by `@Public()`), `RolesGuard` (`@Roles(...)` keys off the `UserRole` enum only — not job positions).
- **Static**: in production the API serves `web/dist`; SPA fallback to `index.html`.

### Data
- **PostgreSQL** (Cloud SQL) via Prisma — **127 models** (see [DATABASE.md](DATABASE.md)).
- **Migrations are inline SQL** in `PrismaService.applyPendingMigrations()` (run on startup), **not** `prisma migrate`. Every additive column needs BOTH a `schema.prisma` field AND an `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`.
- **Files** in GCS (private + public buckets); `StorageService` signs/streams.

## Cross-cutting concerns

| Concern | Mechanism |
|---|---|
| Real-time sync | socket.io `RealtimeGateway.emitChange(resource)`; **no Redis adapter → must run 1 instance** |
| Scheduled work | in-process NestJS `@Cron` (broadcast/reports/reminders/compliance). **Requires `min-instances=1`** or crons never fire |
| Authz | `RolesGuard` + per-service checks (e.g. lead/deal ownership, agency-profile gate) |
| Audit | `AuditService` writes `AuditLog` on mutations |
| Automation | event-driven **Workflow Engine** (`api/src/automation`), kill-switch `WORKFLOW_AUTOMATION_DISABLED` |
| Notifications | `MessagingService` fan-out → LINE + Telegram + WhatsApp + WeCom (per employee linkage) |

## Key architectural decisions

- **Deal = extended `Booking`** — the Kanban "Lead Status" reuses `Booking.status` as the single stage; a deal links to a `CustomerLead` via `leadId`. Multi-assignee visibility is derived from the **lead's** `ownerIds[]`/`closerIds[]` (Employee ids), not the deal's single `saleId/closerId`.
- **Single container, single instance** — simplest ops; socket.io + in-process cron dictate `min=max=1`. Scaling out requires a Redis adapter + external scheduler.
- **Inline migrations** — additive, idempotent, zero-downtime; avoids `prisma migrate` drift on a managed DB.
- **Employee vs User** — auth is by `User`; org/assignment is by `Employee` (linked via `Employee.userId`). Bridging the two is a recurring source of bugs — always map explicitly.

## Request lifecycle (typical mutation)

1. React calls `/api/<resource>` with JWT.
2. `JwtAuthGuard` → `RolesGuard` → controller → service.
3. Service enforces record-level permission, writes via Prisma, `AuditService.log(...)`.
4. Service calls `RealtimeGateway.emitChange('<resource>')` and/or `WorkflowEngine.emit(...)`.
5. Connected clients get `data:changed` → `useRealtime` refetches.

See also: [DEPLOYMENT.md](DEPLOYMENT.md) · [SECURITY.md](SECURITY.md) · [API.md](API.md) · [DATABASE.md](DATABASE.md)
