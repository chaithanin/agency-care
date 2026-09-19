# Agency Care — Developer Integration Checklist

> Field-sales CRM API. Generated from source. **560 endpoints / 63 modules.**
> Companion files (same folder): `AgencyCare.openapi.json` (OpenAPI 3.0), `AgencyCare.postman_collection.json` (Postman v2.1).

---
## 1. API Overview

| Item | Value |
|---|---|
| Base URL (Prod) | `https://agency.chaithanin.com/api` |
| Alt Base URL | `https://agency-care-oohrdxzlwq-df.a.run.app/api` |
| Global prefix | `/api` |
| API Version | 1.0.0 (path-unversioned; changes in section 12) |
| Format | JSON (request & response) |
| Body limit | 10 MB |
| Framework | NestJS on Google Cloud Run (asia-east2) |
| Total endpoints | 560 across 63 modules |

**HTTP methods:** GET, POST, PATCH, DELETE (no PUT).

### Files delivered
- OpenAPI/Swagger: `AgencyCare.openapi.json` (import to Swagger UI / Stoplight). Live Swagger UI is not hosted; enable via `@nestjs/swagger` if desired.
- Postman: `AgencyCare.postman_collection.json` (560 requests + auto-login that captures the token).

---
## 2. Authentication

| Item | Value |
|---|---|
| Type | JWT Bearer (access + refresh) |
| Header | `Authorization: Bearer <accessToken>` |
| Access token TTL | 15 minutes (`JWT_ACCESS_TTL`) |
| Refresh token TTL | 7 days (`JWT_REFRESH_TTL`) |
| Login rate limit | 10 req/min per IP |

### Login: `POST /api/auth/login` (public)
```json
// request
{
  "email": "test@test.com",
  "password": "123456"
}
// response 200
{
  "accessToken": "<jwt>",
  "refreshToken": "<jwt>",
  "user": {
    "id": "...",
    "email": "...",
    "name": "...",
    "role": "sales",
    "activeRole": "sales",
    "additionalRoles": []
  }
}
```

### Refresh: `POST /api/auth/refresh` (public) — body `{"refreshToken":"<jwt>"}` returns a new token pair.
### Current user: `GET /api/auth/me`  ·  Switch role: `PATCH /api/auth/switch-role` `{role}`

### Roles — enum UserRole: `manager, super_admin, admin, closer, sales, hr, marketing`
- manager / super_admin bypass all role guards.
- agency_support & agency_support_manager are EmployeePosition values, not user roles.
- Endpoints with no role tag need authentication only. Per-endpoint role tags are in the Appendix.

---
## 3. Webhooks (inbound only)

| Platform | Endpoint | Signature |
|---|---|---|
| LINE | `POST /api/line/webhook` | X-Line-Signature (HMAC-SHA256, raw body) |
| Telegram | `POST /api/telegram/webhook` | secret token |
| WhatsApp | `GET/POST /api/whatsapp/webhook` | verify token + signature |
| WeCom | `GET /api/wecom/oauth-callback` | OAuth callback |

> No OUTBOUND business-event webhooks are emitted today (integration is pull-based REST + LINE/Telegram push). Add them if you need event push (deal.won, visit.completed, ...). Retry: inbound returns 200 fast; providers handle their own retries.

---
## 4. Environments

| Env | URL |
|---|---|
| Production | `https://agency.chaithanin.com/api` |
| Prod (direct) | `https://agency-care-oohrdxzlwq-df.a.run.app/api` |
| UAT / Dev | not provisioned (single env; request a separate deploy if needed) |

---
## 5. Test Account

| Item | Value |
|---|---|
| Email | `test@test.com` |
| Password | `123456` |
| Role | super_admin (full access, no linked Employee) |
| API Key | none — JWT only |

> For field-visit flows, request a sales/closer account with a linked Employee.

---
## 6. Database Model

PostgreSQL via Prisma. Every table PK = `id` (cuid string). FKs are `<entity>Id` columns (e.g. `agencyId`, `employeeId`, `saleId`). Full ERD / data dictionary = `api/prisma/schema.prisma` (source of truth). Key entities: User, Employee, Team, Agency, CustomerLead, Booking(=Deal), VisitPlan, VisitCheckin, VisitReport, Appointment, MeetingReport, Task, AuditLog.

---
## 7. Business Rules (key)

- **Customer duplicate**: match = firstName + lastName + last 4 phone digits (case-insensitive), checked vs live data → 409 DUPLICATE_CUSTOMER unless approved override; claim window 6 months. Pre-check: `POST /api/customer-leads/check-duplicate`.
- **Visit report gate**: checkout blocked until Summary + Conversation + Result + Next Action + Photo + GPS → 400 REPORT_INCOMPLETE + missing[]. env `VISIT_REPORT_GATE`.
- **Plan validation**: seller with pending reports (last 7d) cannot create a plan → 400 PENDING_REPORTS + pending[]. env `VISIT_PLAN_GATE`.
- **Agency Matrix**: mark C (Call) before V/U; marks locked after midnight GMT+7 (managers exempt).
- **Deals**: `Booking.status` is the single stage; import dedupe = `Booking.venioDealNo` (unique).
- **Required fields**: per-DTO validation (class-validator); invalid → 400 with message[].

---
## 8. Master Data (enums)

- **UserRole**: `manager, super_admin, admin, closer, sales, hr, marketing`
- **TaskPriority**: `urgent, high, medium, follow_up, low`
- **TaskStatus**: `pending, in_progress, done, overdue, cancelled`
- **TaskType**: `manual, auto, ai`
- **AgencyLevel**: `VIP, A, B, C, D`
- **AgencyStatus**: `active, inactive`
- **VisitStatus**: `pending, waiting_confirmation, confirmed, rescheduled, on_route, done, postponed, cancelled`
- **CallConfirmResult**: `confirmed, rescheduled, no_answer, cancelled`
- **AssignmentPlanStatus**: `draft, pending_approval, approved, published, active, closed`
- **PhotoPhase**: `before, during, after, office, activity, material, selfie`
- **AuditAction**: `create, update, delete, login, impersonate, assign, unassign, restore, approve`
- **EmployeePosition**: `sales, closer, agency_support, agency_support_manager`
- **ScheduleItemType**: `meeting, visit, followup, newAgency, report, office, other`
- **ModelStatus**: `in_stock, deployed, repair, lost`

Also via API: `GET /api/master-data/{regions|branches|departments|items|items/:category|approval-rules}`, `GET /api/deals/stages`, `GET /api/projects`.

---
## 9. File Upload / Download

- multipart/form-data, field `photo` / `file`. Max 8 MB/file (photos); JSON body 10 MB.
- Accepts image/* (photos), PDF/docs (agreements). Served at `/uploads/...` or GCS URLs in responses.
- 11 upload modules: visits, agencies, office-visit, conversation-log, deposits, training, promotion, regulation, announcement, user, agency-matrix.
- Examples: `POST /api/visits/checkins/:checkinId/photos`, `POST /api/visits/plans/:id/work-photos`, `POST /api/agencies/:id/agreement-file`.

---
## 10. Error Codes

Shape: `{ statusCode, message: string|string[], error }`; business blocks add `code` (REPORT_INCOMPLETE, PENDING_REPORTS, DUPLICATE_CUSTOMER).

| Status | Meaning | When |
|---|---|---|
| 400 | Bad Request / Validation | invalid DTO or business-rule block (with code) |
| 401 | Unauthorized | missing/expired token |
| 403 | Forbidden | role/ownership denied |
| 404 | Not Found | resource missing |
| 409 | Conflict / Duplicate | duplicate customer/stage |
| 411 | Length Required | POST empty body to Cloud Run — send {} |
| 429 | Too Many Requests | rate limit |
| 500 | Internal Server Error | unexpected |

> Validation errors are 400 (NestJS default), not 422.

---
## 11. Rate Limits

| Scope | Limit |
|---|---|
| Global (per IP) | 100 req / minute |
| `POST /api/auth/login` | 10 req / minute per IP |

Exceed → 429. No separate hourly cap configured.

---
## 12. API Change Log

- Current version 1.0.0 (path-unversioned).
- Breaking changes: none published (internal-first API).
- Deprecation: none scheduled.
- Recent: Deals pipeline `/api/deals/*`, Visit compliance `/api/visits/compliance*, report-status, summary-report`.

---
## Appendix — Full Endpoint Inventory (560)
Role tag in [...] = required role (manager/super_admin bypass); otherwise auth-only.

### `acquisition` (19)
```
GET    /api/acquisition/leads
POST   /api/acquisition/leads
GET    /api/acquisition/leads/:id
PATCH  /api/acquisition/leads/:id
PATCH  /api/acquisition/leads/:id/agreement
POST   /api/acquisition/leads/:id/appointments
PATCH  /api/acquisition/leads/:id/approval
POST   /api/acquisition/leads/:id/assign
POST   /api/acquisition/leads/:id/contacts
PATCH  /api/acquisition/leads/:id/evaluation
POST   /api/acquisition/leads/:id/first-sale
POST   /api/acquisition/leads/:id/marketing
PATCH  /api/acquisition/leads/:id/onboarding
POST   /api/acquisition/leads/:id/qualify
POST   /api/acquisition/leads/:id/site-visits
PATCH  /api/acquisition/leads/:id/status
PATCH  /api/acquisition/leads/:id/training
GET    /api/acquisition/leads/dashboard
GET    /api/acquisition/leads/employees
```

### `activity-conversations` (2)
```
GET    /api/activity-conversations
POST   /api/activity-conversations
```

### `agencies` (34)
```
GET    /api/agencies
POST   /api/agencies  [admin,closer]
GET    /api/agencies/:id
PATCH  /api/agencies/:id  [admin,closer]
POST   /api/agencies/:id/agreement-file
DELETE /api/agencies/:id/agreement-file
GET    /api/agencies/:id/agreement-file/download
PATCH  /api/agencies/:id/approve  [admin,closer,sales]
GET    /api/agencies/:id/commissions
POST   /api/agencies/:id/commissions  [admin,closer,super_admin]
DELETE /api/agencies/:id/commissions/:cid  [admin,closer,super_admin]
PATCH  /api/agencies/:id/focus  [admin,closer]
DELETE /api/agencies/:id/line  [admin,closer,super_admin,manager,sales]
POST   /api/agencies/:id/line-bind-code  [admin,closer]
GET    /api/agencies/:id/onboarding
POST   /api/agencies/:id/onboarding  [admin,closer]
PATCH  /api/agencies/:id/onboarding/item
PATCH  /api/agencies/:id/reject-approval  [admin,super_admin]
GET    /api/agencies/:id/staff
POST   /api/agencies/:id/staff  [admin,closer]
PATCH  /api/agencies/:id/submit-approval  [admin,super_admin,closer]
GET    /api/agencies/:id/timeline
PATCH  /api/agencies/:id/toggle-automation  [admin,super_admin]
GET    /api/agencies/approval-queue
POST   /api/agencies/bulk-import  [admin,closer]
GET    /api/agencies/check-duplicate  [admin,closer]
GET    /api/agencies/contract-expiry-alerts  [admin,closer]
GET    /api/agencies/focus-list
POST   /api/agencies/geocode  [admin,closer]
GET    /api/agencies/pipeline  [admin,closer]
POST   /api/agencies/resolve-link
GET    /api/agencies/score/:id  [admin,closer]
PATCH  /api/agencies/staff/:staffId  [admin,closer]
DELETE /api/agencies/staff/:staffId  [admin,closer]
```

### `agency-locations` (10)
```
GET    /api/agency-locations
POST   /api/agency-locations/accept  [admin,super_admin]
POST   /api/agency-locations/bulk-verify  [admin,super_admin]
GET    /api/agency-locations/duplicates
GET    /api/agency-locations/export  [admin,super_admin,manager]
GET    /api/agency-locations/history/:id
POST   /api/agency-locations/reject  [admin,super_admin]
GET    /api/agency-locations/suspicious
POST   /api/agency-locations/update  [admin,super_admin]
POST   /api/agency-locations/verify  [admin,super_admin]
```

### `agency-matrix` (7)
```
GET    /api/agency-matrix
POST   /api/agency-matrix/mark
DELETE /api/agency-matrix/mark/:id
PATCH  /api/agency-matrix/mark/:id/tags
POST   /api/agency-matrix/reschedule
GET    /api/agency-matrix/sellers
POST   /api/agency-matrix/substitute
```

### `agency-scores` (7)
```
GET    /api/agency-scores
POST   /api/agency-scores
PATCH  /api/agency-scores/:id
DELETE /api/agency-scores/:id
POST   /api/agency-scores/bulk-calculate
GET    /api/agency-scores/leaderboard
GET    /api/agency-scores/report
```

### `ai-forecast` (5)
```
GET    /api/ai-forecast/agency-growth
GET    /api/ai-forecast/dashboard
GET    /api/ai-forecast/kpi  [manager,super_admin,admin,closer]
GET    /api/ai-forecast/scenario
GET    /api/ai-forecast/workload
```

### `ai-health` (1)
```
GET    /api/ai-health/summary  [manager,super_admin,admin,closer]
```

### `ai-risk` (3)
```
GET    /api/ai-risk/agencies  [manager,super_admin,admin,closer]
GET    /api/ai-risk/dashboard
GET    /api/ai-risk/sales
```

### `analytics` (1)
```
POST   /api/analytics/insights  [admin,closer]
```

### `announcements` (12)
```
GET    /api/announcements
POST   /api/announcements
GET    /api/announcements/:id
PATCH  /api/announcements/:id
DELETE /api/announcements/:id
POST   /api/announcements/:id/acknowledge
POST   /api/announcements/:id/interact
POST   /api/announcements/:id/publish
GET    /api/announcements/:id/stats
GET    /api/announcements/admin-dashboard
GET    /api/announcements/options
POST   /api/announcements/upload
```

### `appointments` (14)
```
GET    /api/appointments
POST   /api/appointments
GET    /api/appointments/:id
PATCH  /api/appointments/:id
DELETE /api/appointments/:id
POST   /api/appointments/:id/cancel  [manager,super_admin,admin,closer]
POST   /api/appointments/:id/check-in  [manager,super_admin,admin,closer]
POST   /api/appointments/:id/complete
POST   /api/appointments/:id/confirm
POST   /api/appointments/:id/no-show
POST   /api/appointments/:id/report
GET    /api/appointments/calendar
GET    /api/appointments/dashboard
GET    /api/appointments/meeting-logs
```

### `approvals` (5)
```
PATCH  /api/approvals/:module/:id/action
GET    /api/approvals/queue
POST   /api/approvals/requests
GET    /api/approvals/requests/mine
GET    /api/approvals/stats
```

### `assignment-plans` (12)
```
GET    /api/assignment-plans
GET    /api/assignment-plans/:id
DELETE /api/assignment-plans/:id
PATCH  /api/assignment-plans/:id/approve
POST   /api/assignment-plans/:id/create-tasks
DELETE /api/assignment-plans/:id/delete-tasks
PATCH  /api/assignment-plans/:id/publish
POST   /api/assignment-plans/:id/rollback/:versionId
PATCH  /api/assignment-plans/:id/save-version
PATCH  /api/assignment-plans/:id/submit
POST   /api/assignment-plans/from-assignments
POST   /api/assignment-plans/generate  [admin,closer]
```

### `assignments` (16)
```
POST   /api/assignments  [admin,closer]
DELETE /api/assignments
GET    /api/assignments/agencies/scored  [admin,closer,sales]
GET    /api/assignments/backup-agencies  [admin,closer,sales]
POST   /api/assignments/bulk
GET    /api/assignments/capacity
POST   /api/assignments/capacity/:employeeId
GET    /api/assignments/check-consecutive  [admin,closer,sales]
GET    /api/assignments/employee/:employeeId
GET    /api/assignments/history/:agencyId
GET    /api/assignments/optimal-assignments  [admin,closer,sales]
POST   /api/assignments/reschedule/cancel/:planId  [admin,closer]
POST   /api/assignments/reschedule/move/:planId  [admin,closer]
GET    /api/assignments/reschedule/pending  [admin,closer,sales]
POST   /api/assignments/reschedule/sick-leave/:employeeId  [admin,closer]
GET    /api/assignments/reschedule/stats  [admin,closer]
```

### `audit-logs` (1)
```
GET    /api/audit-logs
```

### `auth` (14)
```
POST   /api/auth/impersonate/:targetId
GET    /api/auth/line-link-token
POST   /api/auth/link-line
POST   /api/auth/login
GET    /api/auth/me
POST   /api/auth/refresh
PATCH  /api/auth/switch-role
GET    /api/auth/telegram-link-token
DELETE /api/auth/unlink-line
DELETE /api/auth/unlink-telegram
DELETE /api/auth/unlink-wecom
DELETE /api/auth/unlink-whatsapp
GET    /api/auth/wecom-link-url
GET    /api/auth/whatsapp-link-token
```

### `auto-assign` (5)
```
POST   /api/auto-assign/apply
GET    /api/auto-assign/history
GET    /api/auto-assign/propose  [admin,closer]
POST   /api/auto-assign/set-exact
POST   /api/auto-assign/yearly-plans  [admin]
```

### `bookings` (12)
```
GET    /api/bookings
POST   /api/bookings
PATCH  /api/bookings/:id
POST   /api/bookings/:id/advance
POST   /api/bookings/:id/cancel
GET    /api/bookings/price-list-stats
GET    /api/bookings/summary
GET    /api/bookings/unit-projects
GET    /api/bookings/units
GET    /api/bookings/units/:id/price-history
PATCH  /api/bookings/units/:id/promo
POST   /api/bookings/units/import
```

### `broadcasts` (15)
```
GET    /api/broadcasts
POST   /api/broadcasts
GET    /api/broadcasts/:id
PATCH  /api/broadcasts/:id
DELETE /api/broadcasts/:id
POST   /api/broadcasts/:id/approve
POST   /api/broadcasts/:id/cancel  [admin,super_admin,closer]
POST   /api/broadcasts/:id/reject  [admin,super_admin,closer]
POST   /api/broadcasts/:id/send
GET    /api/broadcasts/analytics
GET    /api/broadcasts/stats  [admin,closer]
GET    /api/broadcasts/templates
POST   /api/broadcasts/templates
PATCH  /api/broadcasts/templates/:id
DELETE /api/broadcasts/templates/:id
```

### `conversation-logs` (7)
```
GET    /api/conversation-logs
POST   /api/conversation-logs
PATCH  /api/conversation-logs/:id
DELETE /api/conversation-logs/:id
GET    /api/conversation-logs/:id/versions
POST   /api/conversation-logs/ai-summary
POST   /api/conversation-logs/upload
```

### `customer-leads` (18)
```
GET    /api/customer-leads
POST   /api/customer-leads
GET    /api/customer-leads/:id
PATCH  /api/customer-leads/:id
DELETE /api/customer-leads/:id
POST   /api/customer-leads/:id/log-contact
GET    /api/customer-leads/:id/record-counts
GET    /api/customer-leads/:id/records
POST   /api/customer-leads/:id/records
GET    /api/customer-leads/all-contacts
POST   /api/customer-leads/check-duplicate
POST   /api/customer-leads/duplicate-override
PATCH  /api/customer-leads/duplicate-override/:id
GET    /api/customer-leads/duplicate-override/list
GET    /api/customer-leads/filter-options
POST   /api/customer-leads/import-venio
PATCH  /api/customer-leads/records/:recordId
DELETE /api/customer-leads/records/:recordId
```

### `dashboard` (4)
```
GET    /api/dashboard/overview
GET    /api/dashboard/summary  [admin,closer]
GET    /api/dashboard/today-plans
GET    /api/dashboard/weekly
```

### `deals` (16)
```
POST   /api/deals
GET    /api/deals/:id  [manager,super_admin,admin]
PATCH  /api/deals/:id
DELETE /api/deals/:id
POST   /api/deals/:id/ai-probability
PATCH  /api/deals/:id/stage
GET    /api/deals/board
POST   /api/deals/import-rows  [manager,super_admin,admin]
POST   /api/deals/import-venio
GET    /api/deals/lead-search
GET    /api/deals/meta
GET    /api/deals/report
GET    /api/deals/stages  [manager,super_admin,admin]
POST   /api/deals/stages
PATCH  /api/deals/stages/:id  [manager,super_admin,admin]
DELETE /api/deals/stages/:id  [manager,super_admin,admin]
```

### `deposits` (9)
```
GET    /api/deposits  [admin,closer]
POST   /api/deposits/:depositId/transaction  [admin,closer,sales]
PATCH  /api/deposits/:id  [admin,closer,sales]
POST   /api/deposits/:id/followup  [admin,closer,sales]
GET    /api/deposits/:id/risk  [admin,closer,sales]
GET    /api/deposits/dashboard  [admin,closer]
POST   /api/deposits/leads/:leadId  [admin,closer,sales]
GET    /api/deposits/leads/:leadId  [admin,closer,sales]
POST   /api/deposits/upload  [admin,closer,sales]
```

### `docs` (14)
```
POST   /api/docs
GET    /api/docs
GET    /api/docs/:id
PATCH  /api/docs/:id
GET    /api/docs/:id/audit
POST   /api/docs/:id/generate-schedule
POST   /api/docs/:id/rows
PATCH  /api/docs/:id/rows/:rowId
DELETE /api/docs/:id/rows/:rowId
POST   /api/docs/:id/sign
DELETE /api/docs/:id/signatures/:sigId
PATCH  /api/docs/:id/status
POST   /api/docs/:id/version
GET    /api/docs/dashboard
```

### `employees` (8)
```
GET    /api/employees  [admin,closer]
POST   /api/employees
GET    /api/employees/:id
PATCH  /api/employees/:id
DELETE /api/employees/:id
PATCH  /api/employees/:id/active
GET    /api/employees/:id/activity
POST   /api/employees/:id/release-agencies
```

### `evaluations` (5)
```
GET    /api/evaluations  [admin,closer]
POST   /api/evaluations
PATCH  /api/evaluations/:id
DELETE /api/evaluations/:id
GET    /api/evaluations/trend/:employeeId
```

### `expenses` (6)
```
GET    /api/expenses
POST   /api/expenses
PATCH  /api/expenses/:id
DELETE /api/expenses/:id
PATCH  /api/expenses/:id/approve
GET    /api/expenses/summary/:employeeId
```

### `followups` (2)
```
GET    /api/followups
PATCH  /api/followups/:id/done
```

### `help-requests` (9)
```
GET    /api/help-requests
POST   /api/help-requests
GET    /api/help-requests/:id
POST   /api/help-requests/:id/accept
POST   /api/help-requests/:id/comments
POST   /api/help-requests/:id/reject
PATCH  /api/help-requests/:id/status
GET    /api/help-requests/dashboard
GET    /api/help-requests/options
```

### `home` (7)
```
GET    /api/home/feed
GET    /api/home/leaderboard
GET    /api/home/overdue
GET    /api/home/pending-replies
GET    /api/home/performance-week
GET    /api/home/summary
GET    /api/home/team
```

### `insights` (2)
```
GET    /api/insights/seller/:employeeId
GET    /api/insights/sellers  [admin,super_admin,manager,closer]
```

### `kpi` (9)
```
GET    /api/kpi/agency/:id
GET    /api/kpi/closer/:id  [admin,closer]
GET    /api/kpi/employee/:id
GET    /api/kpi/employee/:id/activities
GET    /api/kpi/me
GET    /api/kpi/org
POST   /api/kpi/target-bulk  [admin,super_admin,manager,closer]
POST   /api/kpi/target/:employeeId  [admin,super_admin,manager,closer]
GET    /api/kpi/team
```

### `leave` (6)
```
POST   /api/leave
GET    /api/leave
PATCH  /api/leave/:id/approve  [admin,super_admin,closer]
PATCH  /api/leave/:id/cancel
PATCH  /api/leave/:id/reject  [admin,super_admin,closer]
GET    /api/leave/summary  [admin,super_admin,closer]
```

### `line` (1)
```
POST   /api/line/webhook
```

### `locations` (4)
```
GET    /api/locations
POST   /api/locations  [admin,super_admin,manager,closer]
PATCH  /api/locations/:id  [admin,super_admin,manager,closer]
DELETE /api/locations/:id  [admin,super_admin,manager]
```

### `master-data` (19)
```
GET    /api/master-data/approval-rules  [admin,closer,sales]
PATCH  /api/master-data/approval-rules/:id
GET    /api/master-data/branches  [admin,closer,sales]
POST   /api/master-data/branches
PATCH  /api/master-data/branches/:id
DELETE /api/master-data/branches/:id
GET    /api/master-data/departments  [admin,closer,sales]
POST   /api/master-data/departments
PATCH  /api/master-data/departments/:id
DELETE /api/master-data/departments/:id
GET    /api/master-data/items  [admin,closer,sales]
POST   /api/master-data/items
GET    /api/master-data/items/:category  [admin,closer,sales]
PATCH  /api/master-data/items/:id
DELETE /api/master-data/items/:id
GET    /api/master-data/regions  [admin,closer,sales]
POST   /api/master-data/regions
PATCH  /api/master-data/regions/:id
DELETE /api/master-data/regions/:id
```

### `models` (6)
```
GET    /api/models
POST   /api/models  [admin,closer]
PATCH  /api/models/:id  [admin,closer]
PATCH  /api/models/:id/status  [admin,closer]
POST   /api/models/deploy
POST   /api/models/return
```

### `notifications` (25)
```
POST   /api/notifications/bind-line
POST   /api/notifications/daily-schedule  [admin,closer]
POST   /api/notifications/daily-summary  [admin,closer]
GET    /api/notifications/line-quota  [admin,manager,super_admin]
POST   /api/notifications/low-plan  [admin,closer]
GET    /api/notifications/my
PATCH  /api/notifications/my/:id/read
PATCH  /api/notifications/my/read-all
GET    /api/notifications/my/unread-count
GET    /api/notifications/plan-adherence  [admin,closer,manager,super_admin]
POST   /api/notifications/plan-escalation/run  [admin,manager,super_admin]
POST   /api/notifications/run  [admin,closer]
GET    /api/notifications/smart/logs  [admin,closer]
PATCH  /api/notifications/smart/logs/:id/read
POST   /api/notifications/smart/send/:type  [admin]
GET    /api/notifications/smart/settings  [admin]
PATCH  /api/notifications/smart/settings/:notifType  [admin]
POST   /api/notifications/team-no-checkin  [admin,closer]
GET    /api/notifications/templates  [admin,closer]
POST   /api/notifications/templates  [admin]
PATCH  /api/notifications/templates/:id  [admin]
DELETE /api/notifications/templates/:id  [admin]
POST   /api/notifications/tomorrow-schedule  [admin,closer]
PATCH  /api/notifications/unbind-line
POST   /api/notifications/underplanned  [admin,closer,manager,super_admin]
```

### `office-visits` (7)
```
POST   /api/office-visits
GET    /api/office-visits
GET    /api/office-visits/:id
PATCH  /api/office-visits/:id
DELETE /api/office-visits/:id
POST   /api/office-visits/:id/complete
POST   /api/office-visits/upload
```

### `onboardings` (1)
```
GET    /api/onboardings  [admin,closer]
```

### `posm` (9)
```
GET    /api/posm/agency-summary  [admin,closer]
GET    /api/posm/distribution-log  [admin,closer]
GET    /api/posm/inventory  [admin,closer]
GET    /api/posm/items
POST   /api/posm/items  [admin,closer]
PATCH  /api/posm/items/:id  [admin,closer]
POST   /api/posm/items/:id/adjust  [admin,closer]
POST   /api/posm/transactions
GET    /api/posm/transactions
```

### `pr` (13)
```
POST   /api/pr
GET    /api/pr
GET    /api/pr/:id  [admin,closer]
PATCH  /api/pr/:id
POST   /api/pr/:id/attachments
DELETE /api/pr/:id/attachments/:attId
PATCH  /api/pr/:id/checklists/:checklistId
POST   /api/pr/:id/comments
POST   /api/pr/:id/items
DELETE /api/pr/:id/items/:itemId
PATCH  /api/pr/:id/status
GET    /api/pr/dashboard
GET    /api/pr/export
```

### `products` (4)
```
GET    /api/products
POST   /api/products  [admin,closer]
PATCH  /api/products/:id  [admin,closer]
DELETE /api/products/:id  [admin,closer]
```

### `projects` (4)
```
GET    /api/projects  [admin,closer,sales]
POST   /api/projects  [admin,closer]
PATCH  /api/projects/:id  [admin,closer]
DELETE /api/projects/:id  [admin,closer]
```

### `promotions` (11)
```
GET    /api/promotions
POST   /api/promotions  [admin,super_admin,manager,marketing]
GET    /api/promotions/:id
PATCH  /api/promotions/:id  [admin,super_admin,manager,marketing]
DELETE /api/promotions/:id  [admin,super_admin]
POST   /api/promotions/:id/cancel  [admin,super_admin,manager,marketing]
POST   /api/promotions/:id/publish  [admin,super_admin,manager,marketing]
GET    /api/promotions/active
GET    /api/promotions/dashboard
GET    /api/promotions/options
POST   /api/promotions/upload  [admin,super_admin,manager,marketing]
```

### `push` (4)
```
POST   /api/push/subscribe
POST   /api/push/test
POST   /api/push/unsubscribe
GET    /api/push/vapid-public-key
```

### `regulations` (11)
```
GET    /api/regulations
POST   /api/regulations  [admin,super_admin,manager,hr]
GET    /api/regulations/:id
DELETE /api/regulations/:id  [admin,super_admin]
GET    /api/regulations/:id/compliance  [admin,super_admin,manager,hr]
POST   /api/regulations/:id/versions  [admin,super_admin,manager,hr]
GET    /api/regulations/dashboard  [admin,super_admin,manager,hr]
GET    /api/regulations/options
POST   /api/regulations/upload  [admin,super_admin,manager,hr]
POST   /api/regulations/versions/:versionId/acknowledge
POST   /api/regulations/versions/:versionId/publish  [admin,super_admin,manager,hr]
```

### `reports` (8)
```
GET    /api/reports/activity-detail  [admin,closer,sales]
GET    /api/reports/agency-activity  [admin,closer,sales]
GET    /api/reports/agency-performance  [admin,closer]
GET    /api/reports/daily-tracker  [admin,closer,sales]
GET    /api/reports/daily-tracker/detail  [admin,closer,sales]
GET    /api/reports/monthly-submission  [admin,closer,sales]
GET    /api/reports/seller-performance-dashboard  [admin,closer]
GET    /api/reports/weekly-activity  [admin,closer,sales]
```

### `route` (1)
```
GET    /api/route
```

### `sales` (2)
```
POST   /api/sales
GET    /api/sales
```

### `scheduling` (30)
```
GET    /api/scheduling/calendar  [admin,closer]
GET    /api/scheduling/calendar-range  [admin,closer]
GET    /api/scheduling/company-holidays  [admin,closer]
POST   /api/scheduling/company-holidays/toggle  [admin,closer]
GET    /api/scheduling/coverage  [admin,closer]
GET    /api/scheduling/daily  [admin,closer]
POST   /api/scheduling/generate-fortnight  [admin,closer]
POST   /api/scheduling/generate-month  [admin,closer]
GET    /api/scheduling/holidays  [admin,closer]
POST   /api/scheduling/holidays/toggle  [admin,closer]
GET    /api/scheduling/live  [admin,closer]
GET    /api/scheduling/monthly-dashboard  [admin,closer]
GET    /api/scheduling/my-calendar
GET    /api/scheduling/my-day
POST   /api/scheduling/my-holidays/toggle
GET    /api/scheduling/new-agency  [admin,closer]
GET    /api/scheduling/office  [admin,closer]
GET    /api/scheduling/pending-plans
POST   /api/scheduling/plan/move  [admin,closer]
GET    /api/scheduling/sale-plan
GET    /api/scheduling/sale-plan/export
GET    /api/scheduling/seller-performance  [admin,closer]
GET    /api/scheduling/targets  [admin,closer]
PUT    /api/scheduling/targets  [admin,closer]
GET    /api/scheduling/team-dashboard  [admin,closer]
GET    /api/scheduling/teams  [admin,closer]
POST   /api/scheduling/teams  [admin,super_admin,manager,closer]
PUT    /api/scheduling/teams/:id  [admin,super_admin,manager,closer]
DELETE /api/scheduling/teams/:id  [admin,super_admin,manager]
GET    /api/scheduling/unmet  [admin,closer]
```

### `tasks` (7)
```
POST   /api/tasks
GET    /api/tasks
PATCH  /api/tasks/:id
DELETE /api/tasks/:id
POST   /api/tasks/ai-generate  [admin]
GET    /api/tasks/reminder-preview  [admin,manager,super_admin]
GET    /api/tasks/summary
```

### `telegram` (1)
```
POST   /api/telegram/webhook
```

### `training` (7)
```
GET    /api/training  [admin,closer]
POST   /api/training
PATCH  /api/training/:id
DELETE /api/training/:id
POST   /api/training/import
GET    /api/training/summary/:employeeId
POST   /api/training/upload
```

### `unit-requests` (5)
```
POST   /api/unit-requests
GET    /api/unit-requests
PATCH  /api/unit-requests/:id
PATCH  /api/unit-requests/:id/assign  [admin,super_admin,manager,closer]
GET    /api/unit-requests/stats
```

### `users` (7)
```
GET    /api/users  [admin]
POST   /api/users
PATCH  /api/users/:id
DELETE /api/users/:id
POST   /api/users/:id/reset-password
POST   /api/users/photo
POST   /api/users/sync-line-photos
```

### `venio` (9)
```
GET    /api/venio/deals
GET    /api/venio/deals-db
GET    /api/venio/deals-debug
GET    /api/venio/expenses
POST   /api/venio/import-customers  [admin,super_admin,closer]
POST   /api/venio/import-deals
GET    /api/venio/probe-conversations
GET    /api/venio/probe-conversations-deep
GET    /api/venio/probe-conversations-scan
```

### `visits` (36)
```
POST   /api/visits/checkins/:checkinId/checkout
PATCH  /api/visits/checkins/:checkinId/contact
POST   /api/visits/checkins/:checkinId/photos
GET    /api/visits/compliance
GET    /api/visits/compliance-kpi
GET    /api/visits/compliance-preview
PATCH  /api/visits/followups/:taskId/toggle
GET    /api/visits/pending-reports
POST   /api/visits/plans  [admin,closer]
GET    /api/visits/plans
DELETE /api/visits/plans/:id
GET    /api/visits/plans/:id
GET    /api/visits/plans/:id/ai-insight
POST   /api/visits/plans/:id/call-confirm
POST   /api/visits/plans/:id/checkin
POST   /api/visits/plans/:id/followups
GET    /api/visits/plans/:id/followups
POST   /api/visits/plans/:id/report
GET    /api/visits/plans/:id/report-status
POST   /api/visits/plans/:id/reschedule
PATCH  /api/visits/plans/:id/status
GET    /api/visits/plans/:id/suggestions
POST   /api/visits/plans/:id/work-photos
GET    /api/visits/plans/:id/workflow
PATCH  /api/visits/plans/:id/workflow/checklist
PATCH  /api/visits/plans/:id/workflow/next-action
PATCH  /api/visits/plans/:id/workflow/outcome
PATCH  /api/visits/plans/:id/workflow/step
PATCH  /api/visits/plans/:id/workflow/template
POST   /api/visits/plans/bulk  [admin,closer]
POST   /api/visits/plans/reset-all  [admin,manager,super_admin]
GET    /api/visits/report
GET    /api/visits/report-dashboard
GET    /api/visits/summary-report  [manager,super_admin,admin]
GET    /api/visits/workflow-board  [admin,manager,super_admin,closer]
GET    /api/visits/workflow-kpi  [admin,manager,super_admin,closer]
```

### `wecom` (1)
```
GET    /api/wecom/oauth-callback
```

### `whatsapp` (2)
```
GET    /api/whatsapp/webhook
POST   /api/whatsapp/webhook
```

### `workflows` (8)
```
GET    /api/workflows/instances
POST   /api/workflows/instances
GET    /api/workflows/instances/:id
DELETE /api/workflows/instances/:id  [admin,manager,super_admin,closer]
GET    /api/workflows/templates
POST   /api/workflows/templates
PATCH  /api/workflows/templates/:id
DELETE /api/workflows/templates/:id
```
