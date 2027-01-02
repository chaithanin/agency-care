/**
 * Every notification the system sends, in one list (owner's decision, 2026-09-22: every notification
 * has a switch an administrator can use). The Notification Center page is built from this list, the
 * switches are seeded from it, and every sender names its key when it asks NotificationGate.
 *
 *   kind 'auto'   — the system sends it on a schedule or when something happens: it has its own
 *                   On/Off-for-everyone switch AND obeys the channel masters.
 *   kind 'manual' — a person sends it (a broadcast, an announcement, a promotion email, an admin
 *                   "run now"): it obeys the channel masters only — no separate switch, because a
 *                   person chose to send it just then.
 *
 * defaultOn is what the switch starts as the first time it is seeded — ON where the notification
 * runs today, OFF where it does not (the jobs that needed NOTIFY_ENABLED / DAILY_SUMMARY_ENABLED,
 * which were never set). An existing switch is never overwritten by the seed.
 *
 * Replies inside a chat conversation (the LINE / Telegram / WhatsApp bots answering the person who
 * just wrote) and the LINE test button are deliberately not in this list and never gated.
 */

export type Channel = 'line' | 'in_app' | 'email' | 'messaging';
export type ChannelLabel = 'LINE' | 'In-app' | 'Email' | 'Telegram/WhatsApp/WeCom';

export const CHANNELS: { key: Channel; label: ChannelLabel; description: string; defaultOn: boolean }[] = [
  { key: 'line', label: 'LINE', description: 'Every LINE message from the system — automatic or sent by a person.', defaultOn: true },
  { key: 'in_app', label: 'In-app', description: 'The bell in Agency Care, and the phone push that goes with it.', defaultOn: true },
  { key: 'email', label: 'Email', description: 'Every email from the system. Off: staff rarely use email (owner, 2026-09-22).', defaultOn: false },
  { key: 'messaging', label: 'Telegram/WhatsApp/WeCom', description: 'Messages to staff who linked Telegram, WhatsApp or WeCom.', defaultOn: true },
];

export const CHANNEL_SWITCH_KEY: Record<Channel, string> = {
  line: 'channel_line',
  in_app: 'channel_in_app',
  email: 'channel_email',
  messaging: 'channel_messaging',
};

export type Section =
  | 'Appointments' | 'Planning & Visits' | 'Sales & Leads' | 'Deals & Payments' | 'Tasks & Approvals'
  | 'Inventory & PR' | 'Construction' | 'Promotions & Marketing' | 'Training' | 'Announcements & Broadcasts'
  | 'Help Requests' | 'Regulations' | 'To Agencies' | 'Internal Chat' | 'Integrations';

export const SECTIONS: Section[] = [
  'Appointments', 'Planning & Visits', 'Sales & Leads', 'Deals & Payments', 'Tasks & Approvals', 'Inventory & PR',
  'Construction', 'Promotions & Marketing', 'Training', 'Announcements & Broadcasts', 'Help Requests', 'Regulations',
  'To Agencies', 'Internal Chat', 'Integrations',
];

export interface NotificationDef {
  key: string;
  section: Section;
  label: string;
  when: string; // a time ("08:35 Mon–Sat") or what triggers it ("When a task is assigned")
  to: string;
  channels: ChannelLabel[];
  kind: 'auto' | 'manual';
  defaultOn: boolean;
  description: string;
  sample?: string;
  /**
   * A daily notification whose time a manager can change on the page: its time until changed, "HH:mm"
   * (kept in notification_settings.cron_time; notify-time.ts).
   */
  defaultTime?: string;
}

const auto = (d: Omit<NotificationDef, 'kind' | 'defaultOn'> & { defaultOn?: boolean }): NotificationDef => ({ kind: 'auto', defaultOn: true, ...d });
const manual = (d: Omit<NotificationDef, 'kind' | 'defaultOn'>): NotificationDef => ({ kind: 'manual', defaultOn: true, ...d });

export const NOTIFICATIONS: NotificationDef[] = [
  // ── Appointments ────────────────────────────────────────────────────────────
  auto({ key: 'confirm_appointment', section: 'Appointments', label: 'Appointment Reminders (1 day / 2 h / 30 min)', when: 'Every 15 min', to: 'Salesperson · Closer', channels: ['LINE'], description: 'Reminds the salesperson before every appointment', sample: '📅 Appointment reminder (in 2 hours)\n22 Sep 14:00\n🏢 ABC Agency' }),
  auto({ key: 'appointment_alarm', section: 'Appointments', label: '15-Minute Alarm', when: '15 min before a gallery appointment', to: 'Booker · Salesperson · Closer · Co-sales', channels: ['LINE', 'In-app'], description: 'An alarm so staff are ready before the customer arrives', sample: '⏰ Appointment in 15 min — 14:00\nABC Property, bringing Mr. Lee\nVisit Marina Office' }),
  auto({ key: 'appointment_assigned', section: 'Appointments', label: 'Appointment Booked for Me', when: 'When someone is put on an appointment', to: 'Newly assigned people', channels: ['LINE', 'In-app'], description: 'Tells people an appointment was booked for them' }),
  auto({ key: 'appointment_changed', section: 'Appointments', label: 'Appointment Postponed or Cancelled', when: 'On postpone / cancel', to: 'Booker · Assigned people', channels: ['LINE', 'In-app'], description: 'Carries the new time or the cancellation reason' }),
  auto({ key: 'appointment_arrived', section: 'Appointments', label: 'Customer Arrived', when: 'When Arrived is pressed', to: 'Salesperson · Co-sales', channels: ['LINE', 'In-app'], description: 'The visit report is waiting on My Day' }),

  // ── Planning & Visits ───────────────────────────────────────────────────────
  auto({ key: 'daily_brief', section: 'Planning & Visits', label: 'Morning Brief', when: '08:00 Mon–Sat', to: 'Sales · Closer · Manager', channels: ['LINE', 'In-app', 'Telegram/WhatsApp/WeCom'], description: "Today's tasks & overdue summary", sample: '📋 Good morning, John!\nToday you have 5 tasks (2 overdue).' }),
  auto({ key: 'midday', section: 'Planning & Visits', label: 'Midday Update', when: '12:00 Mon–Sat', to: 'Sales · Closer · Manager', channels: ['LINE'], description: 'Pending tasks at midday' }),
  auto({ key: 'afternoon', section: 'Planning & Visits', label: 'Afternoon Update', when: '16:00 Mon–Sat', to: 'Sales · Closer · Manager', channels: ['LINE'], description: 'Remaining tasks before end of day' }),
  auto({ key: 'evening', section: 'Planning & Visits', label: 'Evening Summary (brief)', when: '18:00 Mon–Sat', to: 'Sales · Closer · Manager', channels: ['LINE'], description: 'End-of-day performance summary' }),
  auto({ key: 'dpc_l1', section: 'Planning & Visits', label: 'Daily Planning · L1 Notify Sales', when: '07:30', to: 'Sales · Closer', channels: ['LINE', 'In-app'], description: 'Below minimum activities today → remind the user' }),
  auto({ key: 'dpc_l2', section: 'Planning & Visits', label: 'Daily Planning · L2 Notify Manager', when: '07:45', to: 'Manager', channels: ['LINE', 'In-app'], description: 'List of users below target' }),
  auto({ key: 'dpc_l3', section: 'Planning & Visits', label: 'Daily Planning · L3 Re-alert', when: '08:00', to: 'Manager', channels: ['LINE', 'In-app'], description: 'Still below target → re-alert' }),
  auto({ key: 'plan_reminder', section: 'Planning & Visits', label: 'Plan Reminder', when: '17:00', to: 'Sales', channels: ['LINE', 'In-app'], description: 'Planned visit not executed yet' }),
  auto({ key: 'plan_escalation', section: 'Planning & Visits', label: 'Plan Escalation', when: '17:30', to: 'Manager', channels: ['LINE', 'In-app'], description: 'Escalate unexecuted plans' }),
  auto({ key: 'five_day_alert', section: 'Planning & Visits', label: '5-Day Plan Alert', when: '08:35 Mon–Sat', to: 'Manager · Admin · Super admin · Closer', channels: ['LINE'], description: 'One message for the team: salespeople with plans still open after 5 days', sample: '⚠️ Plans pending over 5 days — 2 salespeople, 17 plans\n• Anna — 12 (oldest 2026-08-20)' }),
  auto({ key: 'monthly_line_reminder', section: 'Planning & Visits', label: "This Week's Plan", when: '08:45 on the 1st, 8th, 15th, 22nd', to: 'Sales · Admin (summary)', channels: ['LINE'], description: "Each salesperson's plans for the next 7 days" }),
  auto({ key: 'weekly_email_alert', section: 'Planning & Visits', label: 'Weekly Pending-Plans Email', when: '09:05 Monday', to: 'Admin · Super admin · Closer', channels: ['Email'], description: 'Plans still open after 7 days, by salesperson' }),
  auto({ key: 'visit_no_plan', section: 'Planning & Visits', label: 'No Plan Reminder', when: '09:00', to: 'Sales', channels: ['In-app'], description: 'Sales has no visit plan today' }),
  auto({ key: 'visit_escalate', section: 'Planning & Visits', label: 'Escalate No Plan', when: '10:00', to: 'Manager', channels: ['In-app'], description: 'Escalate sales with no plan' }),
  auto({ key: 'visit_sla', section: 'Planning & Visits', label: 'Pending Reports (SLA)', when: '14:00', to: 'Manager', channels: ['In-app'], description: 'Reports pending over SLA' }),
  auto({ key: 'notif_daily', section: 'Planning & Visits', label: 'Daily Schedule Push', when: '08:00', to: 'Sales', channels: ['LINE', 'In-app'], description: "Today's plan pushed to LINE", defaultOn: false }),
  auto({ key: 'team_no_checkin', section: 'Planning & Visits', label: 'Team Not Checked In', when: '10:30', to: 'Closer', channels: ['LINE', 'In-app'], description: 'Team members with no check-in yet today', defaultOn: false }),
  auto({ key: 'focus_agencies', section: 'Planning & Visits', label: 'Focus Agencies & Onboarding', when: '09:00', to: 'Sales', channels: ['In-app'], description: 'Agencies to focus on today, and onboarding steps due', defaultOn: false }),
  auto({ key: 'notif_summary', section: 'Planning & Visits', label: 'Evening Daily Summary (admins)', when: '18:00', to: 'Admin', channels: ['LINE', 'In-app', 'Email'], description: 'End-of-day org summary', defaultOn: false }),
  auto({ key: 'notif_tomorrow', section: 'Planning & Visits', label: "Tomorrow's Plans", when: '19:00', to: 'Sales', channels: ['LINE', 'In-app'], description: 'Preview tomorrow plans', defaultOn: false }),
  auto({ key: 'notif_underplanned', section: 'Planning & Visits', label: 'Underplanned Warning (<3)', when: '19:30', to: 'Sales', channels: ['LINE', 'In-app'], description: 'Fewer than 3 plans for tomorrow', defaultOn: false }),
  auto({ key: 'monthly_low_plan', section: 'Planning & Visits', label: 'Monthly Low-Plan Alert', when: '09:00 on the 2nd', to: 'Closer', channels: ['LINE', 'In-app'], description: 'Salespeople with too few plans for the month', defaultOn: false }),
  auto({ key: 'visit_overdue_nudge', section: 'Planning & Visits', label: 'Visit Running Over 30 Min', when: 'Every 10 min', to: 'The salesperson', channels: ['LINE', 'Telegram/WhatsApp/WeCom'], description: 'A visit checked in more than 30 minutes ago without check-out' }),
  auto({ key: 'visit_checkout_thanks', section: 'Planning & Visits', label: 'Visit Check-out Thank-you', when: 'On visit check-out', to: 'The salesperson', channels: ['LINE'], description: 'A thank-you after checking out of a visit' }),
  auto({ key: 'follow_up_ring', section: 'Planning & Visits', label: 'Follow-up Ringing', when: 'At the date and time set on a report (checked every minute, 08:00–20:00); it rings only in the person\'s ringing hours, 09:00–18:00 on their working days, and waits for 09:00 otherwise', to: 'The salesperson who follows up', channels: ['In-app'], description: 'Rings like a phone for up to a minute, again every 5 minutes, at most 6 times, until it is answered or put off. Only follow-ups set on the report form.' }),
  auto({ key: 'record_chat', section: 'Planning & Visits', label: 'Chat on an Activity', when: 'When somebody writes in the chat of an activity or an office visit', to: 'Its salesperson, everybody who wrote there, and the people tagged with @', channels: ['In-app'], description: 'Rings like a phone. A comment on a task follows the two task switches in Tasks & Approvals.' }),
  auto({ key: 'office_visit_assigned', section: 'Planning & Visits', label: 'Office Visit Assigned', when: 'When an office visit is assigned', to: 'Assigned salespeople', channels: ['In-app'], description: 'Please complete your report on My Day' }),
  // Manager, 2026-12-12; the owner chose the people to be picked here, and Matrix plans to count (plan-created/).
  auto({ key: 'plan_created', section: 'Planning & Visits', label: 'New Plan Entered', when: 'When a person enters a plan', to: 'The people chosen below, never the person who entered it', channels: ['In-app'], description: 'A seller enters a plan in Activity Plan, My Day, Add Visit, a bulk plan or the Agency Matrix (P included): one bell and phone push per save, a bulk or repeating plan as one summary. Never for plans the system makes. Nobody is told until people are chosen below.', sample: '🗓️ New plan: Aleksei → Trivedi Real Estate, 24 Dec (Call Agency)\nEntered by Aleksei in the Agency Matrix.' }),
  // Ringing hours (owner, 2027-01-02: "If we assign them in task or plan they will have ringing reminder
  // also they phone need to ring"): the seller a plan is for is rung when it is given, 30 minutes
  // before its time and at its time - each only in their ringing hours (ring-hours.rules.ts).
  auto({ key: 'plan_assigned', section: 'Planning & Visits', label: 'Plan Given to Me', when: 'When somebody else enters a plan for you (Activity Plan, My Day, Add Visit, a bulk plan, the Agency Matrix)', to: 'The seller the plan is for, never the person who entered it', channels: ['In-app'], description: 'Rings like a phone. One message per save: several plans at once are one summary.' }),
  auto({ key: 'plan_time_reminder', section: 'Planning & Visits', label: 'Plan Time Reminder', when: '30 minutes before and at the time set on a plan (checked every 5 minutes, 07:00–21:55)', to: 'The seller and the people going along', channels: ['In-app'], description: 'Rings like a phone. Only for plans given a time of day and not checked in yet; each step once.' }),

  // ── Sales & Leads ───────────────────────────────────────────────────────────
  auto({ key: 'lead_created', section: 'Sales & Leads', label: 'New Lead', when: 'When a lead is created', to: 'Owners · Managers', channels: ['In-app'], description: 'A new lead was registered' }),
  auto({ key: 'lead_assigned', section: 'Sales & Leads', label: 'Lead Assigned to Me', when: 'When a lead is assigned', to: 'New owners', channels: ['In-app'], description: 'A lead was assigned to you' }),
  auto({ key: 'lead_status_changed', section: 'Sales & Leads', label: 'Lead Closed or Reopened', when: 'When a lead is closed or reopened', to: 'Owners · Managers', channels: ['In-app'], description: 'The lead changed status' }),
  auto({ key: 'followup_reminders', section: 'Sales & Leads', label: 'Follow-up Reminders', when: '08:00 · 13:00 · 16:00 · 18:00', to: 'Lead owners · Task assignees', channels: ['In-app'], description: 'Follow-ups and tasks due' }),
  auto({ key: 'followup_escalation', section: 'Sales & Leads', label: 'Overdue Follow-up Escalation', when: '09:00', to: 'Owner, then managers', channels: ['In-app'], description: 'Follow-ups overdue by 1 / 3 / 5 / 7 days' }),
  auto({ key: 'online_lead_response_due', section: 'Sales & Leads', label: 'Online Lead Waiting for First Answer', when: 'Every 15 min, 08:00–20:45, when the 1-hour target comes', to: 'The seller · Online Sale staff while unassigned', channels: ['In-app', 'LINE'], description: 'A new online lead has not been contacted within its 1-hour target' }),
  auto({ key: 'online_lead_overdue', section: 'Sales & Leads', label: 'Online Leads Unanswered (Managers)', when: 'Every 15 min, an hour past the target', to: 'Managers and Online Sale', channels: ['In-app', 'LINE'], description: 'Online leads still not contacted an hour after their 1-hour target' }),
  auto({ key: 'daily_reminders', section: 'Sales & Leads', label: 'Daily Reminders (No visit / No sales)', when: '08:00', to: 'Owner', channels: ['In-app'], description: 'No visit 30d / no sales 60d / no follow-up' }),
  auto({ key: 'contract_expiry', section: 'Sales & Leads', label: 'Contract Expiry Alert', when: '08:15', to: 'Owner · Manager', channels: ['In-app'], description: 'Agency agreement expiring soon' }),
  auto({ key: 'weekly_price_list', section: 'Sales & Leads', label: 'Weekly Price List', when: '09:00 Monday', to: 'Sales · Admin (summary)', channels: ['LINE'], description: 'Price list and booking links for the week' }),
  // Owner, 2026-12-15 (#32 Pipelines): viewing-journey/. Off until the owner turns it on.
  auto({ key: 'viewing_journey', section: 'Sales & Leads', label: 'After-Viewing Journey', when: 'Every 15 min: 1 hour, 1 day, 2 days and 1 week after a viewing, then every month (08:00–20:00)', to: "The customer's salesperson", channels: ['In-app'], defaultOn: false, description: 'After a customer views a project, the seller gets a follow-up task for each step and is rung at its time, like Follow-up Ringing - which must be on as well. Off: no new journeys, no new steps, and no journey rings.' }),

  // ── Deals & Payments ────────────────────────────────────────────────────────
  auto({ key: 'deal_digest', section: 'Deals & Payments', label: 'Deals to Follow Up', when: '08:05', to: 'Deal owner', channels: ['In-app'], description: 'Overdue & stale deals per owner' }),
  // Owner, 2026-12-09 (53.jpg): "the seller gets a daily reminder". deals/follow-up-daily.rules.ts
  auto({ key: 'follow_up_daily', section: 'Deals & Payments', label: 'Daily Follow-up List', when: 'Every morning, at the time set here', to: "The deal's salesperson", channels: ['In-app'], defaultTime: '08:10', description: 'One message a day: the follow-ups due today, the overdue ones, and online customers still in their 3-day follow-up. A seller with nothing due gets nothing', sample: '📋 Your follow-ups today (4)\nToday: 1 — Anna Petrova\nOverdue: 1 — Mr. Lee\nOnline 3-day follow-up: Khun Dao (day 2 of 3), Mark Chen (day 1 of 3)' }),
  auto({ key: 'deal_call_task', section: 'Deals & Payments', label: 'New Deal — Call the Customer', when: 'When a deal is created', to: 'Deal owner', channels: ['In-app'], description: 'A task to call the customer' }),
  auto({ key: 'deal_info_incomplete', section: 'Deals & Payments', label: 'Deal Information Incomplete', when: '09:10 daily', to: "The deal's salesperson", channels: ['In-app'], description: 'An open deal still has blank fields — one message per person, not per deal', sample: '📝 3 deals still incomplete\nSukhumvit 2BR — still missing: Selling price, Quota / ownership type, Next follow-up date' }),
  // The gap its sibling cannot cover: the hourly nudge messages the SELLER, so a deal with no
  // seller is never chased by anyone. Daily, to the people who can actually assign one.
  auto({ key: 'deal_no_seller', section: 'Deals & Payments', label: 'Open Deal With No Salesperson', when: '08:25', to: 'Manager · Admin · Super admin', channels: ['In-app'], description: 'Open deals nobody owns - the hourly incomplete-deal reminder cannot chase these, because there is nobody to remind', sample: '👤 4 open deals with no salesperson - the oldest has been waiting 38 days' }),
  auto({ key: 'deal_won_lost', section: 'Deals & Payments', label: 'Deal Won or Lost', when: 'When a deal is won or lost', to: 'Salesperson · Closer', channels: ['In-app'], description: 'The outcome of a deal' }),
  auto({ key: 'payment_reminder', section: 'Deals & Payments', label: 'Payment Due', when: '07:30', to: "Deal's salesperson", channels: ['In-app'], description: 'An instalment is due (7 / 3 / 0 days, 1 day overdue)' }),
  auto({ key: 'deposit_followup', section: 'Deals & Payments', label: 'Open Deposit Follow-up', when: '08:00', to: "Lead's salesperson", channels: ['LINE'], description: 'An agency deposit is still open' }),
  manual({ key: 'deposit_followup_manual', section: 'Deals & Payments', label: 'Deposit Follow-up (sent by a person)', when: 'When someone presses Follow up', to: 'The salesperson', channels: ['LINE'], description: 'Sent from the Deposits page' }),
  auto({ key: 'unit_request', section: 'Deals & Payments', label: 'Unit Request Updates', when: 'When a unit request is created, assigned or given an appointment', to: 'Closer · Requester', channels: ['In-app', 'Telegram/WhatsApp/WeCom', 'LINE'], description: 'Unit request progress' }),

  // ── Tasks & Approvals ───────────────────────────────────────────────────────
  auto({ key: 'task_assigned', section: 'Tasks & Approvals', label: 'Task Assigned to Me', when: 'When a task is created or assigned', to: 'Assignees', channels: ['In-app'], description: 'Includes tasks created by a workflow step' }),
  auto({ key: 'workflow_tagged', section: 'Tasks & Approvals', label: 'Tagged on a Workflow', when: 'When someone starts a workflow and tags you', to: 'Tagged staff, except whoever started it', channels: ['In-app'], description: 'You follow this workflow; its steps arrive as tasks' }),
  // FR08: the rescheduling itself. In-app only - a moved deadline is news, not an interruption.
  // ── Holding units (spec 2026-10-14, phase 3) ──
  // Only the six this phase actually emits. The refund workflow's five keys are registered with
  // the workflow in phase 4: a switch that can never fire is worse than an honest gap.
  auto({ key: 'holding_assigned', section: 'Sales & Leads', label: 'Holding Assigned to Me', when: 'When a holding is created for you', to: 'Seller · Closer', channels: ['In-app'], description: 'A unit is being held for your customer' }),
  auto({ key: 'holding_followup_due', section: 'Sales & Leads', label: 'Holding Follow-up Due', when: '08:20 on the day', to: 'The seller on the follow-up', channels: ['In-app', 'LINE'], description: 'Says that recording the outcome is what completes it' }),
  auto({ key: 'holding_followup_overdue', section: 'Sales & Leads', label: 'Holding Follow-up Not Recorded', when: '17:00, while no outcome is recorded', to: 'Seller · Manager', channels: ['In-app', 'LINE'], description: 'A follow-up whose day has passed with nothing written' }),
  auto({ key: 'holding_expiring', section: 'Sales & Leads', label: 'Holding Expiring Soon', when: '3 days and 1 day before the deadline', to: 'Seller · Closer · Manager', channels: ['In-app', 'LINE'], description: 'Counts today as a day, because today is the last chance' }),
  auto({ key: 'holding_expired', section: 'Sales & Leads', label: 'Holding Expired', when: 'The morning after it runs out', to: 'Seller · Closer · Manager', channels: ['In-app', 'LINE'], description: 'The unit is no longer being held' }),
  auto({ key: 'holding_escalation', section: 'Sales & Leads', label: 'Holding Needs Attention', when: '17:00, on two missed follow-ups or a low probability', to: 'Manager · Closer', channels: ['In-app'], description: 'Goes to a manager rather than nagging the seller again' }),
  // ── Holding refunds (spec section 7, phase 4) ──
  auto({ key: 'holding_refund_requested', section: 'Sales & Leads', label: 'Holding Refund Requested', when: 'When a seller records a refund request', to: 'Manager · Closer', channels: ['In-app', 'LINE'], description: 'Says whether the holding is refundable by its own terms' }),
  auto({ key: 'holding_manager_meeting', section: 'Sales & Leads', label: 'Customer Meeting Needed', when: 'When a manager starts reviewing a refund', to: 'The assigned manager', channels: ['In-app', 'LINE'], description: 'A refundable holding is never held up by the meeting, and the message says so' }),
  auto({ key: 'holding_refund_decision', section: 'Sales & Leads', label: 'Holding Refund Decided', when: 'When a manager records the outcome', to: 'Seller · Closer', channels: ['In-app', 'LINE'], description: 'Carries the outcome and the reason' }),
  auto({ key: 'holding_refund_paid', section: 'Sales & Leads', label: 'Holding Refund Paid', when: 'When the refund is completed', to: 'Seller · Closer · Manager', channels: ['In-app', 'LINE'], description: 'With the amount and the transaction reference' }),
  auto({ key: 'holding_refund_overdue_review', section: 'Sales & Leads', label: 'Refund Waiting Too Long', when: `17:00, after 3 days with no decision`, to: 'Manager · Admin', channels: ['In-app', 'LINE'], description: 'The money’s clock, not the manager’s convenience' }),
  auto({ key: 'task_due_changed', section: 'Tasks & Approvals', label: 'Task Due Date Changed', when: 'When somebody moves a task’s due date', to: 'Everybody responsible, except whoever moved it', channels: ['In-app'], description: 'Says both dates, and whether it got sooner' }),
  auto({ key: 'task_overdue_daily', section: 'Tasks & Approvals', label: 'Overdue Tasks', when: '09:00 and 14:00', to: 'Assignees', channels: ['In-app', 'LINE', 'Telegram/WhatsApp/WeCom'], description: 'One list per person of tasks past their due date, on the first day they are late', defaultOn: false }),
  // The second half of the owner's 5 October rule: once something has been ignored for more than a
  // day the pace steps up. Its own switch, so the nagging half can be turned off without losing the
  // daily list — which is what someone would otherwise do by muting everything.
  auto({ key: 'task_overdue_escalation', section: 'Tasks & Approvals', label: 'Overdue Tasks — repeated reminder', when: 'Every 2 hours, 09:00–18:00', to: 'Assignees', channels: ['In-app', 'LINE', 'Telegram/WhatsApp/WeCom'], description: 'For tasks more than one day late, until they are done', defaultOn: false }),
  auto({ key: 'task_nudge', section: 'Tasks & Approvals', label: 'Task Comments & Reminders', when: 'When somebody comments on your task, or sends you a reminder about it', to: 'The assignee, or the people already in the thread', channels: ['In-app'], description: 'Talking about a task, and being nudged about one. Separate from the flow events above so a nudge can be switched off without losing the assignment itself.' }),
  auto({ key: 'meeting_tagged', section: 'Tasks & Approvals', label: 'Put on a Meeting', when: 'When somebody adds you to a meeting that is still to come', to: 'Each person added (not the one adding)', channels: ['In-app'], description: 'Rings like a phone; a task for the meeting is put on your list and calendar at its day and time' }),
  // Management > Documents (2026-12-10): "the author can tag people. Tagged people get a notification
  // and must acknowledge the document." The tag itself, and the reminder on day 1 / 3 / 7 as
  // Rules & Regulations reminds; each has its own switch.
  auto({ key: 'document_tagged', section: 'Tasks & Approvals', label: 'Tagged on a Document', when: 'When somebody tags you on a company document, or the document starts asking to be acknowledged', to: 'Each person tagged (not the one tagging)', channels: ['In-app', 'LINE', 'Telegram/WhatsApp/WeCom'], description: 'Opens the document on the Documents page. When the document asks for it, the message asks you to read it and press Acknowledge.' }),
  auto({ key: 'document_ack_reminder', section: 'Tasks & Approvals', label: 'Document Not Acknowledged', when: '10:00 (day 1 / 3 / 7 after being asked)', to: 'People tagged who have not acknowledged', channels: ['In-app', 'LINE', 'Telegram/WhatsApp/WeCom'], description: 'One message a person, naming the documents still waiting for their acknowledgement' }),
  auto({ key: 'meeting_agenda_reminder', section: 'Tasks & Approvals', label: 'Monday Meeting Agenda', when: 'Friday 09:00, and the last reminder Saturday 10:00', to: 'Managers who have not added a topic yet', channels: ['In-app'], description: 'Makes the Monday meeting if nobody has; gives each manager a task due Saturday 17:00 that closes when they add a topic' }),
  auto({ key: 'week_plan_reminder', section: 'Tasks & Approvals', label: 'Plan Next Week', when: 'Friday 09:00, and the last reminder Saturday 10:00', to: 'Sellers with nothing planned for next week', channels: ['In-app'], description: 'A task to plan next week’s agency visits, calls, materials and customer follow-ups on Activity Plan' }),
  auto({ key: 'task_time_reminder', section: 'Tasks & Approvals', label: 'Task Time Reached', when: '30 minutes before and at the time set on a task (checked every 5 minutes, 07:00–21:00)', to: 'Everybody on the task', channels: ['In-app'], description: 'Rings like a phone. Only for tasks given a time of day; each step once per task.' }),
  // Ringing hours (owner, 2027-01-02: "Hold it, ring at 09:00"). Phones ring only 09:00-18:00 Bangkok on
  // each person's working days; this is the one ring for what came in outside them (ring-hours.rules.ts).
  auto({ key: 'held_digest', section: 'Tasks & Approvals', label: 'Ring at 09:00 for What Came In After Hours', when: '09:00 on your working days (looked at again every 15 minutes until 11:45, once a day)', to: 'Everybody with unread notifications from outside their ringing hours', channels: ['In-app'], description: 'Phones ring only 09:00–18:00 on each person\'s working days (their Staff Calendar, own days off, approved leave, company holidays). A notification outside those hours is in the bell at once without a sound; this rings once for all of them, counting the last 14 days at most. Off: they stay in the bell, silent.' }),
  auto({ key: 'task_mention', section: 'Tasks & Approvals', label: 'Asked on a Task (@)', when: 'When somebody names you with @ in a task conversation', to: 'The people named', channels: ['In-app'], description: 'Somebody needs your answer. Rings like a phone on the screen until it is opened or dismissed.' }),
  auto({ key: 'management_task_flow', section: 'Tasks & Approvals', label: 'Management Task Updates', when: 'Assigned · waiting approval · approved · rejected · transferred', to: 'Assignee or managers', channels: ['In-app'], description: 'The management task flow' }),
  auto({ key: 'approval_requested', section: 'Tasks & Approvals', label: 'Approval Requested', when: 'When an approval is requested', to: 'Approver', channels: ['In-app', 'LINE', 'Telegram/WhatsApp/WeCom'], description: 'Something is waiting for your approval' }),
  auto({ key: 'approval_tagged', section: 'Tasks & Approvals', label: 'Tagged on an Approval Request', when: 'When someone tags you on an approval request', to: 'Tagged people', channels: ['In-app', 'LINE', 'Telegram/WhatsApp/WeCom'], description: 'You were tagged on a request' }),
  auto({ key: 'approval_request_decided', section: 'Tasks & Approvals', label: 'Approval Request Decided', when: 'When an approval request is approved or rejected', to: 'Requester and tagged people', channels: ['In-app', 'LINE', 'Telegram/WhatsApp/WeCom'], description: 'The outcome of a request you made or were tagged on' }),
  auto({ key: 'expense_submitted', section: 'Tasks & Approvals', label: 'Expense Submitted', when: 'When an expense is raised', to: 'Approvers', channels: ['In-app'], description: 'An expense is waiting for approval' }),
  auto({ key: 'expense_approved', section: 'Tasks & Approvals', label: 'Expense Approved', when: 'When an expense is approved', to: 'The person who raised it', channels: ['In-app'], description: 'Your expense was approved' }),
  auto({ key: 'expense_rejected', section: 'Tasks & Approvals', label: 'Expense Rejected', when: 'When an expense is rejected', to: 'The person who raised it', channels: ['In-app'], description: 'Your expense was rejected, with the reason' }),

  // ── Inventory & PR ──────────────────────────────────────────────────────────
  auto({ key: 'pr_morning', section: 'Inventory & PR', label: 'PR Morning Alert', when: '08:30', to: 'Admin · PR owner', channels: ['LINE'], description: 'Open/overdue PRs each morning' }),
  auto({ key: 'pr_due_soon', section: 'Inventory & PR', label: 'PR Due in 3 Days', when: '08:15 Mon–Sat', to: 'PR owner', channels: ['LINE'], description: 'A PR is due in 3 days' }),
  auto({ key: 'pr_escalation', section: 'Inventory & PR', label: 'PR Escalation', when: '08:30 Mon–Sat', to: 'PR owner · Closer (7d) · Admin (14d)', channels: ['LINE'], description: 'Open PRs; team closers after 7 days, admins after 14' }),
  auto({ key: 'pr_submitted', section: 'Inventory & PR', label: 'PR Submitted', when: 'When a PR is submitted', to: 'Approvers', channels: ['In-app', 'LINE'], description: 'A purchase request needs approval' }),
  // FR08 "notify on replies": before this a PR comment reached nobody at all.
  auto({ key: 'pr_comment', section: 'Inventory & PR', label: 'New PR Comment', when: 'When somebody comments on a PR', to: 'Requester, responsible person and approver, except the commenter', channels: ['In-app', 'LINE', 'Telegram/WhatsApp/WeCom'], description: 'Carries the first 200 characters of the comment' }),
  auto({ key: 'pr_approved', section: 'Inventory & PR', label: 'PR Approved', when: 'When a PR is approved', to: 'PR owner', channels: ['In-app', 'LINE'], description: 'Your purchase request was approved' }),
  auto({ key: 'pr_rejected', section: 'Inventory & PR', label: 'PR Rejected', when: 'When a PR is rejected', to: 'PR owner', channels: ['In-app', 'LINE'], description: 'Your purchase request was rejected' }),
  auto({ key: 'stock_received', section: 'Inventory & PR', label: 'Stock Received', when: 'When stock is received', to: 'PR owner', channels: ['In-app'], description: 'Items on a PR were received' }),
  auto({ key: 'stock_low', section: 'Inventory & PR', label: 'Stock Below Minimum', when: 'When stock drops below minimum', to: 'Managers', channels: ['In-app', 'Email'], description: 'An item needs reordering' }),
  auto({ key: 'stock_distributed', section: 'Inventory & PR', label: 'Brochures Distributed', when: 'When brochures are distributed', to: 'Managers', channels: ['In-app'], description: 'A brochure distribution was recorded' }),

  // ── Construction ────────────────────────────────────────────────────────────
  auto({ key: 'construction_upcoming', section: 'Construction', label: 'Construction Update Upcoming', when: '08:10', to: 'Responsible person', channels: ['In-app'], description: 'A construction update is coming due' }),
  auto({ key: 'construction_due', section: 'Construction', label: 'Construction Update Due', when: '08:10', to: 'Responsible person', channels: ['In-app', 'LINE'], description: 'A construction update is due today' }),
  auto({ key: 'construction_overdue', section: 'Construction', label: 'Construction Update Overdue', when: '17:30', to: 'Responsible person · Approver · Managers', channels: ['In-app', 'LINE', 'Email'], description: 'A construction update is overdue' }),
  auto({ key: 'construction_submitted', section: 'Construction', label: 'Construction Update Submitted', when: 'When an update is submitted', to: 'Approvers', channels: ['In-app'], description: 'An update is waiting for approval' }),
  auto({ key: 'construction_approved', section: 'Construction', label: 'Construction Update Approved', when: 'When an update is approved', to: 'Owner', channels: ['In-app'], description: 'Your update was approved' }),

  // ── Promotions & Marketing ──────────────────────────────────────────────────
  manual({ key: 'promotion_published', section: 'Promotions & Marketing', label: 'Promotion Published', when: 'When someone publishes a promotion', to: 'Promotion audience', channels: ['In-app', 'LINE', 'Telegram/WhatsApp/WeCom'], description: 'Sent when a person publishes' }),
  auto({ key: 'promotion_reminders', section: 'Promotions & Marketing', label: 'Promotion Start & Expiry Reminders', when: 'Every 10 min (start, 7 / 3 / 1 days left, expired)', to: 'Promotion audience', channels: ['In-app', 'LINE', 'Telegram/WhatsApp/WeCom'], description: 'Scheduled publishing and countdown reminders' }),
  manual({ key: 'promotion_message_send', section: 'Promotions & Marketing', label: 'External Promotion Message', when: 'When someone sends it', to: 'The emails / LINE ids typed in', channels: ['Email', 'LINE'], description: 'Sent from Promotion Messages' }),
  auto({ key: 'promo_message_sent', section: 'Promotions & Marketing', label: 'External Message Sent (notice)', when: 'After an external message is sent', to: 'Author · Managers', channels: ['In-app'], description: 'Record that a message went out' }),
  auto({ key: 'quota_unit_added', section: 'Promotions & Marketing', label: 'Unit Added to a Campaign', when: 'When a unit is added', to: 'Campaign audience', channels: ['In-app'], description: 'Selling quota change' }),
  auto({ key: 'quota_unit_moved', section: 'Promotions & Marketing', label: 'Unit Moved Between Campaigns', when: 'When a unit is moved', to: 'Campaign audience', channels: ['In-app'], description: 'Selling quota change' }),
  auto({ key: 'advertising_updates', section: 'Promotions & Marketing', label: 'Advertising Request Updates', when: 'Submitted · stage change · rejected', to: 'Creator · Managers', channels: ['In-app'], description: 'Advertising support request progress' }),
  auto({ key: 'material_request_updates', section: 'Promotions & Marketing', label: 'Marketing Material Request Updates', when: 'Submitted · approved · rejected · delivered · cancelled', to: 'Creator · Managers · Agency Support', channels: ['In-app'], description: 'Marketing material request progress' }),
  auto({ key: 'marketing_approval_needed', section: 'Promotions & Marketing', label: 'Marketing Approval Needed', when: 'A budget, ad draft or social post is sent, or passes step 1', to: 'Managers (step 1) · Super admins (step 2)', channels: ['In-app'], description: 'A Marketing Center budget, ad draft or Social Center post is waiting for your approval' }),
  auto({ key: 'marketing_approval_decided', section: 'Promotions & Marketing', label: 'Marketing Approval Decided', when: 'Each step approved or rejected', to: 'Creator', channels: ['In-app'], description: 'The outcome of a budget, ad draft or social post you sent' }),
  auto({ key: 'social_task_due', section: 'Promotions & Marketing', label: 'Social Post Due', when: 'Every 15 min, in the hour before a task\'s intended time', to: 'The person assigned', channels: ['In-app'], description: 'A Social Center post is due to be published by hand' }),
  auto({ key: 'social_task_overdue', section: 'Promotions & Marketing', label: 'Social Posts Overdue', when: 'Daily 09:00', to: 'The person assigned', channels: ['In-app'], description: 'How many Social Center posts are past their time and not confirmed' }),
  auto({ key: 'social_schedule_post', section: 'Promotions & Marketing', label: 'Scheduled Social Draft Ready', when: 'When a repeating schedule starts its draft', to: 'The schedule\'s person', channels: ['In-app'], description: 'A draft post from a template is ready to check and send for approval' }),
  auto({ key: 'marketing_budget_alert', section: 'Promotions & Marketing', label: 'Marketing Budget Alert', when: 'Hourly, when Meta spend crosses 50 / 80 / 100 % of an approved budget', to: 'Creator · Managers', channels: ['In-app'], description: 'Once per line per approved budget' }),
  // Marketing Content Planner (owner, 2026-12-30: "with reminder ... notifications alerts")
  auto({ key: 'marketing_content_assigned', section: 'Promotions & Marketing', label: 'Content Item Given to You', when: 'When someone puts you on a content item, or a repeat plan makes items for you', to: 'Writer · Designer · Approver', channels: ['In-app'], description: 'A Content Planner item you write, design or approve' }),
  auto({ key: 'marketing_content_approval', section: 'Promotions & Marketing', label: 'Content Waiting for Your Approval', when: 'When it is sent, and daily 09:00 after 24 hours of waiting', to: 'The approver picked on the item', channels: ['In-app'], description: 'A Content Planner item is waiting for your decision' }),
  auto({ key: 'marketing_content_decided', section: 'Promotions & Marketing', label: 'Content Approved or Changes Asked', when: 'When the approver decides', to: 'Writer · Designer', channels: ['In-app'], description: 'The approver\'s decision, and the changes asked' }),
  auto({ key: 'marketing_content_due', section: 'Promotions & Marketing', label: 'Content Copy / Design Due', when: 'Daily 09:00: due tomorrow, due today, goes out today', to: 'Writer · Designer', channels: ['In-app'], description: 'Copy and design due the day before and on the day; approved content that goes out today' }),
  auto({ key: 'marketing_content_tagged', section: 'Promotions & Marketing', label: 'Tagged on a Content Item', when: 'When someone tags you on a content item', to: 'The people tagged', channels: ['In-app'], description: 'Someone tagged you on a Content Planner item: it shows in your duties and you may move it along' }),
  auto({ key: 'marketing_content_overdue', section: 'Promotions & Marketing', label: 'Content Duties Overdue', when: 'Daily 09:00', to: 'Each person with overdue duties', channels: ['In-app'], description: 'How many of your Content Planner duties are past their due day' }),

  // ── Training ────────────────────────────────────────────────────────────────
  auto({ key: 'course_assigned', section: 'Training', label: 'Course Assigned to Me', when: 'When a course is assigned', to: 'Learner', channels: ['In-app', 'LINE', 'Email'], description: 'A training course to complete' }),
  auto({ key: 'course_updated', section: 'Training', label: 'Course Updated', when: 'When a course gets a new version', to: 'Assignees', channels: ['In-app'], description: 'A course changed' }),
  auto({ key: 'attempt_passed', section: 'Training', label: 'Course Passed', when: 'When a test is passed', to: 'Learner · Assigner', channels: ['In-app'], description: 'Test result' }),
  auto({ key: 'attempt_failed', section: 'Training', label: 'Course Not Passed', when: 'When a test is failed', to: 'Learner · Assigner', channels: ['In-app'], description: 'Test result' }),
  auto({ key: 'certificate_issued', section: 'Training', label: 'Certificate Issued', when: 'When a certificate is issued', to: 'Learner', channels: ['In-app'], description: 'A certificate is ready' }),

  // ── Internal Chat ───────────────────────────────────────────────────────────
  // Staff messaging each other inside Agency Care. The switch here is the administrator's; each
  // person can also mute a single conversation from the conversation itself, and that is a
  // separate decision — either one off means no bell entry.
  // A comment on an Activity Feed item. Filed under Internal Chat because that is what it is —
  // one colleague writing to another inside Agency Care — and because the one entry already here
  // is the same shape. In-app ONLY, like chat: a feed comment is a nudge, not something worth
  // spending a LINE message on (the free plan's monthly allowance ran out on 10 Nov 2026).
  auto({ key: 'feed_comment', section: 'Internal Chat', label: 'Comment on Your Activity', when: 'When somebody comments on something you did', to: 'The person whose activity it is', channels: ['In-app'], description: 'The bell entry when a colleague comments on your item in the Activity Feed. Nobody is told when you comment on your own item, and an item with no person on the record (a deposit) has nobody to tell — the screen says so rather than implying a message went out.' }),
  auto({ key: 'chat_message', section: 'Internal Chat', label: 'New Employee Chat Message', when: 'When a colleague writes to you', to: 'The other members of the conversation', channels: ['In-app'], description: 'The bell entry for a message in Chat. It never carries the message to LINE or email — internal chat stays inside Agency Care.' }),

  // ── Announcements & Broadcasts ──────────────────────────────────────────────
  manual({ key: 'announcement_published', section: 'Announcements & Broadcasts', label: 'Announcement', when: 'When someone publishes one (now or scheduled)', to: 'Announcement audience', channels: ['In-app', 'LINE', 'Telegram/WhatsApp/WeCom'], description: 'Sent when a person publishes it' }),
  // Announcements have had comments since they shipped and notified NOBODY: `interact()` wrote
  // the row, emitted realtime and returned, so an author never learned anyone had replied.
  auto({ key: 'announcement_comment', section: 'Announcements & Broadcasts', label: 'Comment on Your Announcement', when: 'When somebody comments on one you published', to: 'The announcement author', channels: ['In-app'], description: 'The bell entry when a reader comments on an announcement you wrote. Commenting on your own announcement tells nobody.' }),
  manual({ key: 'broadcast', section: 'Announcements & Broadcasts', label: 'Broadcast', when: 'When someone sends one (now, scheduled or recurring)', to: 'Chosen employees or agencies', channels: ['LINE'], description: 'LINE broadcast from the Broadcast page' }),
  manual({ key: 'admin_run_now', section: 'Announcements & Broadcasts', label: 'Admin "Run Now" Buttons', when: 'When an admin presses Run / Send now', to: 'As the notification it runs', channels: ['LINE', 'In-app', 'Email'], description: 'The manual triggers on the Notification Center page' }),

  // ── Help Requests ───────────────────────────────────────────────────────────
  auto({ key: 'help_request_updates', section: 'Help Requests', label: 'Help Request Updates', when: 'Created · status changed · new comment', to: 'Handlers or requester', channels: ['In-app', 'LINE', 'Telegram/WhatsApp/WeCom'], description: 'Help request progress' }),
  auto({ key: 'help_request_sla', section: 'Help Requests', label: 'Help Request Overdue (SLA)', when: 'Every 15 min', to: 'Handlers · Managers', channels: ['In-app', 'LINE', 'Telegram/WhatsApp/WeCom'], description: 'A help request is past its SLA' }),

  // ── Events (CEMS module) ──────────────────────────────────────────────
  auto({ key: 'events_line', section: 'Announcements & Broadcasts', label: 'Events: Registration, QR Ticket & Check-in Messages', when: 'On registration / approval / reminder / check-in', to: 'Registered event guests (LINE)', channels: ['LINE'], defaultOn: false, description: 'The Events module messages guests who linked LINE: invitation, QR ticket, reminder, welcome at check-in. OFF until an administrator turns it on; the LINE channel master and the daily Events budget (EVENTS_LINE_DAILY_BUDGET) also apply.' }),

  // ── Regulations ─────────────────────────────────────────────────────────────
  manual({ key: 'regulation_published', section: 'Regulations', label: 'Regulation Published', when: 'When someone publishes a version', to: 'Regulation audience', channels: ['In-app', 'LINE', 'Telegram/WhatsApp/WeCom'], description: 'Sent when a person publishes' }),
  auto({ key: 'regulation_ack_reminder', section: 'Regulations', label: 'Regulation Not Acknowledged', when: '10:00 (day 1 / 3 / 7)', to: 'Members who have not acknowledged', channels: ['In-app', 'LINE', 'Telegram/WhatsApp/WeCom'], description: 'Please read and acknowledge' }),

  // ── To Agencies ─────────────────────────────────────────────────────────────
  auto({ key: 'agency_welcome_email', section: 'To Agencies', label: 'Agency Welcome Email', when: 'When an agency is approved', to: 'The agency', channels: ['Email'], description: 'Welcome to the Chaithanin Agency Network' }),
  auto({ key: 'agency_onboarding_greeting', section: 'To Agencies', label: 'New Agency — Greeting to the Salesperson', when: 'When an agency is approved', to: 'Assigned salesperson', channels: ['LINE'], description: 'Asks the salesperson to greet the new agency' }),
  auto({ key: 'agency_contact_sales', section: 'To Agencies', label: 'Agency Tapped "Contact My Sales"', when: 'When an agency taps it in LINE (at most once an hour)', to: 'Assigned sellers (or managers)', channels: ['In-app', 'LINE'], description: 'An agency wants to talk to their salesperson' }),
  auto({ key: 'workflow_agency_tagged', section: 'To Agencies', label: 'Agency Tagged on a Workflow', when: 'When someone starts a workflow with an agency taking part', to: 'The agency itself (its linked LINE)', channels: ['LINE'], defaultOn: false, description: 'This message goes OUTSIDE the company, to the agency. It starts Off: read the sample text, then turn it on. Only an agency that linked LINE through the bot receives it.', sample: 'Hello ABC Property, Chaithanin has started "Onboarding" with you. Ann Smith will follow up with you on the next steps.' }),

  // -- Integrations ------------------------------------------------------------
  auto({ key: 'booking_event_unmatched', section: 'Integrations', label: 'Booking Sale Credited To Nobody', when: '08:40 daily, while any event is unmatched', to: 'Admin · Super admin', channels: ['In-app'], description: 'Booking reported a unit sold under an agency name that matches nobody here, so the sale is in no agency figures or score until somebody corrects the name on the Booking Events page.', sample: '⚠️ Booking sales credited to nobody\n2 booking events from Booking have not reached an agency - 2 matched no agency.' }),
  // What agencies do in Booking (docs/AGENCY_QUOTATION_DISCOUNT_REQUIREMENTS.md AC-01, AC-05). A discount
  // request waits for an answer, so it is on; the rest start Off - an agency may log in many times a day.
  auto({ key: 'agency_discount_requested', section: 'Integrations', label: 'Agency Requested a Discount', when: 'When an agency presses Request Discount in Booking', to: 'Manager · Admin · Super admin · Closer · Agency Support', channels: ['In-app'], description: 'An agency is waiting for an answer on the Discount Requests page. Also pops up at once for whoever has Agency Care open.', sample: 'Discount request · ABC Property\nJohn Smith · Project LOVEIT · A1203\nRequested ฿30,000 off ฿3,500,000' }),
  auto({ key: 'agency_quotation_issued', section: 'Integrations', label: 'Agency Issued a Quotation', when: 'When an agency saves a quotation in Booking', to: 'Manager · Admin · Super admin · Closer · Agency Support', channels: ['In-app'], defaultOn: false, description: 'It is on the Agency Activity page either way.' }),
  auto({ key: 'agency_pricelist_downloaded', section: 'Integrations', label: 'Agency Downloaded a Price List', when: 'When an agency downloads or prints a price list in Booking', to: 'Manager · Admin · Super admin · Closer · Agency Support', channels: ['In-app'], defaultOn: false, description: 'It is on the Agency Activity page either way.' }),
  auto({ key: 'agency_login', section: 'Integrations', label: 'Agency Logged In to Booking', when: 'Every time an agency logs in to Booking', to: 'Manager · Admin · Super admin · Closer · Agency Support', channels: ['In-app'], defaultOn: false, description: 'One message per login, so it can be many a day. It is on the Agency Activity page either way.' }),
  // Sales support asked for in Booking (docs/SALES_SUPPORT_REQUESTS.md). Both on: an agency, and perhaps a customer, is waiting.
  auto({ key: 'sales_support_request', section: 'Integrations', label: 'Agency Asked for Sales Support', when: 'When an agency presses Request sales support in Booking', to: "The agency's seller · Seller's manager (Manager · Admin if there is none)", channels: ['In-app', 'LINE'], description: 'A customer wants to buy, needs a bigger discount, or the agency needs something else. A task is made for each person and rings in the app and on the phone. It is on the Agency Requests page either way.', sample: 'Sales support · ABC Property\nCustomer ready to buy · Project LOVEIT · A1203\nJohn Smith asks for ฿30,000 off ฿3,500,000' }),
  auto({ key: 'sales_support_reminder', section: 'Integrations', label: 'Sales Support Still Waiting', when: 'Every 5 minutes until somebody takes the inquiry (stops after 24 hours)', to: "The agency's seller · Seller's manager", channels: ['In-app'], description: 'Repeats until one of them presses Take inquiry. Off: the first message and the tasks still go out, but nobody is reminded.', sample: '⏰ Sales support still waiting (10 min)\nABC Property · Project LOVEIT · A1203\nNobody has taken it yet.' }),
  auto({ key: 'ctn_delivery_stuck', section: 'Integrations', label: 'CTN Delivery Gave Up', when: 'When an agency change runs out of attempts', to: 'Admin · Super admin', channels: ['In-app'], description: 'An agency change could not be delivered to CTN Booking and stopped retrying. It stays queued until someone retries it on the CTN Delivery page.', sample: '⚠️ CTN delivery gave up\n3 agency changes have stopped trying to reach CTN Booking - last error: HTTP 404.' }),
];

export const NOTIFICATION_KEYS = new Set(NOTIFICATIONS.map((n) => n.key));

/** The rows seeded into notification_settings: [key, label, defaultOn]. Channels first. */
export function seedRows(): [string, string, boolean][] {
  return [
    ...CHANNELS.map((c) => [CHANNEL_SWITCH_KEY[c.key], `Channel: ${c.label}`, c.defaultOn] as [string, string, boolean]),
    ...NOTIFICATIONS.filter((n) => n.kind === 'auto').map((n) => [n.key, n.label, n.defaultOn] as [string, string, boolean]),
  ];
}

/**
 * Switched OFF once at deploy, whatever they said before (owner, 2026-09-22): these never actually
 * ran — they also needed NOTIFY_ENABLED / DAILY_SUMMARY_ENABLED, which were never set — but their
 * cards said "On". Applied once (a marker row records it), so a later restart never turns off again
 * a switch an administrator has since turned on.
 */
export const OFF_AT_DEPLOY_2026_09 = ['notif_daily', 'notif_summary', 'notif_tomorrow', 'notif_underplanned'];
export const OFF_AT_DEPLOY_MARKER = '_applied_2026_09_env_gated_off';
