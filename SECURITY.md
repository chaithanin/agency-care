# Security — Agency Care Enterprise

## Authentication

- **JWT** access/refresh tokens (`JwtAuthGuard` global; `@Public()` opts a route out). Passwords hashed with **argon2**.
- Access TTL `15m`, refresh TTL `7d` (env `JWT_ACCESS_TTL` / `JWT_REFRESH_TTL`).
- Secrets: `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` (Secret Manager).
- **LINE account linking** via LIFF: a short-lived `line-link` JWT (`purpose: 'line-link'`, embeds `employeeId`) is verified, then `Employee.lineUserId` is set. Tokens are validated server-side; the LIFF flow persists the token to `sessionStorage` before `liff.login()` (which drops `liff.state`).

## Authorization (RBAC)

- **`RolesGuard`** enforces `@Roles(...)`, which keys off the **`UserRole` enum only** (`admin`, `super_admin`, `manager`, `closer`, `sales`) — **not** job positions (e.g. `marketing`, `agency_support`). Position-based access is done in-service via `userGrants(...)`.
- The **role switcher / `activeRole` is UI-only**. Backend permission checks must use `user.role` (admins often have `activeRole=sales` and no `employeeId`).

### Record-level rules (examples)
- **Leads** — company-wide visibility; edit limited to owner + same team + manager (`assertCanEditLead`).
- **Deals / Lead Status** — a deal is visible to managers, its sale/closer/creator, **or any assignee of the linked lead** (`ownerIds`/`closerIds`). Non-managers are scoped; managers see all.
- **Agency profile gate** — creating activities/deals for an agency requires its profile to be complete (`missingAgencyProfile`), unless `AGENCY_PROFILE_REQUIRED=off` or the call is a system auto-action (`_system`).

## Secrets management

- Store secrets in **Secret Manager** (`agency-database-url`, `agency-jwt-*`, `agency-line-token`, …) and reference them from Cloud Run; avoid plain env vars for credentials.
- **Never** commit secrets. Never paste them in chat/tickets — if one is exposed, **rotate it** (LINE channel token, SureMDM API key/password, DB password).
- Integration creds currently in use: LINE OA token, SureMDM (ApiKey + Basic), Mango API token. Rotate any that were shared in plaintext and migrate to Secret Manager.

## Data protection

- **GCS** buckets: private (auth-gated streaming via `StorageService`) + public; Public Access Prevention enforced on the private bucket. Uploaded files persist across restarts.
- Authenticated file access: the frontend fetches images via the API with the JWT (`AuthImg`), never a raw `<img src>` to a private object.
- Audit trail: `AuditLog` records create/update/delete with actor + before/after where relevant.

## Transport & platform

- HTTPS only (Cloud Run managed cert on `agency.chaithanin.com`). `CORS_ORIGIN` configurable.
- Cloud SQL reached over the Cloud SQL connector (`cloudsql-instances` annotation), not a public credential in code.

## Known considerations / hardening backlog

- Move remaining plaintext integration secrets to Secret Manager.
- Some long-tail endpoints accept `@Body() any` — continue DTO hardening (validation) to prevent mass-assignment.
- LINE push requires the recipient to have added the OA as a friend; unlinked/blocked users silently fail (surfaced in the **LINE Checker**).
- Reporting: never place personal data in URL query strings.

## Reporting a vulnerability

Contact the maintainer (repo owner) directly and privately. Do not open a public issue with exploit details.
