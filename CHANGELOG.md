# Changelog — Agency Care Enterprise

Notable changes. The app deploys continuously to Cloud Run (revisions `agency-care-XXXXX`); dates are Asia/Bangkok.

> Not kept up between 2026-09 and 2026-11: that work is in the merged pull requests (#200-#488) and
> `git log`. Entries resume from 2026-12-03.

## Unreleased — Office Visit: Old Customer report

- **Office Visit → Walk-in Customer → Old Customer** now opens an **Existing Customer Visit Report**:
  the customer's **purchased unit** (searchable by customer name, phone, project or unit; shows project,
  unit and property type), **Purpose of Visit** (several; "Other" asks for text), a mandatory **Visit
  Report**, and **Follow-up Required** (Yes → details, responsible person, date). New Customer is unchanged.
- Stored on the office visit itself: the unit is the visit's linked deal (`booking_id`, which also files
  the visit under that deal's customer), the report is `note`, the follow-up is the Next Plan
  (`next_action` / `next_visit_date`). Four new columns: `customer_purposes`, `customer_purpose_other`,
  `follow_up_required`, `follow_up_responsible_id`.
- **Office Visits report**: filters for New / Old, visit purpose, purchased project and unit; old-customer
  purpose counts; the unit shows under Deal (screen and PDF). Customer 360 → Office Visit Reports shows the
  same fields.

## 2026-12-03 (revision 01476, PR #489)

### Dashboard
- The "Today" card is titled **Plan of today for Sales**; stat-card labels are larger (16px / 13px).
- **New Lead Registered** list shows the **Agency** that brought each customer and its **Photo Evidence**.
- **Seller Performance**: every "done / planned" figure opens the plans it counts (each marked done
  or not, a row opens the report); the Agency figure opens the agencies assigned.

### Agencies
- **Agency Performance**: a running **No.** per agency with the count beside the Grand Total, and an
  **"Agency brought customers, not sold"** filter.
- **Agency Requests** moved under the Agency menu group.
- **Agency Approvals**: a **manager** can now approve / send back (was admin and super admin only).
- A new request from Agency Approvals can carry pictures and files (attached to each person's task).

### Other
- New meeting: files can be attached on the form.
- CRM 360 report summary: **Edit report** opens the office-visit edit form.
- Mobile top bar no longer overlaps the menu button and the role switch.
- Data: 29 open Management tasks originally due before 2026-10-01 were marked Completed (backup
  table `task_bulk_close_20261203`).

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
