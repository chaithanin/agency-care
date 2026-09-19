# UX_AUDIT_REPORT.md
**Agency Care Web — System-wide UX Audit**
Date: 2026-08-11 · Method: evidence-based code audit (4 parallel reviewers) · Scope: `web/src` (React 18 + MUI 6)
Status: **Audit complete.** Fixes tracked in `UX_FIX_LOG.md`.

> Method per the brief: Audit → Identify → Classify severity → Recommend → Implement (phased) → Test → Re-audit.
> Severity: 🔴 Critical · 🟠 High · 🟡 Medium · 🟢 Low.

## Headline findings
1. **A strong design-system toolkit already exists but is adopted on ~1 page each.** `Skeletons.tsx` has **0** importers; `EmptyState.tsx` **1** (CallsPage); `useTablePrefs/ColumnsMenu/BulkBar/InlineEdit` **1** (DealsPage); `useDraft` **1** (CustomerFormDialog). The biggest UX debt is **inconsistent rollout**, not missing pieces.
2. **No shared status→color/label map and no shared date/currency formatter.** ~25 pages define their own — with real contradictions (`cancelled` shows neutral grey on some screens, error-red on others; dates mix en-GB/th-TH within a single page; currency appears as `THB `, `฿`, ` THB` suffix, or no symbol).
3. **Several list pages swallow load errors** (`.catch(() => {})` / no try-catch) → on API failure the user stares at a blank screen with no error, no retry.
4. **A few destructive deletes fire on a single click with no confirmation** (real data-loss risk).

## Findings table (ranked)

| ID | Page / File:line | Issue | Severity | Impact | Recommendation |
|----|------------------|-------|----------|--------|----------------|
| UX-001 | `pages/TasksPage.tsx:111-134` | `load()` has no try/catch; employees fetch no `.catch` → silent blank on API failure; also no loading state → false "No tasks" flash | 🟠 High | High | Add loading + try/catch + error Alert + real empty state |
| UX-002 | `pages/AgenciesPage.tsx:761-764,1065` | `load()` no `.catch`; no loading state; main table has no empty row | 🟠 High | High | Add loading/error/empty |
| UX-003 | `pages/EmployeesPage.tsx:273-278` | `.catch(() => {})` on all three loads; no loading/empty state | 🟠 High | High | Add loading/error/empty |
| UX-004 | `pages/AppointmentPage.tsx:1063` | Delete location on single click, no confirm, icon-only, no tooltip | 🟠 High | High | Add confirm dialog + tooltip |
| UX-005 | `pages/TasksPage.tsx:216/391` | Delete task, no confirmation | 🟠 High | High | Add confirm |
| UX-006 | `pages/AdvertisingRequestsPage.tsx:197/232` | Delete entry, no confirm, raw "✕" glyph, no tooltip | 🟠 High | Med | Add confirm + tooltip |
| UX-007 | `components/Layout.tsx:237,240` | Duplicate nav item — `/agency-transfers` listed twice ("Agency Transfers" + "Transfers") | 🟠 High | Med | Remove duplicate |
| UX-008 | `components/Layout.tsx:373` | Active-menu highlight uses exact `pathname === to`; fails for `?tab=` routes (:275-277) and all detail routes | 🟠 High | Med | Match by path prefix, ignore query |
| UX-009 | ~25 files (see §1 evidence) | No shared status→color/label; `cancelled`=default vs error, `approved`=success vs info, `confirmed`=primary vs success | 🟠 High | High | Add `utils/status.ts`; roll out |
| UX-010 | ~40 files | No shared date/currency formatter; en-GB vs th-TH mixed **within** AgenciesPage/DocDetailPage/AssignmentManagementPage/AppointmentPage; currency `THB `/`฿`/` THB`/none | 🟠 High | High | Add `utils/format.ts`; roll out |
| UX-011 | `components/Skeletons.tsx` (0 uses), `EmptyState.tsx` (1 use) | Standardized loading/empty states built but unused across all list pages | 🟠 High | High | Roll into list pages |
| UX-012 | `pages/DealsPage.tsx:310` | Filter sidebar `display:{xs:'none',md:'block'}` → all filtering lost on mobile | 🟠 High | Med | (Partly mitigated — the quick-filter chip row added earlier is mobile-visible.) Add mobile filter drawer |
| UX-013 | `pages/SellerPerformancePage.tsx:312` | Status conveyed by colored dot only (no text/icon) — colorblind users can't tell visited vs missed | 🟠 High | Med | Add icon/text |
| UX-014 | `pages/BookingPage.tsx:102,171,278` | `create()` no validation; error Alert renders **behind** the modal → save failures invisible; no required marks | 🟠 High | High | Validate + move error inside dialog + mark required |
| UX-015 | 282 IconButtons / only 2 `aria-label` | Icon-only buttons lack accessible names (Tooltip ≠ a11y name) | 🟡 Medium | Med | Add `aria-label` (phased sweep) |
| UX-016 | `pages/CustomerManagementPage.tsx:552` | Rows beyond page 1 unreachable — no pager, only "use filters to narrow" | 🟡 Medium | Med | Add pagination |
| UX-017 | `pages/DealsPage.tsx:966`, `BookingPage.tsx`, `PrFormPage.tsx`, etc. | Long forms have no `useDraft` / dirty-close guard → backdrop/Esc discards silently | 🟡 Medium | Med | Add draft/guard |
| UX-018 | `PrFormPage.tsx:96`, `DocCreatePage.tsx:107` | Generic "Please fill in all required fields" — doesn't name the field | 🟡 Medium | Med | Field-specific messages + inline errors |
| UX-019 | `CustomerDetailPage.tsx:83`, `AgencyDetailPage.tsx:58` | Back button icon-only, no tooltip/aria-label; hard-nav (loses origin) | 🟡 Medium | Low | Add label; use history back |
| UX-020 | No breadcrumbs (1 total, in SocialSettings) | No wayfinding on nested/detail pages | 🟡 Medium | Med | Add shared breadcrumb (phased) |
| UX-021 | Many list pages (Tasks/Bookings/HelpRequests/ClosedDeals/Deposits/Employees) | No pagination — render all rows | 🟡 Medium | Med | Add pagination (phased) |
| UX-022 | `ClosedDealsPage.tsx:104-113` | 11–12 columns, no mobile card fallback → worst horizontal-scroll | 🟡 Medium | Med | Mobile cards or `useTablePrefs` |
| UX-023 | `CustomerManagementPage.tsx:376` etc. | Unprofessional/terse empty copy ("No customers :("), bare "No X" | 🟢 Low | Low | EmptyState + better copy |
| UX-024 | `DashboardPage.tsx:341,397,454,511` | Wide tables not wrapped in `overflow-x:auto` | 🟡 Medium | Low | Wrap in scroll container |
| UX-025 | `DealsPage.tsx:1175-1180` | probability/commission % `type=number` but no min/max (999% / negative accepted) | 🟢 Low | Low | Add min/max |

## What's already good (keep as the standard)
- `CallsPage` — loading + two-tier EmptyState + error + pagination + CSV + responsive scroll.
- `CustomerFormDialog` — live debounced duplicate check (email/phone/nationalId + agency-claim), per-field inline errors, `useDraft` restore banner.
- `PromotionsPage` — `valid` gate, inline `error`/`helperText`, date-order validation, best empty state.
- `Layout` — working responsive drawer (permanent md+, temporary on mobile); global `toast` fully replaced `alert()` (0 `alert()` left).

## Recommended phasing
- **Phase 1 (this pass):** shared `utils/status.ts` + `utils/format.ts` foundations; nav duplicate; active-highlight fix; the 3 silent-failure loads (Tasks/Agencies/Employees) → loading+error+empty; confirmation on the 3 unconfirmed destructive deletes; back-button a11y labels; worst empty-copy. Deploy + verify.
- **Phase 2:** roll status/format utils + EmptyState/Skeletons across remaining list pages; BookingPage validation + in-dialog error; pagination on render-all tables; field-specific form errors.
- **Phase 3:** a11y `aria-label` sweep (280 buttons); breadcrumbs; mobile filter drawers; useDraft on long forms; horizontal-scroll/mobile-card fallbacks.
