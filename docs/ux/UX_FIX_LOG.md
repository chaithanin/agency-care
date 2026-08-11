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

## Phase 2 — planned (next pass)
- Roll `utils/status.ts` + `utils/format.ts` across the remaining ~24 pages listed in the audit (replace ad-hoc maps/helpers).
- Roll `EmptyState` + `Skeletons` into all list pages (currently CallsPage only).
- BookingPage: add validation + move error Alert **inside** the dialog (UX-014) + mark required fields.
- Add pagination to render-all tables (Tasks/Bookings/HelpRequests/ClosedDeals/Deposits/Employees) (UX-021).
- Field-specific form error messages (UX-018); min/max on number fields (UX-025).
- Migrate the 27 native `window.confirm` sites to a shared MUI confirm dialog (consistency).

## Phase 3 — planned
- `aria-label` sweep across ~280 icon-only buttons (UX-015).
- Shared breadcrumb component (UX-020).
- Mobile filter drawers for DealsPage/CustomerManagement (UX-012); horizontal-scroll/mobile-card fallbacks (UX-022, UX-024).
- `useDraft`/dirty-close guard on long forms (UX-017).
