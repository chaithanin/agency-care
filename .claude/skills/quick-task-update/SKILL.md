---
name: quick-task-update
description: Use whenever a change to agency-care's web app shows tasks in a list, table, card, chip, report box or chat line with their status - a records box of a dashboard, a tab of tasks on a customer, agency, deal or seller, a calendar, a request's or leave's task, a chat message's task - or adds an API that returns such rows. Every task shown with its status carries the Update button, which opens one small box to change the status, write the report and tag somebody, fast.
---

# An Update button beside every task's status

The owner's rule (2026-12-30, on the Management Dashboard's Overdue tasks box):

> "add button to easily change task status from here ... build skills and apply it everywhere in the
> system to help the user quickly update task info: if they click it, open small box to insert report
> or tag someone and change status, easily and fast option to change task status from all reports
> view interface"

So a task is never shown with its status and nothing to act on it. Beside the status there is a
small **Update** button. It opens one box:

| Part of the box | What it is |
|---|---|
| The task | title, its status as the Management pages word it, due date, who it is on, **Open the task** |
| Change status | the Management cards' own buttons (`TaskQuick`): Start, Done (asks for the completion report, `CompleteTaskDialog`), Done: write the report, Approve, Attach |
| Write an update or tag somebody | the task's own chat (`RecordChat`): `@name` tags a person and rings them; Remind |

## How to add it

```tsx
import TaskQuickUpdate from '<path>/components/task/TaskQuickUpdate';

<Chip label={statusLabel(t.status)} … />
<TaskQuickUpdate taskId={t.id} title={t.title} onChanged={reload} />
```

- `taskId`: the **Task** id. A follow-up, a visit plan or a legacy customer record is not a task; use
  its `taskId` if it has one, or leave it out.
- `onChanged`: the list's own reload, so the row shows the new status when the box closes.
- `variant="icon"`: the pencil only, for a narrow chip row (workflow steps, the inbox chat list).
- Where the row only shows a task the person may not open (`canOpen: false`), leave it out: the
  box would be refused.
- In a records box (`IntelRecords`): nothing to do. A task row (`entity: 'task'`) gets it beside the
  column keyed `state`; any other row with a `taskId` gets it with the row's actions.
- A row that is itself a button (`ButtonBase`, the calendar's entries) cannot hold another button:
  put it beside or under the row, as `TaskCalendar`'s day lists do.

## What it does for you, so do not do it again

- It **decides nothing**. `GET /management/tasks/:id` returns `quick`, `canComment` and
  `canAttach` from `TaskBoardService.quickFor` (api/src/management/task-quick.rules.ts), the same
  answer the cards get. Somebody who may only read the task sees it and its chat with no buttons.
  A task opened for a request (approval, leave, PR) is not closed from here: the rules say so.
- It stops every click and key in the box from reaching the row behind it (a row that opens on
  Enter would otherwise open while somebody types in the chat).
- It hides itself inside its own box (a chat line's task chip would otherwise open a box in a box),
  and from PDF exports and printouts (`pdf-hide no-print`).
- It loads the task when opened, so the list only needs the id.

Do not write a second status menu, report box or tag picker for a list. If the box lacks something
a list needs, add it to `TaskQuickUpdate` (or to `TaskQuick` / `RecordChat`, which the task page
uses too), so every list gets it.

## The check

`api/test/web/quick-task-update-everywhere.spec.ts`:

- `PLACES`: each list and the call that puts the box there. A new list goes in it.
- The sweep: every `.tsx` that links to `/management/tasks/` either uses `TaskQuickUpdate` or is in
  `NOT_A_LIST` with its reason (the task page, a form that makes a task, a cell too small…).
- The box makes no call of its own that moves a task, and keeps the nested-box, stop-the-row and
  PDF guards.

Run it from `api/`: `node node_modules/jest/bin/jest.js test/web/quick-task-update-everywhere.spec.ts`.
