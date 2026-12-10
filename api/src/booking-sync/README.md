# Booking link — accounts, projects and sign-in (Marketing Materials, P2)

Agency Care is master of the register of agencies (`agencies.code`). Booking is master of the agency **login accounts**
and the projects. This module only ever creates or changes an *account*, and only for an agency that already exists here.

| Switch (env) | Off means | On means |
|---|---|---|
| `BOOKING_SYNC_ENABLED=1` | no scheduled sync | every 15 min the accounts sync runs (needs `BOOKING_SYNC_API_KEY`) |
| `BOOKING_SYNC_API_KEY` | an administrator's "run now" answers 503 | a `bk_live_…` key with `read:projects` and `read:agency-users` |
| `AGENCY_PORTAL_ENABLED=1` | `POST /api/auth/sso/booking/exchange` is a 404 | tickets from Booking are exchanged for a session |
| `BOOKING_SSO_PUBLIC_KEY` (+ optional `BOOKING_SSO_KEY_ID`) | exchange answers 503 | the public half of the key Booking signs with |

Needs the P1 migration (`MATERIALS_REQUISITION_MIGRATE=1`) to have run: it reads and writes `booking_sync_runs`,
`booking_sso_jti` and the new columns on `users`/`projects`.

## Administrators (`admin`, `super_admin`)
`GET /api/booking-sync/status` · `POST /api/booking-sync/run {kind, dryRun}` · `GET /api/booking-sync/runs` ·
`GET /api/booking-sync/projects` · `POST|DELETE /api/booking-sync/projects/:id/link {code}`

Start with `run {kind:"agency_users", dryRun:true}`: it reads Booking and reports what it *would* do — who would be created,
renamed, moved or switched off, and which codes match no agency — and writes nothing.

## What the sync will not do
* create an agency; touch an account that is not linked to Booking; change a linked account's role, e-mail or password;
* switch an account back **on** (it says `presentButOff`; a person decides);
* switch anybody off on a read that was not a full list, or when Booking answers with an empty list;
* link a project to a Booking code (a name match is offered as a *candidate*; a person links it).

## Sign-in
A ticket is a 60-second ES256 JWT made by Booking. Checked: signature, issuer, audience, lifetime, **single use**
(`booking_sso_jti`), then that the account here is linked, on, an agency account, and its agency carries the code in
the ticket. A ticket that fails any step is spent. Every refusal reads the same to the caller; the reason is in the log.

## Tests
`booking-sync.rules.spec.ts`, `booking-sso.rules.spec.ts` need no database. `booking-sync.pg.spec.ts` runs the real SQL and
is skipped unless `MATERIALS_PG_URL` points at a throwaway database (see the P1 README).
