# UX_FIX_LOG.md
**Agency Care — UX fixes applied.** Companion to `UX_AUDIT_REPORT.md`. Deployed: rev **agency-care-00668**.

## Phase 1 — shipped (this pass)

| Audit ID | Fix | File(s) | Type |
|---|---|---|---|
| UX-009 | Created shared status→color/label system (`statusColor`/`statusLabel`/`statusIcon`) — one source of truth; fixes `cancelled`=grey-vs-red etc. | `web/src/utils/status.ts` (new) | Foundation |
| UX-010 | Created shared date/currency formatters (`formatDate`/`formatDateTime`/`formatMoney`/`formatMoneyShort`) — one house style. | `web/src/utils/format.ts` (new) | Foundation |
| UX-009/010 | Wired both utils into AgencyTransfersPage (removed its private status map + date helper) as the reference migration. | `pages/AgencyTransfersPage.tsx` | Rollout (1/25) |
| UX-007 | Removed duplicate nav item `/agency-transfers` ("Transfers"). | `components/Layout.tsx` | Nav |
| UX-008 | Active-menu highlight now matches by path (ignoring query) + detail-route prefix + full path+query for `?tab=` items. Departments/Positions/Zones and all detail pages now highlight. | `components/Layout.tsx` | Nav |
| UX-001 | TasksPage: added loading state + try/catch → error Alert; loading spinner replaces the false "No tasks" flash; empty state only shows when truly empty + no error. | `pages/TasksPage.tsx` | Silent-failure |
| UX-002 | AgenciesPage: `load()` now surfaces failures via toast instead of an unhandled rejection / blank screen. | `pages/AgenciesPage.tsx` | Silent-failure |
| UX-003 | EmployeesPage: `load()` `.catch(() => {})` replaced with a visible error toast. | `pages/EmployeesPage.tsx` | Silent-failure |
| UX-004 | AppointmentPage: delete-location now confirms + has tooltip + `aria-label`. | `pages/AppointmentPage.tsx` | Data-loss |
| UX-005 | TasksPage: delete-task now confirms. | `pages/TasksPage.tsx` | Data-loss |
| UX-006 | AdvertisingRequestsPage: delete-entry now confirms. | `pages/AdvertisingRequestsPage.tsx` | Data-loss |
| UX-019 | Detail back-buttons got `aria-label` + Tooltip. | `pages/CustomerDetailPage.tsx`, `pages/AgencyDetailPage.tsx` | A11y |
| UX-023 | Fixed unprofessional empty copy "No customers :(" → "No customers yet". | `pages/CustomerManagementPage.tsx` | Copy |

**Verification:** api+web build ✅, web typecheck ✅, deploy rev 00668 ✅ (health 200, login boots with **no console errors**). See `UX_TEST_REPORT.md`.

## Phase 2 — done (2026-09-17, branch `feat/ux-phase-2`, not deployed)

Re-baselined first. The app had grown to **138 pages** since the audit, and the debt had grown with it: 32 ad-hoc status maps, 33 native `confirm()`, 67 `'th-TH'` calls, 175 silent `.catch(() => {})`, 4 files with pagination, and `EmptyState`/`Skeletons` used by 1/0 pages. Pages were split into 6 disjoint domain groups (deals and customers · agencies · visits and planning · reports and AI · promotions and comms · ops, admin and docs), and every group applied the same playbook.

**New shared foundations**
| Piece | Purpose |
|---|---|
| `utils/status.ts` (extended) | Vocabulary from all 32 maps plus words reported during rollout. **Named domains** for words whose meaning depends on context: `plan`, `unit`, `priority`, `interest`, `target`, `risk`, `health`, `capacity`, `conversation`. House rules are written at the top of the file. |
| `components/confirm.tsx` | `await confirmAction({ title, message, destructive })`: MUI replacement for `window.confirm`. `ConfirmHost` is mounted in Layout. On destructive actions, focus stays on Cancel. |
| `components/LoadError.tsx` | A failed load said plainly, with **Try again**. |
| `hooks/usePagination.ts` + `components/TablePager.tsx` | Client-side paging with a remembered page size; the pager hides itself for short lists. |

**Rollout results**
| Audit ID | Result |
|---|---|
| UX-009 status | Ad-hoc maps replaced app-wide. Contradictions resolved by one rule: `cancelled`/`closed`/`sold`/`expired` are neutral grey, `booked` is info, and "high" is red as a **priority** but green as an **interest** level. |
| UX-010 date/money | On-screen `th-TH` and Buddhist-year displays converted to `formatDate`/`formatDateTime`/`formatMoney` (67 → 17 remaining `th-TH` calls, all in printed documents, PDF/CSV exports or photo watermarks, on purpose). |
| UX-001/011 states | Primary loads now show skeletons, `LoadError` with retry, and an `EmptyState` that tells "no data yet" apart from "no matching results". Four pages used to **spin forever** on a failed load (SellerPerformance, Pipeline, Route, DailyComplianceSettings). |
| Confirms | **0** native `confirm()` left. Several single-click destructive actions that had no confirm at all now have one. |
| UX-016/021 pagination | 35 files use `TablePager` (Customers, Closed Deals, Deposits, Tasks, Help Requests, Employees mobile, Inventory, Selling Quota, …). |
| UX-014 BookingPage | Validation, required marks, save errors shown **inside** the dialogs. |
| UX-018/025 forms | Field-specific messages (PrFormPage, DocCreatePage, …), min/max on percent and quantity inputs, no double submit. |

**Real bugs fixed along the way:** the PR detail page never showed the reject-reason field, so Reject could not be used. Add Employee could not link an existing user because a hidden password field blocked it. ConstructionPage crashed on a `pending` round. Lead Registration pages through the existing server-side `page` parameter.

**Deliberately not paginated:** tables whose **Export PDF** captures the rendered on-screen table (Employees desktop, Users, PR, Docs, reports/KPI/AI, AssignmentManagement, Training records, notification logs). Paging them would export one page only. Calendars, matrices and Kanban boards are not paginated either.

**Visible color changes users may notice:** `cancelled` and `expired` are grey everywhere (previously red on some pages); the Selling Quota "Sold" card is grey; Tasks/Help Requests priority `medium` is amber and `high` is red; the CMO/CEO approval steps on Advertising Requests are amber.

**Verification:** web `tsc` 0 errors after every group commit and after assembly, `vite build` OK, 0 CRLF, no files outside `web/src`, no Thai text added (7 lines removed). The Impeccable design detector reports the same 32 pre-existing warnings as the base, 0 new.

## Phase 3 — done (2026-09-17, branch `feat/ux-phase-3`, stacked on phase 2, not deployed)

**New shared foundations**
| Piece | Purpose |
|---|---|
| `components/PageBreadcrumbs.tsx` | Wayfinding on nested and detail pages. Long names are truncated, and the last crumb carries `aria-current`. |
| `components/ResponsiveFilters.tsx` | Filters in place on md and up. Below md they sit in a bottom sheet behind a "Filters (n)" button, with Clear all and Show results. |
| `hooks/useUnsavedGuard.ts` | Routes dialog close, Esc and Cancel through "Discard unsaved changes?". Full-page forms also get the browser leave-page warning. |

**Rollout results**
| Audit ID | Result |
|---|---|
| UX-015 accessible names | **315/315** IconButtons have an accessible name (was 3/314): `aria-label`, plus a Tooltip where there was none. Also covers the app shell, Fabs, icon-only chips and keyboard-usable drop zones and cards. |
| UX-013 not by color alone | SellerPerformance week dots, channel dots, notification unread dots, calendar markers and push severity bars now carry a glyph or an accessible name. |
| UX-020 breadcrumbs | 16 detail and nested pages (Agency detail and info form, Customer detail, Visit detail, PR detail and form, Doc detail and create, Employee file, Task detail, Agency Promotion detail, form and print, Social and respond.io settings, …). |
| UX-012 mobile filters | 11 pages use `ResponsiveFilters`, including DealsPage (whose filter sidebar was hidden on mobile), CustomerManagement, Agencies, Plans, Calendar, Office Visits and Agency Promotions. |
| UX-022/024 wide tables | Horizontal scroll containers on dashboard panels and drill dialogs, agency detail tabs, commission, history and report tables, and more. |
| UX-017 unsaved changes | 43 files guard long forms, and 26 use `useDraft` to restore new-record drafts (Deals detail, Booking, Add Agency, New Lead, Appointment, Add Plan, PR form, Doc create, Tasks, Promotions, Broadcast wizard, …). There are no drafts on edit-existing forms, and none on Add Employee, because it would store a password in localStorage. |

**Verification:** web `tsc` 0 errors after every group commit and after assembly, `vite build` OK, 0 CRLF, no files outside `web/src`. The design detector found no new warnings.

## Found during rollout — not fixed (follow-ups)
- **Broadcast → Templates:** "Use This Template" loads the template, then immediately clears the form.
- **SalesDashboardTab:** the Seller and Agency filter dropdowns are never applied to the data.
- **LeavePage → Schedule tab:** reads the employee list in a shape the endpoint doesn't return, so it likely always shows empty.
- **ProductsPage:** the form component is defined inside the page, so inputs likely lose focus while typing.
- **PDF export reads the on-screen table:** this blocked pagination on ~15 tables. Exports should read the full data set, which would let those tables paginate too.
- **Hardcoded Thai UI text remaining** (English-only rule):
  - AddAgencyDialog placeholders
  - AgencyMatrixPage tooltips and alerts
  - AppointmentPage delete `window.prompt`
  - VisitWorkflowPanel prompt
  - NewsFeedPage draft/scheduled chips and banners
  - TaskDetailPage
  - DailyComplianceSettingsPage
  - WeeklyTab captions
- **Decisions needed:** should the Deals "lost reason" be required? Should `removeCard` and the appointment delete move from `window.prompt` to a proper dialog with a reason field?
- **Existing design-detector warnings (unchanged):** 25 thick side-accent card borders, 2 broken-image references, 2 layout-property transitions, 2 palette warnings, 1 overused font.
