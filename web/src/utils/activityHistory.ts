/**
 * What the History drawer shows on each page, and where an entry links to (owner, 2026-11-30:
 * "add here and in every page in the system - history activities logs - the running list of all
 * our staff activities/updates ... who edited information or added new information").
 *
 * Pure on purpose - no React, no API - so the api tests import it and check it against the real
 * routes in App.tsx: a routed page that is neither mapped here nor marked as having no record type
 * of its own fails a test, so a new module cannot quietly open the drawer on "All activity".
 *
 * `entities` are the strings the server writes into `audit_logs.entity` (grep `audit.log(` and
 * `auditLog.create` in api/src). An empty list means the page has no record type of its own (a
 * dashboard, a report, a redirect) or a module whose writes are not audited yet - the drawer then
 * opens on "All activity", which is still the full running list.
 */

import { businessToday, shiftYmd } from './today';

export interface PageRule {
  /** Matched against `location.pathname`. A capture group, when present, is the record id. */
  re: RegExp;
  /** Chip label for the page's own scope. */
  label: string;
  /** Audit entity strings for the page. Empty = no record type of its own. */
  entities: string[];
  /** On a record's own page: the entities whose `entityId` is that record's id. */
  record?: string[];
  /**
   * The page is one pipeline's board: the server narrows `entities` to that pipeline's deals and
   * customers (api/src/audit-logs/audit-scope.rules.ts). Without it the Online Pipeline's History
   * showed every deal on both boards.
   */
  pipeline?: 'online';
}

const AGENCY_FAMILY = [
  'agency', 'agency_location', 'agency_onboarding', 'agency_matrix', 'agency_transfer', 'agency_promotion',
  // the Agencies hub's other sections: New Acquisition, Scores, Agency Sales (owner, 2026-12-01)
  'agency_lead', 'agency_score', 'agency_sale_import',
  // Mango Commission imports (2026-12-05)
  'mango_commission_import',
];
/** Rows keyed by the agency's own id, so an agency's page can ask for exactly its history. */
const AGENCY_RECORD = ['agency', 'agency_onboarding', 'agency_matrix'];
const DEAL_FAMILY = ['deal', 'deal_stage', 'deal_commission', 'deal_promotion_value', 'seller_name_link'];
const HOLDING_FAMILY = ['holding_unit', 'holding_refund', 'holding_follow_up'];
const PAYMENT_FAMILY = ['deal_payment_plan', 'deal_payment_schedule', 'deal_payment_transaction', 'deal_payment_reversal'];
const PEOPLE_FAMILY = ['employee', 'user', 'role_migration'];
const SOCIAL_FAMILY = [
  'social_post', 'social_account', 'social_account_group', 'social_official_post', 'social_media_file',
  'social_publishing_batch', 'social_publishing_task', 'social_export', 'social_schedule', 'social_post_template',
  'social_campaign',
];
const ZOHO_FAMILY = ['integration_connection', 'zoho_sync', 'zoho_import', 'zoho_dry_run', 'zoho_review', 'zoho_history'];
const META_FAMILY = ['meta_connection', 'meta_asset', 'meta_assets', 'meta_leads'];
const CUSTOMER_FAMILY = ['customer_lead', 'customer_record', 'customer_duplicate_override', 'customer_import'];
const PRICE_LIST_FAMILY = ['price_list_file', 'unit', 'price_list_import', 'unit_request'];
/**
 * What the online team does on the Online Pipeline (owner, 2026-12-08: "Activity history shows wrong
 * data"): its deals, and its customers - edited, handed to a colleague, given a note or a photo, a
 * visit, a task or an appointment. Only the deal family was here, so all of that was missing.
 */
const ONLINE_WORK = [
  'deal', 'deal_commission', 'deal_promotion_value', 'deal_payment_plan',
  'customer_lead', 'customer_record', 'office_visit', 'task', 'appointment',
];
const NONE: string[] = [];

/**
 * First match wins, so a record's page comes before its list. Every route in App.tsx must match
 * one of these (test: api/test/web/activity-history-every-page.spec.ts).
 */
export const PAGE_RULES: PageRule[] = [
  // ── Sales ──
  { re: /^\/online-sale\/pipeline(?:\/|$)/, label: 'Online pipeline', entities: ONLINE_WORK, pipeline: 'online' },
  { re: /^\/online-sale\/dashboard(?:\/|$)/, label: 'Online sale', entities: ['customer_lead', 'deal'] },
  { re: /^\/online-sale\/inbox(?:\/|$)/, label: 'Unified Inbox', entities: ['inbox_conversation', 'inbox_message', 'inbox_pipeline', 'inbox_card', 'wa_message'] },
  // the chats with agencies have a page of their own (2026-12-10); their records are the Inbox's
  { re: /^\/agency-inbox(?:\/|$)/, label: 'Agency Inbox', entities: ['inbox_conversation', 'inbox_message', 'inbox_pipeline', 'inbox_card', 'wa_message'] },
  // the online-lead rules are changed from Online Leads (2026-12-10)
  { re: /^\/online-sale(?:\/|$)/, label: 'Online leads', entities: ['customer_lead', 'customer_record', 'online_lead_rules'] },
  { re: /^\/deals\/departed(?:\/|$)/, label: 'Departed deals', entities: ['deal', 'legacy_activate_deal'] },
  { re: /^\/deals\/hidden(?:\/|$)/, label: 'Hidden deals', entities: ['deal'] },
  // the after-viewing journey (owner, 2026-12-15, #32): what was written on a step, and a journey ended by hand
  { re: /^\/deals\/journeys(?:\/|$)/, label: 'Pipelines & journeys', entities: ['viewing_journey', 'viewing_journey_step'] },
  // Events module (CEMS): its tables are evt_*, not audit rows.
  { re: /^\/(?:event-admin|event-checkin|events|my-tickets)(?:\/|$)/, label: 'Events', entities: NONE },
  { re: /^\/deals-venio(?:\/|$)/, label: 'Venio', entities: NONE },
  { re: /^\/deals(?:\/|$)/, label: 'Leads', entities: [...DEAL_FAMILY, 'deals_settings'] },
  { re: /^\/pipeline(?:\/|$)/, label: 'Pipeline', entities: ['deal', 'deal_stage'] },
  { re: /^\/closed-deals(?:\/|$)/, label: 'Closed deals', entities: ['deal'] },
  { re: /^\/bookings\/holding(?:\/|$)/, label: 'Holding', entities: HOLDING_FAMILY },
  { re: /^\/bookings\/sold(?:\/|$)/, label: 'Sold', entities: ['deal', 'booking'] },
  { re: /^\/bookings(?:\/|$)/, label: 'Bookings', entities: ['booking', 'unit'] },
  { re: /^\/booking-events(?:\/|$)/, label: 'Booking events', entities: ['booking_event'] },
  { re: /^\/holdings(?:\/|$)/, label: 'Holding', entities: HOLDING_FAMILY },
  { re: /^\/payments(?:\/|$)/, label: 'Payments', entities: PAYMENT_FAMILY },
  { re: /^\/payment-plans(?:\/|$)/, label: 'Payment plans', entities: ['payment_plan_master', 'deal_payment_plan'] },
  { re: /^\/commissions(?:\/|$)/, label: 'Commissions', entities: ['deal_commission', 'deal_commission_adjustment', 'deal_promotion_value', 'commission_setting'] },
  { re: /^\/price-list(?:\/|$)/, label: 'Price list', entities: PRICE_LIST_FAMILY },
  { re: /^\/customers\/([^/]+)/, label: 'Customers', entities: CUSTOMER_FAMILY, record: ['customer_lead'] },
  { re: /^\/customers(?:\/|$)/, label: 'Customers', entities: CUSTOMER_FAMILY },
  { re: /^\/leads-registration(?:\/|$)/, label: 'Leads registration', entities: ['customer_lead'] },
  { re: /^\/settings\/seller-mapping(?:\/|$)/, label: 'Seller mapping', entities: ['seller_name_link'] },
  // Sales, product and reference data (History, owner 2026-12-01 - these wrote no audit rows before).
  { re: /^\/contacts(?:\/|$)/, label: 'Contacts', entities: ['customer_record', 'customer_lead'] },
  { re: /^\/calls(?:\/|$)/, label: 'Calls', entities: ['call_history', 'call_campaign', 'call_campaign_target'] },
  { re: /^\/deposits(?:\/|$)/, label: 'Deposits', entities: ['agency_deposit', 'deposit_transaction'] },
  { re: /^\/projects(?:\/|$)/, label: 'Projects', entities: ['project'] },
  { re: /^\/construction(?:\/|$)/, label: 'Construction', entities: ['construction_schedule', 'construction_round'] },
  { re: /^\/selling-quota(?:\/|$)/, label: 'Selling quota', entities: ['selling_quota'] },
  { re: /^\/products(?:\/|$)/, label: 'Products', entities: ['product'] },
  { re: /^\/models(?:\/|$)/, label: 'Display models', entities: ['display_model'] },
  { re: /^\/posm(?:\/|$)/, label: 'POSM', entities: ['posm_item', 'posm_transaction', 'stock_distribution'] },
  { re: /^\/inventory(?:\/|$)/, label: 'Inventory', entities: ['stock_location', 'stock_transaction', 'stock_distribution', 'posm_item', 'inventory_asset', 'inventory_supplier'] },
  { re: /^\/master-data(?:\/|$)/, label: 'Master data', entities: ['region', 'branch', 'department', 'master_data_item'] },
  { re: /^\/training-test(?:\/|$)/, label: 'Training tests', entities: ['training_course', 'training_attempt'] },
  { re: /^\/training(?:\/|$)/, label: 'Training', entities: ['training_record'] },
  { re: /^\/evaluations(?:\/|$)/, label: 'Evaluations', entities: ['employee_evaluation'] },

  // ── Agencies ──
  { re: /^\/agencies\/([^/]+)/, label: 'Agencies', entities: AGENCY_FAMILY, record: AGENCY_RECORD },
  { re: /^\/agencies(?:\/|$)/, label: 'Agencies', entities: AGENCY_FAMILY },
  { re: /^\/agency-transfers(?:\/|$)/, label: 'Agency transfers', entities: ['agency_transfer'] },
  { re: /^\/agency-approvals(?:\/|$)/, label: 'Agency approvals', entities: ['agency'] },
  { re: /^\/agency-location-verification(?:\/|$)/, label: 'Location checks', entities: ['agency_location', 'agency'] },
  { re: /^\/agency-matrix(?:\/|$)/, label: 'Agency matrix', entities: ['agency_matrix'] },
  { re: /^\/agency-care\/promotions\/(?!create(?:\/|$))([^/]+)/, label: 'Agency promotions', entities: ['agency_promotion', 'promotion_template'], record: ['agency_promotion'] },
  { re: /^\/agency-care\/promotion/, label: 'Agency promotions', entities: ['agency_promotion', 'promotion_template'] },
  { re: /^\/agency-care\/discount-requests(?:\/|$)/, label: 'Discount requests', entities: ['agency_discount_request'] },
  // what agencies do in Booking: kept in booking_events, not in the audit log
  { re: /^\/agency-care\/activity(?:\/|$)/, label: 'Agency activity', entities: NONE },
  { re: /^\/agency-scores(?:\/|$)/, label: 'Agency scores', entities: ['agency_score'] },
  { re: /^\/agency-acquisition(?:\/|$)/, label: 'Acquisition', entities: ['agency_lead'] },
  // the onboardings, and the checklist topics managers keep (2026-12-15)
  { re: /^\/onboarding(?:\/|$)/, label: 'Onboarding', entities: ['agency_onboarding', 'onboarding_checklist'] },
  { re: /^\/assignments(?:\/|$)/, label: 'Assignments', entities: ['agency', 'assignment_plan'] },
  { re: /^\/(?:assignment-planner|auto-assign|quick-assign)(?:\/|$)/, label: 'Assignments', entities: ['agency', 'assignment_plan'] },
  { re: /^\/advertising\/([^/]+)/, label: 'Agency requests', entities: ['advertising_request', 'material_request'], record: ['advertising_request'] },
  { re: /^\/advertising(?:\/|$)/, label: 'Agency requests', entities: ['advertising_request', 'material_request'] },
  // Marketing requisitions (flow 2): who approved, handed over and was paid is in the request's own trail; the settings the administrators change are listed beside it
  { re: /^\/marketing-requisitions\/([^/]+)/, label: 'Marketing requisitions', entities: ['material_requisition', 'material_role_assignment', 'material_setting', 'posm_item', 'stock_location'], record: ['material_requisition'] },
  { re: /^\/marketing-requisitions(?:\/|$)/, label: 'Marketing requisitions', entities: ['material_requisition', 'material_role_assignment', 'material_setting', 'posm_item', 'stock_location'] },
  // the one-time sign-in page an agency lands on from the booking system: nothing is recorded there
  { re: /^\/sso\/booking(?:\/|$)/, label: 'Booking sign-in', entities: NONE },
  { re: /^\/material-requests\/([^/]+)/, label: 'Agency requests', entities: ['advertising_request', 'material_request'], record: ['material_request'] },
  { re: /^\/material-requests(?:\/|$)/, label: 'Agency requests', entities: ['advertising_request', 'material_request'] },
  { re: /^\/promotions(?:\/|$)/, label: 'Promotions', entities: ['promotion'] },
  { re: /^\/promotion-messages(?:\/|$)/, label: 'Promotion messages', entities: ['promotion_message'] },
  // Venio and the delivery logs (owner, 2026-12-01). Listed before the "none" rule below - first
  // match wins. POSM, Inventory and Calls are mapped with the sales data above (#483).
  { re: /^\/venio(?:\/|$)/, label: 'Venio', entities: ['venio_import'] },
  { re: /^\/ctn-delivery(?:\/|$)/, label: 'CTN delivery', entities: ['ctn_outbox'] },

  // ── Visits, calendar, tasks ──
  { re: /^\/visits\/([^/]+)/, label: 'Visits', entities: ['visit_plan'], record: ['visit_plan'] },
  { re: /^\/visits(?:\/|$)/, label: 'Visits', entities: ['visit_plan'] },
  { re: /^\/plans(?:\/|$)/, label: 'Visit plans', entities: ['visit_plan'] },
  { re: /^\/(?:my-visits|office-visits)(?:\/|$)/, label: 'Office visits', entities: ['office_visit'] },
  { re: /^\/appointments(?:\/|$)/, label: 'Appointments', entities: ['appointment'] },
  { re: /^\/activity-calendar(?:\/|$)/, label: 'Calendar', entities: ['appointment', 'visit_plan', 'office_visit'] },
  { re: /^\/calendar(?:\/|$)/, label: 'Calendar', entities: ['appointment', 'visit_plan', 'office_visit', 'task'] },
  { re: /^\/tasks(?:\/|$)/, label: 'Tasks', entities: ['task'] },
  { re: /^\/conversations(?:\/|$)/, label: 'Conversations', entities: ['conversation_log', 'activity_conversation'] },
  { re: /^\/(?:sale-assessments|assessment-dashboard)(?:\/|$)/, label: 'Assessments', entities: ['sale_assessment', 'assessment_category'] },

  // ── Management and company ──
  { re: /^\/management\/tasks\/([^/]+)/, label: 'Tasks', entities: ['task'], record: ['task'] },
  { re: /^\/management\/meetings\/([^/]+)/, label: 'Meetings', entities: ['meeting', 'meeting_action_item'], record: ['meeting'] },
  { re: /^\/management\/meetings(?:\/|$)/, label: 'Meetings', entities: ['meeting', 'meeting_action_item'] },
  { re: /^\/management\/documents(?:\/|$)/, label: 'Company documents', entities: ['company_document'] },
  { re: /^\/management(?:\/|$)/, label: 'Tasks', entities: ['task'] },
  { re: /^\/help-requests(?:\/|$)/, label: 'Help requests', entities: ['help_request'] },
  { re: /^\/approvals(?:\/|$)/, label: 'Approvals', entities: ['approval_request', 'leave_request', 'purchase_request', 'expense'] },
  { re: /^\/leave(?:\/|$)/, label: 'Leave', entities: ['leave_request'] },
  { re: /^\/pr\/(?!create(?:\/|$))([^/]+)/, label: 'Purchase requests', entities: ['purchase_request'], record: ['purchase_request'] },
  { re: /^\/pr(?:\/|$)/, label: 'Purchase requests', entities: ['purchase_request'] },
  { re: /^\/expenses-venio(?:\/|$)/, label: 'Venio', entities: NONE },
  { re: /^\/expenses(?:\/|$)/, label: 'Expenses', entities: ['expense'] },
  { re: /^\/regulations(?:\/|$)/, label: 'Rules & regulations', entities: ['regulation'] },
  { re: /^\/news(?:\/|$)/, label: 'Company news', entities: ['announcement'] },
  { re: /^\/(?:employees|people)(?:\/|$)/, label: 'People', entities: PEOPLE_FAMILY },
  { re: /^\/users(?:\/|$)/, label: 'People', entities: PEOPLE_FAMILY },
  { re: /^\/settings\/tags(?:\/|$)/, label: 'Tags', entities: ['tag'] },
  // Company settings and tools (2026-12-01). Some of these paths are still named in the "none"
  // list at the bottom; first match wins, so they open on their own records here.
  { re: /^\/broadcast(?:\/|$)/, label: 'Broadcast', entities: ['broadcast', 'broadcast_template', 'line_contact'] },
  { re: /^\/workflows(?:\/|$)/, label: 'Workflows', entities: ['workflow_template', 'workflow_instance'] },
  { re: /^\/docs\/(?!new(?:\/|$))([^/]+)/, label: 'Documents', entities: ['document_record'], record: ['document_record'] },
  { re: /^\/docs(?:\/|$)/, label: 'Documents', entities: ['document_record'] },
  { re: /^\/line-rich-menu(?:\/|$)/, label: 'LINE rich menu', entities: ['line_rich_menu'] },
  { re: /^\/(?:line-connection|line-link|line)(?:\/|$)/, label: 'Messaging links', entities: ['messaging_link'] },
  { re: /^\/notification-center(?:\/|$)/, label: 'Notification switches', entities: ['notification_setting', 'notification_template'] },
  { re: /^\/notification-settings(?:\/|$)/, label: 'My notifications', entities: ['notification_user_pref'] },
  { re: /^\/notification-role-defaults(?:\/|$)/, label: 'Role defaults', entities: ['notification_role_default'] },
  { re: /^\/daily-compliance-settings(?:\/|$)/, label: 'Daily compliance', entities: ['daily_compliance_settings'] },

  // ── Marketing and integrations ──
  { re: /^\/(?:social-center|social)(?:\/|$)/, label: 'Social media', entities: SOCIAL_FAMILY },
  { re: /^\/settings\/integrations\/social(?:\/|$)/, label: 'Social accounts', entities: ['social_account', 'social_account_group'] },
  { re: /^\/settings\/integrations\/zoho(?:\/|$)/, label: 'Zoho', entities: ZOHO_FAMILY },
  { re: /^\/settings\/integrations\/meta(?:\/|$)/, label: 'Meta', entities: META_FAMILY },
  { re: /^\/settings\/integrations\/line(?:\/|$)/, label: 'LINE accounts', entities: ['line_account'] },
  { re: /^\/marketing\/drafts\/([^/]+)/, label: 'Ad drafts', entities: ['ad_draft'], record: ['ad_draft'] },
  { re: /^\/marketing\/drafts(?:\/|$)/, label: 'Ad drafts', entities: ['ad_draft'] },
  { re: /^\/marketing\/campaigns(?:\/|$)/, label: 'Campaigns', entities: ['meta_campaign'] },
  { re: /^\/marketing\/leads(?:\/|$)/, label: 'Meta leads', entities: ['meta_leads'] },
  { re: /^\/marketing\/whatsapp(?:\/|$)/, label: 'WhatsApp', entities: ['wa_message'] },
  { re: /^\/marketing\/budgets(?:\/|$)/, label: 'Budgets', entities: ['marketing_budget'] },
  { re: /^\/marketing\/audiences(?:\/|$)/, label: 'Audiences', entities: ['meta_audience'] },
  { re: /^\/marketing\/creatives(?:\/|$)/, label: 'Creatives', entities: ['creative_asset'] },
  { re: /^\/marketing\/results(?:\/|$)/, label: 'Results', entities: ['meta_campaign', 'capi_run'] },
  // the Content Planner (owner, 2026-12-30): its items and its repeat plans
  { re: /^\/marketing\/content(?:\/|$)/, label: 'Content planner', entities: ['marketing_content', 'marketing_content_plan'] },
  // the SEO keyword ranking report (owner, 2026-12-31): its keyword edits are not audited, so "All activity"
  { re: /^\/marketing\/seo-ranking(?:\/|$)/, label: 'SEO ranking', entities: NONE },

  // ── No record type of their own: dashboards, reports, redirects, settings, chat ──
  // Or a module whose writes are not audited yet (see the PR's follow-up list); the drawer then
  // opens on "All activity".
  {
    re: /^\/(?:$|home|dashboard|modern-dashboard|my-day|kpi|analytics|reports|site-visit-report|visit-summary-report|seller-performance|management-dashboard|staff-calendar|scheduling|route|team|chat|record-chat|notifications|notification-center|notification-settings|notification-role-defaults|profile|settings|daily-compliance-settings|ai-center|ai-risk|ai-forecast|ai-health|audit|venio|venio-insights|broadcast|workflow-board|workflows|blueprint|docs|ctn-delivery|line-checker|line-rich-menu|line-connection|line-link|line|login)(?:\/|$)/,
    label: '',
    entities: NONE,
  },
];

export interface PageEntity {
  label: string;
  /** Audit entity strings for the page; empty = "All activity". */
  entities: string[];
  /** On a record's own page, its id and the entities keyed by it. */
  record: { id: string; entities: string[] } | null;
  /** One pipeline's board: the page scope is narrowed to it on the server. */
  pipeline?: 'online';
}

/** The rule a path falls under, or `undefined` when no rule covers it (a test fails on that). */
export function ruleFor(pathname: string): PageRule | undefined {
  return PAGE_RULES.find((r) => r.re.test(pathname));
}

/** What the History drawer opens on for this page. `null` = nothing page-specific. */
export function pageEntityOf(pathname: string): PageEntity | null {
  const rule = ruleFor(pathname);
  if (!rule || !rule.entities.length) return null;
  const m = rule.re.exec(pathname);
  const id = rule.record && m && m[1] ? decodeURIComponent(m[1]) : null;
  return {
    label: rule.label, entities: rule.entities, record: id && rule.record ? { id, entities: rule.record } : null,
    ...(rule.pipeline ? { pipeline: rule.pipeline } : {}),
  };
}

/**
 * Where a record opens, when this app has a screen for it.
 *
 * `pipeline` is the board a deal is on, as the server reads it for each row (`GET /audit-logs`): an
 * online deal opens on the Online Pipeline, where it is a card, rather than on the Sales team's board
 * behind its dialog (owner, 2026-12-08: "Open the record" always went to the Sales board).
 */
export function linkOf(entity: string, id: string | null | undefined, pipeline?: 'online' | 'sales' | null): string | null {
  if (!id) return null;
  const e = encodeURIComponent(id);
  switch (entity) {
    case 'deal': case 'booking': case 'deal_commission': case 'deal_promotion_value': case 'deal_payment_plan':
      return pipeline === 'online' ? `/online-sale/pipeline?open=${e}` : `/deals?open=${e}`;
    case 'agency': case 'agency_onboarding': case 'agency_matrix': return `/agencies/${e}`;
    case 'customer_lead': return `/customers/${e}`;
    case 'viewing_journey': case 'viewing_journey_step': return '/deals/journeys';
    case 'task': return `/management/tasks/${e}`;
    case 'meeting': return `/management/meetings/${e}`;
    case 'purchase_request': return `/pr/${e}`;
    case 'advertising_request': return `/advertising/${e}`;
    case 'material_request': return `/material-requests/${e}`;
    case 'material_requisition': return `/marketing-requisitions/${e}`;
    case 'visit_plan': return `/visits/${e}`;
    case 'ad_draft': return `/marketing/drafts/${e}`;
    case 'marketing_content': return `/marketing/content?item=${e}`;
    case 'marketing_content_plan': return '/marketing/content?view=plans';
    case 'agency_promotion': return `/agency-care/promotions/${e}`;
    case 'agency_discount_request': return '/agency-care/discount-requests?status=all';
    // Agency side, field work and marketing (owner, 2026-12-01): the module's list page.
    // a recruiting lead lives behind New Acquisition's second switch since 2026-12-26 (the board is first)
    case 'agency_lead': return '/agencies?section=acquisition&part=recruiting';
    case 'agency_score': return '/agencies?section=scores';
    case 'agency_sale_import': return '/agencies?section=sales';
    case 'mango_commission_import': return '/agencies?section=commission';
    case 'agency_transfer': return '/agency-transfers';
    case 'agency_location': return '/agency-location-verification';
    case 'assignment_plan': return '/assignments';
    case 'onboarding_checklist': return '/onboarding';
    case 'promotion': return '/promotions';
    case 'promotion_template': return '/agency-care/promotion-templates';
    case 'promotion_message': return '/promotion-messages';
    case 'appointment': return '/appointments';
    case 'office_visit': return '/office-visits';
    case 'conversation_log': return '/conversations';
    case 'booking_event': return '/booking-events';
    case 'ctn_outbox': return '/ctn-delivery';
    case 'venio_import': return '/venio?section=deals';
    // List pages with no per-record route: open the module, where the record is one click away.
    case 'company_document': return '/management/documents';
    case 'help_request': return '/help-requests';
    case 'leave_request': return '/leave';
    case 'expense': return '/expenses';
    case 'regulation': return '/regulations';
    case 'announcement': return '/news';
    case 'approval_request': return '/approvals';
    // Sales, product and reference data: list pages, the record is one click away.
    case 'customer_record': case 'customer_duplicate_override': case 'customer_import': return '/customers';
    case 'call_history': return '/calls';
    case 'call_campaign': case 'call_campaign_target': return '/calls/invites';
    case 'agency_deposit': case 'deposit_transaction': return '/deposits';
    case 'project': return '/projects';
    case 'construction_schedule': case 'construction_round': return '/construction';
    case 'unit': case 'price_list_file': case 'price_list_import': case 'unit_request': return '/price-list';
    case 'selling_quota': return '/selling-quota';
    case 'product': return '/products';
    case 'display_model': return '/models';
    case 'posm_item': case 'posm_transaction': return '/posm';
    case 'stock_location': case 'stock_transaction': case 'stock_distribution': return '/inventory';
    // Materials inventory (#34): an asset opens on the Inventory page by its id (or its QR tag).
    case 'inventory_asset': return `/inventory?asset=${e}`;
    case 'inventory_supplier': return '/inventory?tab=suppliers';
    case 'region': case 'branch': case 'department': case 'master_data_item': return '/master-data';
    case 'training_record': return '/training';
    case 'training_course': case 'training_attempt': return '/training-test';
    case 'employee_evaluation': return '/evaluations';
    case 'commission_setting': return '/commissions';
    case 'document_record': return `/docs/${e}`;
    case 'tag': return '/settings/tags';
    case 'broadcast': case 'broadcast_template': case 'line_contact': return '/broadcast';
    case 'workflow_template': case 'workflow_instance': return '/workflows';
    case 'line_rich_menu': return '/line-rich-menu';
    case 'messaging_link': return '/line-connection';
    case 'notification_setting': case 'notification_template': return '/notification-center';
    case 'notification_user_pref': return '/notification-settings';
    case 'notification_role_default': return '/notification-role-defaults';
    case 'daily_compliance_settings': return '/daily-compliance-settings';
    default: return null;
  }
}

/** "30 Nov 2026, 14:05" in Bangkok, whatever the browser's own time zone is. */
export function bangkokDateTime(iso: string | Date): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleString('en-GB', {
    timeZone: 'Asia/Bangkok', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
  });
}

/** "just now", "5 min ago", "3 h ago", "2 d ago" - the at-a-glance half of the time column. */
export function agoText(iso: string | Date, now: Date = new Date()): string {
  const ms = now.getTime() - new Date(iso).getTime();
  if (!isFinite(ms)) return '';
  const min = Math.floor(ms / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.floor(h / 24);
  return `${d} d ago`;
}

/** The query the drawer sends for a scope. Paged by `offset`; never capped silently. */
export function historyParams(opts: {
  scope: 'record' | 'page' | 'all'; page: PageEntity | null; limit: number; offset: number;
  userId?: string | null; search?: string | null;
  /** Bangkok days, both kept (owner, 2027-01-02: "search from dates to dates or some date"). */
  from?: string | null; to?: string | null;
}): Record<string, string | number> {
  const p: Record<string, string | number> = { limit: opts.limit, offset: opts.offset };
  if (opts.from) p.from = opts.from;
  if (opts.to) p.to = opts.to;
  if (opts.scope === 'record' && opts.page?.record) {
    p.entity = opts.page.record.entities.join(',');
    p.entityId = opts.page.record.id;
  } else if (opts.scope !== 'all' && opts.page) {
    p.entity = opts.page.entities.join(',');
    // one pipeline's board: the server keeps only that pipeline's deals and customers
    if (opts.page.pipeline) p.pipeline = opts.page.pipeline;
  }
  if (opts.userId) p.userId = opts.userId;
  const q = (opts.search ?? '').trim();
  if (q) p.search = q;
  return p;
}

// ── Activities: who opened a page, and when (owner, 2027-01-02) ──────────────────────────────────

/**
 * A path part that is a record rather than a page's own name. No route of App.tsx has a digit, a
 * capital or anything but a-z, 0-9, - and _ in its fixed parts, so such a part is an id, a phone, a
 * code or a name typed into the address.
 */
function recordPart(part: string): boolean {
  return part.length > 40 || /[^a-z0-9_-]/.test(part) || /\d/.test(part);
}

/**
 * The page a path is, as page visits are kept: lower-case, at most four parts, records as `:id`.
 * `/agencies/cm5x9k2/visits` → `/agencies/:id/visits`. The same key the server accepts (api
 * page-visits.rules.ts `pageKeyOk`), so a page opened is always one it can count.
 */
export function pageKeyOf(pathname: string): string {
  const parts = (pathname || '/').split(/[?#]/)[0].split('/').filter(Boolean).slice(0, 4)
    .map((part) => (recordPart(part) ? ':id' : part));
  return `/${parts.join('/')}`.slice(0, 120);
}

/** What a page key is called in the Activities window: its History label, else its path. */
export function pageNameOf(key: string): string {
  const rule = ruleFor(key);
  if (rule) return key.includes(':id') && rule.record ? `${rule.label} (a record)` : rule.label;
  return key === '/' ? 'Home' : key;
}

/** Today in Bangkok, `YYYY-MM-DD` - the app's one notion of today (utils/today.ts). */
export function bangkokToday(now: Date = new Date()): string {
  return businessToday(now);
}

/** `day` moved by `n` days. */
export function addDays(day: string, n: number): string {
  return shiftYmd(day, n);
}

export type QuickRange = 'today' | 'yesterday' | 'week' | 'month' | 'any';
export const QUICK_RANGES: { key: QuickRange; label: string }[] = [
  { key: 'today', label: 'Today' },
  { key: 'yesterday', label: 'Yesterday' },
  { key: 'week', label: '7 days' },
  { key: 'month', label: '30 days' },
  { key: 'any', label: 'Any time' },
];

/** The days a quick choice stands for; `any` = no dates. */
export function quickRange(key: QuickRange, now: Date = new Date()): { from: string; to: string } {
  const today = bangkokToday(now);
  switch (key) {
    case 'today': return { from: today, to: today };
    case 'yesterday': return { from: addDays(today, -1), to: addDays(today, -1) };
    case 'week': return { from: addDays(today, -6), to: today };
    case 'month': return { from: addDays(today, -29), to: today };
    default: return { from: '', to: '' };
  }
}

/** Which quick choice a pair of days is, if any. */
export function quickOf(from: string, to: string, now: Date = new Date()): QuickRange | null {
  return QUICK_RANGES.map((r) => r.key).find((k) => {
    const r = quickRange(k, now);
    return r.from === from && r.to === to;
  }) ?? null;
}

/** The two days in order; one day alone stands for that day (owner: "or some date"). */
export function orderedDays(from: string, to: string): { from: string; to: string } {
  const a = from || to;
  const b = to || from;
  return a && b && a > b ? { from: b, to: a } : { from: a, to: b };
}

/** "2 Jan 2027" / "2 - 8 Jan 2027" / "Any time": the days a list covers. */
export function rangeText(from: string, to: string): string {
  const { from: a, to: b } = orderedDays(from, to);
  if (!a) return 'Any time';
  const fmt = (d: string, year = true) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', {
    timeZone: 'UTC', day: 'numeric', month: 'short', ...(year ? { year: 'numeric' } : {}),
  });
  return a === b ? fmt(a) : `${fmt(a, a.slice(0, 4) !== b.slice(0, 4))} – ${fmt(b)}`;
}

/** "Sat 2 Jan" in Bangkok, for a visit day. */
export function dayText(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' });
}

/** "00:44" in Bangkok. */
export function bangkokTime(iso: string | Date): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('en-GB', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', hour12: false });
}

/** "12 times" / "once". */
export function timesText(n: number): string {
  return n === 1 ? 'once' : `${n.toLocaleString()} times`;
}

export interface VisitRow {
  person: { id: string; name: string; photoUrl?: string | null; former?: boolean };
  page?: string;
  visits: number;
  days: number;
  firstAt: string | null;
  lastAt: string | null;
}

/** The visit rows matching the words: the person's name, the page's name or its path. */
export function visitMatches(rows: VisitRow[], words: string): VisitRow[] {
  const q = words.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!q.length) return rows;
  return rows.filter((r) => {
    const hay = `${r.person.name} ${r.page ? `${pageNameOf(r.page)} ${r.page}` : ''}`.toLowerCase();
    return q.every((w) => hay.includes(w));
  });
}
