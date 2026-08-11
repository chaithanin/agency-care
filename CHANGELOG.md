# Changelog — Agency Care Enterprise

Notable changes. The app deploys continuously to Cloud Run (revisions `agency-care-XXXXX`); dates are Asia/Bangkok.

## 2026-08 (revisions 00593 → 00652)

### Lead Status / Deals (multi-assignee)
- A deal now appears in the Lead Status board of **every** assigned Sales/Closer (derived from the linked lead's `ownerIds`/`closerIds`), not just the deal's single owner. Applies to the board, Owner filter, report, and closed deals.
- Deal cards + list show an **avatar stack** of all assignees (Sales blue, Closers green) with `+N` overflow and a hover tooltip listing everyone.
- Auto lead→deal creation now bypasses the agency-profile gate (`_system`) so a registered lead always reaches Lead Status.
- Added robust User↔Employee matching + `[HR59]` diagnostics for assignment resolution.

### Call Log (SureMDM)
- New Call Log page + `CallHistory` model; confirmed real SureMDM API (`POST /api/device`, `GET /api/calllog/{DeviceID}`, ApiKey+Basic auth).
- Number → matched to existing Agency/Customer; filters, pagination (100/page), CSV export.
- **Hourly auto-sync** 08:00–16:00 (Bangkok) via `@Cron`.

### LINE / Notifications
- **LINE Checker** page (Communication) — one-shot health of every send condition (token/bot, quota, linked/reachable staff) + send test + message-sending report (PDF/Excel export).
- Broadcast "0 sent" now returns a precise diagnosis (wrong audience vs. nobody-linked vs. quota).
- Fixed LINE not sending — the channel token had been saved as the literal placeholder `<token>`; set the real token (validated against LINE `bot/info`).
- Fixed scheduled reports not firing — set `min-instances=1` so in-process crons run.

### Promotions
- **End date optional** ("until further notice") — never auto-expires; card shows "Ongoing".
- Added free-text fields: Promotion Period & Eligibility, Details, Payment Terms, Price Inclusions, Selling Points, Key Message, Sales Script, Artwork Copy.
- Fixed "Applicable Projects" label overlapping "All projects".

### Reports / Exports
- PDF exports are now readable in dark theme (forces light surfaces + dark text on the clone); status chips render as readable colored outline pills.
- Site Visit Report: date filter now updates the list; CSV includes the combined summary/notes.

### CRM / Platform
- **Customer Title** field (Mr./Mrs./Miss/Mx.) across the platform (baked into the display name).
- Help Requests: image attachments open a zoomable **lightbox**; CSV includes issue details; floating **Help balloon** for quick access.
- Office Visit type redesign (Old Customer / Agency with Appt / Agency without Appt / Online) + auto-lead.
- Register Contact: phone no longer mandatory; Title dropdown; agency name/code separation.
- Add Employee: pull from existing user; fixed FK 500 on empty optional FKs.
- Prepared **Mango ERP** integration (service + RE bases, probe tool, inbound+outbound; inert until env set).

## Earlier (git history highlights)
- Task Assignment workflow: mandatory execution report + Agency Support can assign + status labels.
- Office Visit: multi-select Visit Type; "Meet Management" type; Convert Lead → Customer Visit.
- Deals Kanban module (Booking extended into a deal pipeline, 4 phases).
- Workflow Automation Engine (WF1-14); Advertising Support Request; Price List / Units inventory; Compliance engine.

_For the authoritative history, see `git log`._
