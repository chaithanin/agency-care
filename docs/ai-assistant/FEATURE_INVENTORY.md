# Feature Inventory

**Phase 1 deliverable.** Measurement and method. Evidence labels are defined in `AUDIT_REPORT.md`.

The assistant can only explain features that something describes. This document measures how much of the application is described today, by two independent routes — the menu and the API — and both answers are about the same: a little over half, and the uncovered half is the recent half.

## 1. Method, so the numbers can be re-derived

Two measurements, both **verified-run** on 2026-10-26.

**Menu destinations.** `node docs/build-module-reference.js` walks the destination list that mirrors the application menu and prints its own coverage count. Rows with no description render a `see the role manual` badge, which is what was counted as "not described".

**API operations.** A script walked all `*.controller.ts` under `api/src`, read each `@Controller(...)` base path and each `@Get/@Post/@Put/@Patch/@Delete` sub-path, composed the full path with the `api` global prefix (`api/src/main.ts:45`), normalised `:param` to `{param}`, and matched method+path against `docs/AgencyCare.openapi.json`. The matching is exact on method and normalised path, so a route documented under a different path shape counts as undocumented — the number is a floor, not a ceiling.

The script is deliberately **not** committed. It is a one-off measurement, and a measurement script in the repository that nobody runs becomes another stale document. If this needs to be a standing number, it belongs in a test that fails when coverage drops — see §6.

## 2. Results

### Menu destinations

| | |
|---|---|
| Destinations in the menu | **92** |
| With a written description | **59** |
| **Without one** | **33** |

### API operations

| | |
|---|---|
| Controller files | **103** |
| Route decorators | **990** |
| Distinct method+path operations | **987** |
| Described by the OpenAPI spec | **558** |
| **Coverage** | **56.5%** |
| Undocumented | **429** |
| In the spec with no matching route | **2** |
| Controllers with **zero** coverage | **40** (349 routes) |

The two ghosts — `GET /api/expenses/summary/{employeeId}` and `POST /api/deals/{id}/ai-probability` — are endpoints the spec promises and the code does not have. Small, but worth noting: a knowledge source that invents two endpoints will be believed about the other 558.

## 3. The 33 destinations nobody has described

This is the finding that matters most, and it is not a long tail:

```
Home                /home              Dashboard            /dashboard
Management          /management        Activity Calendar    /appointments
Booking             /bookings          Deposit Tracking     /deposits
Agencies            /agencies          Agency Matrix        /agency-matrix
Onboarding          /onboarding        Visits               /visits
My Day              /my-day            Calendar             /appointments
Assignments         /assignments       Approvals            /approvals
Workflow            /workflows         Leave                /leave
PR Tracking         /pr                Expenses             /expenses
Sales               /reports           Evaluation           /evaluations
AI Center           /ai-center         Projects             /projects
Master Data         /master-data       Employees            /employees
Teams               /team              Roles                /people/roles
Notification Center /notification-center  LINE Broadcast    /broadcast
Company Blueprint   /blueprint         Training             /training
Audit               /audit             Notifications        /notification-settings
Settings            /settings
```

Read that list as a user would: **Home, Dashboard, My Day, Visits, Agencies, Approvals, Employees, Settings.** The Module Reference describes the specialised screens and sends the core daily ones to the role manuals — which were last changed on **2026-07-15** (`AUDIT_REPORT.md` §6).

So the screens an employee is most likely to ask about are the ones with the weakest answer available. An assistant launched against today's corpus would be strongest on the obscure and weakest on the obvious, which is the opposite of useful and will read as the thing being broken.

## 4. The 40 controllers the API spec does not mention at all

| Controller | Routes | | Controller | Routes |
|---|---:|---|---|---:|
| `agency-promotion` | 25 | | `tag` | 6 |
| `social` | 23 | | `selling-quota/quota` | 6 |
| `people` | 20 | | `calling` | 6 |
| `agency-onboarding` | 20 | | `promotion-message/message` | 5 |
| `chat` | 19 | | `line-rich-menu` | 5 |
| `holding` | 17 | | `legacy` | 5 |
| `management` | 16 | | `integration` | 5 |
| `payments` | 14 | | `daily-compliance` | 5 |
| `appointment/gallery-appointment` | 13 | | `attachments` | 5 |
| `advertising` | 13 | | `agency-transfer` | 5 |
| `commission` | 12 | | `staff-schedule` | 4 |
| `training-test` | 11 | | `office-visit/visit-records` | 4 |
| `integrations/mango` | 11 | | `notification-outbox/outbox` | 4 |
| `sale-assessment` | 10 | | `integrations/mango-re/mango-sales` | 3 |
| `construction` | 10 | | `distribution` | 3 |
| `respondio` | 9 | | `commission/commission-settings` | 3 |
| `line-contact` | 9 | | `automation` | 3 |
| `inventory` | 8 | | `omnichannel` | 2 |
| `integrations/booking/booking-webhook` | 7 | | `search` / `crm360` / `app` | 1 each |

These are not fringe modules. Holding Units, Commission, Agency Promotion, Employee Chat, Agency Onboarding, Advertising, Gallery Appointments, Sale Assessment, Training Test — **these were built in the last two months.** The spec was last touched on 2026-07-20, 732 commits ago (**verified-run**), so it describes the product as it was in July and the newest third of the application is invisible to it.

## 5. What this means for the assistant

Three consequences, each of which changes the plan rather than just colouring it:

1. **Feeding the assistant today's corpus produces an assistant that is confidently wrong about new modules.** Where there is no document, a language model extrapolates from adjacent ones, and extrapolation about Holding Units from a document about Visits is exactly the kind of answer that sounds right. The refusal path (`ARCHITECTURE_PROPOSAL.md` §7.2) is not a nicety here; it is the main safety feature.

2. **The coverage gap is the real first task, not the model.** Writing 33 screen descriptions and regenerating the API spec is unglamorous work that would improve both the assistant and the human manuals. It can be done before a single line of assistant code exists, and it is the part a language model can genuinely help produce, from the code, for a person to check.

3. **Coverage has to be held by a test, not by intention.** Three months of drift happened while everybody meant to keep the docs current. `api/test/web/manual-covers-the-menu.spec.ts` already proves the mechanism works — it is why the destination list is current while every hand-maintained file is not.

## 6. The proposal: make coverage a failing test, not a number in a report

Today's test asserts that **a row exists** for every menu destination. It does not assert the row says anything, which is exactly how 33 destinations ended up with a badge instead of a description.

Two tightenings, both in the style the repository already uses:

- **Ratchet the description count.** Assert that the number of destinations with a real description is at least today's 59, and that total destinations equals the menu. The number can only move up. A new page with no description fails the build; nobody has to remember.
- **Ratchet API spec coverage.** Assert the measured coverage is at least today's 558 operations. Adding a controller without documenting it then fails, and the 429 existing gaps can be paid down deliberately instead of growing.

A ratchet is the right shape because it does not demand the backlog be cleared before anything else can ship. It only forbids making it worse.

## 7. Feature identity

The spec asks for a stable feature ID per feature. The menu destination path is already that identifier, and it is better than a new scheme because it is what the application and the user both use: `/holding` is the Holding Units feature, in the menu, in the router, in the URL an employee can be sent.

So the proposal is: **the route path is the feature ID.** The inventory record for each is

| Field | Source |
|---|---|
| `id` | the route path, e.g. `/holding` |
| `label` | the menu label |
| `group` | the menu group |
| `access` | the access rule already recorded in the Module Reference |
| `description` | the prose — the thing that is missing 33 times |
| `api` | the operations under the matching controller |
| `doc_refs` | manual sections that mention it |

No new identifier scheme, no mapping table to maintain, and a citation the assistant produces is a link the employee can click.

## 8. What is still unknown

| Question | Why it is open |
|---|---|
| Do all 429 undocumented operations need documenting? | No. Many are internal, webhook, or admin-only. Needs a per-route reading — that is the next phase of work, not this one. |
| Are the 92 menu destinations the whole feature surface? | There are 156 web routes against 92 menu destinations, so roughly 60 routes are reachable without a menu entry. An earlier sweep put the genuinely user-facing share of those at about 10, and that number is **unverified**. |
| Which features do employees actually ask about? | Answerable from `HelpRequest` records — see `KNOWLEDGE_SOURCE_INVENTORY.md` §7. Not yet measured. |
