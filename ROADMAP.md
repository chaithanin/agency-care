# Roadmap — Agency Care Enterprise

Status as of 2026-08. Grouped by horizon. Items reflect current pending work and known follow-ups.

> **Not reviewed since 2026-08** (noted 2026-12-03). Some items below may already be done - the work
> since then is in the merged pull requests (#200-#489) and `git log`. Check there before planning
> from this list.

## 🔜 Near-term (in flight / next)

### Multi-assignee Lead Status — finish the spec
- ✅ Visibility: a lead assigned to multiple Sales/Closers shows for every assignee (board, filter, report).
- ✅ Card display: avatar stack of all assignees + tooltip.
- ⏳ **Notifications to all assignees** — on lead/deal update, notify every assigned Sales + Closer (currently notifies the deal's single sale/closer).
- ⏳ Confirm data integrity via `[HR59]` diagnostics (User↔Employee link, `ownerIds` membership).

### Mango ERP — connect (currently prepared but inert)
- Set env correctly (`MANGO_BASE_URL` / `MANGO_RE_BASE_URL` / `MANGO_API_TOKEN` / `MANGO_CLIENT_ID`) — the current values are mangled/placeholder.
- Await Mango team's confirmation of RE endpoints (Units/Projects/Bookings paths, field names, status enums), then finalize field mapping via the probe tool.
- Real-time strategy: webhook vs. polling.

### SureMDM Call Log — operationalize
- Devices enrolled + call-log collection enabled (per-device), then verify field mapping on real data.
- Device → employee mapping table if name-token matching is insufficient.

### LINE — adoption
- Ensure staff link LINE (LIFF) and add the OA (`@104soqjt`) as a friend; monitor via LINE Checker.
- Rotate exposed tokens/keys; move secrets to Secret Manager.

## 🟡 Mid-term

- **Excel (.xlsx) exports** alongside CSV/PDF for key reports.
- **P0 remediation** backlog: DTO hardening (remove long-tail `@Body() any`), secrets → Secret Manager, migration separation, test coverage.
- Broadcast: option to union broadcast delivery into the LINE message-sending report.
- Notification Center: per-recipient delivery drill-down.
- Extend the **Title** field (Mr./Mrs./Miss/Mx.) to Employee / Agency-contact forms.
- Deal Activity / Sale-Assist reporting refinements.

## 🟢 Longer-term

- **Horizontal scaling** — add `@socket.io/redis-adapter` + Memorystore and move crons to Cloud Scheduler, so `max-instances > 1` is safe.
- **AI enrichment** for calls (transcript/summary/action items) once a telephony/AI provider is wired — fields already stored in `CallHistory`.
- Deeper analytics/forecasting (the `ai-forecast` / `ai-risk` / `insights` modules).
- Advertising lifecycle automation (Modules beyond MKTG-MEMO).

## Cross-cutting hardening

- Reliability: keep `min=max=1 instance`; watch DB connections on the db-g1-small instance (batch deploys).
- Observability: structured logs for scheduler runs and integration syncs.
- Data: converge Employee↔User linkage so assignment/visibility never depends on a fragile mapping.

_This roadmap is indicative and evolves with priorities; see [CHANGELOG.md](CHANGELOG.md) for what shipped._
