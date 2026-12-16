# Events module (CEMS inside Agency Care)

Event registration, QR tickets, check-in, invitations and reports, folded into Agency Care. **Off by default** and additive:
every table is `evt_*`, there are no foreign keys into existing tables, and every route answers 404 unless `EVENTS_ENABLED=1`.

## Switches (environment variables)
| Variable | Meaning |
|---|---|
| `EVENTS_ENABLED=1` | Turns the module on: creates `evt_*` tables at startup (idempotent), exposes `/api/events`, `/api/public/*`, starts the delivery/reminder jobs and the `cems_*`/`#event` LINE branch. |
| `EVENTS_TICKET_ENC_KEY` | 32-byte base64 key. **Required in production.** Encrypts the QR token copy shown to the guest; the lookup hash is separate. |
| `EVENTS_PUBLIC_URL` | Public base URL used in LINE messages and QR images (default and production: `https://agency.chaithanin.com`). |
| `EVENTS_LINE_DAILY_BUDGET` | Max LINE pushes per day from this module (default 500). The OA message quota is shared with Agency Care. |
| `EVENTS_LIFF_CHANNEL_ID` | LINE **Login** channel id, used server-side to verify LIFF ID tokens. Optional. |
| `VITE_EVENTS_LIFF_ID` | (web build) LIFF app id for registration inside LINE. Optional; without it LINE-less web registration is used. |

## The public address
`event.chaithanin.com` reaches the same Cloud Run service through the load balancer of `agency.chaithanin.com`:
- DNS (GoDaddy): an `A` record, name `event`, value `34.8.252.44`.
- Certificate: a Google-managed one for `event.chaithanin.com`, on `agency-care-https-proxy` **beside** `agency-care-cert`. The proxy's list is replaced as a whole, so always name both.

Opened with no path it goes to the one event open for registration, or to the list when there are several
(`web/src/utils/eventsHost.ts`). Links sent earlier with the run.app address keep working.

**LINE messages use `agency.chaithanin.com`** (owner, 2026-12-16): `EVENTS_PUBLIC_URL` in `deploy.ps1`. Both addresses open the same pages.

## Who can do what
Everyone logged in sees the Event menu, event list and totals. Admin/manager: create/edit/approve/cancel, see guest PII, export CSV/XLSX
(audited). Staff-level roles (staff, sales, closer, hr, marketing): check-in, walk-ins, invitations. Sales/closers only see their own
(closer: team's) invitations. `read_only` cannot write.

A registration can be cancelled even after check-in (2026-12-12). Its tickets stop working and it leaves every figure; the attendance rows stay as the gate's record.

## Existing production files touched (everything else is new)
- `prisma/schema.prisma` — appended `Evt*` models.
- `src/prisma/prisma.service.ts` — one flag-gated line in `applyPendingMigrations()`.
- `src/app.module.ts` — registers `EventsModule`.
- `src/notification/line-webhook.controller.ts` — a flag-gated branch that handles only `cems_*` postbacks and `#event`.
- The OA's default rich menu ("Get started", for anyone not linked as staff or agency) has an **Event registration** band across the top (since 2026-12-12). It posts `action=cems_events`, which gets the same answer as `#event`: the open events, each link signed for that LINE user, so the registration is tied to the LINE account. The answer is English and carries only the registration links (no link to the app); every Events LINE message is English (since 2026-12-12). The menu itself is `src/line-rich-menu/rich-menu.definitions.ts` (`topBand`); its image is `api/assets/rich-menu/default.png` (`build.mjs ... default`). A change goes live only when an admin presses **Republish** on the Rich Menu page.
- `web/src/App.tsx`, `web/src/components/Layout.tsx` — routes and one menu entry (shown only when the API reports the module on).

## LINE
Uses Agency Care's existing `LineService` (same OA, same token, same webhook). No new OA, no webhook change, no Rich Menu change.
Messages only reach guests who linked LINE (LIFF registration or a `/line-link` style binding); everyone else sees their ticket on the web page.

## Rollout (needs IT Manager approval — nothing has been deployed)
1. Deploy with `EVENTS_ENABLED` unset: confirm no behaviour change (the module is inert).
2. Staging from a clone of the production DB with `EVENTS_ENABLED=1`; run the load test (registration p95 was 4.3 s on a 1 vCPU staging, target ≤ 2 s).
3. UAT on the real tablets/phones (camera scan, offline check-in, walk-in).
4. Production canary, then map `event.chaithanin.com` to the same Cloud Run service.
Rollback = unset `EVENTS_ENABLED` (data stays in `evt_*` tables).

## Tests
`cd api && npx jest test/events` (real Postgres engine via PGlite: concurrency, check-in, invitations, LINE delivery, reports, HTTP/RBAC).
`test/events/dev-server.ts` boots the real controllers on in-memory Postgres with a fake login for browser smoke tests (never deployed).
