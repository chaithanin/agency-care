/**
 * Generates docs/manual-5-modules.html — the Module Reference.
 *
 * Run from the repository root:  node docs/build-module-reference.js
 *
 * Descriptions are taken from what each page says about itself on screen, so the
 * reference cannot describe behaviour the app does not have. Entries with no
 * verified line carry the path and the access rule only and point at the role
 * manual that covers them, rather than inventing prose.
 *
 * The menu is the index of what has to be documented, and
 * api/test/web/manual-covers-the-menu.spec.ts enforces that: add a destination to
 * web/src/components/Layout.tsx, add it here, and re-run this script.
 */
const fs = require('fs');
const path = require('path');

/** The manuals share one stylesheet; take it from the English edition. */
const SIBLING = fs.readFileSync(path.join(__dirname, 'manual-combined-en.html'), 'utf8');
const STYLE = SIBLING.slice(SIBLING.indexOf('<style>'), SIBLING.indexOf('</style>') + 8);

const OUT = path.join(__dirname, 'manual-5-modules.html');

const GROUPS = [
  ['Overview', 'overview', 'Everyone sees this group.', [
    ['Home', '/home', 'Your team\'s activity feed - notes, tasks, deals and visits - filtered by type, by search words or by date, over Today, 7 days or This month.', ''],
    ['Employee Chat', '/chat', 'Internal staff messaging — direct and group conversations, search across both people and messages, and an in-app notification for each new message. The people list shows every active internal account; agency accounts are excluded.', ''],
    ['Dashboard', '/dashboard', 'Four sections: Daily Activity Compliance, Plan vs Actual, Seller Performance and Who&apos;s Working Today. <b>Live now</b> is a current snapshot and is deliberately not affected by the date range above it.', ''],
    ['Management', '/management', 'The management queue in four tabs: Due today, Due soon (within 2 days), Overdue, and Waiting for approval.', 'Managers only'],
    ['Company News', '/news', 'Company announcements, with comments.', ''],
    ['Rules &amp; Regulations', '/regulations', 'The company rule book.', ''],
  ]],
  ['Sales', 'sales', 'Everything from a new lead to a closed deal, and the money that follows it.', [
    ['Lead Registration', '/customers', 'Register and maintain customer leads. A GPS reference point is required.', ''],
    ['Activity Calendar', '/appointments', 'The appointment calendar. Every appointment carries a category (Project Presentation, Training, Follow-up, Walk In Customer and some forty others) and can be filtered by status, seller, agency, category or search word.', ''],
    ['Leads', '/deals', 'The deal pipeline as a Kanban board, one column per stage.', ''],
    ['Sold Deals', '/closed-deals', 'Deals that have closed.', ''],
    ['Holding Unit Information', '/holdings', 'Units held for a customer — what was paid, and how long is left.', ''],
    ['Booking', '/bookings', 'Bookings grouped by stage. Arriving from the Price List with a unit chosen pre-fills the unit and its price, which is the same as picking it by hand.', ''],
    ['Payments', '/payments', 'Customer payment schedules. Agency deposits stay on Deposit Tracking.', ''],
    ['Commission', '/commissions', 'Commission per deal and per recipient, with the basis it was calculated on and its status.', 'Admin only'],
    ['Deposit Tracking', '/deposits', 'Agency deposits and the chase: Deposit, Status, Risk, Overdue (days) and Last Follow-up, with a LINE follow-up that can be sent from the row. Customer payment schedules live on Payments instead.', ''],
    ['Sale Assessment', '/sale-assessments', 'Rate a customer or an agency you have worked with, with their history alongside — looking at that history first is what the page is for.', ''],
    ['Complaint Management', '/help-requests?category=complaint', 'The complaint queue. <b>Over SLA</b> counts open complaints past their deadline in clock time, not working hours.', ''],
    ['Assessment Dashboard', '/assessment-dashboard', 'Every average is shown with the number of ratings behind it, because a 5.00 from a single rating says far less than a 4.2 from forty.', ''],
  ]],
  ['Agency', 'agencies', 'The agencies that bring customers - who they are, who looks after them, and how they are brought on.', [
    ['Agencies', '/agencies', 'Four tabs over the same agencies: All Agencies, Focus List, New Acquisition and Scores.', ''],
    ['Agency Matrix', '/agency-matrix', 'A month of activity per agency per seller, one cell per day. Activity types are Plan, Call / Text, LINE, Visit Agency, Visit Us, Bring Customer, Event, Office, Booth and Other; the tabs narrow it to NEED ANS, NEED CONTRACT or REPORT. Each edit is kept as a version, with its date, author and status.', ''],
    ['Agency Approvals', '/agency-approvals', 'Agencies a seller has put forward for management sign-off. Approving one starts onboarding: the stage moves on, four onboarding tasks are created for its seller, the agency is emailed and the seller is told on LINE. Sending one back returns it to the seller with a reason.', 'Admin and super admin decide; closers can watch the queue'],
    ['Agency Transfers', '/agency-transfers', 'Requests to move or share an agency between sellers. A manager approves; on approval the agency is reassigned automatically.', ''],
    ['Location Verification', '/agency-location-verification', 'Agency coordinates on a map, with a duplicate-coordinate check.', ''],
    ['Onboarding', '/onboarding', 'Agency onboarding in seven phases, each step owned by a named party (Seller, Closer, Support or CRM): meet the agency and learn what they do, find out what they sell now and how many units a month, collect company name, address and website, show them the project(s), agree a work plan, write the Agency Report, and set the appointment to sign the agreement. A dashboard lists every agency; opening one shows its own steps.', ''],
    ['Agency Promotions', '/agency-care/promotions', 'Agency-specific promotions, incentives and validity periods.', ''],
    ['Promotion Templates', '/agency-care/promotion-templates', 'Reusable sets of offers — pick one while creating a promotion, then add the agency and the date range.', ''],
  ]],
  ['Activity', 'activity', 'What people are doing: planned, in progress, and written up.', [
    ['Visits', '/visits', 'Every visit that has been logged: Date, Type, Visited by, Agency, Customer, Project and Photos, counted as Visits in view, Logged, Planned and With photos.', ''],
    ['My Day', '/my-day', 'One page for today&apos;s work: <b>Routine Visit and Call Reports</b> (tap one to check in, or to open the visit), and <b>Office Visit Reports</b> waiting for your write-up. Managers can view another salesperson&apos;s day. Reports still outstanding show whatever their date; a report you write today stays listed for the day you wrote it.', ''],
    ['Activity Plan', '/plans', 'Two tabs: <b>Routine Visits, Calls &amp; Text</b> and <b>Office Visits</b>.', ''],
    ['Calendar', '/appointments', 'The same appointment calendar as Activity Calendar, reached from the Activity group.', ''],
    ['Assignments', '/assignments', 'Which agencies a seller looks after. An <b>Assignment Proposal</b> is generated for a month and kept as a numbered version that can be rolled back; <b>Assignment History</b> keeps what was assigned, to whom and when. Rows carry Agency, Zone, Province, Sales and Assigned Date.', ''],
    ['Tasks &amp; Reminders', '/tasks', 'A task can be shared: everyone selected sees one task, and anyone can complete it.', ''],
    ['Approvals', '/approvals', 'Everything waiting on your decision, in one queue. An empty queue says so rather than showing a blank page.', ''],
  ]],
  ['Requests &amp; Documents', 'work', 'Things somebody has to approve, and the paperwork they produce.', [
    ['Help Requests', '/help-requests', 'The help-request queue, which Complaint Management filters by category.', ''],
    ['Advertising Requests', '/advertising', 'Advertising support requests, each with an assigned seller.', ''],
    ['Workflow', '/workflows', 'Automated sequences - for example Visit, then Call, then Orientation, then Close deal. <b>Templates</b> defines them; running one starts an active workflow tracked by Workflow, Assignee, Entity, Step, Progress and Status.', ''],
    ['Leave', '/leave', 'Leave requests and their history, with Late Arrivals and Warnings counted alongside. The search covers the person, their code and position, the leave type, the reason, the status and who approved it.', ''],
    ['PR Tracking', '/pr', 'Purchase requests, each tracked from raising it through to closing it.', ''],
    ['Signed Forms', '/docs', 'Site visit assignments, completion reports and monthly performance.', ''],
    ['Expenses', '/expenses', 'Field expenses submitted for approval, with the receipt and any other supporting files attached to the claim.', ''],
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
    ['Employees', '/employees', 'Staff profiles and their logins. Each employee has a Position, a team, the agencies they manage, and their messaging IDs for LINE, Telegram, WhatsApp and WeChat Work. Agencies released when somebody is disabled can be restored here, or returned to the pool.', ''],
    ['Staff Calendar', '/staff-calendar', 'Schedule entries for staff.', ''],
    ['Teams', '/team', 'Teams overview - per team and per member: sellers, agencies, agency visits, visited us, tasks pending and done, units sold and holding, and the planned visit count.', ''],
    ['Departments', '/people/master?tab=departments', 'Department is where someone belongs, Position is their job title, and System Role is what they may do in the app.', ''],
    ['Positions', '/people/master?tab=positions', 'A tab of the same People master-data page.', ''],
    ['Zones', '/people/master?tab=zones', 'A tab of the same People master-data page.', ''],
    ['User Permissions', '/users', 'Accounts and their roles, including restricting a seller so their dashboard, reports and data show only a named scope.', 'Admin only'],
    ['Roles', '/people/roles', 'Moving people onto the System Roles set. It shows who is still on the old roles beside their Department and Position, and moves them over.', 'Admin only'],
  ]],
  ['Venio (previous data)', 'venio', 'Records carried over from Venio, the system used before this one. Read-only history.', [
    ['Venio (Deals · Expense · Insights)', '/venio', 'The previous system\u2019s data: Legacy Data, Deals, Expense, Insights and Conversation Sync.', ''],
  ]],
  ['Communication', 'comms', 'Support Manager and above.', [
    ['Conversations', '/conversations', 'Customer conversations synced from respond.io, read-only.', ''],
    ['Social Media', '/social', 'The company\u2019s social accounts across five tabs: Dashboard, Accounts, Create Post, Posts and Analytics.', ''],
    ['Notification Center', '/notification-center', 'What was sent, and what will be. The log covers In-App, Push, LINE, Email and SMS and can be filtered by type, status or date; alongside it are the <b>Notification Templates</b> and the <b>Escalation Notification Schedule</b> (Time, Notify To, Condition).', ''],
    ['LINE Broadcast', '/broadcast', 'Announcements sent over LINE, each listed with its delivery and read figures. Messages can be saved as templates and reused, and a broadcast can be approved before it is sent.', ''],
    ['Call Log', '/calls', 'Call history synced from the device fleet, with recordings and AI results where they exist. A banner on the page says so when the sync has stopped.', ''],
    ['LINE Checker', '/line-checker', 'Every condition a LINE report must pass before it can be delivered. Anything marked ⚠️ or ❌ has to be fixed first.', ''],
    ['LINE Rich Menu', '/line-rich-menu', 'The menu under the chat in the LINE Official Account. Each group sees its own menu, and people switch automatically.', 'Admin only'],
  ]],
  ['System', 'system', 'Support Manager and above.', [
    ['Company Blueprint', '/blueprint', 'The company\'s own planning documents, opened inside the app: GTG Operating System (the master plan), Automation Plan Parts 1 and 2, and Seller Performance &amp; Schedule. Each can also be opened in a new tab.', ''],
    ['Training', '/training', 'Training records, with their files attached, searchable and filterable by status.', ''],
    ['Training &amp; Test', '/training-test', 'Sales and Closer must pass every active course.', ''],
    ['Audit', '/audit', 'What people did: logins, edits and approvals, filterable by action, entity and date.', 'Admin only'],
    ['Notifications', '/notification-settings', 'One switch per event per channel - System, LINE and Email - with a default for each role.', ''],
    ['Settings', '/settings', 'Employees, Users &amp; Permissions and Social Media Connections, plus the housekeeping lists: imported seller names, deals belonging to people who have left, and deals the board does not show.', ''],
  ]],
];

// Destinations that appear only on the Sales or Staff menu.
const OTHER = [
  ['Sales menu', [
    ['Office Visits Summary', '/my-visits', 'A seller\u2019s own office visits, summarised.'],
    ['My Tasks', '/management/my-tasks', 'The seller\u2019s own task list, each row offering the one action its status calls for — Start working, Open and continue, or See the task.'],
    ['Agency List', '/agencies', 'The agency list as a seller sees it.'],
    ['Holding Units', '/holdings', 'Same page as Sales › Holding Unit Information, under the shorter name the sales menu uses.'],
    ['Price List', '/price-list', 'Same page as Master Data › Price List.'],
    ['Promotion', '/promotions', 'Same page as Master Data › Promotions.'],
    ['Request Help', '/help-requests', 'Same page as Help Requests.'],
    ['Task', '/tasks', 'Same page as Tasks &amp; Reminders.'],
  ]],
  ['Staff menu', [
    ['Marketing Materials', '/inventory', 'Same page as Master Data › Marketing Materials.'],
    ['Signed Forms', '/docs', 'Same page as Requests &amp; Documents › Signed Forms.'],
    ['Venio (previous data)', '/venio', 'Same page as the Venio group.'],
    ['Social Media', '/social', 'Same page as Communication › Social Media.'],
    ['Notification Center', '/notification-center', 'Same page as Communication › Notification Center.'],
  ]],
];

const esc = (s) => s.replace(/&(?!(amp|lt|gt|quot|#\d+);)/g, '&amp;');

let toc = '';
let body = '';
let n = 0;
let verified = 0;
let total = 0;

for (const [title, key, rule, items] of GROUPS) {
  n += 1;
  toc += `<a href="#g-${key}">${title}</a>\n`;
  body += `<section id="g-${key}">\n  <div class="wrap">\n`;
  body += `    <h2><span class="num">${String(n).padStart(2, '0')}</span>${title}</h2>\n`;
  if (rule) body += `    <p class="section-sub">${rule}</p>\n`;
  body += `    <div class="tbl-scroll"><table>\n      <thead><tr><th>Menu item</th><th>Path</th><th>What it is for</th><th>Access</th></tr></thead>\n      <tbody>\n`;
  for (const [label, to, d, a] of items) {
    total += 1;
    if (d) verified += 1;
    const desc = d || '<span class="badge">see the role manual</span>';
    const acc = a ? `<span class="chip c-admin">${a}</span>` : '—';
    body += `        <tr><td><b>${label}</b></td><td><code>${esc(to)}</code></td><td>${esc(desc)}</td><td>${acc}</td></tr>\n`;
  }
  body += `      </tbody>\n    </table></div>\n  </div>\n</section>\n`;
}

n += 1;
toc += `<a href="#g-other">Sales &amp; Staff menus</a>\n`;
body += `<section id="g-other">\n  <div class="wrap">\n    <h2><span class="num">${String(n).padStart(2, '0')}</span>Sales &amp; Staff menus</h2>\n`;
body += `    <p class="section-sub">Sales and staff accounts get a flat menu rather than the grouped one above. These are the destinations that appear only there; everything else on those menus is listed in the groups above and is the same page.</p>\n`;
for (const [heading, items] of OTHER) {
  body += `    <h3>${heading}</h3>\n    <div class="tbl-scroll"><table>\n      <thead><tr><th>Menu item</th><th>Path</th><th>What it is for</th></tr></thead>\n      <tbody>\n`;
  for (const [label, to, d] of items) {
    total += 1;
    if (d) verified += 1;
    body += `        <tr><td><b>${label}</b></td><td><code>${esc(to)}</code></td><td>${esc(d)}</td></tr>\n`;
  }
  body += `      </tbody>\n    </table></div>\n`;
}
body += `  </div>\n</section>\n`;

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Agency Care — Module Reference</title>
${STYLE}
</head>
<body>
<header class="top">
  <div class="wrap">
    <p class="eyebrow">Agency Care · User Manual</p>
    <h1>Agency Care — Module Reference</h1>
    <p class="lede">Every destination in the application menu, in the order the menu puts them: what each one is for, the path it lives at, and who can reach it. This book is the map; the four role manuals are the walkthroughs.</p>
    <div class="meta-row">
      <span><b>Product:</b> Agency Care</span>
      <span><b>Audience:</b> All roles</span>
      <span><b>Destinations:</b> ${total}</span>
      <span><b>Groups:</b> ${GROUPS.length}</span>
      <span><b>Version:</b> 1.0 EN</span>
    </div>
  </div>
</header>

<nav class="toc"><div class="wrap">
${toc}</div></nav>

<section>
  <div class="wrap">
    <h2><span class="num">00</span>How to read this book</h2>
    <p class="section-sub">The menu is the application\u2019s own structure, so this reference follows it exactly rather than inventing a second one.</p>
    <div class="card">
      <ul class="tick">
        <li><b>Groups</b> match the collapsible sections of the manager menu. Sales and staff accounts see a flat menu instead \u2014 its own destinations are in the last section.</li>
        <li><b>Access</b> names a restriction tighter than the group\u2019s own rule. A group rule such as <i>Support Manager and above</i> applies to every row in it.</li>
        <li><b>What it is for</b> is taken from what the page itself states on screen. Where a row reads <span class="badge">see the role manual</span>, that page is already covered in the Administrator, Manager or Sales manual and is not re-described here.</li>
        <li>Several destinations are <b>the same page reached from two places</b> \u2014 Commission under both Sales and Reports, for instance. The table says so where that is the case.</li>
      </ul>
    </div>
    <div class="note">Paths are the real routes. A path that carries a query string, such as <code>/people/master?tab=zones</code>, opens one page on a particular tab.</div>
  </div>
</section>

${body}
<footer><div class="wrap">
  Agency Care — Module Reference · ${total} destinations across ${GROUPS.length} menu groups · generated from the application menu.
</div></footer>
</body>
</html>
`;

fs.writeFileSync(OUT, html, 'utf8');
console.log(`wrote ${OUT} — ${total} destinations, ${verified} with a verified description`);
