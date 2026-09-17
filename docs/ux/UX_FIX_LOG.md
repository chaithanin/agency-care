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

## Phase 3 — planned
- `aria-label` sweep across ~280 icon-only buttons (UX-015).
- Shared breadcrumb component (UX-020).
- Mobile filter drawers for DealsPage/CustomerManagement (UX-012); horizontal-scroll/mobile-card fallbacks (UX-022, UX-024).
- `useDraft`/dirty-close guard on long forms (UX-017).
