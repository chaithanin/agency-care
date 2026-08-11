# Product Requirements — Agency Care Enterprise

## Vision

A single system for a real-estate sales organization to **acquire, nurture, and convert** buyers through a network of **agencies** and an in-house **Sales/Closer** team — covering field visits, the lead→deal pipeline, payments, and multi-channel communication, with manager oversight and compliance built in.

## Users & personas

| Role | Needs |
|---|---|
| **Sales** | See assigned leads/agencies, plan & log field visits (GPS/photo), move deals through the pipeline, get daily briefs |
| **Closer** | Shared access to assigned leads, close deals, team summaries |
| **Manager** | Full visibility across teams, reports/KPIs, approvals, compliance oversight |
| **Agency Support / Marketing** | Register leads, manage agency data, promotions, advertising requests, broadcasts |
| **Admin / Super Admin** | User/role management, settings, integrations, impersonation |
| **Agency (external)** | Receive broadcasts/price lists via LINE OA |

## Problems solved

1. **Fragmented lead ownership** — a lead assigned to multiple Sales/Closers must appear for *every* assignee (many-to-many), not just one.
2. **Field accountability** — visits must be GPS-verified, photo-backed, and reported before they count.
3. **Agency data quality** — activities/deals are gated on complete agency profiles.
4. **Pipeline visibility** — one Kanban ("Lead Status") from lead → booking → close, with AI-assisted probability.
5. **Reliable outreach** — automated, multi-channel (LINE/Telegram/WhatsApp/WeCom) notifications and broadcasts that actually deliver, with a self-diagnostic checker.
6. **Manager reporting** — exportable (CSV/PDF) reports for visits, deals, KPIs, and communication.

## Feature areas (current)

- **Leads & Customers** — registration (with Title), dedup, multi-assignee ownership, conversation/activity logs, Venio import.
- **Lead Status (Deals Kanban)** — configurable stages, multi-assignee avatar stack, filters, AI probability, reports, closed deals, booking, deposits.
- **Agencies** — master data, activity matrix (P/C/L/V/U/B/E/O), profile gate, scoring, transfers, onboarding.
- **Field Work** — site visits (GPS/photo/report), office visits (4 arrival types + auto-lead), calendar/plans, compliance engine.
- **Content** — promotions (incl. until-further-notice + sales/marketing fields), news, regulations, price lists, help requests (with image lightbox), advertising requests.
- **Communication** — notification center (smart digests), multi-channel fan-out, LINE OA + LIFF linking, broadcasts, LINE Checker, call log (SureMDM).
- **Reports & AI** — visit/deal/KPI reports with CSV+PDF export, dashboards, deterministic AI probability.
- **Platform** — real-time sync, workflow automation, PWA, i18n, audit trail.

## Non-functional requirements

- **Real-time**: assignment/stage/report changes reflect across users without manual refresh.
- **Mobile-first PWA**: GPS, camera, push, offline-tolerant shell.
- **English UI** with on-page translation (20 languages).
- **Reliability**: scheduled reports/broadcasts must fire on time (Bangkok time); single warm instance guarantees crons.
- **Auditability**: mutations are logged; permission rules enforced server-side.

## Success metrics

- % leads with ≥1 logged, GPS-verified visit per period.
- Pipeline conversion (lead → booking → close) and average stage age.
- On-time delivery rate of scheduled LINE reports/broadcasts.
- Agency-profile completeness rate.
- Daily-planning compliance (activities/day ≥ target).

## Explicitly out of (current) scope

- Horizontal scaling (needs Redis adapter + external scheduler).
- In-app payment processing (payments are tracked, not collected).
- Native mobile apps (PWA covers mobile).
