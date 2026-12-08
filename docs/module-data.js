/**
 * The menu, its destinations and what each one is for — the single source both books use.
 *
 * Split out of build-module-reference.js on 2026-10-27 so the role manuals read the SAME
 * descriptions as the Module Reference. Two copies of this list would disagree within a month, and
 * the reader would have no way to tell which book was wrong.
 *
 * Shape: ['Group label', 'slug', 'group blurb', [ ['Label', '/path', 'description', 'access rule?'] ]]
 *
 * Descriptions are taken from what each page states on screen, so neither book can describe
 * behaviour the application does not have. Adding a destination to the menu without adding it here
 * fails api/test/web/manual-covers-the-menu.spec.ts.
 */
const GROUPS = [
  ['Overview', 'overview', 'Everyone sees this group.', [
    ['Home', '/home', 'Your team\'s activity feed - notes, tasks, deals and visits - filtered by type, by search words or by date, over Today, 7 days or This month. <b>Your Performance This Week</b> counts the last 7 days; click a figure for the list behind it, and a row to open the record. General Note, New Customer and Deal are everyone&apos;s for managers and admins and your own for anybody else; Activity and Task are always your own.', ''],
    ['Employee Chat', '/chat', 'Internal staff messaging — direct and group conversations, search across both people and messages, and an in-app notification for each new message. The people list shows every active internal account; agency accounts are excluded.', ''],
    ['Dashboard', '/dashboard', 'Four sections: Daily Activity Compliance, Plan vs Actual, Seller Performance and Who&apos;s Working Today. <b>Live now</b> is a current snapshot and is deliberately not affected by the date range above it.', ''],
    ['Management', '/management', 'The management queue in four tabs: Due today, Due soon (within 2 days), Overdue, and Waiting for approval.', 'Managers only'],
    ['Company News', '/news', 'Company announcements, with comments. The author, or an Admin, can edit an announcement and add or remove its files after it is published, without sending it again.', ''],
    ['Rules &amp; Regulations', '/regulations', 'The company rule book.', ''],
  ]],
  ['Sales', 'sales', 'Everything from a new lead to a closed deal, and the money that follows it.', [
    ['Lead Registration', '/customers', 'Register and maintain customer leads. A GPS reference point is required.', ''],
    ['Activity Calendar', '/appointments', 'The appointment calendar. Every appointment carries a category (Project Presentation, Training, Follow-up, Walk In Customer and some forty others) and can be filtered by status, seller, agency, category or search word.', ''],
    ['Leads', '/deals', 'The deal pipeline of the Sales team as a Kanban board, one column per stage. Each card shows the seller by photo and the latest seller report: what was last written on an office visit, a follow-up, a hold, a note or a conversation. Online deals are on their own board, Online Sale › Online Pipeline.', ''],
    ['Booking', '/bookings', 'One page, three tabs. <b>Bookings</b>: bookings grouped by deal stage; arriving from the Price List with a unit chosen pre-fills the unit and its price. <b>Holding</b> (/bookings/holding): units held for a customer, what was paid and how long is left. <b>Sold Deals</b> (/bookings/sold): deals that have closed, checked against Mango. The old addresses /holdings and /closed-deals open the matching tab.', ''],
    ['Payments', '/payments', 'Customer payment schedules. Agency deposits stay on Deposit Tracking.', ''],
    ['Commission', '/commissions', 'Commission per deal and per recipient, with the basis it was calculated on and its status.', 'Admin only'],
    ['Deposit Tracking', '/deposits', 'Agency deposits and the chase: Deposit, Status, Risk, Overdue (days) and Last Follow-up, with a LINE follow-up that can be sent from the row. Customer payment schedules live on Payments instead.', ''],
    ['Sale Assessment', '/sale-assessments', 'Rate a customer or an agency you have worked with, with their history alongside — looking at that history first is what the page is for.', ''],
    ['Complaint Management', '/help-requests?category=complaint', 'The complaint queue. <b>Over SLA</b> counts open complaints past their deadline in clock time, not working hours.', ''],
    ['Assessment Dashboard', '/assessment-dashboard', 'Every average is shown with the number of ratings behind it, because a 5.00 from a single rating says far less than a 4.2 from forty.', ''],
  ]],
  ['Online Sale', 'online', 'Online Sale staff (by position) and managers and above (owner, 27 Nov 2026). Every online lead from Zoho, Facebook and Instagram Lead Ads and WhatsApp, in one queue.', [
    ['Online Leads', '/online-sale', 'The online-lead queue: No seller yet, Mine, Due, Overdue and All, filtered by where each lead came from. Tick leads and Assign them to a Sales, Closer or Online Sale person, who gets one message listing them (LINE or in-app, as they chose). Contacted records how the customer was reached and the next follow-up. A new online lead must be answered within 1 hour (09:00–18:00): its seller, or Online Sale staff while it has none, is reminded when the hour comes, and managers are told an hour later.', ''],
    ['Online Dashboard', '/online-sale/dashboard', 'Online leads for the last 7, 30 or 90 days by where they came from and by day: how many have a seller, how many became a viewing or a deal, the backlog with no seller, and the share answered within 1 hour (only leads that had the target; the November Zoho import is history). Each number opens its leads.', ''],
    ['Online Pipeline', '/online-sale/pipeline', 'The deal board for online deals only - every deal whose lead source is Online (respond.io, Facebook / Instagram, WhatsApp, Zoho, the website), with the same stages, filters and totals as Leads. Leads (the Sales team board) no longer shows these deals, so each team works its own pipeline. Managers switch between the two boards with Sales team / Online at the top.', ''],
  ]],
  ['Agency', 'agencies', 'The agencies that bring customers - who they are, who looks after them, and how they are brought on.', [
    ['Agencies', '/agencies', 'Four tabs over the same agencies: All Agencies, Focus List, New Acquisition and Scores.', ''],
    ['Agency Matrix', '/agency-matrix', 'A month of activity per agency per seller, one cell per day. Activity types are Plan, Call / Text, LINE, Visit Agency, Visit Us, Bring Customer, Event, Office, Booth and Other; the tabs narrow it to NEED ANS, NEED CONTRACT or REPORT. Each edit is kept as a version, with its date, author and status.', ''],
    ['Agency Approvals', '/agency-approvals', 'Agencies a seller has put forward for management sign-off. Approving one starts onboarding: the stage moves on, four onboarding tasks are created for its seller, the agency is emailed and the seller is told on LINE. Sending one back returns it to the seller with a reason.', 'Manager, admin and super admin decide; closers can watch the queue'],
    ['Agency Transfers', '/agency-transfers', 'Requests to move or share an agency between sellers. A manager approves; on approval the agency is reassigned automatically.', ''],
    ['Location Verification', '/agency-location-verification', 'Agency coordinates on a map, with a duplicate-coordinate check.', ''],
    ['Onboarding', '/onboarding', 'Agency onboarding in seven phases, each step owned by a named party (Seller, Closer, Support or CRM): meet the agency and learn what they do, find out what they sell now and how many units a month, collect company name, address and website, show them the project(s), agree a work plan, write the Agency Report, and set the appointment to sign the agreement. A dashboard lists every agency; opening one shows its own steps.', ''],
    ['Agency Promotions', '/agency-care/promotions', 'Agency-specific promotions, incentives and validity periods.', ''],
    ['Promotion Templates', '/agency-care/promotion-templates', 'Reusable sets of offers — pick one while creating a promotion, then add the agency and the date range.', ''],
    ['Agency Requests', '/advertising', 'Everything asked for on behalf of an agency, on one page with three tabs. <b>Advertising Support</b> requests pass four approvals and then track budget, assets and results. <b>Marketing Materials</b> requests need one manager approval; marking one Delivered deducts the stock at the location chosen and writes the Distribution log, and needs the delivery proof attached first. <b>All</b> lists both kinds together for monitoring. Documents can be attached to a request at every stage. Once submitted, each request opens a Management task held by whoever acts at its current stage (managers; Agency Support once materials are approved); Done on the task completes that stage through the request itself, and the task closes when the request is delivered or completed.', ''],
  ]],
  ['Activity', 'activity', 'What people are doing: planned, in progress, and written up.', [
    ['Visits', '/visits', 'Every visit that has been logged: Date, Type, Visited by, Agency, Customer, Project and Photos, counted as Visits in view, Logged, Planned and With photos. <b>Add Visit</b> asks for one of eight types: Call, Text, New Customer by Agency, We Visit the Agency Office, Old Customer, Agency Visit (the agency came to us), Orientation and New Agency. Call, Text and We Visit the Agency Office open the activity next, to write its report.', ''],
    ['Activity Plan', '/plans', 'Two tabs: <b>Routine Visits, Calls &amp; Text</b> and <b>Office Visits</b>. The Category of an activity is its <b>Type of report</b>, the same eight types as Add Visit on Visits. The salesperson can change it until the work has started; a manager can correct it at any time, and the change is recorded.', ''],
    ['Calendar', '/appointments', 'The same appointment calendar as Activity Calendar, reached from the Activity group.', ''],
    ['Assignments', '/assignments', 'Which agencies a seller looks after. An <b>Assignment Proposal</b> is generated for a month and kept as a numbered version that can be rolled back; <b>Assignment History</b> keeps what was assigned, to whom and when. Rows carry Agency, Zone, Province, Sales and Assigned Date.', ''],
    ['My Day &amp; Tasks', '/tasks', 'One page with three tabs (My Day and Tasks &amp; Reminders were joined on 2026-12-04; the old <code>/my-day</code> address opens the Today tab). <b>Today</b> is the day&apos;s work: Today&apos;s Appointments, <b>Routine Visit and Call Reports</b> (tap one to check in, or to open the visit), <b>Office Visit Reports</b> waiting for your write-up, and for management their Management tasks and meetings. Managers can view another salesperson&apos;s day. Reports still outstanding show whatever their date; a report you write today stays listed for the day you wrote it. <b>Tasks</b> is the task list: a task can be shared, everyone selected sees one task, and anyone can complete it. <b>Follow-ups</b> lists the follow-ups from visits and calls. Every figure opens what it counts: the task figures above the tabs open the Tasks tab filtered, and the day&apos;s figures open their lists.', ''],
    ['Special tasks', '/calls/invites', 'The customers to call for an event (for example inviting them to a grand opening) and who calls each one. <b>Record call</b> keeps every attempt: how it went (Called / No Answer / Busy / Invalid Number / Call Back), the result (Confirmed / Interested / Declined / Pending), a remark and the time. Per salesperson it shows the assigned, contacted, confirmed and pending customers and completion rate, with filters and an Excel file. Managers set up the list; Agency Support Managers and Businessmen read every report; a closer sees their team, a salesperson their own customers. Also opened from the Call Log.', ''],
    ['Approvals', '/approvals', 'Everything waiting on your decision, in one queue. An empty queue says so rather than showing a blank page. A general request made with New Approval Request also opens a Management task for the approver, with the people tagged on it too; approving or rejecting it there decides the request, and a decision here closes the task. Only the approver decides, on either page.', ''],
  ]],
  ['Requests &amp; Documents', 'work', 'Things somebody has to approve, and the paperwork they produce.', [
    ['Help Requests', '/help-requests', 'The help-request queue, which Complaint Management filters by category. Every new request also opens a Management task for the people it was sent to, and the two keep each other in step: Done closes the task, and an approved task marks the request Done. Older requests get a task from the Create task button (management only).', ''],
    ['Workflow', '/workflows', 'Automated sequences - for example Visit, then Call, then Orientation, then Close deal. <b>Templates</b> defines them; running one starts an active workflow tracked by Workflow, Assignee, Entity, Step, Progress and Status.', ''],
    ['Leave', '/leave', 'Leave requests and their history, with Late Arrivals and Warnings counted alongside. The search covers the person, their code and position, the leave type, the reason, the status and who approved it. Leave is approved or rejected by a manager or higher (manager, admin, super admin), never by the person on leave; a manager leave goes to another manager. Approve and Reject show only on the leave a person may decide. Every new leave also opens a Management task for the first person who may decide it: the supervisor of the requester, else their team leader, else whoever is above them, else the managers (the administrators when there is no other manager). It shows only the type, the dates and the days; approving or rejecting it there decides the leave, a decision here or in the Approval Center closes the task, and a withdrawn leave cancels it.', ''],
    ['PR Tracking', '/pr', 'Purchase requests, each tracked from raising it through to closing it. Every new PR also opens a Management task for whoever acts on it now: the requester while it is a draft, the approver once it is submitted. Approving or rejecting it there decides the PR, and a decision here closes the task. The person who raised a PR cannot approve it from its task.', ''],
    ['Signed Forms', '/docs', 'Site visit assignments, completion reports and monthly performance.', ''],
    ['Expenses', '/expenses', 'Field expenses submitted for approval, with the receipt and any other supporting files attached to the claim. A claim sent for approval (not a draft) also opens a Management task for whoever decides it: the named approver, or for Any manager the claimant boss and the managers it was sent to. Approving or rejecting there decides the claim, a decision here closes the task, and deleting a waiting claim cancels it. Older waiting claims get a task from the Create task link.', ''],
    ['Company Documents', '/management/documents', 'Company documents by category - Training, SOP, Target, Meeting minutes, Job description, Promotion and Others - each with its files, who uploaded it and when. Searchable by title and description. Everyone reads and downloads; management, Agency Support Manager and Businessman add, edit and delete, and every delete is recorded. Also a button on the Management page.', 'Everyone reads; management writes'],
    ['Meetings', '/management/meetings', 'Morning, weekly and other meetings: date and start time, attendees, agenda, minutes, files and action items. An action item with a responsible person becomes a Management task with one click, and then links to it. Everyone reads; management, Agency Support Manager and Businessman record and edit, and every delete is recorded. Also a button on the Management page.', 'Everyone reads; management writes'],
  ]],
  ['Reports', 'reports', 'Support Manager and above.', [
    ['Sales', '/reports', 'Five report tabs: CRM 360&deg;, Reports, KPI, Sale Status and Omnichannel Overview.', ''],
    ['Payment', '/payments', 'The same page as Payments under Sales.', ''],
    ['Commission', '/commissions', 'The same page as Commission under Sales.', 'Admin only'],
    ['Agency', '/agency-matrix', 'The same page as Agency Matrix.', ''],
    ['Visit', '/visits', 'The same page as Visits.', ''],
    ['Seller Insights', '/seller-performance', 'Per-seller performance, including how their deals are distributed across stages.', ''],
    ['Evaluation', '/evaluations', 'Employee evaluations, searchable and filterable by employee.', ''],
    ['AI Center', '/ai-center', 'Five tabs: AI Center, Performance Insight, Risk, Forecast and Health.', ''],
  ]],
  ['Master Data', 'master', 'The lists and records the rest of the app chooses from. Mostly set up once.', [
    ['Projects', '/projects', 'The project master: Location, Status, Price, and the marketing material each project carries - photos, brochure, pitch and marketing links - kept in one place.', ''],
    ['Price List', '/price-list', 'Unit availability and pricing (FQ / TQ / TC) per project.', ''],
    ['Payment Plans', '/payment-plans', 'The milestone plans a project sells on. A deal takes a copy, so editing a plan here never changes a live schedule.', ''],
    ['Promotions', '/promotions', 'Promotions and the projects they apply to.', ''],
    ['Promotion Messages', '/promotion-messages', 'The message recipients receive, with a preview of exactly what they get.', ''],
    ['Marketing Materials', '/inventory', 'Leaflets, gifts and other marketing stock — not property units.', ''],
    ['Selling Quota', '/selling-quota', 'Campaign quotas. Reserved and Sold units are locked to their campaign because the customer already agreed to its terms; only Available units can move.', ''],
    ['Construction', '/construction', 'The construction schedule, recorded by round.', ''],
    ['Master Data', '/master-data', 'The lists the rest of the app chooses from: Visit Type, Task Type, Agency Type, Priority and Reason Code, plus Regions and Branches.', ''],
  ]],
  ['Team', 'team', 'Support Manager and above.', [
    ['Employees', '/employees', 'Staff and their logins in one place. One Edit covers the profile (name, phone, LINE, photo, code), the work (department, position, team, zone, reports-to) and, for managers and administrators, the login (email, system role, extra roles, active, reset password, view as user). The position chosen here also sets what the person can do, such as Online Sale or Closer. Agencies released when somebody is disabled can be restored here, or returned to the pool.', ''],
    ['Staff Calendar', '/staff-calendar', 'Schedule entries for staff.', ''],
    ['Teams', '/team', 'Teams overview - per team and per member: sellers, agencies, agency visits, visited us, tasks pending and done, units sold and holding, and the planned visit count.', ''],
    ['Departments', '/people/master?tab=departments', 'Department is where someone belongs, Position is their job title, and System Role is what they may do in the app.', ''],
    ['Positions', '/people/master?tab=positions', 'A tab of the same People master-data page.', ''],
    ['Zones', '/people/master?tab=zones', 'A tab of the same People master-data page.', ''],
    ['Login accounts', '/employees?tab=accounts', 'The Accounts only tab of Employees: login accounts that have no staff profile yet. Create, edit, reset the password or delete them here; link one to a person with + Add Employee. The old /users address opens this tab.', 'Admin only'],
    ['Roles', '/people/roles', 'Moving people onto the System Roles set. It shows who is still on the old roles beside their Department and Position, and moves them over.', 'Admin only'],
  ]],
  ['Venio (previous data)', 'venio', 'Records carried over from Venio, the system used before this one. Read-only history.', [
    ['Venio (Deals · Expense · Insights)', '/venio', 'The previous system\u2019s data: Legacy Data, Deals, Expense, Insights and Conversation Sync.', ''],
  ]],
  ['Marketing', 'marketing', 'The system administrator (Super Admin) only, for now: owner, 27 Nov 2026. It opens to marketing staff, managers and administrators later; until then a direct link explains that it is not open yet.', [
    ['Social Media', '/social', 'The company\u2019s social accounts across five tabs: Dashboard, Accounts, Create Post, Posts and Analytics.', 'Managers and Marketing'],
    ['Social Center', '/social-center', 'The Social Media Management Center. Personal Facebook profiles and Instagram accounts are published by a person: the post is prepared here, posted by hand and confirmed with its link, which is the person\u2019s word, never shown as Meta\u2019s; no password or sign-in is kept. Facebook Pages and Instagram professional accounts enabled on Settings \u203a Meta are published through Meta\u2019s API at the intended time and shown as Published (verified by Meta) only when Meta returns the post (Instagram takes JPEG photos or one video as a reel; video to a Page is posted by hand). <b>Dashboard</b> numbers open their lists. <b>Workspace</b>: prepare an approved post for groups or accounts, one task per account, retry, CSV or Excel. <b>Posts</b>: master, Facebook, Instagram and per-account text, checked per platform, approved by a manager then a super admin. <b>Calendar</b>: day, week, month, overdue in red, repeating schedules that start a draft (never publish), reminders. <b>Reports</b> by platform, campaign and person. Also Approvals, Templates, Campaigns, History, Accounts (records, assignees, groups, CSV import) and <b>Settings</b> (what official publishing still needs).', 'Managers and Marketing'],
    ['Meta Campaigns', '/marketing/campaigns', 'Campaigns, ad sets and ads from the Meta ad accounts enabled on Settings › Meta, with what each spent and how many leads it brought over 7, 14, 30 or 90 days. Filter by running, paused or ended and by account; open a campaign to see its ad sets and ads. Read only: nothing here changes anything at Meta.', ''],
    ['Campaign Results', '/marketing/results', 'Meta\u2019s own figures (spend, leads Meta counted) beside what Agency Care recorded for the people each campaign brought: arrived, viewing, reservation, sale and revenue, with cost per arrived and per reservation and ROAS. The two sides are never added together. Outcomes count only through Lead Ads leads that carried the campaign\u2019s id; Online Leads from a Meta channel without it are one Unattributed line.', ''],
    ['Meta Leads', '/marketing/leads', 'Every Lead Ads lead from the Facebook and Instagram Pages enabled on Settings › Meta, read every 15 minutes, and what it became: a new Online Lead (unassigned), or a join to the customer it already was by email or phone. A lead is never taken twice, and nobody is messaged. Administrators can read new leads now or read back 90 days.', ''],
    ['WhatsApp Inbox', '/marketing/whatsapp', 'Messages to the WhatsApp number enabled on Settings › Meta, one conversation per sender. A new sender becomes an unassigned Online Lead; a known phone joins its customer. Replies are allowed only within 24 hours of the customer\u2019s last message, and only once replies are switched on for the chosen number.', ''],
    ['Ad Budgets', '/marketing/budgets', 'Budgets for a month or a year, for all of Meta, one ad account or one campaign. A budget counts once a manager (step 1) and a super admin (step 2) have approved it; nobody approves their own. Spend beside it is Meta\u2019s figure, and an alert goes out at 50, 80 and 100% of the approved amount. Changing an approved budget sends it back for approval, and spend is checked against the old amount until then.', ''],
    ['Ad Drafts', '/marketing/drafts', 'Campaigns written here first: the campaign, one ad set (budget, dates, countries, ages) and its ads (Page, text, image, and an instant form or a link). Every draft needs step 1 (a manager) and step 2 (a different person, a super admin); a change after it was sent starts the approval again. The page shows what still stops a draft from being sent and how it fits the month\u2019s approved budget. Once both steps approve it, a manager publishes it to Meta: the campaign, ad set and ads are all created PAUSED. Turning it on is a separate button, refused unless an approved budget for the month still has room; Pause stops it at once; the budget can go down any time and up only to what was approved. Every call to Meta is listed on the draft.', ''],
    ['Creative Library', '/marketing/creatives', 'Images, videos and ad copy in Thai and English, each with its files, project and tags, and the ad drafts that use it. A new version replaces the old one in the list and keeps it as history; a draft that used the old one keeps it. An ad in a draft can be filled from the library. The AI helper writes, rewrites, shortens or translates the text as a suggestion only, from the facts it is given; nothing is saved until Save.', ''],
    ['Audiences &amp; Conversions', '/marketing/audiences', 'The two places customer data is sent to Meta, and only for customers whose marketing consent is ticked on their customer page (off until someone ticks it), only as hashes. <b>Customer-list audiences</b>: marketing chooses who (leads, prospects or buyers; projects; online channel; how recent) and sees how many consenting customers match; a manager sends it, and each send replaces the members, so a customer who withdrew consent leaves. A lookalike (1-10% of a country) can be made from a sent audience. <b>Conversions API</b>: every 30 minutes the Lead, Viewing, Reservation and Purchase stages of consenting customers Meta brought are sent to the dataset enabled on Settings \u203a Meta.', ''],
  ]],
  ['Communication', 'comms', 'Support Manager and above.', [
    ['Conversations', '/conversations', 'Customer conversations synced from respond.io, read-only.', ''],
    ['Notification Center', '/notification-center', 'What was sent, and what will be. The log covers In-App, Push, LINE, Email and SMS and can be filtered by type, status or date; alongside it are the <b>Notification Templates</b> and the <b>Escalation Notification Schedule</b> (Time, Notify To, Condition).', ''],
    ['LINE Broadcast', '/broadcast', 'Announcements sent over LINE, each listed with its delivery and read figures. Messages can be saved as templates and reused, and a broadcast can be approved before it is sent.', ''],
    ['Call Log', '/calls', 'Call history synced from the device fleet, with recordings and AI results where they exist. A banner on the page says so when the sync has stopped. A call can be put in a special task (for example inviting customers to a grand opening) with how it went (Called / No Answer / Busy / Invalid Number / Call Back) and the result (Confirmed / Interested / Declined / Pending) - when it is logged, or afterwards by opening it. The Special tasks button opens the customers to call and the report; it is also in the menu under Activity.', ''],
    ['LINE Checker', '/line-checker', 'Every condition a LINE report must pass before it can be delivered. Anything marked ⚠️ or ❌ has to be fixed first.', ''],
    ['LINE Rich Menu', '/line-rich-menu', 'The menu under the chat in the LINE Official Account. Each group sees its own menu, and people switch automatically.', 'Admin only'],
  ]],
  ['System', 'system', 'Support Manager and above.', [
    ['Company Blueprint', '/blueprint', 'The company\'s own planning documents, opened inside the app: GTG Operating System (the master plan), Automation Plan Parts 1 and 2, and Seller Performance &amp; Schedule. Each can also be opened in a new tab.', ''],
    ['Training', '/training', 'Training records, with their files attached, searchable and filterable by status.', ''],
    ['Training &amp; Test', '/training-test', 'Sales and Closer must pass every active course.', ''],
    ['Audit', '/audit', 'What people did: logins, edits and approvals, filterable by action, entity and date.', 'Admin only'],
    ['Notifications', '/notification-settings', 'One switch per event per channel - System, LINE and Email - for yourself. Administrators, super admins and managers choose their own; everyone else sees what they receive.', ''],
    ['Notifications by Role', '/notification-role-defaults', 'What every holder of a role receives by default, one row per event. A person who has chosen for themselves keeps their choice; everybody else follows this page, and a row with no default of its own follows the setting the event ships with. Administrators and super admins only.', ''],
    ['Settings', '/settings', 'Employees, Users &amp; Permissions and Social Media Connections, plus the housekeeping lists: imported seller names, deals belonging to people who have left, and deals the board does not show.', ''],
  ]],
];

// Destinations that appear only on the Sales or Staff menu.
const OTHER = [
  ['Sales menu', [
    ['Office Visits Summary', '/my-visits', 'A seller\u2019s own office visits, summarised.'],
    ['My Tasks', '/management/my-tasks', 'The seller\u2019s own task list, each row offering the one action its status calls for — Start working, Open and continue, or See the task.'],
    ['Agency List', '/agencies', 'The agency list as a seller sees it.'],
    ['Price List', '/price-list', 'Same page as Master Data › Price List.'],
    ['Promotion', '/promotions', 'Same page as Master Data › Promotions.'],
    ['Request Help', '/help-requests', 'Same page as Help Requests.'],
    ['Company Documents', '/management/documents', 'Same page as Requests &amp; Documents › Company Documents. Read and download.'],
    ['Meetings', '/management/meetings', 'Same page as Requests &amp; Documents › Meetings. Read only.'],
    ['Task', '/tasks', 'Same page as Activity › My Day &amp; Tasks. HR and Marketing see it as Task, opening on the Tasks tab.'],
    ['Online Leads', '/online-sale', 'Same page as Online Sale › Online Leads. Online Sale staff only.'],
    ['Online Dashboard', '/online-sale/dashboard', 'Same page as Online Sale › Online Dashboard. Online Sale staff only.'],
  ]],
  ['Staff menu', [
    ['Marketing Materials', '/inventory', 'Same page as Master Data › Marketing Materials.'],
    ['Signed Forms', '/docs', 'Same page as Requests &amp; Documents › Signed Forms.'],
    ['Company Documents', '/management/documents', 'Same page as Requests &amp; Documents › Company Documents. Read and download.'],
    ['Meetings', '/management/meetings', 'Same page as Requests &amp; Documents › Meetings. Read only.'],
    ['Venio (previous data)', '/venio', 'Same page as the Venio group.'],
    ['Social Media', '/social', 'Same page as Marketing › Social Media. Not open to staff yet: the system administrator only, for now.'],
    ['Social Center', '/social-center', 'Same page as Marketing › Social Center. Not open to staff yet: the system administrator only, for now.'],
    ['Meta Campaigns', '/marketing/campaigns', 'Same page as Marketing › Meta Campaigns. Not open to staff yet: the system administrator only, for now.'],
    ['Campaign Results', '/marketing/results', 'Same page as Marketing › Campaign Results. Not open to staff yet: the system administrator only, for now.'],
    ['Meta Leads', '/marketing/leads', 'Same page as Marketing › Meta Leads. Not open to staff yet: the system administrator only, for now.'],
    ['WhatsApp Inbox', '/marketing/whatsapp', 'Same page as Marketing › WhatsApp Inbox. Not open to staff yet: the system administrator only, for now.'],
    ['Ad Budgets', '/marketing/budgets', 'Same page as Marketing › Ad Budgets. Not open to staff yet: the system administrator only, for now.'],
    ['Ad Drafts', '/marketing/drafts', 'Same page as Marketing › Ad Drafts. Not open to staff yet: the system administrator only, for now.'],
    ['Creative Library', '/marketing/creatives', 'Same page as Marketing › Creative Library. Not open to staff yet: the system administrator only, for now.'],
    ['Audiences &amp; Conversions', '/marketing/audiences', 'Same page as Marketing › Audiences &amp; Conversions. Not open to staff yet: the system administrator only, for now.'],
    ['Notification Center', '/notification-center', 'Same page as Communication › Notification Center.'],
  ]],
];

/*
 * Screens that are on NO menu and are opened by typing their address (owner, 2026-11-28: document
 * them in the manual; do not add them to a menu, do not delete them).
 *
 * Each was read from its route in web/src/App.tsx and its page, not from its name. Thirteen of the
 * eighteen are old addresses that now hand over to a tab of a page that IS on the menu; the entry
 * says which. Two are design mock-ups showing sample content, and say so, because an assistant that
 * describes them as working screens sends people to a page that cannot do what they asked.
 *
 * Who can open it: most of these addresses are declared only in the route tree for accounts that
 * are NOT plain salespeople (auth/roleAccess isAboveSales). A salesperson who types one is sent to
 * their start page, the Agency Matrix. The fourth element says which tree each one is in.
 *
 * Shape: the same four-element row as a menu group's, under one heading.
 */
const ADDRESS_ONLY = ['Opened by address only', 'Not on any menu. Each of these opens only by typing its address (or from a link elsewhere in the app, where one is named). Most are old addresses kept so that bookmarks still work; they open a tab of a page that is on the menu. A salesperson who types one of those old addresses is sent to their start page, the Agency Matrix.', [
  ['Contacts', '/contacts', 'One list of contact people, searchable by name, company, phone or email: the contact people recorded on customers, plus the main contact of every active agency that has a phone number, an email or a manager name. Each row has Call, SMS and Email buttons and opens a side panel with phone, mobile, email, date of birth, company and tags. <b>Create Contact</b> adds a contact person (name, position, date of birth, phone, mobile, email, social account, tags) to a customer you are allowed to edit. Managers, super admins and administrators see the contacts of every customer; everyone else sees only those of the customers they own. Agency contacts are shown to everyone. The list reads the newest 2,000 customer contacts and up to 3,000 agencies.', 'Every signed-in account'],
  ['Leads Registration Report', '/leads-registration', 'How completely each customer lead has been registered. A lead is fully registered when it has all six of Name, Contact (a phone, mobile or email), National ID, Lead Type, Source and Owner, the same rule as the registration column on Lead Registration. The page shows Total leads, Fully registered, Incomplete and Registration rate, how many leads are missing each field, and a table of every lead with its status and what it is missing, narrowed by All, Incomplete or Registered and by search words. <b>Export PDF</b> and <b>Export CSV</b> save what is shown. Managers, super admins and administrators see every lead; everyone else sees only the leads assigned to them. <b>Back to Customers</b> returns to Lead Registration (/customers), which does not link here.', 'Every signed-in account'],
  ['Office Visits', '/office-visits', 'For everyone except a salesperson, this address opens the <b>Office Visits</b> tab of Activity Plan (/plans), keeping the visit, from and to it was given; with <code>?legacy=1</code> it shows the old stand-alone page instead. For a salesperson it IS the stand-alone page: their own office visit reports (as the seller, one of the sellers, or the person who logged it), from two days ago to today unless dates are chosen, filtered by type, by agency or customer activity and by search words, with <b>Create</b> to log one, <b>Export PDF</b>, and delete with a reason for a visit they logged. Visit entries on an agency’s timeline and on CRM 360° link here to open one visit.', 'Every signed-in account; what opens depends on the role'],
  ['My Day (old address)', '/my-day', 'Opens the <b>Today</b> tab of My Day &amp; Tasks (/tasks), the day&apos;s appointments, routine visits and calls, office visit reports and, for management, their tasks and meetings. Notifications, reminders and the LINE menu link here. With <code>?legacy=1</code> it shows the old stand-alone page.', 'Every signed-in account'],
  ['Activity Calendar (preview)', '/activity-calendar', 'An early design preview, not a working screen. Everything on it is sample content written into the page: the appointments, the four totals and the statistics are not read from Agency Care, the calendar opens on June 2026, the Month, Week, Day and category buttons change only their own highlight, and <b>Export Calendar</b> does nothing. The working appointment calendar is Activity Calendar (/appointments).', 'Salespeople only; anyone else who types it is sent to Home'],
  ['Modern Dashboard (preview)', '/modern-dashboard', 'A design mock-up, not a working screen: nothing on it comes from Agency Care. It shows made-up sample content (a greeting to a sample person, a bulletin board, a shift monitor of sample team members, a travel-time card and a weather card) and its buttons and its own side menu lead nowhere. The working dashboards are Home (/home) and Dashboard (/dashboard).', 'Every signed-in account'],
  ['KPI (old address)', '/kpi', 'Opens the <b>KPI</b> tab of Reports (/reports): each seller’s results for a month against their targets. Setting targets is for administrators, super admins, managers and closers.', 'Every account except a salesperson'],
  ['Analytics (old address)', '/analytics', 'Opens the <b>Performance Insight</b> tab of AI Center (/ai-center): an AI analysis of the sales team (workload, agencies not visited, sales that dropped) turned into recommendations, run on request. Its data is for closers and above.', 'Every account except a salesperson'],
  ['AI Risk (old address)', '/ai-risk', 'Opens the <b>Risk</b> tab of AI Center (/ai-center): AI Risk Analysis of agencies and of sales performance. Its data is for closers and above.', 'Every account except a salesperson'],
  ['AI Forecast (old address)', '/ai-forecast', 'Opens the <b>Forecast</b> tab of AI Center (/ai-center): forecasts of KPI, workload and agency growth, predictive alerts, and a what-if scenario for adding sellers or changing the visit target. Its data is for closers and above.', 'Every account except a salesperson'],
  ['AI Health (old address)', '/ai-health', 'Opens the <b>Health</b> tab of AI Center (/ai-center): the AI Health Score for the organisation, the agencies and each employee. Its data is for closers and above.', 'Every account except a salesperson'],
  ['Agency Acquisition (old address)', '/agency-acquisition', 'Opens the <b>New Acquisition</b> tab of Agencies (/agencies): the Agency Acquisition Workflow, which tracks a new agency lead from first contact through to an active agency, as a dashboard, a pipeline and a list.', 'Every account except a salesperson'],
  ['Agency Scores (old address)', '/agency-scores', 'Opens the <b>Scores</b> tab of Agencies (/agencies): the Agency Report &amp; Score for a chosen month, covering visits, customers brought, the assigned seller, nationality, projects, paid ads and commission, with a grade per agency.', 'Every account except a salesperson'],
  ['Assignment Planner (old address)', '/assignment-planner', 'Opens Assignments (/assignments) on its first tab, Assignment Plans.', 'Every account except a salesperson'],
  ['Auto Assign (old address)', '/auto-assign', 'Opens the <b>Quick Auto-Assign</b> tab of Assignments (/assignments?tab=quick).', 'Every account except a salesperson'],
  ['Quick Assign (old address)', '/quick-assign', 'The same as /auto-assign: opens the <b>Quick Auto-Assign</b> tab of Assignments (/assignments?tab=quick).', 'Every account except a salesperson'],
  ['Venio Deals (old address)', '/deals-venio', 'Opens the <b>Deals</b> tab of Venio (previous data) (/venio): the deals read from Venio, filtered by date and stage. A task or workflow can be started on a deal, and administrators, super admins and managers can import the deals into Agency Care (linked to an agency by its code).','Every account except a salesperson'],
  ['Venio Expenses (old address)', '/expenses-venio', 'Opens the <b>Expense</b> tab of Venio (previous data) (/venio): expenses carried over from Venio for a date range, with their total, read-only.', 'Every account except a salesperson'],
  ['Venio Insights (old address)', '/venio-insights', 'Opens the <b>Insights</b> tab of Venio (previous data) (/venio): figures worked out from the Venio deals and expenses, read-only.', 'Every account except a salesperson'],
]];

module.exports = { GROUPS, OTHER, ADDRESS_ONLY };
