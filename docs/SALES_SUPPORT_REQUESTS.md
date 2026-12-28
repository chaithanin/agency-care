# Sales support requests (Booking → Agency Care)

An **agency user** in Booking opens a unit and presses **Request sales support**: *a customer wants to buy this
unit*, *the customer needs a bigger discount*, or *something else*. Agency Care must get that to the agency's
seller and the seller's manager quickly, ring, and keep asking every 5 minutes until somebody takes it.

Owner's words (28 Dec 2026): send a task to the agency's seller and manager, show it on the Agency Requests page,
"notification and ringing sound when the agency made a request", "send a reminder for sales to take the inquiry
every 5 minutes". Decisions: **both the seller and the manager** get it and are reminded; **phone push** is set up
too (it needs keys, see section 6).

## 1. The flow

```
Booking                                 Agency Care
Request sales support ─► event ─► POST /api/integrations/booking/events   (HMAC-signed, as every Booking event)
                                   │  stored in booking_events (id "ssr:<requestId>", status processed / unmatched / failed)
                                   ▼
                          SalesSupportService.ingest
                                   │  one TASK per person: the agency's seller(s) + their manager(s)
                                   │  one MESSAGE per person: in-app bell + live toast + phone push + LINE
                                   ▼
        Agency Requests ► "Team request" row, red "Sales support" badge
        Web app (any page) ► banner with Take inquiry, rings like a telephone
                                   │
              every minute: a job looks at the open requests; every 5 minutes since the request
              was made it sends ONE reminder per person, until ANY of the tasks is taken
```

* **Who is asked**
  * the agency's **active sellers** (`agency_assignments.is_active`, main + co-seller; Agency Support managers are
    not sellers), plus
  * each seller's **manager**: the person they report to (`employees.reports_to_id`) and the leader of their team
    (`teams.leader_id`). Never the seller themselves.
  * **Fallback to the company managers** (`OutboxService.managerUserIds()`: active manager / admin / super admin
    that have a staff record): no active seller; a seller nobody is above; or an agency Agency Care cannot match.
    An unmatched agency is **never dropped**: the managers get the tasks and the message, the Booking event shows as
    *unmatched*, and the task says the agency was not found. Fix the agency's code or name and press *Reprocess*
    (the webhook is idempotent, see below) to hand it to the right seller.
  * Each person is counted once. A seller who is also the manager has one task.
  * A manager with a login but **no staff (Employee) record** is told, but cannot hold a task, take it or be
    reminded (a task needs an employee).
* **The tasks** (one per person): `source_type = agency_team_request`, `source_id = <requestId>:<employeeId>`,
  `tag = sales_support`, `type = auto`, no creator (`created_by_id` null: the system made it, like the AI
  stale-agency tasks), priority **urgent** for *customer ready to buy* and **high** otherwise, due today
  (Bangkok), no time of day. Title `Sales support — <Agency> — <Project> <Room>`. The description carries the topic,
  agency, who asked, unit, quota, list price, requested discount (and %), customer, the agency user's message and
  who was asked. No new request kind and **no schema change**: it shows as a *Team request* and the Type column
  says **Sales support** (the *asked by* column reads "<Agency> (via Booking)").
* **Take inquiry** = the person's own task goes to *in progress*, through `TaskService` (`startMine`), so who may do
  it, the task History and every task notification are the standard ones. Available on the banner and by
  `POST /api/sales-support/:requestId/take`. Starting the task by hand does exactly the same.

## 2. What counts as "taken"

An inquiry is **taken as soon as ANY of its tasks leaves its first status** (`pending` / `overdue`): started
(in progress), waiting, submitted, done or cancelled. It is a pure function:
`isTaken(statuses)` in `api/src/sales-support/sales-support.rules.ts`.

* It stops the reminders for **everybody** (seller and manager), and the banner disappears for everybody on the
  next refresh (the server also sends the realtime `sales-support` / `tasks` signals).
* Somebody pressing *Take inquiry* after a colleague did changes nothing; the answer says who has it
  (`alreadyTaken: true`, `takenBy`). A second press by the same person changes nothing either.
* The other people's tasks stay as they are (pending) and close like any task.

## 3. Reminders

* A job runs **every minute** (`@Cron('* * * * *', { timeZone: 'Asia/Bangkok' })` + `@CatchCron()`, so a failed
  run is logged and two Cloud Run revisions overlapping do not both run it).
* For each open inquiry: `round n = floor((now − createdAt) / 5 min)`. From `n ≥ 1` it sends **one reminder per
  person** with reference `<requestId>:r<n>`. The notification outbox keeps one message per
  (event, person, reference) (unique index), so the job may run every minute of a round, twice, or after a
  restart and still sends each round exactly once. This is the whole idempotency: **no new column or table**.
* After an outage the next run sends the **current** round, not one per missed round.
* **Safety cap: reminders stop 24 hours after the request was made**, taken or not (an inquiry nobody took in a
  day will not be taken by one more message, and the cap bounds the load if a task is forgotten open). The banner
  stops listing it too.
* The first message goes out immediately on arrival (event `sales_support_request`), then the reminders
  (`sales_support_reminder`). Both are rows on **Notification Center** (Integrations): switching the reminder off
  stops the reminders only; switching the request off silences the first message and the banner (the tasks are
  still made and still show on Agency Requests).
* Defaults: *request* = in-app + phone push + **LINE**; *reminder* = in-app + phone push, **no LINE** (a LINE
  message every 5 minutes per person would spend the company's monthly LINE quota). People and roles can change
  this on Notification Center as for any event.
* One instance assumption: Cloud Run runs min = max = 1. Correctness does not rely on it (see the unique index
  above and the `cron_run_lease` lease in `@CatchCron`).

## 4. Where it shows

* **Agency Requests** (`/advertising`): the row is in *All* and *Team Requests*, type **Sales support**; it
  refreshes live when the tasks change.
* **Banner + ring** (`web/src/components/SalesSupportRing.tsx`, mounted once in `Layout`): polls
  `GET /api/sales-support/pending` every 15 s (also when the tab becomes visible and on the realtime
  `sales-support` signal). One card per inquiry: agency, unit, topic, requested discount, customer, message,
  **Take inquiry**, **Open** (Agency Requests on that request). It **rings like a telephone** (Web Audio, no
  audio files, `web/src/utils/ringTone.ts`) when an inquiry appears and **again every time its round grows**; it
  stops when the inquiry is taken. A browser lets a page make sound only after one tap, so the card shows an
  **Enable sound** button until then; **Mute / Unmute** is remembered per device
  (`localStorage` key `agency_sales_support_sound`). With no `AudioContext` the card still shows, silent.
* **Phone / closed app**: web push (section 6).

## 5. The Booking ↔ Agency Care contract

Booking sends it on the existing webhook (same URL, headers, HMAC and 5-minute skew as `booking.status_changed`,
see `docs/BOOKING_INTEGRATION.md`):

```json
{
  "id": "ssr:<requestId>",
  "type": "agency.sales_support_requested",
  "version": 1,
  "source": "booking.chaithanin.com",
  "occurredAt": "2026-12-28T03:00:00.000Z",
  "agency": "<agency code, or the Booking account name>",
  "byUser": { "id": "…", "name": "Khun Agent", "isAgency": true },
  "requestId": "<uuid>",
  "topic": "discount | ready_to_buy | other",
  "project": "LOVEIT", "building": "A", "floor": "12", "room": "A1203",
  "quota": "FQ | TQ | TC | \"\"",
  "price": 3500000,
  "requestedDiscount": 30000,
  "customerName": "John Smith",
  "message": "up to 500 characters"
}
```

| Rule | Behaviour |
| --- | --- |
| Agency match | the same matcher as every agency event: `agency` (code, then name) and `byUser.name` when `isAgency`, case-insensitive, active agencies first |
| Idempotent | by event `id`. A duplicate answers **200** and creates nothing; a replay of an event that is still `received` is processed again |
| Failure | a failure to make the tasks or queue the messages answers **500**, so Booking retries (the retry does not double anything) |
| Bad body | no usable `requestId` (empty, or anything but letters, digits, `-` `_`; the id is split on `:` in the task source) is stored as `failed` and answers 200: a retry can never help. An unknown `topic` becomes *other*; an unreadable or ≤ 0 discount/price becomes *not stated* |
| Unmatched agency | stored `unmatched`, managers asked (section 1) |
| Not an activity event | it does **not** go to the Agency Activity reports |
| Signature / skew | unchanged |

Reading it back: the details (topic, price, discount, message) are read from the stored `booking_events` row
`ssr:<requestId>` when a reminder or the banner is built.

API (staff only; agency accounts are refused by the external-access guard):

| Method | Path | |
| --- | --- | --- |
| GET | `/api/sales-support/pending` | the signed-in person's open, not-yet-taken inquiries: `requestId, taskId, agencyName, project, unit, room, topic, price, requestedDiscount, customerName, message, askedBy, createdAt, round, waitingMinutes, link, taskLink`; `enabled:false` when the notification is switched off |
| POST | `/api/sales-support/:requestId/take` | Take inquiry for the caller (403 if it was not sent to them, 404 if unknown) |

## 6. Phone push (needs keys: not set up yet)

The app can ring a phone while it is closed only with **Web Push (VAPID) keys**. Until the keys exist the app logs
`Web Push disabled — VAPID keys not set`, and the bell, the live toast, the banner and the in-app ring still work
**while the Agency Care web app is open**.

This change makes the sales support messages **request** phone push (`OutboxService` now accepts an optional
`push`; only these two events use it). The payload is `{ title, body, link, tag: "sales-support-<requestId>",
requireInteraction: true, ring: "call" }` for the request and `ring: "bell"` for reminders. The reminders share the
request's `tag`, so on the phone a reminder **replaces** the previous notification and, because the service worker
(`web/public/sw.js`) sets `renotify: true`, vibrates again instead of stacking up a notification every 5 minutes.
Tapping it opens the `link` (Agency Requests on that request). `PushService` still sends only when the person has
the In-app channel on.

**Do this once (nothing here is in git, and the private key must never be committed):**

1. Generate the pair on a trusted machine:
   ```bash
   npx web-push generate-vapid-keys
   ```
   It prints a **Public Key** and a **Private Key**. Do not paste them into chat, tickets or the repo.
2. Store them in Secret Manager (the names `deploy.ps1` already looks for, project `gtg-crm-499607`):
   ```bash
   printf '%s' '<PUBLIC KEY>'  | gcloud secrets create agency-vapid-public-key  --data-file=- --project gtg-crm-499607
   printf '%s' '<PRIVATE KEY>' | gcloud secrets create agency-vapid-private-key --data-file=- --project gtg-crm-499607
   ```
3. Run `.\deploy.ps1`. `$OPTIONAL_SECRETS` maps the two secrets to the env vars **`VAPID_PUBLIC_KEY`** and
   **`VAPID_PRIVATE_KEY`** as soon as each secret has an **enabled version**. Optional third value,
   `VAPID_SUBJECT` (default `mailto:admin@chaithanin.com`); set it only if you want a different contact.
   (Do not set the keys with a bare `gcloud run services update --update-env-vars`: the deploy script replaces the
   whole env/secret set each time, so a key set by hand disappears at the next deploy. The secrets are the durable way.)
4. Each person opens the Agency Care web app once and **allows notifications** (the banner at the top of the page
   asks); on iPhone the app must be added to the Home Screen first. A phone with no subscription gets no push.
5. Check: the Cloud Run log shows `Web Push enabled (VAPID configured)`; any user can send themselves a test push
   (`POST /api/push/test`).

Rotating the pair later means **every phone must allow notifications again**.

## 7. Deploying

Order matters because Booking starts sending a new event type:

1. **Agency Care first** (this branch, after review/merge into the branch you deploy from). Until Agency Care
   knows the type, an old Agency Care would store the event as *ignored* (HTTP 200) and Booking would believe it
   was delivered, so nobody would be asked.
2. **Then Booking** (PR #155, the *Request sales support* button).
3. Optional, any time before or after: the VAPID keys (section 6).

Schema: **none**. The two new events are added to `notification_events` / `notification_settings` when the server
starts (`seedNotificationEvents`); existing events and people's choices are untouched.
To switch the feature off without a deploy: Notification Center → *Agency Asked for Sales Support* off (silences it
and the banner) and *Sales Support Still Waiting* off (no reminders); tasks keep being made.

## 8. Code map

| | |
| --- | --- |
| Pure rules + tests | `api/src/sales-support/sales-support.rules.ts`, `.rules.spec.ts` |
| Service (ingest, reminders, pending, take) + tests | `sales-support.service.ts`, `.service.spec.ts` |
| Routes, module | `sales-support.controller.ts`, `sales-support.module.ts` |
| Webhook hook | `api/src/integrations/booking/booking-webhook.service.ts` (`processActivity`), `booking-webhook.sales-support.spec.ts` |
| Outbox phone push | `api/src/notification-outbox/outbox.service.ts` (`push`), `outbox-push.spec.ts` |
| Event keys | `notification-outbox/events.ts`, `notification-gate/registry.ts` |
| Agency Requests row | `api/src/agency-requests/agency-requests.service.ts` (`team()`), `web/src/pages/AgencyRequestsPage.tsx` |
| Banner / ring | `web/src/components/SalesSupportRing.tsx`, `web/src/utils/salesSupportRing.ts`, `web/src/api/salesSupport.ts`, `api/test/web/sales-support-web.spec.ts` |
