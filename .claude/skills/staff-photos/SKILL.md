---
name: staff-photos
description: Use whenever a change to agency-care's web app shows a staff member's name - a seller, salesperson, closer, co-seller, team leader, assignee, creator, approver, receiver, author - in a table, card, chip, list, picker, chart label or hover box, or adds an API that returns one. Every staff name on screen carries that person's profile photo, so people recognise each other at a glance.
---

# Staff photos beside every staff name

The owner's rule, asked three times (2026-10-02, 2026-11-18, 2026-12-26):

> "every time when there is seller name there will also be his profile picture. So we can recognise it"

So a staff name is never drawn as bare text. It is drawn with the person's face: their photo, or
their initials on a muted circle when they have none - never a broken image, never a wait.

## How to draw one

| Where the name is | Use |
|---|---|
| Any text, table cell, card line | `<StaffName name={…} employeeId={…} />` from `web/src/components/StaffName.tsx` |
| Inside a sentence ("Assigned to: …") | `<StaffName inline variant="caption" size={20} … />` |
| Several people on one record ("Phak, Bee") | `<StaffNames people={[{ name, employeeId }, …]} />`; split a joined string into one entry per name |
| A tight column | `<StaffNames … dense />` (faces only, names in the tooltip) |
| A `Chip` | `avatar={<Avatar src={staffPhotoFor(photos, {…})}>{initialsOf(name)}</Avatar>}`, or a `label` holding `<StaffName inline variant="inherit" …/>` |
| An `Autocomplete` / picker of staff | `renderOption={({ key, ...li }, s) => <li key={key} {...li}><StaffName name={s.name} employeeId={s.id} size={22} /></li>}` |
| A chart axis label (SVG) | `FaceTick` from `web/src/components/FaceTick.tsx`; the Management Dashboard's `<Columns people>` and `<RankBars people>` already use it for bars keyed by employee id |
| A Management Dashboard records column | mark the column `'person'` in `api/src/intelligence/intelligence.rows.ts` (`c('seller', 'Salesperson', 'person')`); `IntelRecords` draws it with faces |
| You already hold the photo URL | `PersonChip` (`web/src/components/PersonChip.tsx`) |

## Pass the id the data really holds

`employeeId` is an Employee row id (`Task.assignedTo`, visit plans, the intelligence people,
chart parts). `userId` is a login id (`createdBy`, approvers, a deal's `saleId` / `closerId`). They
are different ids for the same person, and the obvious field is often the other kind - read the
type before you pick. With neither, the name alone is looked up; it finds a face only when exactly
one person has that name, so a namesake never lends their photo. The directory comes from
`GET /reports/staff-photos` through `useStaffPhotos()`, fetched once per page load.

When you add an API that returns a staff name, return the person's id beside it (`employeeId` or
`userId`), so the page can find the right face and not guess by name.

## What stays text

- Exports: CSV, Excel, PDF and printouts write names as text. `web/src/utils/pageExport.ts` skips
  `.MuiAvatar-root`, so a face never leaks its initials into an export.
- People who are not our staff: agency owners and contacts, customers, the agency's own manager.
- A name that already sits right beside that person's face (the menu bar's account, a chat bubble
  with its avatar, a profile header with the photo).
- `<MenuItem>` / `<option>` in a plain `select`, an `aria-label`, a `title` tooltip, a placeholder.

## The check

`api/test/web/staff-faces-everywhere.spec.ts` scans `web/src` for JSX that prints a staff name as
bare text (`{r.sellerName}`, `{a.sale?.name}`, `{r.sellers.join(', ')}`, `render: (r) => r.seller`,
`<Chip label={`Seller: ${s.name}`} />` without an avatar). The count may only go down: when you
add a screen, run it from `api/`:

```
node node_modules/jest/bin/jest.js test/web/staff-faces-everywhere.spec.ts
```

A failure prints each `file:line` it found. Draw those names with a face; lower the ceiling when
you put a face on one of the listed exceptions; never raise it.
