---
name: back-forward
description: Use whenever a change to agency-care's web app adds or changes a page, a tab, a "Back to …" button, a dialog or drawer that shows records, details, a history or an activity, a link out of such a box, or a form that saves and moves on. Back and Forward (the browser's, the phone's, the top bar's on a computer, the page bar's at the bottom of a phone, and every in-page arrow) must return to exactly where the person was, and must not take them to a new place.
---

# Back and Forward go where you were

The owner's rule (2026-12-26, with the Management Dashboard's records open):

> "if we click click and than want to go back send us to the back page we been"

Every click that changes what you look at is a place you can come Back to: the page, its tab, its
filters and scroll, the box of records you opened on it, and how far down that list you were. Back
never opens a page you were not on.

The machinery is in place. Use it; do not write history code of your own.

| What you are adding | Do this |
|---|---|
| A choice on a page (search, filter, sort, page number, open sections, a tab) | `usePageState('<page>.<name>', initial)` from `web/src/hooks/usePageState.ts` instead of `useState`; add `{ url: 'q' }` for a value worth sharing in the address |
| A page's tab or view | `usePageState('<page>.tab', initial)`, keeping any `?tab=` initializer. A tab is remembered, not a step; one already in the address with `replace` is fine |
| A box (Dialog, Drawer) you read and may leave for another page: records, a list, details, a history, an activity, a feed card | `usePageState('<page>.<box>', null, { step: true })`. Opening it is a step: Back closes it, Forward opens it, Back from a page opened out of it finds it open. Keep only small JSON in it: an id, a key, a short object, never a function or a big list (keep ids, look the rows up) |
| The box's own search, dates, sub-view | `usePageState` too; a sub-view (a record's history inside the records) is its own `{ step: true }`. If another item opening resets them, skip the reset for a box that came back with Back (the `forKey` pattern in `web/src/components/AgencyScoreRecords.tsx`) |
| A box opened by a link (`?feed=<id>` from a notification) | the third setter: `const [open, setOpen, setOpenHere] = usePageState(…, { step: true })`; `setOpenHere(id)` opens it where it is, adding no step |
| A box shown once per row | one shared name holding `{ id, what }` for the whole page (`web/src/components/intelligence/RowActions.tsx`), not one name per row |
| A "Back to …" arrow on a page | `const back = useBackTo('/list')` from `web/src/hooks/useBackTo.ts`; never `navigate('/list')`. It is Back when this tab has a page of ours behind, and opens the list (as last left) only for a page opened afresh |
| A form that saves and opens what it made | `navigate(`/things/${id}`, { replace: true })`, so Back from the record goes where the form was opened from, not into the form again |

Closing a box with its X steps back over the step it added, and whatever that same click also
changes on the page ("open the Activity tab", a day picked from the history) lands on the step Back
returns to. The scroll of the page and of an open box's list is kept by
`web/src/components/NavigationMemory.tsx`.

A link in a box may close it and open its page in the same click ("Open the record"). That is fine:
the step back waits for the click to finish, so the link wins, the box's step stays behind it, and
Back from that page finds the box open. Nothing to do in the box.

## What stays as it is

- Forms in a box that create, edit, confirm, delete or cancel: plain `useState`. Back leaves them
  as before.
- Menus, popovers, tooltips, snackbars, a wizard's step counter.
- Data fetched from the server: always `useState` and fetched again, so a page that comes back
  shows today's rows through yesterday's choices.
- A box whose content is read inside the click that opens it (no effect): a box brought back by
  Back would open empty. Move the read into an effect on the open value first, then make it a step
  (DashboardPage's `useOpened` shows how).
- A tab that already lives in the address with `replace` (`?tab=`), a box that previews an upload,
  a box holding a form.
- The sweep of 2026-12-26 left 7 tabs and 30 read boxes in plain state for these reasons; the test
  below counts them, and the counts may only go down.

## Check

```
cd api && node node_modules/jest/bin/jest.js test/web/back-forward-everywhere.spec.ts test/web/page-state-memory.spec.ts test/web/global-back-button.spec.ts
```

`api/test/web/back-forward-everywhere.spec.ts` holds the rules, the owner's four places
(Management Dashboard records, Agency Report & Score, an agency's profile and History, the Home
feed and Tasks), forms giving way to their record, and two counts that may only go down: tabs kept
in plain state, and read boxes kept in plain state. When you convert one, lower its count.

The history itself cannot be read from source: click it through on a stand-in API (open a list,
open a row, Back, Forward, the box's X, the page's arrow), and note that a hidden browser pane
gives a page no animation frames, so the scroll is put back only on a visible page.
