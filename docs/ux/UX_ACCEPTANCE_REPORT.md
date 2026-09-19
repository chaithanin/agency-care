# UX_ACCEPTANCE_REPORT.md
**Agency Care — UX acceptance status.** Phase 1 shipped in rev `agency-care-00668` (2026-08-11). Phases 2 and 3 were built on 2026-09-17 on branches `feat/ux-phase-2` and `feat/ux-phase-3`. **They are not deployed.**

## Summary
- **Phase 1** (13 items): destructive-delete confirms, the 3 worst silent-failure pages, nav duplicate and active highlight, shared status/format foundations.
- **Phase 2**: shared status/date/money, loading/error/empty states, MUI confirm, pagination and form validation, rolled across all 138 pages and 58 components in 6 domain groups.
- **Phase 3**: accessible names on every icon button, color-independent status, breadcrumbs, mobile filter sheets, wide-table scroll, unsaved-changes guards and drafts.
- Details, numbers and follow-ups: `UX_FIX_LOG.md`.

## Acceptance criteria — status
| Criterion (from brief) | Status |
|---|---|
| Every page passes UX audit | 🟢 All 25 findings addressed. Remaining exceptions are listed as follow-ups in `UX_FIX_LOG.md` |
| Every workflow completes end-to-end | 🟡 No workflow intentionally changed; **not click-tested per role** (see Risks) |
| No broken navigation | 🟢 Plus breadcrumbs on 16 detail/nested pages |
| No dead buttons | 🟢 Every icon button is named; 0 native `confirm()`; the PR Reject button now works (its reason field was never shown) |
| No mock data | 🟢 None introduced |
| No preventable duplicate data | 🟡 Double-submit is disabled on forms that were touched; there is still no server-side dedupe for bookings/deals |
| Form validation complete | 🟢 Field-specific messages, required marks, min/max on numeric inputs, errors shown inside dialogs |
| Loading/Empty/Error/Success states complete | 🟢 Primary loads app-wide; secondary widgets may still fail quietly without blanking the page |
| Responsive works | 🟢 Filter sheets on mobile, horizontal scroll on wide tables; no new mobile card layouts |
| Permissions correct | 🟢 Unchanged (no API changes) |
| Cross-module data links correct | 🟢 Unchanged |
| Consistent UI standard | 🟢 One status map with domains, one date/money style (on screen), one confirm, one pager |
| New user can follow workflows unaided | 🟢 Breadcrumbs, clearer empty/error copy, named validation |
| Regression passes | 🟡 `tsc` 0 errors after every commit, production build OK, design detector 0 new warnings; **no manual per-feature regression yet** |

## Risks
- **No authenticated click-through.** The build environment cannot sign in. Everything is verified by type-checking, production build and code review only. Before announcing, a human should smoke-test these high-traffic flows:
  - Deals: filter on a phone, open a deal, edit, close the dialog with changes (should ask).
  - Bookings: create with empty fields (should name the field).
  - PR: submit, then reject with a reason.
  - Tasks: delete (MUI confirm), paging.
  - Agencies: list states, detail breadcrumbs.
  - Appointments: create, cancel.
  - Any list with the network offline (should show "Couldn't load … Try again", not a blank page or "No items").
- **Deliberate visual changes:** `cancelled`/`expired` are now grey where some pages showed red; priority `medium` is amber and `high` is red on Tasks/Help Requests; the Selling Quota "Sold" card is grey.
- **Tables not paginated** because their Export PDF captures the on-screen table (see follow-ups).

## Recommended next steps
1. Human smoke-test of the flows above on a staging canary before cutover.
2. Follow-ups in `UX_FIX_LOG.md`: the 4 existing bugs found, full-data PDF export, remaining Thai UI text.
