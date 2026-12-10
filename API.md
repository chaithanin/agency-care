# API — Agency Care Enterprise

REST API served by NestJS under the **`/api`** prefix. ~72 controllers.

## Conventions

- **Base**: `https://agency.chaithanin.com/api` (prod). All routes below omit the `/api` prefix.
- **Auth**: `Authorization: Bearer <accessToken>` on every route except those marked `@Public()` (e.g. `/auth/login`, LINE/webhook inbound, `/health`).
- **Roles**: many management routes are gated by `@Roles('admin','manager',…)` (UserRole enum only).
- **Format**: JSON. Mutations return the affected record; lists return arrays or `{ items, … }`.
- **Real-time**: mutations emit socket.io `data:changed` `{resource}` — clients refetch via `useRealtime`.
- **Errors**: standard Nest HTTP exceptions (`400/401/403/404/409`), message in `body.message`.

## Auth

| Method | Route | Notes |
|---|---|---|
| POST | `/auth/login` | `{email,password}` → tokens |
| POST | `/auth/refresh` | rotate access token |
| GET | `/auth/me` | current user (role, employee, grants) |
| POST | `/auth/line-link` | link LINE (LIFF token → `Employee.lineUserId`) |
| PATCH | `/auth/unlink-line` | |
| GET | `/data-notice/today` | has the person at the keyboard accepted today's data warning? `{date, accepted, acceptedAt, msUntilNextDay}` (Asia/Bangkok day) |
| POST | `/data-notice/accept` | `{version?}` → records today's acceptance (first one kept; IP + browser); read-only accounts allowed |

## Controllers by domain

> Each is a NestJS controller; standard REST verbs (`GET /`, `GET /:id`, `POST /`, `PATCH /:id`, `DELETE /:id`) unless noted.

**People & Org**
`auth` · `users` · `people` · `employees` · `management` · `staff-schedules` · `leave` · `training` · `evaluations`

**Agencies**
`agencies` · `agency-matrix` · `agency-locations` · `agency-scores` · `agency-transfers` · `assignments` · `assignment-plans` · `auto-assign` · `acquisition`

**Leads & Customers**
`customer-leads` · `conversation-logs` · `activity-conversations` · `followups` · `contacts` (via customer-leads)

**Deals / Sales**
`deals` · `bookings` · `deposits` · `unit-requests` · `products` · `models` · `posm` · `sales` · `expenses` · `pr`

**Field Work**
`visits` · `office-visits` · `appointments` · `scheduling` · `route` · `daily-compliance` · `locations`

**Content & Requests**
`promotions` · `announcements` · `regulations` · `help-requests` · `advertising-requests` · `docs` · `master-data` · `projects`

**Communication**
`notifications` · `broadcasts` · `line` · `telegram` · `whatsapp` · `wecom` · `push` · `calls`

**Reports & AI**
`reports` · `dashboard` · `home` · `kpi` · `analytics` · `insights` · `ai-forecast` · `ai-risk` · `ai-health` · `audit-logs`

**Platform / Integrations**
`workflows` · `automation` · `approvals` · `tasks` · `integrations/mango` · `integration/ctn` · `venio` · `legacy`

## Selected endpoints

### Deals / Lead Status (`/deals`)
| Method | Route | Notes |
|---|---|---|
| GET | `/deals/board` | Kanban; scoped to assignees (multi-assignee via lead `ownerIds`/`closerIds`); returns `assignedSales[]`/`assignedClosers[]` per card |
| GET | `/deals/meta` | filter options (owners/agencies/projects/labels) |
| GET | `/deals/report` | funnel / win-rate / weighted pipeline |
| POST | `/deals` | create; `_system:true` bypasses the agency-profile gate (auto lead→deal) |
| PATCH | `/deals/:id` | update / reassign / move stage |
| POST | `/deals/import-venio` · `/deals/import-rows` | Venio / Excel import |

### Notifications & LINE (`/notifications`, `/broadcasts`, `/calls`)
| Method | Route | Notes |
|---|---|---|
| GET | `/notifications/line-health` | LINE Checker: token/bot, quota, linked/reachable staff |
| POST | `/notifications/line-test` · `/line-test-self` | send a test to a linked user |
| GET | `/notifications/line-report` | message-sending log (PDF/Excel export source) |
| GET | `/notifications/line-quota` | LINE OA monthly quota |
| POST | `/notifications/smart/send/:type` | trigger a smart digest |
| POST | `/broadcasts/:id/send` \| `/approve` | manual send returns `{sentCount, matchedTotal, withLine, totalLinked}` |
| GET/POST | `/calls`, `/calls/suremdm/status\|sync` | Call Log + SureMDM sync |

### Integrations — Mango (`/integrations/mango`)
| Method | Route | Notes |
|---|---|---|
| GET | `/integrations/mango/status` | connection state (service + RE bases) |
| GET | `/integrations/mango/probe?path=&base=re` | field discovery |
| POST | `/integrations/mango/sync/customers\|units\|projects\|bookings` | outbound sync (inert until env set) |
| POST | `/integrations/mango/units\|projects\|bookings\|webhook` | inbound (`@Public` + `MANGO_SYNC_TOKEN`) |

_This is an overview — consult the controllers in `api/src/**/**.controller.ts` for exact params/DTOs._
