---
name: page-scope
description: Use whenever a change to agency-care's web app adds or changes a page (or a tab of one) that has its own dates (from–to, a period, a day range) or its own seller / salesperson / owner / sales rep filter. On a phone, the Dates and Seller in the + Add sheet's header are one choice that every such page shows, so the page must connect its own filters with usePageScope.
---

# Dates and Seller for every page (phone)

The owner's request (2026-12-30, a phone screenshot of the + Add sheet with two marks in its header):

> "Please add here button to search from date to date that it will control the page you are at and
> add option to search by user seller. And see data according to the details you search in the main
> page control"

Asked, they chose **"Same on every page"**: one choice of days and one seller, made in the + Add
sheet's header, is what every page with days or a seller of its own shows, until it is cleared. And
**"Every page, in batches"**.

## How it works

- `web/src/components/pageBar/PageScope.tsx`: the choice (kept on the phone per account), the hook
  `usePageScope`, the line on top of the bar at the bottom of the screen (`ScopeLine`, with an x per part), the two header buttons
  and the two panels of the + Add sheet.
- `web/src/components/pageBar/pageScope.rules.ts`: the rules (what a stored choice may be, how the
  chosen seller is found among a page's people, how the days are said).
- Below `md` only (`useInBar`). On a computer there is no bar, the hook does nothing and every page
  keeps its own filters.

The choice goes INTO the page's own filters, as the page opens and whenever the choice changes. The
page then loads its data exactly as if the days and seller had been picked on it, and its own
filters show them. While a choice is on, changing it on the page changes the choice. "All sellers"
in the sheet sets the page's seller filter back to everyone; clearing the dates leaves the page on
the days it shows.

## Connecting a page

Call it in the page's component, beside its filter state, **before any early `return`**:

```tsx
import { usePageScope } from '../components/pageBar/PageScope';

usePageScope({
  dates: { value: { from, to }, set: (d) => { setFrom(d.from); setTo(d.to); } },
  seller: { people: sellerOpts, current: seller || null, set: (id) => setSeller(id ?? '') },
});
```

- `dates.value` is the page's range now (`''` for a side not chosen); `set` gets a whole range. A
  page whose period is more than a range (the Agency Report: All years / Years / From–To) sets its
  From–To kind.
- `seller.people` is who the page's filter can pick. The chosen seller (a login id from
  `/users/options`) is found among them by id, else by a name exactly one of them has, so a page keyed
  by employee id, or by name, still finds the right person; a namesake is never picked.
- `seller.current` is the page's pick now: one id, several, or `null` for everyone.
- `seller.set(id, who)`: `id` is the page's own id for that person (the chosen one's when nobody on
  the page has that name), `who` is `{ id, name }`, or both `null` for everyone. A page keyed by name
  uses `who?.name`; a page that keeps a `{ id, name }` uses `who`; a multi-pick keeps `[id]`.
- Give `seller` only where the page shows its own seller filter (management / reviewer / admin), and
  leave out a part the page does not have.
- A page with two parts that each have days and sellers (Appointments: the calendar list and the
  overview) calls the hook once for each; both follow the one choice.
- Not for a drill-down selection (the Agency Report's ranked seller) or a dialog's own dates.

## The check

`api/test/web/page-scope.spec.ts` holds the rules' tests and the list of connected pages (`PLACES`):
each must import and call the hook, set its days (and seller) in it, and call it before any early
return; every file that calls the hook must be in the list. Add the page there when you connect it,
then run from `api/`:

```
node node_modules/jest/bin/jest.js test/web/page-scope.spec.ts test/web/phone-page-bar.spec.ts
```

Batch 1 (2026-12-30): Home, Dashboard, Management Dashboard, Payments, Deposits, Leads registration,
Sale assessment, Booking, Sales dashboard, Office visits, Visit summary, Deals, Appointments, Visits,
Agency Report. The other pages with dates or a seller filter come in later batches.
