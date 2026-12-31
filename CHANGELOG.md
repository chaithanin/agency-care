# Changelog — Agency Care Enterprise

Notable changes. The app deploys continuously to Cloud Run (revisions `agency-care-XXXXX`); dates are Asia/Bangkok.

> Not kept up between 2026-09 and 2026-11: that work is in the merged pull requests (#200-#488) and
> `git log`. Entries resume from 2026-12-03.

## Unreleased — Agencies can ask for sales support from Booking, and it rings

- An agency user presses **Request sales support** on a unit in Booking (a customer wants to buy, needs a bigger discount, or something else). Agency Care makes a task for **the agency's seller and their manager**, shows it on **Agency Requests** as a Team request with a red **Sales support** badge, and rings.
- **Take inquiry** (banner, or just start the task): the first person to start, finish or cancel any of the tasks takes it for everybody, and the reminders stop. Until then both the seller and the manager are reminded **every 5 minutes** (up to 24 hours).
- The banner and the telephone ring are in the web app on every page; **Enable sound / Mute** is remembered per device. **Phone push** works as soon as the VAPID keys are set (steps in `docs/SALES_SUPPORT_REQUESTS.md`); it was off before.
- An agency Agency Care cannot match, or one with no seller or no manager, still reaches the company managers: a request is never dropped.
- **Notification Center:** two new rows under Integrations, *Agency Asked for Sales Support* (in-app, phone, LINE) and *Sales Support Still Waiting* (in-app, phone).
- **Schema:** none. **Deploy Agency Care before Booking PR #155.**
- For developers: `api/src/sales-support/`; the outbox can now ring the phone for a message that asks for `push` (only these two events do); `TaskService.startMine`.

## Unreleased — Two people look after one agency: a main seller and a co-seller

- The owner asked for it (22 Dec 2026) and chose a **main seller** plus a **co-seller**, not two equal sellers. The agency form now has **Main seller** and **Co-seller** in place of Assigned Seller, saved together in one step.
- **The main seller** gets the units sold and the commission, the onboarding, the monthly visit plans, the tasks they make and the visit target. The co-seller's own target does not count the agency, so it is not counted twice. A transfer moves the main seller. Plans, auto-assign and transfers keep the co-seller.
- **The co-seller** sees and works the agency and every customer registered to it, without becoming those customers' seller. The main seller of such an agency sees them all too. An agency with one seller is as before: its seller sees their own customers there. A visit by either person counts for the agency, and Agency Matrix shows it in both people's grid.
- **Adding somebody** (Add seller, bulk assign, a share request, restoring a person's agencies) makes them the main seller if the agency has none, and the co-seller otherwise. An agency that has both takes nobody else until one is taken off. Bulk assign moves the customers only where the person becomes the main seller. Taking the main seller off makes the co-seller the main seller.
- The agency list marks the co-seller "(co)". The agency page, its card and its info window name both. A transfer request says "Share — add as co-seller".
- Agencies that already had two sellers keep them: the one assigned first is the main seller. A few may have more than two. They keep them until somebody saves the agency form, which then keeps the two it names.
- Agency Support managers are on the same table but are not sellers. They take no seat, and a published plan or a transfer no longer takes them off.
- **Schema:** one new column, `agency_assignments.role` (`main` or `co`, default `main`). It is added when the server starts, and every row there today reads `main`. To undo: `ALTER TABLE "agency_assignments" DROP COLUMN IF EXISTS "role";`.
- For developers: the rules are in `api/src/assignment/agency-sellers.rules.ts`, the writes in `agency-sellers.ts`. `PUT /assignments/sellers` sets both seats. The agency list and detail send each row's `seat`.

## Unreleased — Move, hide and show the columns of every table

- The owner asked for it on every page with a table (21 Dec 2026). **Drag a heading** to move its column. **Columns** hides or shows a column and moves it with arrows, for touch screens and the keyboard. The button is in the top bar, and appears at the right end of a table's heading row when the mouse is there. On touch screens it sits on a thin strip above the headings. **Reset** puts a table back.
- It covers every table with headings in the staff app, dialogs included. Nobody's tables change until they change one.
- What a person chooses is kept in that browser, for that person and that page: it does not follow them to another computer. A column added to a page later shows up where the page has it.
- Export PDF and Export CSV in the top bar follow the screen, so a hidden column is left out. The few pages that build their own export still export all of their columns.
- Columns fixed to the edge of a table while it scrolls stay there, and tick boxes cannot be hidden. On a phone, tables shown as cards keep the page's order.
- Not covered: printed documents (purchase requests, quotations) and the day grid of Agency Matrix.
- The **Deals** list had column settings of its own. It now uses these, and what people had chosen there is carried over.
- For developers: the theme makes MUI's tables draw with `web/src/components/table/ColumnTable.tsx`; the rules are in `web/src/utils/columnLayout.ts`. A page needs no code for it. No schema change.

## Unreleased — Discount requests and agency activity from Booking (AC-01 to AC-07)

- An agency presses **Request Discount** in Booking and the request arrives in Agency Care at once, on a new page, **Agency → Discount Requests**. Managers, admins and closers approve it, change the figure or reject it with a reason. The answer goes back to Booking by itself, and the row says whether it arrived. The Agency Support department can look, not decide.
- **Agency → Agency Activity**, also new: what each agency did in Booking (logins, price lists, quotations, discount requests, bookings) by day or by month, with Export CSV.
- **Notifications:** a discount request rings in the app for the people above. A login, a price list download and an issued quotation each have a switch on the Notification Center page, and start Off.
- First merged as #618 into `main`, which is not deployed. Brought to the deployed branch with these differences:
  - The **Booking Events** page and its 08:40 message still count units sold and nothing else. A login under a name we do not know is not a sale credited to nobody.
  - The Sale & Agency Status report reads room changes only, so a quotation for a booked room cannot hide its status.
  - If the server cannot finish taking in a request, Booking is told to send it again. Before, it was marked failed and nobody saw it.
  - Activity under a name we did not know joins its agency the morning after the name is corrected.
- **Schema:** one new table, `agency_discount_requests`, and one index on `booking_events`. Both are made when the server starts.
- **Setting:** `BOOKING_BASE_URL`, now in `deploy.ps1`. Without it decisions are kept here and not sent.

## Unreleased — A photo whose file is gone says so

- Opening a lead's photo evidence could answer with a server error (seen on production on 16 Dec 2026, and since 25 Nov). The file was saved on the server's own disk while the private bucket was missing from the settings, and was lost at the next restart. Those files cannot be brought back; new ones have gone to the private bucket since that was fixed.
- The server now answers 404 with a reason, for every page that serves a private file (`StorageService.getPrivate`). A wrong bucket, a refused access or a fault at Google is still an error.
- The tile says "File not found" instead of "unavailable" or "Open file", and the viewer says to upload the photo again. A photo the person may not see says "No access", and one that only failed to load says "Not loaded". No schema change.

## Unreleased — A stray WebSocket request no longer stops the service

- On 16 Dec 2026, 12:22-12:25, production answered "Rate exceeded." to everyone. The instance was running, but Cloud Run had stopped sending it requests. The same happened for about a minute on 26 Nov.
- Both times it began one second after an outside scanner asked for a WebSocket on a path the app does not serve. The socket library closes such a connection without answering, which Cloud Run reports as a broken instance, and there is only one.
- The server now answers 404 at once (`api/src/realtime/unknown-upgrades.ts`). Live updates on `/socket.io/` are unchanged.

## Unreleased — Events at event.chaithanin.com

- The owner asked for the public event page to open at `event.chaithanin.com` instead of the run.app address (16 Dec 2026).
- **LINE messages and their QR images** use `agency.chaithanin.com` instead of the run.app address (owner, the same day). Both addresses open the same pages.
- **Opened with no path**, it goes straight to the event open for registration, or to the list when several are open. Before, the front door was the staff sign-in page.
- Links sent earlier keep working. On `agency.chaithanin.com` and the run.app address nothing changes.
- It needs a DNS record and a certificate: see `docs/EVENTS_MODULE.md`. No schema change.

## Unreleased — From and To on every list page that lacked them, with project and seller where they fit (#40)

- A manager asked for "From–to date search on every page; filter by project or seller". The owner chose every list page that lacks one (16 Dec 2026). Pages that already had dates (Leads, Customers, Visits, Plans, Agency Report, Seller Performance, Meeting Log, Booking › Sold and others) are unchanged.
- **The same two boxes everywhere**, From and To, the ones on Agencies → Scores. They start empty and the page reads as before until a date is picked. Either can be left open. A From after a To says so and narrows nothing. Days are Bangkok days.
- **Added:**
  - **Payments:** the day the next payment is due, project, and for managers and admins the seller. The totals add up the deals shown.
  - **Deposit Tracking:** the deposit date, and for managers and admins the sales rep.
  - **Leads Registration Report:** the day a lead was registered, and for managers and admins the owner. The figures count the same leads.
  - **Help Requests** and **Complaint Management:** the day a request was made. The counters above follow the dates.
  - **Agency Requests:** Marketing Materials and General Request Support, the day a request was made. **Agency Approvals**, the day it was sent.
  - **Agency Transfers:** the day it was requested, now also shown on each row.
  - **Sale Assessment:** the day it was made, and for managers and admins one or more sellers.
  - **Promotions:** a project, and the days a promotion runs. One with no end date runs every day from its start.
  - **Company News:** the day an announcement was published.
  - **Booking › All Deals:** a project, and for management one or more sellers. The stage counts follow.
- **Who sees what is unchanged.** A seller filter is offered to management only. The server adds it on top of its own rule, so a seller still sees only their own deals, requests and leads.
- Lists that the server cuts off (the newest 100, 200 or 500) ask the server for the dates, so older rows are reached. A day that does not exist, or a range that runs backwards, is refused with a message (400).
- **Changed:** on Promotions, a promotion with no end date now counts as running on the days asked for. Before, the server's `from` left it out; no page sent `from` until now.
- New query parameters, all optional: `from`/`to` on `GET /help-requests`, `/help-requests/dashboard`, `/material-requests` and `/agency-transfers`; `project` and `sellers` on `GET /bookings` and `/bookings/summary`; `saleOwnerId` on `GET /sale-assessments` takes a comma list. `GET /deal-payments` (the Payments list) also returns each deal's `sellerId` and `sellerName`.
- No schema change.

## Unreleased — Fixes from the 15 Dec feedback: the AI plan month, a seller shown as an id, files on a new promotion, a Booking System button

- **Assignments → Generate New AI Plan** offered month `2026-13` in December: the default was this month + 2 with no roll into the next year, and the dialog accepted month 13. It now offers next month (`2027-01` in December) and asks for a month from 01 to 12. The API also refuses month 13: before, a plan was saved as "2026-13" while quietly holding this month's days.
- **Onboarding** showed "Assigned Seller: cmuslhka20070qy2so63wi5e8" as the last activity. When the automatic start filled an empty seat it logged the seller's employee id instead of the name. It now logs the name, and events already saved are shown with the name.
- **Create Promotion** could not take a file ("Save as a draft first"), and a promotion issued to several agencies never reached a page with Files at all. Photos and files can now be picked on the new form; they are sent once it is saved. Issued to several agencies, each file is uploaded once and copied to every promotion made (300 at a time; the audience limit is 500). A file that does not make it is named.
- **Booking** has a big **Booking System** button that opens the booking and quotation system (booking.chaithanin.com) in a new tab.
- No schema change.

## Unreleased — Agency Report & Score: the totals open what they count, with dates and the history by seller and closer

- The owner asked on 2026-12-15, of the totals at the top of Agencies → Scores, that "all this should be interactive if we click on this it need to show us the date activities and if we click in the data activities we can go to the activities and update or comment on it".
- **Each total opens what it counts.** Customers brought, Visits we made, Calls and texts, and They visited us open every agency's records, with an Agency column; Units sold and Sales value open the sales, with units and value. The list adds up to the total.
  - Agencies and Did something open the agencies, latest contact first. Their figures open that agency's records.
  - A row opens its own page (the visit, customer, deal, office visit or appointment), where it is updated and commented on. A phone call has no page of its own: it now opens its customer, or else the Activity tab of its agency. Before, it opened nothing.
  - One list carries the newest 500 records and says so when there are more; a From and a To reach the rest.
- **From and To beside "Search these records"**, in the list behind every number on the page. The dates are asked of the server, not searched in the rows already shown. With only a From it reads up to today; with only a To, since the first record. Clearing them goes back to the period of the page.
- **History** on a customer, a sale, an office visit, an appointment, and a phone call that names its customer: everything done with that customer and their deals, newest first, in the same words as the history in the deal dialog. From a sale it is that deal and its customer.
  - It names the sellers and the closers with how much each has recorded and when last, and says "nothing recorded" for one who has not. It can be narrowed to sellers, closers, one person, words or dates.
  - Somebody the customer no longer names goes by the role of their account, so a seller's work still reads as a seller's after the customer is handed over.
  - Visits and calls to an agency are not about one customer, so they have no history button; the row itself opens the activity.
- For management only, like the rest of the page. New: `GET /agency-scores/history`, and `agencyId=all` on `GET /agency-scores/records`. Nothing is written and no table or column was added.

## Unreleased — Agency Report: filters by category, each agency's place, and a search that reads figures

- The owner asked on 2026-12-15, with a screenshot of Agencies → Scores → Agency Report, to "search by category filter, with running number per performance, smart report search options".
- **Filters by category:** Seller, Project sold, Area, Agency type, Tier, Grade and Activity. Several can be picked in each.
  - Any of the choices picked in one category will do; the categories narrow each other. Activity needs every one picked, as on the Score List.
  - The number beside a choice is how many agencies it shows with everything else that is set.
  - Project sold is the projects in the Projects column: sold in the period, not the ones on the agency's profile.
  - "No seller", "No area", "No type" and "No tier" find the agencies with nothing recorded.
  - On a phone they open from a Filters button.
- **Place on each figure:** a `#` under units sold, sales value, customers, calls, visits, visited us and score. It is the agency's place among all the agencies of the period, so it does not change when the list is searched. The one under the "Top by" figure stands out. **No.** still counts the rows shown.
  - A tie goes to the higher sales value, then customers, then score, as the list always did. A zero has no place.
- **Search box:** plain words work as before, and matching sellers, projects and areas are offered to pick. It also reads `units>2`, `sales>=10m`, `days>30`, `grade a,b` and `top 10`, alone or together.
- **Ready-made searches:** Sold; Customers, no sale; Contacted, no customer; No contact 30+ days; Falling; High risk; Focus List.
- The page says in words what the list was narrowed by, and adds up the agencies found. The export carries the same words in its title, and a Place column.
- **Changed:** the grades chart follows the filter, as the top-ten chart beside it already did.
- Only the Agency Report changed; Score Ranking and Score List are as they were. The server sends the same data. No new tables or columns.

## Unreleased — Cloud Run: 1 GiB of memory for the live service

- The live service ran out of its 512 MiB 5 times from 2 to 15 December 2026, on five different revisions. On 15 December it was back in about 18 seconds. It runs as one instance, so everybody is disconnected at once.
- `deploy.ps1` now deploys the service with `--memory 1Gi`. CPU, the number of instances and everything else stay the same.
- It takes effect with the next deploy. A rollback to an older revision goes back to 512 MiB.
- **Unchanged:** the optional database job (`-RunMigrationJob`) keeps 512 MiB. It runs on its own and has not run out.

## Unreleased — Team leaders: the files and the conversation of their team's plans

- Since 2026-12-10 the leader set on a team (Team.leaderId) opens their team's visit plans. Two other places checked the same rule without the team:
  - the plan's files panel refused them, for reading and for adding;
  - the plan's conversation refused them, and a team leader tagged in it was not sent there.
  - A team leader who used **Create Visit Plans** for a team member got the plans, but every file was refused.
- Both places now add the team step, so a team leader reads and adds files, and reads and writes the conversation, on their team's plans.
- The team is read through one shared function, `api/src/visit/visit-team.ts`. The visit page uses it too, so the three places cannot disagree again.
- The team is read only when the person's own claim (owner, attendee) has not already decided, and at most once per request. Copying a file to 300 plans reads it once.
- If that read fails, the person is refused as before. A failed read never opens a plan.
- **Unchanged:**
  - An attendee still reads and does not write.
  - Removing a file is still limited to whoever uploaded it, or management.
  - The files panel still counts a closer as management. `test/visit/visit-access.spec.ts` pins this difference, and it was reported to the owner earlier; this change neither widens nor closes it.
  - The Visits records list needed no change: outside management, a person sees only their own plans there.
- No new tables or columns.


## Unreleased — Activity Calendar: search the Sales filter, and "All Sales" in its list

- The Sales filter on the Activity Calendar (Overview and Calendar tabs) was a plain list of names. It now has a search box at the top of its list: type part of a name and the list narrows to the sellers whose name has every word typed, in any order, as every other search box does.
- The first line of the list is **All Sales**. It is ticked while nobody is picked, and clicking it goes back to every seller in one click. Before, the only way back was to untick each seller, or press Clear, which also cleared the days, the category and the status.
- A search only narrows what the list shows: sellers picked before stay picked while another name is searched, so several sellers can be picked one search at a time. Escape closes the list; the search empties when it closes.
- The Overview Closer filter, which lists the whole roster, has the same search box and an **All Closers** line.
- One shared component, `web/src/components/PeopleFilterSelect.tsx`; its rules are in `web/src/utils/peopleFilter.ts`, tested in `api/test/web/people-filter.spec.ts`.
- **Unchanged:** nobody picked still sends no seller filter at all, the same as today; the server, the figures and the list are as before. No new tables or columns.

## Unreleased — New Customers Registered: an icon for where each customer came from

- The owner asked on 2026-12-12, with a screenshot of Dashboard → New Customers Registered, for an icon showing where each lead came from: Facebook, WhatsApp, Instagram ads or anything else. The TYPE column said "Online · Facebook" or "Online · other" in words only.
- The **Type** column now shows the source's icon and name, then the kind and the system in between, then the source's own words when they add something. Example: Facebook icon, "Facebook", "Online · via Zoho", "Facebook : LOVE it form". The date stays underneath.
  - Meta's own imports name the exact kind: Facebook / Instagram **Lead Ads**, **WhatsApp**, and Facebook / Instagram **message**.
  - A Zoho lead shows the channel it began on and says "via Zoho". Zoho's `other` is read again from its Lead_Source text (e.g. "Website Visit" → Website). "Online" is never read as LINE.
  - Walk-in, Call and Agency customers have their own icons. A lead with nothing recorded says "Source not recorded".
- The icons are the existing `LeadSourceIcon` used by the Manager Report, with the Unified Inbox colours, plus an Email entry. One rule decides the source: `web/src/utils/leadSource.ts`.
- The search box finds a customer by source ("whatsapp", "zoho", "lead ads"). The customer's own panel has a **Came from** line.
- `GET /dashboard/new-leads` rows add `leadType`, `onlineChannel`, `dataSource` and `leadSource` (the lead's `source`). `type` is unchanged, and a page open from before reads its icon from `type`. Nothing is stored and no column is added.

## Unreleased — Agencies: Create Visit Plans spreads the agencies over days, with activity, guidance, files and a second person

- The owner asked on 2026-12-12 for five things in the **Create Visit Plans (N Agencies)** dialog on Agencies → All Agencies. All of them are in the dialog now, which has a review step before anything is created:
  - **Agencies per day:** the selected agencies are laid over the days from the first day, N a day, in the order the list shows them. It can skip weekends, and it never uses the seller's days off. Left blank, all of them go on the one date, as before. This uses the layout and review that **Plans → Add Multiple Agencies** already had (`POST /visits/plans/bulk/preview`, `PlanSpreadReview`). The page used to send one request per agency and drop the ones that failed.
  - **Type of activity:** Visit agency office, Call agency or Text agency. A call and a text are the Call / Text category with the choice already made, so nobody is asked "call or text?" again.
  - **Guidance for the seller:** one text box, saved on every plan as its task details (`requestDetails`). The visit page now shows it at the top as "Guidance for this visit". It is not the plan's own content (`note`), which the seller edits while preparing.
  - **Files:** chosen in the dialog and attached once the plans exist. Each file is uploaded once, to the first plan. The new `POST /attachments/file/:id/copy` then puts the same stored file on the other plans. It checks each plan like an upload to it, works for visit plans only, and names any plan it could not attach to. Removing the file from one plan leaves it on the others.
  - **Also give these plans to:** other people added to every plan as attendees, in the same transaction. Each plan is one visit that appears in both people's lists, not two plans.
- `POST /visits/plans/bulk` takes `requestDetails` and `attendeeIds`, and returns the ids of the plans it created.
- **Who may use it:** `POST /visits/plans/bulk` and its preview are now open to sales, because the Agencies page is a sales screen.
  - Both routes now apply the same rule as a single plan: a seller plans for themselves, and a team leader for their team.
  - Naming somebody else is refused with a message. It is not quietly changed to the caller.
  - This also applies to closers, who have been scoped since 2026-12-10. The bulk routes did not check before.
- No new tables or columns.

## Unreleased — Employee Chat: an organisation chart, and the live connection that stopped after 15 minutes

- The owner asked on 2026-12-13 for an organisation chart by department on Employee Chat, where pressing a photo opens a message to that person, and said the chat was not working.
- **Why it stopped working.** The live connection kept the access token it opened with. A token lasts 15 minutes and Cloud Run closes the connection every 5, so after a few reconnects the server refused the expired token, and socket.io does not retry after the server closes. From then on the person showed Offline to everybody, and new messages, typing and toasts reached nobody until the page was reloaded. Production logs showed it: connections held 301 s, then one lasting 0.15 s, then nothing.
  - Every connection attempt now asks for the newest token, renewed first when it has under a minute left (`web/src/realtime/realtime.ts`, rules in `web/src/realtime/reconnect.ts`).
  - When the server refuses, the token is renewed and the connection tries again after 1, 2, 4, 8 and 16 s, then stops.
  - The HTTP client and the live connection share one token renewal (`refreshAccessToken` in `web/src/api/client.ts`).
  - After a reconnect, Employee Chat reloads conversations, messages and who is online.
- **Organisation chart.** "Who you can talk to" now opens on an Org chart view, with the old List one press away; the choice is remembered on that browser. Typing in "Find a colleague" shows the matching list.
  - One card per department, in the departments' set order. Inside, the reporting lines: a person, and beneath them the people who report to them. A department's manager leads; a boss in another department is shown as "Reports to …".
  - Staff with no department are grouped by position or role, and the card says so; managers and admins get a link to People → Master to set it.
  - Pressing anyone else's card opens the direct conversation. A green dot shows who is connected now.
  - New `GET /api/chat/org-chart` (`api/src/chat/org-chart.rules.ts`, `ChatService.orgChart`). It reads active staff accounts only, never an agency's, and stores nothing. No schema change.
- Tests: `api/test/chat/org-chart.spec.ts`, `api/test/web/realtime-reconnect.spec.ts`.

## Unreleased — Data notice: a large ATTENTION sign above the card

- The owner asked on 2026-12-12 for a large "Attention" message above the daily data-property warning.
  - A red ATTENTION sign with a warning icon now sits on the dimmed screen above the card (`web/src/components/DataNoticeGate.tsx`, `AttentionPaper`).
  - The card, its words and its one button are unchanged. On a short window the card's text scrolls and the sign stays visible.
- `NOTICE_VERSION` is now `data-property-v3-2026-12-12`, as the screen's words changed. Only the version stored with each acceptance changes; nobody is asked again the same day.

## Unreleased — Agencies: each agency's last activity on the list, and every seller activity on its Activity tab

- **Agency list (managers and admins):** a manager asked on 2026-12-12 to see each agency's last visit, last call and the text the seller entered, and to filter by visit, call, text or sold.
  - Five new columns: **Last visit**, **Last call**, **Last text** (shown as "3 days ago", the date on hover, "—" when never), **Last activity** (a Visit / Call / Text / Sold chip and the day) and **Seller's latest note** (one line; the whole text, who wrote it, when and where on hover). Each sorts like the other columns. On a phone the card shows the last activity and two lines of the note.
  - A **Last activity** filter: Visit / Call / Text / Sold (the agency's most recent activity is of that kind), or no activity in 30 / 60 / 90 days.
  - `GET /agencies/master-stats` adds `lastVisit`, `lastCall`, `lastText` and `lastActivity`. They are read by one rule over every worked plan (`last-activity.rules.ts`), so a Matrix C is a call and a Call / Text plan sent as a message is a text. A done Matrix L tick is a text, and a connected outgoing phone call is a call. This takes two more grouped queries; the WE VISITED and CALLS counts are unchanged.
  - New `GET /agencies/latest-notes` (management only) is one query for every agency. It takes the newest words from visit reports, conversations, notes on the agency, notes on its customers (the lead's agency or a deal's), office visits, phone call summaries, Matrix notes and deal follow-ups.
- **Agency → Activity tab:**
  - **Upcoming:** plans, appointments and Matrix ticks that have not happened yet are kept apart. They sit in a collapsed "N upcoming plans" section, soonest first, and the history below shows only what happened, newest first. The past and the future are read separately, so plans ahead no longer take the room of the ones made. The answer has a new `upcoming` list.
  - **New entries**, each with who did it (face and name), when and what was written:
    - notes and conversations on the agency's customers, including a customer whose deal is with the agency (the Khun Pallavi case), each listed once;
    - phone calls;
    - notes on the agency, which replace their bare "Updated" entry;
    - deal follow-ups;
    - Matrix ticks with their own words, and every L / E tick.
    Each has its own filter chip, and the date, type, Responsible, project and search filters apply to it and to Upcoming.
  - **Customer sight:** a customer's notes, a call about them and a follow-up on their deal are shown only for customers the viewer may see (`customer-sight.ts`: their own, their team's as its leader, or those of a deal they are on). Managers and admins see all of them. Entries tied only to the agency (its notes, Matrix ticks, calls with no customer) are shown to anyone who can open the agency.
  - **Customer sight on the older entries** (found while doing the above): the tab showed every customer of the agency to anyone who could open it. Another seller's customer now keeps its entry, as on the agency's Customers brought tab, marked "Another seller's customer", without its details (`timeline-sight.rules.ts`):
    - a lead: no phone and no link;
    - office visits: no note, result, photos or link;
    - appointments: no purpose.
    The photos kept on another seller's customer are left out. An office visit about the agency itself, and one the viewer is on or recorded, stay whole. Bookings, deposits and Venio deals are unchanged.
  - The agency list's History dialog and the Reports page's agency dialogs still list the plans ahead, merged newest first as before.
  - **Plan labels:** each plan is named by what it was ("Call Agency", "Text Agency", "Call" for a Matrix C) instead of "Site visit".

## Unreleased — Visits: real photos, faces, who planned it, and a message when a plan is entered

- **Photos on the Visits page:** the manager asked on 2026-12-12 for the photos to show and for a way to add one.
  - Planned-visit rows used to say "no photos" whatever the seller took. They now carry the plan's own photos: check-in photos, work photos, image files on the plan, its conversation-log images, and the photo and pre-plan-check photos of the matching Agency Matrix cell (same agency, seller, day and letter). Duplicates are removed, and each source is read once for the whole page.
  - A plan file goes out by its attachment id only and opens through `GET /attachments/file/:id`, which checks the plan.
  - The PHOTOS cell shows the first 3 thumbnails and "+N" for the rest. A click opens the lightbox at that photo, full size. "no photos" stays when there are none.
  - **Add photo** shows on a row the reader may edit. A plan takes a work photo (`POST /visits/plans/:id/work-photos`). An office visit uses the private upload, then the new `POST /visit-records/:visitId/photos/attach`. That endpoint takes only a `visit-photos/` path and an image type, appends in one statement that keeps the 10-photo limit, and is recorded in History.
- **Visited by** shows the person's face. Office visits use the login, plans the employee.
- **Planned by:** a plan row says who entered it.
  - The source is the new nullable column **`visit_plans.created_by_id`** (TEXT, a user id, no foreign key). It is added at startup with `ALTER TABLE "visit_plans" ADD COLUMN IF NOT EXISTS "created_by_id" TEXT` and is not backfilled.
  - It is set by Activity Plan / My Day / Add Visit, bulk plans, a Matrix mark that makes a plan, a seller follow-up, assignment plans (generate and publish) and a reschedule.
  - For an older plan the page uses its History "create" row. A yearly auto-assign or AI auto-plan plan reads "System". Anything else shows nothing.
- **New notification "New Plan Entered"** (`plan_created`, Planning & Visits, on by default):
  - The people chosen under the switch on the Notification Center page get one bell and phone push per save. A bulk or repeating plan is one summary.
  - The list is stored in `app_settings` (`plan_created_recipients`). Admins, super admins and managers can edit it, and it starts empty, so nobody is told until people are chosen.
  - It never goes to the person who entered the plan, and never for a plan the system makes.
  - It is sent after the plan is written and never awaited, so a failed push cannot fail the plan.

## Unreleased — Online Pipeline: every online lead shows, as a "New leads — no deal yet" column

- **Why:** a manager asked on 2026-12-12 that "all incoming leads from online always show on the Online Pipeline". The board lists deals, and no intake makes one (Zoho, Meta Lead Ads, Facebook / Instagram messages, WhatsApp, respond.io, the online-lead rules), so an automatic lead reached the board only after somebody pressed Create Deal. The owner chose to show those leads as cards and **not** to make deals automatically.
- **The column:** on `/online-sale/pipeline` only, a first column before the first stage lists the online leads with no deal yet: `lead_type='online'`, not legacy, a "Lead" and not a bare "Message contact" (the Online Leads list's rule), no booking that is not deleted, and arrived (`original_created_at`, else `created_at`) on or after the board's start date. Newest first, at most 300 cards; the true count is shown.
  - Each card: name (opens the customer page), arrival date and time, where it came from (the deal card's source badge: Zoho, Facebook Lead Ads, WhatsApp, respond.io …), the seller or "No seller yet", phone / mobile / e-mail buttons, and **Create Deal**. Create Deal calls `POST /deals/from-lead/:leadId`, reloads the board and opens the new deal on this board.
  - Sight follows the customer rule (`common/customer-sight.ts`): managers and admins see every lead, everyone else only the customers in their sight.
  - Filters: salesperson, search, the date range (as the day the lead arrived) and Interested In apply to the cards. Deal Stage, Probability, Missing info, Agency, Tags, Next Action and a deal-only "Show deals by" hide the column and say which filter did.
  - The header reads "N deals · N units · ฿X · 12 new leads". The deal totals do not count the leads. The table view says how many there are and links to the Kanban. A failed read says so on the column; the deals board still loads.
- **Start date of online deals:** on the Online Pipeline only, a deal with a customer also passes the start date when the deal itself was made on or after it. A respond.io customer's `created_at` is the day they first wrote, so a deal made today for somebody who first wrote in May was hidden. The Sales board and the unfiltered board keep their rule. The Online Pipeline's report uses the same start date as its board, and a search's "found on the other board" count uses that board's own start date.
- **Not changed:** the Calendar view and every other reader of `boardRows` (the column is read in `board()` only). No schema change.
- **Code:** `api/src/deals/new-leads.rules.ts`, `api/src/deals/new-leads.ts`, `boardFloor` in `api/src/deals/pipeline.rules.ts`, `web/src/components/deal/NewLeadsColumn.tsx`, `web/src/components/deal/newLeads.ts`; tests in `api/test/deals/online-pipeline-new-leads.spec.ts`.

## Unreleased — Lead Registration: when a lead arrived, how its seller was given, and the whole customer on one page

Asked by Nina on 2026-12-12; the owner approved the approach. No new tables, columns or indexes; nothing old is rewritten.

- **Lead Registration list** (`GET /customer-leads`):
  - **Created Date** is when the lead arrived, with the time: Zoho's or Lead Ads' own time when the import kept it (`originalCreatedAt`), else when it was added here. When the two differ, the tooltip shows both ("Arrived in Zoho … · added here …"). Sorting by created date, the Age column and the CSV export use the same time. The date-range filters still use when it was added here.
  - **Owner** shows how the seller was given, the rule Online Leads already uses (`common/lead-brief.ts` `assignedOf`): **Auto** (Zoho or the online rules), **Manual** (who, and when, on hover) or **Registered** (chosen by whoever registered the customer). Nothing when it is not recorded. Read for the whole page in four questions (`readAssigned`), never one per row. If the read fails, the mark is left out and the list still loads.
  - **Customer visited the office**: a new row action opens the Office Visit form, prefilled the same way as **Convert to Office Visit** on the customer page (`utils/leadDetails.ts` `officeVisitPrefillOf`, now shared by both). The new-customer form gets a checkbox, **The customer is at the office now**, that opens the same form after the customer is saved.
- **Customer page** (`GET /customer-leads/:id`; every part is read-only and stands alone, so a part that cannot be read is left out and the page still opens):
  - **Telephone / Email**: when the customer's own are blank, the ones found elsewhere are shown, each with where it came from. Sources: the Facebook / Instagram lead form answers (found by the customer, and by the Social Lead ID Zoho kept), the linked respond.io contact and the WhatsApp number. A Zoho lead with none anywhere says "Zoho sent no phone or email for this lead".
  - **Meta Lead Ads**: a lead the Zoho import had already brought in now fills that customer's blank phone and email from the form. A value already there is never overwritten, the same rule as when a lead joins a customer.
  - **Nationality** can be edited in the customer form, from the deal dialog's list of countries. When it is blank but Zoho or respond.io knows the country, the page shows "— (country: Thailand)" in grey. The country is labelled as a country, not as the nationality.
  - **Last Contacted** is the newest contact of any kind (call, LINE, WhatsApp, respond.io, report, visit), with its kind and person (`online-sale/last-contact.ts`). If the customer's own stamp is later, that is shown.
  - **Has anyone contacted this customer?**: a new card on the Home tab, from the same brief Online Leads reads (`readLeadBriefs`). It shows contacted or not, the first and the last time and by whom, how the seller was given, the next step, the deal, and the last five things written about the customer. It works for every lead, not only online ones. The brief now also names who made the first and the last contact, when a record of that moment (within two minutes) names a person.
- **Tests:** `test/customer-lead/lead-registration-details.spec.ts`, `test/web/lead-registration-details.spec.ts`, and two more cases in `test/integration/meta-leads.spec.ts`.

## Unreleased — Events: a checked-in registration can be cancelled

- The user asked on 2026-12-12 that a registration be cancellable after check-in. Cancel used to refuse with "Cannot cancel after check-in" (`ALREADY_ATTENDED`), so test registrations could not be removed.
  - Cancel now works whatever the check-in state: the registration becomes `cancelled`, its tickets stop working (a later scan shows Cancelled) and freed seats go to the waitlist, as before.
  - The gate's attendance rows stay as the record of what happened.
- **Figures:** a cancelled registration leaves every figure.
  - The main checked-in numbers already counted confirmed registrations only.
  - Now the check-in screen's Checked in, Repeat scans (on both screens and in the drill-down) and the check-ins-by-time chart skip it too. The shared filter is `NOT_CANCELLED` in `events.util.ts`.
- **Thank-you:** the message after the event goes only to guests whose registration is still confirmed.
- **Registrations tab:**
  - A "checked in" chip shows next to the status.
  - Cancel on a checked-in registration asks for a clearer confirmation first.
- No schema change.

## Unreleased — Events: English LINE replies with only the registration link, and English staff pages

- **LINE replies:** the user asked on 2026-12-12 that the Events LINE replies be English and carry only the registration link, not a link to the app.
  - The "Event registration" band and `#event` now answer with "Open events:" and one registration link per event. The link to the app's front page that followed the list is gone.
  - Every Events LINE message (invitation, confirmation with QR, reminder, welcome, thank-you) is English. `settings.notificationLang = 'th'` is no longer honoured; an event can still give its own English wording in `settings.notificationTemplates[kind].en` or `welcomeText`.
  - The confirmation and reminder still carry the guest's own ticket link (`/my-tickets`), because that is where the QR is.
- **Staff pages in English:** the Events pages inside Agency Care (Events list, event detail, the event form, check-in) showed Thai while the rest of the app is English, so the language picked in the Google Translate menu did not apply to them. They are now English like every other page, and their dates are English. The guest pages keep their own ไทย / EN switch.

## Unreleased — LINE: an "Event registration" band on the Get started menu

- **What:** the OA's default rich menu ("Get started", which anyone not linked as staff or agency sees) gets a band across the top: **Event registration**, "Register for an event and get your QR ticket in LINE". The user asked for it on 2026-12-12 ("เพิ่มแถบข้างบน สำหรับ register เข้างาน").
- **What a tap does:** it posts `action=cems_events`. The Events module answers it exactly as it answers `#event`: with the open events, each link signed for that LINE user. The registration is therefore tied to the LINE account, and the QR ticket can be sent there once the Notification Center switch `events_line` is on. When no event is open, the answer says so.
- **The menu:** it grows from 2500×843 to 2500×1250. The two link tiles keep their old 1250×843 size below the 407 px band.
  - `rich-menu.definitions.ts` gets `topBand`: the band is `actions[0]` and the grid fills the rest. `validateDefinition` now also checks LINE's image limits (800–2500 px wide, at least 250 px tall, width/height at least 1.45).
  - The staff and agency menus are unchanged.
  - `build.mjs` draws the band and can rebuild one image (`... default`), so the other images keep their bytes and stay up to date.
- **Goes live only on Republish:** after the deploy, the Rich Menu page shows "Everyone else" as out of date until an admin presses **Republish**.

## Unreleased — Events (CEMS) on the production line

- **What:** the Events module (Central Event Management) joins the production line. It was built on `main` (#562, #565, #567, #569, #570) and moved onto the production line as `feat/events-on-prod-line`. This merges that branch into the trunk:
  - event admin (`/event-admin`) and staff check-in (`/event-checkin`);
  - the public registration page (`/events/<slug>`) with a cover image;
  - companions, QR tickets, the LINE journey and the dashboard drill-down.
- **Off unless switched on:** every route answers 404 unless `EVENTS_ENABLED=1`. Its tables are all `evt_*`, are made at startup (idempotent) only when it is on, and have no foreign keys into existing tables.
- **LINE messages to guests** also obey the Notification Center switch `events_line`, which is **off** by default.
- **deploy.ps1** now carries `EVENTS_ENABLED=1`, `EVENTS_PUBLIC_URL` and `EVENTS_LINE_DAILY_BUDGET=1000`, and the required secret `EVENTS_TICKET_ENC_KEY` (`agency-events-ticket-key`). These were set by hand on the Events canary; `--set-env-vars` replaces the whole set, so a deploy without them turned the module off and dropped the ticket key.
- **New packages:** `qrcode` (API), `jsqr` (web), and `@electric-sql/pglite` (tests only).
- **Code:** `api/src/events/`, `web/src/pages/events/`, `docs/EVENTS_MODULE.md`.

## Unreleased — Assignments: the Closer role reads only its own agencies

The owner's rule of 2026-12-10 says the Closer role alone no longer sees the whole company. Four assignment reads
still showed it every agency, and any seller's. For anyone who is not a manager (manager, admin or super_admin on
either role) they now follow the shared sight. Managers see everything, as before.

- **Assignments › Quick Auto-Assign** (`GET /auto-assign/propose`) proposes only the agencies the person may
  assign: their own, their team's if they lead one, and those with no seller yet. This is the set **Apply** accepts
  since the previous change. They are no longer offered as a seller themselves. It used to propose every active
  agency in the company. A note on the tab says so.
- **Assignments › Assignment History** (`GET /auto-assign/history`) lists only those agencies' current sellers. It
  used to list every assignment in the company. A note on the tab says so.
- **One seller's agencies** (`GET /assignments/employee/:id`) answers for that seller, the leader set on their team
  (`Team.leaderId`) and managers. Anyone else gets 403 with "You can only see your own agencies, or those of the team
  you lead." No screen calls it today.
- **An agency's assignment history** (`GET /assignments/history/:agencyId`) answers where the agency's own page
  opens: their agencies, their team's if they lead one, and the agencies of deals they are on. Otherwise it gives
  the agency page's own 403. No screen calls it today.
- **Capacity Matrix** (`GET /assignments/capacity`) is unchanged. It holds per-seller numbers (capacity, how many
  agencies) and no agency.
- The writes the owner has not decided on are not changed: releasing or restoring an employee's agencies, turning
  an employee off, and setting a capacity.
- Code: `assignableAgencyWhere` in `assignment/assignment-sight.ts`, `sellerInSight` in `assignment/assignment.rules.ts`,
  and the shared `common/customer-sight.ts`. No schema change.

## Unreleased — Who can give an agency to a seller, and to whom

Being given an agency makes it yours, so the assign route let anyone allowed to assign give any agency in the
company to anybody, themselves included. For anyone who is not a manager (manager, admin or super_admin on either
role) these now hold. Managers are unchanged: any agency, to anybody.

- **Assigning** (**Agencies › Add seller**, the **Assigned Seller** picker when adding or editing an agency): only an
  agency that is already theirs to change (assigned to them, or to their team if they are the leader set on it) or
  one that has no seller yet, such as a new agency that Online Sale hands to a seller. Being on one of an agency's
  deals does not count. Never to themselves, and only to an active seller (Sales, Closer or Online Sale). Who may
  assign at all is unchanged: Online Sale, the Closer role, admins and managers.
- **Taking a seller off** (the cross on a seller's chip): only on an agency that is theirs to change.
- **Bulk assignment** (`POST /assignments/bulk`, the spreadsheet mapping that also sets every customer's seller at
  the agency): managers and administrators only. The Closer role could call it before.
- **Quick Auto-Assign** and **set exactly these agencies** (`/auto-assign/apply`, `/auto-assign/set-exact`) keep the
  same rules for the Closer role. A proposal with any agency that is not theirs is refused whole, naming the first
  five; set-exact also refuses when it would take from the person an agency that is not the caller's.
- Refusals say why, in English: 403 for an agency that is not theirs, for assigning to themselves and for bulk;
  400 for an assignee who has left or does not sell.
- **On screen:** **Add seller** and the cross on a seller's chip show only to those who may assign. The seller picker
  of a non-manager lists active sellers and leaves out the person themselves. The **Assigned Seller** picker is
  locked, with the reason, for those who may not assign; before, they could pick a seller and saw the refusal only
  after saving.
- Code: `assignment/assignment.rules.ts` (pure rules) and `assignment/assignment-sight.ts`, which reads the shared
  agency sight (`common/customer-sight.ts`, `deals: false`). On the web, `auth/assignmentAccess.ts`. No schema change.

## Unreleased — Sellers' own customers and agencies: payments, commission, holding and recruiting leads

- **The rule** is the owner's of 2026-12-10, unchanged (see "Sellers see their own customers and agencies" below).
  It now reaches the last places that kept a rule of their own.
- **Payments, Commission, Holding follow-ups, the week card on Home and the purchased-unit picker on an office
  visit** open the same deals as the deals board. They had a narrower copy of the old rule, so the leader set on a
  team saw a teammate's deal on the board and was refused its payments, commission and holding follow-ups. Sellers
  now also see these for the deals they were added to and for their customers' other deals, as on the board. Being a
  Closer or Online Sale still opens only your own. Agency accounts are still refused. Managers see everything, as on
  the board.
- **Agencies › New Acquisition**: the Dashboard tab counts only the prospective agencies you see in the list (it
  counted the whole company's). Opening, editing, assigning, moving or filling in any step of a prospective agency
  that is not yours is refused with **This prospective agency is not yours** before anything is saved. Yours are the
  ones assigned to you or recorded by you, and your team's if you lead it. Managers see and work every one.
- **CRM 360** already showed each person only their own; it is now tested for each kind of person.
- Code: `common/deal-visibility.ts` asks `deals/deal-sight.ts`; `AcquisitionService.assertInSight`. No new table,
  column or setting.

## Unreleased — A deal's follow-up task on the right day, and it rings at its time

- **The wrong day:** the follow-up task a deal makes from its **Next follow-up** was put on the day before when the
  follow-up was set between 00:00 and 06:59 (Bangkok). The task's date is a calendar day, and it was given the
  moment in UTC. It now gets the Bangkok day.
- **No ring:** the task now carries the follow-up's **time** as well, so the reminder that rings a task at its time
  ("⏰ It is 10:00 — Follow up deal: …") rings for deal follow-ups too. It rings once, at that time. Saving the deal
  again with the same follow-up does not ring it again; moving it to another time does.
- **Existing tasks:** they are not changed in bulk. Each one is put right the next time its deal's follow-up is
  saved, moved or handed to another seller.
- Code: `deals/follow-up-task-when.rules.ts`, used by `DealsService.syncFollowUpTask`. No schema change.

## Unreleased — Commission: worked out from the Mango sales, day by day

- **Reports › Commission** has a second view for managers and admins, **From Mango sales**, beside **Deal entries**.
  Mango has no commission report, so the commission is worked out here from the Mango sales report uploaded on
  **Agencies › Agency Sales**: each booking's Price by contract × its agency's rate. The page says so, says that
  promotions and deductions that lower the basis are not taken off, and that the commission payable on a deal is
  still the entries recorded on that deal. Nobody else sees the switch, and the API refuses them.
- The rows are the current upload of each project, as Agency Sales shows them. Cancelled bookings are left out and
  counted beside the total; bookings with no agent in Mango are direct sales, counted apart with no commission.
- The agency is the one Agency Sales links the Mango agent to (by hand, or by an unambiguous name). An agent with no
  agency, or whose name two register agencies share, has no rate: it is listed as needing a link, pointing to Agency
  Sales.
- The rate is the rule a new deal starts from: the agency's contract rate, else the company default for its type
  (Company / Freelance) from the commission settings, judged on the sale's own day. An agency with no type gets no
  amount and is marked **Agency type not set** - nothing is guessed. Amounts are rounded the way a deal's entry is.
- Counted by contract date (the default), book date or transfer date; a booking with no such date yet is counted as
  such, not placed on another day. Period (This month, Last month, This year, All time or two dates), project,
  agency (or the agents not linked, or the direct sales) and a search; kept in the address.
- Shows the totals, the bookings missing a link or a rate, day by day (a chart and a table), per agency (the name
  opens the agency) and every booking with its rate, commission and due date - a week after the contract date.
- Read only: nothing is written and no History line. API: `GET /agency-sales/commission`
  (`agency-sales/sales-commission.rules.ts`). Web: `components/commission/`. No schema change.
- **Agencies › Mango Commission** (the importer for a Mango commission export, 2026-12-05) is unchanged. Mango produces
  no such export, so it has nothing to import; this view is the one fed by Mango's real report.

## Unreleased — Profile: change your own password

- **Profile** (the menu under your name) has a **Password** card with **Change password**. Type the current password,
  then the new one twice; **Show passwords** shows what was typed. Save stays off until the form is right, and says why.
- The new password needs 8 to 128 characters and must differ from the current one. Logging in still accepts the
  6-character passwords set before, so nobody is locked out.
- A wrong current password is refused with a message; you stay signed in. The route is throttled like login
  (10 tries a minute).
- A read-only account can change its own password too; it still cannot change anything else.
- An administrator viewing the app as somebody else sees no button: that would change the other person's password.
- The History gets one line, "password" changed by the person, as when an administrator resets it. The password and
  its hash are never written there.
- Other devices already signed in stay signed in until their session runs out: sessions are not stored, so there is
  nothing to end early without a new column.
- API: `POST /auth/change-password` (`auth/password.rules.ts`). Web: `components/profile/ChangePasswordCard.tsx`,
  `utils/passwordRules.ts`. No schema change.

## Unreleased — Online Pipeline and Leads: a Calendar view

- The deal board (Online Sale → Online Pipeline, and Leads) has a third view beside **Kanban** and **Table**:
  **Calendar**. It is kept in the address (`?view=calendar`, and `?month=` for another month), so a link or Back
  keeps it; the device remembers the last view as before.
- The month shows the deals the board shows with the same filters - pipeline, seller, search, labels, stages,
  dates and the rest. The server reads them through the board's own query, so the seller sight rule, the start
  date and the imported (legacy) deals apply exactly as on the board. Days are Bangkok days.
- **Plans**: the customer's appointments (not cancelled), appointments on the customer's record, and the Next Plan
  of a visit. **Follow-ups**: the deal's Next follow-up, its open tasks (private tasks only for those who may see
  them; the deal's own follow-up task is the Next follow-up, shown once) and open tasks on the customer's record.
  **Activities**: what the deal window's History says was done that day - visits, calls, notes, stage moves, edits.
  Overdue plans and follow-ups are red, by the same rules as the cards and the task list.
- Each item shows the customer, what it is and the seller's face; pressing it opens the deal, as a card does. Chips
  turn Plans, Follow-ups and Activities on and off, with their counts. A full day shows **+N more**, which opens the
  day's list. On a phone the month is a list, day by day.
- A customer's own records are shown once, under their open deal. The month reads up to the board's 2,000 deals and
  shows up to 4,000 items; past that it keeps every plan and follow-up, drops the latest activities and says so.
- `GET /deals/calendar?month=YYYY-MM` with the board's own filters. The deal window's history was split into parts
  the calendar shares (`deal-activity.ts`); the window shows the same history as before. No new table or column.

## Unreleased — Daily data warning in Thai and English

- The daily warning that the data belongs to the company now says it in **Thai and then English**, the title and
  the text alike; the button already said both. Its wording version is now `data-property-v2-2026-12-11`, so the
  acceptance records say which words were shown. Nobody is asked a second time on the day it changes.

## Unreleased — Chat with the customer from the deal window

- **Chat**, beside the customer's name in a deal's window (Online Pipeline and Leads), with the logos of the
  channels the customer writes on. Online Sale staff and managers see it - the people who use the Unified Inbox -
  and only for a customer in their sight; nobody else does.
- It opens a **small chat window** (full screen on a phone): the Unified Inbox's own chat, with its own box to
  answer, so a reply goes out exactly as it does from the Inbox, and a respond.io chat is still answered in
  respond.io. With more than one chat, a picker on top names the channel, the account they wrote to and the time
  of the last message, newest first. **Open in Inbox** opens the chat there. It refreshes as the Inbox does.
- A chat is the customer's only when the Inbox has linked it to them (WhatsApp, Facebook, Instagram, LINE,
  respond.io); nothing is guessed from a name or a number. With none, the window says **No chat with this customer
  yet** and **Open Inbox** searches the Inbox for their number.
- New route `GET /online-sale/inbox/lead/:leadId/conversations` (the Inbox's roles; Online Sale or a manager; a
  customer out of sight is "not found"). It only reads: no message is sent and Meta, LINE and respond.io are not
  asked. No new table or column.

## Unreleased — Follow-up rules: no task without a date, the 3-day online follow-up, a daily list

- **Add task** on a deal or a customer (the deal window, the customer page, a message or chat of a customer) needs
  its **follow-up date and time**, from now on, Bangkok time. The deal's task now has a time field too, and rings
  then. Other tasks keep the date optional. The deal's **Next follow-up** cannot be moved into the past; one left as
  it was can still be saved.
- The deal's one follow-up task now goes to the **deal's seller**, not to whoever saved the deal.
- **Online Pipeline: 3 days in a row.** When an online deal gets its seller (made with one, or given one on the
  deal, the customer page or Online Sale), day 1 is that day: the Next follow-up and its task move to it. The deal
  window shows **Online follow-up**: day 1, 2 and 3 (done, due today, missed, to come) and the three things to do -
  **photos / videos sent, appointment set, investment benefits explained**. Deals that already had a seller do not
  start one.
- **Follow-up report** (the General Note of an online deal): what was said, the three ticks, and the next follow-up
  (from tomorrow; the next plan day while the plan runs). It cannot be saved without the customer's **location and
  nationality**; when either is missing the report asks for it and saves it on the customer (nationality on the
  customer, location as an Address record). A day of the plan is done when a report is written on it.
- **Pattaya or Bangkok** (also BKK and the Thai spellings): the deal shows **Needs an appointment** until one is
  booked, and the report needs an appointment from today on - **Book appointment** opens the appointment form filled
  in - or a reason why there is none. "Appointment set" can be ticked only with an appointment booked.
- **Daily Follow-up List** (Notification Center → Deals & Payments): one in-app message each morning, 08:10 Bangkok
  until changed, to each seller with follow-ups today, overdue ones, or online customers in their 3-day follow-up.
  On by default; a manager can switch it off or change its time on that page. A seller with nothing due gets nothing.
- No new table or column: the plan's start is a row of the deal's History, the ticks are kept with the note.

## Unreleased — Agencies → Scores: real figures, a score you can check, management only

- **Agencies → Scores** is for managers and admins only, like All Agencies; nobody else sees the tab, and the server
  refuses its figures to anyone else.
- One **period** for all three views: **All years**, one or several **Years**, or a **From – To** range. Every figure
  is the agency's own count for that period - the same number its page and All Agencies give - so SALES, GROWTH and
  RISK are no longer "—" and agencies are no longer nearly all C.
- The **score** is plain arithmetic, no AI: visits we made 20, calls and texts 10, customers brought 20, units sold
  30, growth against the period before 10, low risk 10; A 75+, B 50+, C 25+, D below. Targets are per month (2
  visits, 4 calls, 2 customers, 1 unit) and a year asks for 12 months' worth. Click any score for the sum written out.
- **Agency Report**: top performers first with running numbers, by units sold, sales value, customers, visits, calls or
  score, company or freelance; units sold, sales value, projects, customers, calls, visits, visits to us,
  commission, the last report and the last sale; a top-ten chart and the grades chart; a star puts an agency on the
  Focus List.
- **Score Ranking**: most visited first, with how often they brought customers, we visited and called them, and the
  seller with a photo; findings (agencies falling or rising, used to sell but quiet for 30+ days, top agencies
  without a seller, bringing customers but not visited); seller performance with a chart.
- **Score List**: search, activity tags (visit, call, message, plan, brought a customer, sold, visited us) to filter
  by, grade tiles, and each part of the score beside the figure it came from.
- Every number opens the records behind it - visits, calls and texts, customers, sales, visits to us - with who did
  each and their photo; every agency name opens the agency.
- **AI Center → Agency Score** saves a month's scores with the same rule, for AI Health and AI Risk. It used to count
  visit plans only. No new table or column.
- **Date range picker** (every report that has one): a range that came from the address now shows its own dates
  under **Custom**, or lights the preset it matches, instead of always lighting **This Month**.

## Unreleased — Lead Status Quantitative Report: its own dates and search, and every number opens its deals

- **Search** (customer, phone, project, agency, seller - the board's own search) and **Show deals by / From / To**
  inside the report. They start from the board's filters and can be changed without closing it.
- **Customers, Holding, Reservation and Closed deals** at the top of the report.
- **Every number opens the deals behind it** - a seller's row, the Total line or a figure at the top: customer,
  deal no., project, stage, sales, closer and since when, newest first. A row opens the deal.

## Unreleased — Manager Report: the Agency sales team

- **Reports → Manager Report → Agency sales team** (a new tab beside **Day report**, for super admin, admin and
  manager): every seller of the agency team over the dates chosen at the top, or one person's. Headline figures,
  graphs by day, week or month, and a table with one row per seller and the team total: agencies assigned and
  worked with, we visited, visited us, calls, texts, reports missing, customers who came, customers brought by an
  agency with and without an appointment, customers who came more than once, appointments, units sold, deals not
  closed.
- The same content as the Online Pipeline's Summary report, for this team: **Customers per agency** (new
  customers registered, brought, with and without an appointment, visits, calls, sales, deals not closed),
  **Customers who came more than once**, **Appointments** (viewings, sales appointments, no-shows), **Why deals
  are not closed** (reasons and objections), **Projects** and **What to look at**.
- Every number opens the records it counts. Nothing is counted a new way: visits, calls, texts and units sold are
  the work ledger's, as KPI and the sellers' table count them; customers who came are the Reports page's;
  "brought" is the agency's answer as CRM 360 reads it. The team is the month's target list less Online Sale.
- No new table or column.

## Unreleased — Report figures: customers who came, Mango's age, on hold now, every visit counted once

- **Report strip** (Weekly Activity, CRM 360 and the other reports): **Customers** counts the people who came as
  customers (Have Customer or Old Customer); an agent who came alone, an orientation with no customer and a new
  agency are no longer counted, and its list shows the same people.
- **Deals Closed · Mango** reads only the rows booked or cancelled in the dates, says when Mango was last read per
  company, and warns when a company was not read for 12 hours. Its list shows the cancelled rooms it names.
- **Holding / Reservation** is now **On hold now**: the deal board as it is, with the time it was read, how many
  came in during the dates, and a flag on deals whose room the unit list already has as booked or sold.
- **"We visited"** (Agency Performance, Seller Report, KPI, Manager Report) also counts appointments of the
  U / V / C / B kind that took place and done ticks on the Agency Matrix. One visit on a plan, an appointment and
  a tick counts once. The Manager Report's "We visited agencies" lists them, so its numbers match the sellers' table.
- No new table or column.

## Unreleased — Online leads: rules that give a lead a seller, and the online team's figures

- **Online Leads → Rules** (managers): Off (the default), Propose only, or Automatic on arrival; the online
  team; and a person, or "share across the team", for Thai, Russian-speaking, other foreign and
  language-not-known leads. Shared leads go to whoever holds the fewest online leads of the last 30 days.
- **No seller yet → Propose sellers**: a preview of whom each lead would go to and why; untick and give.
  It goes through Assign, so the deals, the assign entry and the messages are the same as by hand.
- **Automatic on arrival**: Meta Lead Ads, WhatsApp, Facebook/Instagram, the Zoho sync and the respond.io sync
  give a fresh lead with no seller by the rules. With the rules Off nothing changes.
- **Online Dashboard → Online team**: per person over chosen days: leads, how they were given, answered in
  1 hour, contacts per lead, next plan, overdue, appointments and deals won.
- New table `app_settings` (key, JSON value), made at start-up, additive. Rule changes are in History.

## Unreleased — A refused staff save writes nothing

- **Team → Employees → Edit**: when the login or role change is refused (**You cannot change an account above
  your own role**), nothing from that save is kept. Before, the phone, department or position sent with it was
  already saved. Who may change what is the same as before.

## Unreleased — Daily warning: the data belongs to the company

- On the first visit of each day, every account sees a warning that all data in the system belongs to the
  company and may not be copied, downloaded, exported, published or passed on without permission. The app
  cannot be used until **รับทราบและยอมรับ (Acknowledge & Accept)** is pressed. The wording is the owner's, in
  Thai, and Google Translate leaves it alone.
- Once a day per account: after pressing it, refreshes, other pages and new logins that day do not ask again.
  The next day asks again; a tab left open past midnight asks over the open page, so nothing typed is lost.
  The day is Asia/Bangkok's, decided by the server, not by the device's clock.
- Each acceptance is recorded: account, day, time, IP address (as the login audit records it), browser and
  the version of the wording shown. Only the first press of a day is kept.
- "View as": the administrator at the keyboard is the one who accepts, recorded under their own account with
  the account on screen beside it. An administrator who accepted today is not asked again for "view as".
- Read-only accounts can accept it (the one write they can make). The mobile app, the LINE pages and the rest
  of the API are not blocked: only the web app's screen is.
- If the server cannot be reached, the warning is still shown; pressing it lets the person in, and the record
  is sent again later without asking a second time that day.
- New table `data_notice_acceptances`, created at startup. New routes `GET /api/data-notice/today` and
  `POST /api/data-notice/accept`. No new setting or secret.

## Unreleased — Agency Matrix search and marks, Booking for management, Grand Opening headcount

- **Agency Matrix**: a seller reads and writes only their own matrix, a closer their team's, management anybody's;
  only management changes a day that has passed. Each cell shows its letter with a tick or cross, a photo badge,
  and an amber dot when the activity was done with no plan made before it. The header has a search over agency
  name, code, phone and the words on the cells, a count of activities without a plan, and History (up to a year).
- **Booking**: management only (manager, admin, super admin), with its menu and quick links. Tabs are All Deals /
  On Hold / Sold, each with a line saying what it holds; running numbers, newest booking first.
- **Special tasks (Grand Opening)**: "People coming" on a Confirmed or Interested result; the report and Excel file
  list the agencies invited by name, with their results and how many people.
- **Office visit, existing customer**: the purchased-unit list finds the customer's units by lead, exact phone or
  exact name, Mango sales included.
- New nullable column `call_history.campaign_guest_count`, added at start-up.

## Unreleased — Sellers see their own customers and agencies

- **The rule** (owner, 2026-12-10): managers (manager, admin, super admin) see everything. Everybody else,
  Closers included, sees the customers and agencies assigned to them, those of the deals they are on, and the
  team they lead when they are the leader set on the team. Being a Closer no longer opens the whole company,
  and teammates no longer see each other's customers. Online Sale keeps every online lead, on Online Leads only.
  One server rule (`common/customer-sight.ts`) decides it everywhere.
- **Where it applies**: search, CRM 360, the home feed, meeting briefings, lookups, duplicate checks (they still
  say a number is taken, without showing whose customer it is), notes, LINE contacts, the automation timeline,
  Venio deals; every agency page and list (an agency of one of your deals opens, but only its seller, the team
  leader or a manager may change it); deals, bookings, deposits, the dashboard and Manager Report; appointments,
  gallery appointments, visits, reports and KPI, tasks and the route.
- **Gallery appointments** stay on the calendar, but another seller's customer shows as "Booked (customer
  hidden)", with the name, phone and notes blanked and no Edit.
- **Lead Registration**: a seller chooses between "Me" and "Mine and my deals" instead of "My team" and
  "In Company".
- A refusal says why (for example **This agency is not yours**). No new table, column or setting.

## Unreleased — Activity Calendar: the Overview shows everything written

- **Activity Calendar → Overview**: each row shows the date and the time. That is the planned time, or, for an
  activity planned without one, when it was done (Called / Texted / Checked in / Arrived), with the check-in,
  check-out and call times under it.
- Each row has two sections. **Plan** holds the purpose, call or text, request, note and any cancel reason.
  **Report** holds who it was done with, summary, conversation, problems, interest, outcome, next plan, next
  action and next date, with when the report was written. If nothing has been reported, the row says **No
  report yet** (in amber on a finished activity), and a chip beside the status shows ✓ Report or No report.
- The agency code, contact and phone are shown. The seller's, Closer's and booker's photos are larger, each
  with its label. The Sales and Closer filters no longer write their label over the chosen name.
- **Back keeps your place**: the Overview dates and filters, the calendar's day and view, and the All
  Appointments filters are kept in the page address. Opening an activity and pressing Back shows the same dates
  again, and a copied link opens on them.

## Unreleased — Leads board: search finds the seller, and the cards say more

- **Search** also matches the seller and the Closer, the agency (name or code) and its salesperson, and the
  customer's current name, phone and interested projects. A phone typed with spaces is one word.
- **Show deals by** means one thing per option, on the board and its report: "Any date" is came in, added,
  moved or worked on. New options: Added to the board and Worked on; "Expected close" is now "Hold ends".
- **Cards**: Today / Yesterday, "Updated x ago" from real activity, the earliest open follow-up and how late
  it is, the lead source and the journey. Columns and the list sort by last activity.
- **Deal window**: journey steps from visits and appointments, a Journey picker, meeting photos as thumbnails
  in the history, the customer's current name in the title. Activity History on the Online pipeline shows the
  online team's deals only, and can be searched by customer or deal.
- New nullable column `bookings.journey_status`, added at start-up.

## Unreleased — Manager Report: tasks done, and what each meeting says

- **Pending tasks** gets **Done in the period**, and the management team table a **Done** column; both open the
  Tasks page filtered to done.
- **Meetings** gets a **Topics & notes** column: each topic with who added it (name and photo), then the agenda
  and minutes; "Nothing written" when there is none. The search reads topics, notes and authors.

## Unreleased — Clear old overdue plans and follow-ups

- **Plans → Clear old overdue…** (managers, admins, super admins): a preview of the plans and lead follow-ups
  dated more than two months ago (the date can be changed), split by seller, with what is left alone. Nothing
  changes until it is confirmed.
- Confirming cancels those plans (the reason is written on them) and empties the lead's next follow-up date.
  The lead keeps its status and owner. **Undo** puts back the last clear, on rows nobody has changed since.
- Left alone: online leads, leads owned by Online Sale, Online Sale staff's plans, plans linked to an online
  lead or for an online customer type, and plans whose work was done (check-in, report, call or text).

## Unreleased — Agency profile: Customers Brought

- **Agency → Customers Brought** (new tab): every customer the agency brought, from its registered leads,
  office visits where it brought a customer, attended appointments and deals, one row per customer: first
  brought, last activity, visits, appointments, deals with the furthest stage, units won and value, the lead's
  state and seller, sources and a link.
- The same customer is joined by its appointment and visit, its lead, or its phone number; never by name alone,
  and a number two leads share joins neither.
- Whoever may open the agency may read it; another seller's customer shows as "Another seller's customer" with
  its dates only. "Customers brought" under History with us opens this tab.

## Unreleased — Agency: adding a new tag works, and a note in red

- **+ Tag / Edit tags** (agency page and agency card): a new tag is kept however it is entered: the new **Add**
  button, Enter, or a comma. **Save** also keeps a word still being typed; before, a new word only became a
  tag on Enter, and Save dropped it without saying so. Cancel puts the tags back as they were.
- **+ Note** (new, beside the tags): the agency's note, shown in red at the top of the agency page and of its
  card, with **Edit** and **Remove note**. It is the agency's existing Remark, so no new column. Who may change
  it is the same as for editing the agency, and the change is in the agency's history.

## Unreleased — Office visits: a Pending visit says what it still needs

- The status of an office visit that is not Completed now says what is missing, for example **Pending:
  follow-up time**, **Pending: result** or **Pending: save again to finish**, on the list, the cards, the PDF
  and the export. Since 2026-12-08 the save that finishes a report also needs the follow-up day and time, and a
  report written without them stayed Pending with no reason shown. The rule and the stored statuses are
  unchanged.

## Unreleased — Onboarding: who, what last, and a chat with the seller

- **Onboarding cards and detail** show the seller's photo, who assigned it ("Assigned by", or "Started it" for
  older onboardings), and the last activity with who did it and when.
- **Message seller** (card) and a **Chat** tab (detail): a message to the seller rings their phone and becomes
  one pending task, "Answer in the onboarding chat", until the seller replies and it is marked answered. The
  card shows the count and "Waiting for the seller".
- The phase header is a grid of tiles that wraps on a phone, each with its state and items done.
- **Tasks**: each onboarding gives its seller and participants one task, "Complete the onboarding plan", with
  the seven phases as its checklist; it closes when the onboarding completes. The 09:00 reminder opens the
  onboarding and rings, at most once a day (behind the existing "focus_agencies" switch).
- **Agency Matrix**: the agency's row shows the onboarding's phase and percent, a dot on each day items were
  done, and today as planned while it is open. **Add to plan** on the detail page puts it on the seller's plan.
- No new table or column.

## Unreleased — Agency Requests and Agency Approvals together

- **Agency Approvals** is now a tab of **Agency Requests**; both menu entries open the same page. Every row,
  on every tab, shows who asked (name and photo), who must answer (people or a group), how long it has waited
  (amber past its answer time, red at twice it; a closed one shows how long it took) and its urgency.
- **Urgency**: the highest of the priority given, the due date (past is urgent, within 2 days high) and the
  wait against the kind's answer time (support 1 day; approvals, team and materials 2; advertising 3).
- **History**: Open / Closed / All, dates, and a search that also reads each request's activity. Clicking a row
  opens its activity, with a link to the request. Approve and Send back stay on the approvals tab.
- No new table or column.

## Unreleased — Agency Inbox: agency chats in a place of their own

- **Agency → Agency Inbox** (new, decided 2026-12-10): every chat the system knows is with an agency moves
  out of the Unified Inbox into this page. It works as the Unified Inbox does: List, Pipeline, Calendar,
  Activity History, reply, notes, tasks, reminders, follow-ups and labels.
- **Who sees what**: a manager (manager, admin, super admin) sees every agency chat. A seller (Sales or
  Closer) sees the chats of their own agencies, the same agencies the agency list shows them (assigned to
  them, their team's for a team lead, or on a deal they are on), and any chat given to them. Somebody with no
  agency sees an empty list. Sales see it in their menu; Closers and managers under the Agency group.
- **Online Sale → Unified Inbox** ("Unified Inbox — Online Sales") keeps the chats with customers and
  everybody else, for Online Sale staff and managers as before. Online Sale staff no longer see agency chats
  unless the agency is theirs.
- A chat opened by its link is checked against its own inbox; another seller's agency chat is refused with
  the reason. **Assigned to** in the Agency Inbox offers the agencies' sellers and managers, and the person
  given a chat is told with a link to the Agency Inbox.
- The Pipeline templates are shared by both inboxes and still kept by Online Sale and managers; each inbox
  shows the cards of its own chats. Activity History shows the lines about each inbox's own chats.
- No new table, column or setting. After a rollback the agency chats are back in the Unified Inbox.

## Unreleased — More LINE official accounts, and their groups, in the Unified Inbox

- **Settings → LINE accounts** (managers and administrators) connects LINE official accounts such as GTG
  Agency Support, RentalGlobalTopGrop, Premiereresidence and each building's juristic office. A manager types
  each account's channel secret and access token; they are kept encrypted and never shown again. **Check**
  asks LINE whose token it is and whether its webhook points here. Each account has its own Webhook URL.
- In the Unified Inbox each account has its own tab and count, with a section (Sales, Rental, Juristic,
  Accounting, IT, HR, Online, Other; the main account is Sales), and the list filters by LINE section.
  Answers, pictures and names go through the chat's own account; the LINE switch in Notification Center
  stops these answers too.
- LINE groups and chat rooms a connected account is added to are chats: each line says who wrote it, an
  answer goes to the whole group, and a group the account has left can no longer be written to.
- The staff bot no longer answers in groups, and its groups are not kept in the Inbox (decided 2026-12-10).
- New tables `line_accounts`, `line_profiles`; new empty columns on the Inbox's chats and messages, made at
  start-up (approved 2026-12-10). Nothing is seeded and no schedule writes. After a rollback the older version
  answers in groups again and cannot answer the other accounts' chats.

## Unreleased — Agencies: the master list for management, and what each agency has done with us

- **Agencies → All Agencies** is for managers and admins only (decided 2026-12-10). Everyone else has **My
  Agencies** in its place; each agency's own page stays open to whoever looks after it. The list's CSV import
  is management's too (closers no longer have it).
- All Agencies shows, per agency, units sold, the last sale, our visits, calls and customers brought, and the
  agency's logo; each figure opens the agency on the tab that lists it. Counted the way the agency page counts.
- The agency page shows its logo, address with a map link, website, Facebook, Instagram, TikTok, LinkedIn,
  YouTube, LINE OA and group chat. **Edit details & links** changes them, logo included; a link emptied there
  is now removed. History with us adds the last sale, every project sold and the tags.
- The agency's people have a photo, their contact details, and the units each one sold with us; a person no
  deal names says "Not recorded".
- A seller given or taken off an agency shows on the list and the agency page at once. An agency with no
  seller says "Not assigned" on its page as on the list; it used to show the agency's own owner there.
  No new table or setting.

## Unreleased — Quick buttons on tasks, Sales Team Tasks, and the managers' daily report

- **Management → All tasks**: each task has quick buttons for what its status allows: **Start**, **Done**
  and, for a manager on a handed-in task, **Approve**. Done on a task assigned in Management opens its report,
  which is still handed in and approved as before. **Comment** opens the task's chat and rings the people on it.
  Each task also shows the latest that its people wrote.
- **Picking a person or searching a name** shows only that person's tasks, with that person first on each
  card. Before, a name also found tasks the person had only given out, and the cards always led with the lead.
- **The task calendar** says what kind of work each task is: Customer, Task, Call, Visit, Old customer, Sold
  or Others, from what the task records.
- **Sales → Sales Team Tasks**: the same board for the sales team. Managers see every seller's tasks, a team
  leader their team's, a seller their own.
- **Management → Make report** (managers and administrators): each manager's day — what they are on now, the
  day's tasks, meetings and appointments, calls, texts and visits — for today or an earlier day, with
  **Print / Save as PDF**. No new table, setting or secret.

## Unreleased — Summary report on the Online Pipeline

- **Online Pipeline → Summary report** (beside History) opens a printable report for a period (presets or
  from–to, at most a year), by day, week or month, for everybody or one seller. Online Sale staff see only
  their own figures; ad spend is for managers.
- Leads by source, communications and who made them, time to first entry, viewings and sales appointments,
  units won, rented and not bought, project interest and bought, ad spend per campaign with the ad's
  picture, each seller's production, why no appointment was made, and suggestions worked out from the
  figures. Each number opens the leads, appointments or deals it counts.
- A chat counts once per customer, Bangkok day and channel. A Project Visit is a viewing; the Marina office
  or an online meeting is a sales appointment. Rental appointments are not recorded anywhere, and the page
  says so. No new table or setting. New route `GET /api/online-sale/summary-report`.

## Unreleased — Tag people on a document; choose who is on the target list

- **Management → Documents → Add document**: **Tag people** (people, or a whole group) and **Must acknowledge**.
  Everybody tagged is told in the app and on LINE. A person asked sees **Acknowledge** on the document, and
  **Waiting for my acknowledgement** above the list shows only theirs. Each document shows **x of y acknowledged**;
  the author and management see who has, with the time, and who has not yet.
- Reminders at 10:00 on day 1, 3 and 7 after being asked, one message a person, until they acknowledge. Both
  messages have their own switch in the Notification Center (**Tagged on a Document**, **Document Not
  Acknowledged**). Taking somebody off a document keeps the record of it.
- **Manager Report → Targets → Set targets**: **Remove** takes a seller off the target list and **Add to the
  target list** puts anybody with a login on it, from the month shown on. A removed seller is out of the report's
  targets, totals and sellers' table; earlier months and the targets saved for them are not changed, and they can
  be added back at any time.
- New tables `company_document_tags` and `target_list_entries`, and the column `company_documents.require_ack`,
  made at start-up (approved 2026-12-10). No existing row is changed.

## Unreleased — Seller faces on the reports, calls per seller, the day's activity on CRM 360

- **Manager Report → Units sold** shows the seller and the closer, each with their face and named which is
  which. The closer comes from our own deal for the room; Mango and Booking name none, so a room without one
  says "Not recorded".
- Every seller column of the **Manager Report** shows faces: calls, phone log, visits, by seller, agencies,
  deals, photo reports and online leads. So do the visit lists that CRM 360 opens, "New agencies" included.
- **Manager Report → Calls**: a card for each seller beside the figures shows calls, texts, the ones without
  a report, calls planned and the phone log, and every number opens its calls. A **Source** icon shows where
  the person on the line came from, and **Via** shows what the call or text was made on (LINE, WhatsApp,
  Mobile ...). The section has its own From / To, and its search finds customers and salespeople.
- **Manager Report → Visitors**: "Agencies we visited" sits beside "Agencies that visited us", with the
  visits, the reports keyed in, the photos and who keyed them. The first box also shows who met each agency.
- **CRM 360**: agency names in the agency lanes are bigger and bold. TOTAL VISITORS splits into agency +
  customer, agency alone, walk-in and old customer, each opening its visits.
- **CRM 360 → Activity of the day** (under Holding / Reservation): every seller's agency visits, calls,
  texts, office visits, meetings and reports of one day, today unless another day is picked, with search and
  a filter by type; each row opens its record. Managers only (`GET /api/dashboard/activity-day`). No new
  table or setting.

## Unreleased — Online Leads: contacts, the wait for a seller, appointments and history

- Every row of **Online Sale → Online Leads** says how many times we contacted the customer (calls, visits,
  logged contacts and Zoho calls and meetings once each; WhatsApp, Unified Inbox and respond.io chats once a day; a
  note is not a contact), whether they came to an appointment or have one booked, and the next plan on the
  calendar with its day, what and who.
- Under the seller: automatic or manual and by whom, and how long after the customer wrote the seller was
  given. A lead without a seller says how long it has been waiting. A seller copied from Zoho or respond.io
  has no time on record, and the row says so.
- **History** on each row opens everything that happened with the customer, newest first: each contact with
  its words, each day of chat, the appointments and every change of seller.
- The last contact now also counts answers written in the Unified Inbox (Facebook, Instagram, LINE) and calls
  of the phone log that were logged against the customer.
- No new table, setting or secret. New route `GET /api/online-sale/leads/:id/history`.

## 2026-12-10 — respond.io's pictures in the Unified Inbox (`agency-care-01521-vef`)

- Pictures and files that respond.io keeps in its Amazon S3 bucket now open in the Inbox's chats. Only that
  one bucket is read, over HTTPS, without redirects and within the usual size limit. No new setting.

## 2026-12-10 — respond.io's chats in the Unified Inbox (`agency-care-01519-duh`)

- **Online Sale → Unified Inbox** shows the chats customers have with us in respond.io: Facebook, Instagram,
  LINE, WhatsApp, TikTok, Telegram and website chat, each with the Page or account they wrote to. E-mail stays
  in Conversations. Everybody who opens the Inbox sees them; Conversations is for managers.
- respond.io is read every 15 minutes, and the page says when that was and how many contacts are still to
  come. The chats are **read-only** here: answers are written in respond.io and then show in the Inbox.
- Notes, tasks, reminders, follow-ups, labels, the assigned person and the boards work as in every chat, and
  stay in Agency Care. A chat closed in respond.io, marked spam or test, or a week old starts out Resolved; one
  that somebody resolved or deleted here comes back when the customer writes again.
- Automatic replies, broadcasts and AI agents are shown by that name and do not count as our answer.
- Pictures and files open when they are on respond.io's or Meta's own file hosts; the log names any other host.
- `RESPONDIO_HIDDEN=true` takes these chats off the Inbox too. No new table, setting or secret. The chats are
  made when somebody opens the Inbox, never by a schedule, so a canary writes none. After a rollback the older
  version lists them without their messages and refuses to answer them.

## Unreleased — Link a WhatsApp account Meta gives no status for

- **Settings → Meta → Receive messages**: a WhatsApp account that shows **Could not check** can be linked and
  unlinked. When Meta accepts the change but still gives no status, the row says **Link accepted**: send the
  account a message to check. A Page still needs its status first, so that its Lead Ads are kept.
- One account without an answer holds the section up for 12 seconds, not 30.

## Unreleased — City, country and first web page from Zoho

- **A customer from Zoho** shows the **City**, **Country** and **First web page** Zoho has, in Customer
  Details and on the Zoho tab. New and changed leads bring them with the sync and the webhook; a joined
  Zoho record keeps them with its link, so Undo removes them too.
- **Settings → Zoho CRM → Fill existing leads** (administrators) saves them once for the leads already
  here. It creates and edits no customer, writes nothing to Zoho, and can be run again.
- A city or country Zoho worked out from a website visitor's IP address is left out; only the page is
  kept, without its query string. The IP address and browser position are still not read.
- If Zoho refuses these fields the leads arrive without them, and the sync page says so.

## Unreleased — Reports that open, chat on an activity, follow-ups that ring, respond.io

- **Reports**: numbers on the Dashboard and the Manager Report open the records they count, with search and
  what the seller wrote. A finished activity without a report has a red **Report missing** mark.
- **One count of the work** for the Manager Report, KPI, Agency Performance and the new **Seller Report**.
  Call and Text are two categories, in both directions. Calls come from the phone log, texts from activities.
- **Rooms**: sold from Mango, held or given up from Booking, with project, room, size, price and seller.
- **Targets** for a team or one person, with what each target means.
- **Chat** on every activity, office visit and task; an activity and its task share one chat. People can be
  tagged and a message can become a task.
- **Follow-up**: a report on an open activity needs a next step, a date from tomorrow on and a time. It becomes
  a plan and a task, rings at that time, and is **Pending follow-up** until it is reported. Apps that send a
  report without one are refused, the separate mobile app included, until it is updated.
- **Management**: one search box and two dates, calendar and pipeline views, a feed of sales meetings on
  Company News, and who uploaded each rule.
- **My task plan**, tasks only you and the manager above you can see, and **Sellers' tasks** by name and period.
- **Online Leads**: leads and messages are two sections, with search, dates, seller and source.
- **respond.io** is shown again and read every 15 minutes; nothing is sent to it. A contact in a customer stage
  whom nobody matches becomes a customer (`RESPONDIO_CREATE_LEADS`). `RESPONDIO_SYNC_DISABLED=true` stops it.
- **Deploy**: optional secrets for Web Push (`agency-vapid-public-key`, `agency-vapid-private-key`) and for
  respond.io's webhooks (`agency-respondio-webhook-keys`). Without the first two, nothing rings while the app
  is closed.

## Unreleased — Zoho webhook reads what Zoho really sends

- The Zoho webhook (`POST /api/integrations/zoho/webhook`) reads its fields from form-data, form-encoded
  or JSON, whatever the request is labelled. Before, form-data, and JSON labelled as a form (which is how
  a Zoho CRM webhook has been seen to arrive), were refused with 401 although the secret was right.
- The log says whether a refused call had a wrong secret or none, and how its body was labelled.
- **Settings → Zoho CRM**: the steps for Zoho follow its current screens (Body → Form-Data, "Repeat this
  workflow whenever a lead is edited"). The webhook and the rule were made in Zoho on 2026-12-08; until
  then Zoho had never called.

## Unreleased — Your Performance This Week opens

- **Home > Your Performance This Week**: every figure opens the list it counts (last 7 days), and every
  row opens its record. Back returns to the list.
- **Deal** counts the deals on the board. It counted the old Deal tab of a customer, so it showed 0.
- **General Note, New Customer and Deal** were the whole company's for everybody. Managers and admins
  still see everyone's; anybody else now sees their own, as on the Customers and Leads pages.

## Unreleased — Special tasks in the menu

- **Special tasks** is a menu entry: in the sales menu after My Day & Tasks, and under **Activity** for
  closers, managers and admins. Before, the only way in was the button on the Call Log, which sales
  and closers do not have. Staff, read-only and agency logins, who cannot open the page, do not see it.
- A page with a menu entry of its own lights only that entry. Online Pipeline, for example, no longer
  lights Online Leads as well.

## 2026-12-07 — Special Task: Grand Opening LOVE IT SHOWROOM call list

- **Call Log > Special tasks** (was Invite campaigns): an event is a Special Task / Event Campaign.
  A manager lists the **customers to call** - from the CRM, pasted from Excel (name, phone,
  salesperson code), or every customer of the chosen salespeople - each assigned to a salesperson,
  and can reassign or take one off the list.
- **Every call attempt is kept**: the salesperson presses **Record call** on their customer and says
  how it went (Called / No Answer / Busy / Invalid Number / Call Back), the invitation result
  (Confirmed / Interested / Declined / Pending), a remark and the time. Attempts are calls on the
  Call Log too, and a call from the phone can still be tagged afterwards. The maker or a manager can
  correct an attempt; nothing is deleted.
- **Dashboard**: customers assigned, contacted, call attempts, successful contacts, confirmed,
  interested, declined, pending follow-ups and contact completion % - each customer counted once,
  by the newest result. **Sales performance** per salesperson with the same figures; clicking one
  opens their customers and every attempt.
- **Filters**: event, sales employee, call dates, call status, invitation result. **Excel**: summary,
  sales performance, customers, and the full call history per customer.
- **Who sees what**: admins and managers everything; Agency Support Managers and Businessmen read
  every report; a closer their team; a salesperson their own customers; other roles nothing.
- Answers saved before (Will come / Maybe / Won't come / Call back later) read as Confirmed /
  Interested / Declined / Pending; nothing stored is rewritten.

## Unreleased — Whole groups in one pick; Add task asks for a type and a comment

- **New meeting > Add a whole group**: Everyone, Management, All sales team, each department, each
  team and each position, with how many people each adds. Picking one adds its people to whoever is
  already chosen; anyone can still be taken out one by one. Management means the same people as
  everywhere else (manager logins, Agency Support Managers, Businessmen); the sales team is sales,
  closers and online sale. The groups are for staff only - an external agency login cannot read them.
- **Add task** now asks for the **Type of task** (the same list as the Tasks page: call, visit agency
  office, invitation for party or event ...) and has a **Comment / details** box, also on a deal's
  task. Several people on one task, as before, plus the same **Add a whole group** picker.

## Unreleased — Invite campaigns: calls inviting people to an event, and who called whom

- **Call Log > Invite campaigns** (new): a manager starts a campaign - for example "Grand Opening -
  LOVE IT SHOWROOM" - with its days, and closes it when it is over.
- **Sales say what a call was for**: *Log a call* and an agency's **Call** button ask "What was this
  call for?" (an ordinary call, or an open campaign) and "What did they say?" (Will come / Maybe /
  Won't come / Call back later). Calls that came from the phones can be put in a campaign afterwards:
  open the call on the Call Log. Only the person who made the call, or a manager, can.
- **The report**: calls, agencies or people reached, and how many will come, per salesperson and in
  total - each agency counted once, by its latest answer. Every figure and every salesperson lists the
  calls behind it, each with the agency or customer (one click to open), the number, the answer and
  the note. Sales see their own calls; managers see everyone's. Export to CSV.

## Unreleased — Good morning popup: everything opens, and Back comes back

- **Every row of the Good morning popup opens something.** A row used to be clickable only when it
  held a single notification, so groups like "New lead created ×6" did nothing. Now a group with one
  place to go opens it straight away (the overdue reminders open the overdue list); a group whose
  notifications go to different places unfolds, and each one opens its own page. A notification with
  no page of its own opens the Notifications list.
- **Back brings the popup back**, on the page it was on, with the same group still unfolded. Closing
  it with "Got it" ends that: Back then just goes back. Nothing is marked read either way.

## Unreleased — Mango commission: export from Mango, import here, every agency day by day

- **Agencies > Mango Commission** (managers and admins): export the commission report from Mango and
  import it — each day, or a week or month at a time. The file is read and shown first: which column
  was read as the date, the amount, the agent and the rest (change any of them; the choice is
  remembered), what it adds up to and whether that agrees with the file's own total, which Mango
  agents are which agencies, and what it replaces. Lines with an amount that cannot be read are listed
  with their amount and left out, never dropped silently.
- **Importing days already imported replaces them**, so a day imported twice is counted once. The
  newest import can be undone; what it replaced counts again.
- **Day by day**: commission per day across every agency (open a day for its agencies), totals per
  agency for the period, and the Mango agents not yet linked to an agency — linked on Agency Sales,
  after which their commission counts for the agency, the lines already imported included.
- **Every agency**: its **Commission** tab shows its Mango commission month by month and day by day,
  with every line; the **agency list** has a Mango commission column (and a line on the phone card).
- Reads Mango's own ".xls" (an HTML table), a real .xlsx, or a CSV; English or Thai headings; Thai
  Buddhist years; minus amounts in brackets.

## Unreleased — Agencies: General Request Support, and task / visit / call on every agency

- **Agency Requests** has a fourth tab, **General Request Support**: anything asked for on an agency's
  behalf that is not advertising or marketing materials. **New request** asks for one (pick the agency,
  the people or team it goes to, priority); each is a help request of the new category
  *General Request Support*, so it reaches the usual handlers with the usual response time and opens on
  Help Requests to be worked. The **All** tab lists them with the other two kinds.
- **Agencies** and **My agencies**: three buttons on every agency, row and phone card — **Task** (the
  task form on that agency), **Visit** (Add Visit with the agency filled in) and **Call** (dial the
  agency's number, then save how it went and what was said; it counts as a call with that agency).
- A call logged by hand now keeps **what was said** (it was sent and dropped).

## Unreleased — Holding: faces, the deadline, why, follow-ups, the team, sold or cancelled

- **Bookings > Holding**, "On hold now": each deal shows the **seller's and closer's faces**, its
  **deadline** (the deal's expiry date) as days left / due today / days over — deals past it first, and
  a count of how many are past it — **why it is still on hold**, and **how many follow-ups** with the
  customer and with the agency (recorded ones plus calls logged with them since it went on hold), with
  the size of the team conversation.
- **Follow up** opens the hold: big faces; set the deadline; write why it is still on hold (who wrote it
  and when is kept); record a follow-up with the customer or the agency (call, LINE, meeting, email);
  the list of follow-ups; the **team conversation** (the deal's own thread, which tells the people in
  it); **Mark as sold** (opens the deal's Convert to Sold) or **Cancel…** with a required reason.
- **Left the hold in the last 30 days**: how many were sold and cancelled, and for each cancelled deal
  **why** — read from the deal's stage history, so it does not matter which screen moved it.

## Unreleased — Meetings: everybody's agenda, tagged people, the Monday reminders and the week

- **Agenda from the team** on every meeting: anybody signed in (sellers too) adds a topic, chooses
  the **department** it is for (Sales, Agency, Marketing, Management, Admin & HR, Finance, Other) and,
  if it is about one, the **agency**. Topics are grouped by department with the face and name of who
  added each and when; the person who added a topic (or a manager) can edit or remove it.
- **Tag people**: each person added to a meeting still to come is **rung** and gets a **task** for it
  on their list and calendar, at the meeting's day and time (the task's time rings them again). If the
  meeting moves, their tasks move; a person taken off has their task cancelled with the reason.
- **Monday meeting reminders** (switch: "Monday Meeting Agenda"): Friday 09:00 the Monday meeting is
  made if nobody has, and each manager without a topic on it gets a task due Saturday 17:00 and is
  rung; Saturday 10:00 is the last reminder. The task closes by itself when they add a topic.
- **Plan next week** (switch: "Plan Next Week"): Friday 09:00 each seller with nothing planned for next
  week gets a task (visits, calls, materials, customers to follow up) due Saturday 17:00; Saturday 10:00
  closes it for those who planned and rings the others.
- **The week on the Monday meeting**: last week's bookings (with value; each opens the deal), agency
  visits done / planned by seller, office visits, calls and new leads by type — each opens its list —
  and **this week's agency plans** by seller with their agencies, purposes and focus; a plan opens it.
  On other meetings: "Show this week's agency plans and last week's figures".

## Unreleased — An activity opens, and people can talk about it

- **Activity history** (the History button and the clock icon on every page) and the **full audit
  log**: an entry opens the activity — what changed from what to what, the record it was on
  (**Open the record**), and a **conversation**. A comment tells the person who did it.
- **Replies reach the conversation**: a comment on an activity now also tells everybody who wrote in
  it before (it used to tell only the person who did it, so their answer told nobody). The message
  after posting says who was told.
- **"New comment on your activity" opens it**: the notification went to `/`, which redirects by role
  and lost the item, so it opened nothing. It now opens the activity on Home.

## Unreleased — Tasks reach everybody on them: calendar, matrix, repeats, a time

- **Everybody on a task sees it**: a task with several people was on the calendar, Sale Plan, Home
  and the seller's figures of the responsible person only. It is now on each of theirs.
- **Agency Matrix**: a task under an agency is on the matrix of everybody on it, on its due day, as
  its type (call, visit, visit us, bring a customer, event); the agency row appears even when the
  agency is not assigned to that seller. Clicking it opens the task.
- **Add task** (agency, customer and deal pages, Home): details, **an agency** (when the task is not
  already on one), **several people with their faces** (the first is responsible), priority, **a time**
  and **repeats** (every day or every week, until a day).
- **Management > Assign task**: a step **"Does it repeat? At what time?"** — once, every day, every
  week or chosen days, until a day (at most 260). Each day is its own task, so it can be done, moved or
  cancelled on its own. The task page shows the time and how it repeats.
- **At the time set on a task**, everybody on it is rung (once), between 07:00 and 21:55. It can be
  switched off in Notification settings ("Task Time Reached").
- **Home, Overdue Tasks**: **Select** to tick tasks (or all), then **Done** or **Cancel…** with a
  reason. A task this person may not close is refused and said so.

## Unreleased — The task as one place: open, edit, talk, ring

- **Every task list opens the task**: Home's Overdue Tasks rows, a task's title on My Day & Tasks, and
  each Pending Reply (which opens what it is about and stops being pending). A Leaderboard name shows
  that person's activity in the feed.
- **The task page** (`/management/tasks/:id`) now shows the people on the task with big photos and who
  gave it; **Followed up N times** (reminders), the number of messages, and **who is still waiting to
  answer** (with their faces and since when); the **customer or agency** it is about with a call
  button; **Edit details** (title, details, due date, priority, customer) and **Move to** the statuses
  this task may go to — the same rules as the Tasks page; and the **History**: every change, who made
  it and when.
- **@ in the conversation**: type `@` (or press the @ button) to ask somebody by name. They are told
  ("needs your answer"), may open and answer the task even if it is not theirs, and the line shows
  who was asked.
- **Ringing**: a task given to you, a reminder about one and being asked with @ ring like a telephone
  on the screen and stay until **Answer** or **Later**; other notifications keep the short beep. The
  @ notification can be switched off in Notification settings ("Asked on a Task (@)").

## Unreleased — Wrong data and filters that did nothing

- **Home, Activity Feed**: a card from a customer record (a conversation, deal, quotation, sales
  order…) said "Item not found" when opened. It now opens, with who wrote it, the record's fields and a
  link to the right Customer 360 tab. The Zoho / Meta import bookkeeping (owner sync, lead source) is
  no longer listed under "All".
- **Activity Feed by person**: a **Person** picker shows one person's activity, filtered in every
  source (tasks, visit reports, bookings, office visits, check-ins, audit, announcements, records).
- **Agency Performance by seller**: the figures were wrong because a seller's name was searched as
  text across the seller, the closer and the agency's assigned seller. A **Seller** picker (or typing
  exactly one person's name) now counts the deals that person sold: the booking's seller, the lead's
  owner, or the imported seller name. The caption says which; the deal list follows the same rule.
- **Office Visits**: Date, Customer, Sales and Type looked blank (vertically centred beside long
  reports). Cells are top-aligned, the text columns have real widths, reports clamp at six lines, and
  the sellers' faces are bigger.
- **Sale Plan**: Key Activity could not find customer, office visit, visit us or bring customer.
  Every activity now carries all its keys, office visits are included, the Status list is the
  statuses really present, the filters have **Select all / Unselect all**, and a **search box** finds
  any agency, customer, person, topic or note (rows without a match are hidden, matches expanded).
  An office visit opens on the Office Visits page.
- **Holding / Reservation**: project, room, type and value came from text fields the deal editor does
  not write; they now fall back to the picked units (value marked * when it is the list price). "On
  hold since" is the move into the bucket from the stage history. A room already sold or booked is
  flagged **Room gone**. Sales and closer show with their photos. A lead update no longer pulls a won or
  lost deal back into the bucket.
- **Booking quotations**: a quotation without the documented `createdAt` field was dropped from the
  day; its time is read from `created_at` or the quotation date as well.

## Unreleased — My Day and Tasks on one page; every figure opens its data

- **My Day & Tasks** (`/tasks`): one page with **Today**, **Tasks** and **Follow-ups** tabs. Today is
  My Day as it was (person picker, dates, appointments, routine visits and calls, office visit reports,
  and the management Tasks and Meetings below). The tab is in the address (`?tab=`).
- The page opens on Today; a link that filters tasks (`?status=`) opens Tasks; HR and Marketing, who
  have no field day, open on Tasks.
- `/my-day` (notifications, reminders, the LINE menu, bookmarks) opens the Today tab; `?legacy=1`
  shows the old page. The manager and sales menus have one entry, **My Day & Tasks**; HR and Marketing
  keep **Task**.
- **Every figure opens what it counts**: the task figures (Pending, In Progress, Done, Overdue) sit
  above the tabs and open the Tasks tab filtered; on Today, Visits & calls done, Appointments today,
  Office visit reports to write, Tasks (late) and Meetings scroll to their lists; this month's visits
  open Visits for the person being viewed (was the Office Visits summary, a sales-only address).
- Overdue-task reminders and Home's "See All" open the overdue tasks; Home's Task button and Activity
  Plan's "All tasks" open the Tasks tab.

## Unreleased — My Day: Tasks and Meetings for management

- Lennie's My Day was empty: it lists visit plans, office visits and gallery appointments, and a person
  who runs the business has no visit plans. For **management** (role manager / admin / super_admin, or
  position Businessman / Agency Support Manager — the rule that already says who manages Meetings and
  Documents) My Day now also shows:
  - **Tasks**: their Management-board tasks, open and due by the end of the range (late first, with the
    days late), plus those finished in the range. Not the automatic call / report reminders.
  - **Meetings**: meetings in the range they attend or recorded.
- A row opens the task or the meeting. The header reads "Management" instead of "Sales".
- Someone else may open a manager's day (a closer, for their team) and sees the meetings, but the task
  list only if they could open those tasks: the person themself or a manager / admin / super_admin.
- Everyone else's My Day is unchanged, with no extra query.

## 2026-12-04 (revision 01484, PR #494) — Zoho: leads in real time (webhook)

- New public endpoint `POST /api/integrations/zoho/webhook`: a Zoho **Workflow Rule** (Lead created or
  edited) calls it with the record id, and the lead reaches Agency Care in seconds instead of within 30
  minutes. Only the id is used: the lead is read again from Zoho with the read-only token and applied with
  the 30-minute sync's own rules (new → Online Lead, one match → joined, unsure → review, already here →
  blanks filled). The 30-minute sync stays on as the backstop.
- Closed until the secret `agency-zoho-webhook-secret` (`ZOHO_WEBHOOK_SECRET`) exists; Zoho sends it as a
  `secret` parameter or `X-Webhook-Secret` header. Obeys `ZOHO_SYNC_DISABLED` and the sync switch.
- Settings → Zoho CRM shows whether it is set up, the address to paste into Zoho and the steps.

## 2026-12-03 (revision 01480, PR #492; PR #493 follows) — Office Visit: Old Customer report

- PR #493: in the purchased-unit picker a deal with no project shows "Interested: …" (its projects of
  interest, marked as such) instead of "Project not recorded".
- **Office Visit → Walk-in Customer → Old Customer** now opens an **Existing Customer Visit Report**:
  the customer's **purchased unit** (searchable by customer name, phone, project or unit; shows project,
  unit and property type), **Purpose of Visit** (several; "Other" asks for text), a mandatory **Visit
  Report**, and **Follow-up Required** (Yes → details, responsible person, date). New Customer is unchanged.
- Stored on the office visit itself: the unit is the visit's linked deal (`booking_id`, which also files
  the visit under that deal's customer), the report is `note`, the follow-up is the Next Plan
  (`next_action` / `next_visit_date`). Four new columns: `customer_purposes`, `customer_purpose_other`,
  `follow_up_required`, `follow_up_responsible_id`.
- **Office Visits report**: filters for New / Old, visit purpose, purchased project and unit; old-customer
  purpose counts; the unit shows under Deal (screen and PDF). Customer 360 → Office Visit Reports shows the
  same fields.

## 2026-12-03 (revision 01476, PR #489)

### Dashboard
- The "Today" card is titled **Plan of today for Sales**; stat-card labels are larger (16px / 13px).
- **New Lead Registered** list shows the **Agency** that brought each customer and its **Photo Evidence**.
- **Seller Performance**: every "done / planned" figure opens the plans it counts (each marked done
  or not, a row opens the report); the Agency figure opens the agencies assigned.

### Agencies
- **Agency Performance**: a running **No.** per agency with the count beside the Grand Total, and an
  **"Agency brought customers, not sold"** filter.
- **Agency Requests** moved under the Agency menu group.
- **Agency Approvals**: a **manager** can now approve / send back (was admin and super admin only).
- A new request from Agency Approvals can carry pictures and files (attached to each person's task).

### Other
- New meeting: files can be attached on the form.
- CRM 360 report summary: **Edit report** opens the office-visit edit form.
- Mobile top bar no longer overlaps the menu button and the role switch.
- Data: 29 open Management tasks originally due before 2026-10-01 were marked Completed (backup
  table `task_bulk_close_20261203`).

## 2026-08 (revisions 00593 → 00652)

### Lead Status / Deals (multi-assignee)
- A deal now appears in the Lead Status board of **every** assigned Sales/Closer (derived from the linked lead's `ownerIds`/`closerIds`), not just the deal's single owner. Applies to the board, Owner filter, report, and closed deals.
- Deal cards + list show an **avatar stack** of all assignees (Sales blue, Closers green) with `+N` overflow and a hover tooltip listing everyone.
- Auto lead→deal creation now bypasses the agency-profile gate (`_system`) so a registered lead always reaches Lead Status.
- Added robust User↔Employee matching + `[HR59]` diagnostics for assignment resolution.

### Call Log (SureMDM)
- New Call Log page + `CallHistory` model; confirmed real SureMDM API (`POST /api/device`, `GET /api/calllog/{DeviceID}`, ApiKey+Basic auth).
- Number → matched to existing Agency/Customer; filters, pagination (100/page), CSV export.
- **Hourly auto-sync** 08:00–16:00 (Bangkok) via `@Cron`.

### LINE / Notifications
- **LINE Checker** page (Communication) — one-shot health of every send condition (token/bot, quota, linked/reachable staff) + send test + message-sending report (PDF/Excel export).
- Broadcast "0 sent" now returns a precise diagnosis (wrong audience vs. nobody-linked vs. quota).
- Fixed LINE not sending — the channel token had been saved as the literal placeholder `<token>`; set the real token (validated against LINE `bot/info`).
- Fixed scheduled reports not firing — set `min-instances=1` so in-process crons run.

### Promotions
- **End date optional** ("until further notice") — never auto-expires; card shows "Ongoing".
- Added free-text fields: Promotion Period & Eligibility, Details, Payment Terms, Price Inclusions, Selling Points, Key Message, Sales Script, Artwork Copy.
- Fixed "Applicable Projects" label overlapping "All projects".

### Reports / Exports
- PDF exports are now readable in dark theme (forces light surfaces + dark text on the clone); status chips render as readable colored outline pills.
- Site Visit Report: date filter now updates the list; CSV includes the combined summary/notes.

### CRM / Platform
- **Customer Title** field (Mr./Mrs./Miss/Mx.) across the platform (baked into the display name).
- Help Requests: image attachments open a zoomable **lightbox**; CSV includes issue details; floating **Help balloon** for quick access.
- Office Visit type redesign (Old Customer / Agency with Appt / Agency without Appt / Online) + auto-lead.
- Register Contact: phone no longer mandatory; Title dropdown; agency name/code separation.
- Add Employee: pull from existing user; fixed FK 500 on empty optional FKs.
- Prepared **Mango ERP** integration (service + RE bases, probe tool, inbound+outbound; inert until env set).

## Earlier (git history highlights)
- Task Assignment workflow: mandatory execution report + Agency Support can assign + status labels.
- Office Visit: multi-select Visit Type; "Meet Management" type; Convert Lead → Customer Visit.
- Deals Kanban module (Booking extended into a deal pipeline, 4 phases).
- Workflow Automation Engine (WF1-14); Advertising Support Request; Price List / Units inventory; Compliance engine.

_For the authoritative history, see `git log`._
