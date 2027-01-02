import { lazy, Suspense } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { CircularProgress, Box } from '@mui/material';
import { useAuth, featureOn } from './auth/AuthContext';
import { isAboveSales } from './auth/roleAccess';
import { AppThemeProvider } from './theme/ThemeContext';
import { ExportProvider } from './context/ExportContext';
import Layout from './components/Layout';
import PermissionGate from './components/PermissionGate';
import DataNoticeGate from './components/DataNoticeGate';
// Eager: pre-auth / public entry points — load instantly, no code-split.
import LoginPage from './pages/LoginPage';
import SsoBookingPage from './materials/SsoBookingPage';
import AgencyPortalEntry from './materials/PortalApp';
import LineLinkPage from './pages/LineLinkPage';
// Marketing pages: the system administrator only, for now (owner, 2026-11-27)
import { ContentPlannerOnly, MarketingOnly } from './auth/marketingAccess';
import SeoRankingOnly from './pages/marketing/seo/SeoRankingOnly';
// Online Sale (owner, 2026-11-27): Online Sale staff and managers
import { OnlineSaleOnly } from './auth/onlineSaleAccess';
import { ManagementOnly } from './auth/managementAccess';
import { AgencyInboxOnly } from './auth/agencyInboxAccess';

// Route-level code-splitting (#20): every page below loads on demand, so the initial
// bundle no longer ships all ~85 pages. Each becomes its own async chunk.
const DashboardPage = lazy(() => import('./pages/DashboardPage'));
const StaffListPage = lazy(() => import('./materials/StaffPages').then((m) => ({ default: m.StaffListPage })));
const StaffDetailPage = lazy(() => import('./materials/StaffPages').then((m) => ({ default: m.StaffDetailPage })));
const ChatPage = lazy(() => import('./pages/ChatPage'));
const EmployeesPage = lazy(() => import('./pages/EmployeesPage'));
const ActivityPlanPage = lazy(() => import('./pages/ActivityPlanPage'));
const AgencyRequestsPage = lazy(() => import('./pages/AgencyRequestsPage'));
const PosmPage = lazy(() => import('./pages/PosmPage'));
const InventoryPage = lazy(() => import('./pages/InventoryPage'));
const HoldingUnitsPage = lazy(() => import('./pages/HoldingUnitsPage'));
const ProductsPage = lazy(() => import('./pages/ProductsPage'));
const ModelsPage = lazy(() => import('./pages/ModelsPage'));
const RoutePage = lazy(() => import('./pages/RoutePage'));
const AssignmentManagementPage = lazy(() => import('./pages/AssignmentManagementPage'));
const OfficeVisitsPage = lazy(() => import('./pages/OfficeVisitsPage'));
const HelpRequestsPage = lazy(() => import('./pages/HelpRequestsPage'));
const NewsFeedPage = lazy(() => import('./pages/NewsFeedPage'));
const PromotionsPage = lazy(() => import('./pages/PromotionsPage'));
const PromotionMessagesPage = lazy(() => import('./pages/PromotionMessagesPage'));
const SellingQuotaPage = lazy(() => import('./pages/SellingQuotaPage'));
const RegulationsPage = lazy(() => import('./pages/RegulationsPage'));
const AgencyLocationVerificationPage = lazy(() => import('./pages/AgencyLocationVerificationPage'));
const VisitDetailPage = lazy(() => import('./pages/VisitDetailPage'));
const RecordChatPage = lazy(() => import('./pages/RecordChatPage'));
const VisitsPage = lazy(() => import('./pages/VisitsPage'));
import FoldedRoute from './components/FoldedRoute';
import { AfterSignIn, ToSignIn } from './components/SignInReturn';
import { isPublicEventsPath } from './utils/eventsHost';
import DataGuard from './components/DataGuard';
const SchedulingPage = lazy(() => import('./pages/SchedulingPage'));
const MyDayPage = lazy(() => import('./pages/MyDayPage'));
const SellerPerformancePage = lazy(() => import('./pages/SellerPerformancePage'));
const PipelinePage = lazy(() => import('./pages/PipelinePage'));
const PeopleMasterPage = lazy(() => import('./pages/PeopleMasterPage'));
const RolesPage = lazy(() => import('./pages/RolesPage'));
const AgencyTransfersPage = lazy(() => import('./pages/AgencyTransfersPage'));
const CalendarPage = lazy(() => import('./pages/CalendarPage'));
const PremiumActivityCalendar = lazy(() => import('./pages/PremiumActivityCalendar'));
const ModernDashboard = lazy(() => import('./pages/ModernDashboard'));
const TasksPage = lazy(() => import('./pages/TasksPage'));
const WorkflowsPage = lazy(() => import('./pages/WorkflowsPage'));
const WorkflowBoardPage = lazy(() => import('./pages/WorkflowBoardPage'));
const CustomerManagementPage = lazy(() => import('./pages/CustomerManagementPage'));
const CustomerDetailPage = lazy(() => import('./pages/CustomerDetailPage'));
const HomePage = lazy(() => import('./pages/HomePage'));
const TeamPage = lazy(() => import('./pages/TeamPage'));
const ContactPage = lazy(() => import('./pages/ContactPage'));
const NotificationsPage = lazy(() => import('./pages/NotificationsPage'));
const SiteVisitReportPage = lazy(() => import('./pages/SiteVisitReportPage'));
const VisitSummaryReportPage = lazy(() => import('./pages/VisitSummaryReportPage'));
const AgencyInfoFormPage = lazy(() => import('./pages/AgencyInfoFormPage'));
const AgencyDetailPage = lazy(() => import('./pages/AgencyDetailPage'));
const AgencyPromotionsPage = lazy(() => import('./pages/AgencyPromotionsPage'));
const AgencyPromotionFormPage = lazy(() => import('./pages/AgencyPromotionFormPage'));
const AgencyPromotionDetailPage = lazy(() => import('./pages/AgencyPromotionDetailPage'));
const AgencyPromotionPrintPage = lazy(() => import('./pages/AgencyPromotionPrintPage'));
const AgencyPromotionTemplatesPage = lazy(() => import('./pages/AgencyPromotionTemplatesPage'));
const AgencyDiscountRequestsPage = lazy(() => import('./pages/AgencyDiscountRequestsPage'));
const AgencyActivityPage = lazy(() => import('./pages/AgencyActivityPage'));
const LeadsRegistrationReportPage = lazy(() => import('./pages/LeadsRegistrationReportPage'));
const StaffCalendarPage = lazy(() => import('./pages/StaffCalendarPage'));
const SettingsPage = lazy(() => import('./pages/SettingsPage'));
const NotificationSettingsPage = lazy(() => import('./pages/NotificationSettingsPage'));
const RoleNotificationDefaultsPage = lazy(() => import('./pages/RoleNotificationDefaultsPage'));
const ConversationsPage = lazy(() => import('./pages/ConversationsPage'));
const RespondIoSettingsPage = lazy(() => import('./pages/RespondIoSettingsPage'));
const SellerMappingPage = lazy(() => import('./pages/SellerMappingPage'));
const SaleAssessmentPage = lazy(() => import('./pages/SaleAssessmentPage'));
const AssessmentDashboardPage = lazy(() => import('./pages/AssessmentDashboardPage'));
const DailyComplianceSettingsPage = lazy(() => import('./pages/DailyComplianceSettingsPage'));
const ManagementDashboard = lazy(() => import('./pages/management/ManagementDashboard'));
const ManagementTasks = lazy(() => import('./pages/management/ManagementTasks'));
const TaskDetailPage = lazy(() => import('./pages/management/TaskDetailPage'));
const MyTasksPage = lazy(() => import('./pages/management/MyTasksPage'));
const SalesTasksPage = lazy(() => import('./pages/management/SalesTasksPage'));
const DailyReportPage = lazy(() => import('./pages/management/DailyReportPage'));
const MgmtTeamPage = lazy(() => import('./pages/management/TeamPage'));
// Company Documents and Meetings (owner, 2026-11-30) - open to every signed-in staff member, so
// they are mounted in BOTH route branches below; writing is decided by the server.
const MgmtDocumentsPage = lazy(() => import('./pages/management/DocumentsPage'));
const MgmtMeetingsPage = lazy(() => import('./pages/management/MeetingsPage'));
const MgmtMeetingDetailPage = lazy(() => import('./pages/management/MeetingDetailPage'));
const LeavePage = lazy(() => import('./pages/LeavePage'));
const NotificationCenterPage = lazy(() => import('./pages/NotificationCenterPage'));
const PrPage = lazy(() => import('./pages/PrPage'));
const PrFormPage = lazy(() => import('./pages/PrFormPage'));
const PrDetailPage = lazy(() => import('./pages/PrDetailPage'));
const DocsPage = lazy(() => import('./pages/DocsPage'));
const DocCreatePage = lazy(() => import('./pages/DocCreatePage'));
const DocDetailPage = lazy(() => import('./pages/DocDetailPage'));
const DocPrintPage = lazy(() => import('./pages/DocPrintPage'));
const EmployeeFilePage = lazy(() => import('./pages/EmployeeFilePage'));
const ApprovalCenterPage = lazy(() => import('./pages/ApprovalCenterPage'));
const AuditPage = lazy(() => import('./pages/AuditPage'));
const MasterDataPage = lazy(() => import('./pages/MasterDataPage'));
const ExpensePage = lazy(() => import('./pages/ExpensePage'));
const TrainingPage = lazy(() => import('./pages/TrainingPage'));
const TrainingTestPage = lazy(() => import('./pages/TrainingTestPage'));
const EvaluationPage = lazy(() => import('./pages/EvaluationPage'));
const ProfilePage = lazy(() => import('./pages/ProfilePage'));
const LineConnectionPage = lazy(() => import('./pages/LineConnectionPage'));
const BroadcastPage = lazy(() => import('./pages/BroadcastPage'));
const AppointmentPage = lazy(() => import('./pages/AppointmentPage'));
const DepositTrackingPage = lazy(() => import('./pages/DepositTrackingPage'));
const PaymentsPage = lazy(() => import('./pages/PaymentsPage'));
const PaymentPlansPage = lazy(() => import('./pages/PaymentPlansPage'));
const CommissionsPage = lazy(() => import('./pages/CommissionsPage'));
const AiHub = lazy(() => import('./pages/AiHub'));
// Onboarding: 7-phase module. The old checklist page (pages/OnboardingPage) and its
// /onboardings endpoints are untouched and still reachable in code.
const OnboardingPage = lazy(() => import('./pages/AgencyOnboardingPage'));
const ProjectsPage = lazy(() => import('./pages/ProjectsPage'));
const ConstructionPage = lazy(() => import('./pages/ConstructionPage'));
const BlueprintPage = lazy(() => import('./pages/BlueprintPage'));
const AgencyMatrixPage = lazy(() => import('./pages/AgencyMatrixPage'));
const BookingHubPage = lazy(() => import('./pages/BookingHubPage'));
const DealsPage = lazy(() => import('./pages/DealsPage'));
const ClosedDealsPage = lazy(() => import('./pages/ClosedDealsPage'));
const DepartedDealsPage = lazy(() => import('./pages/DepartedDealsPage'));
const ViewingJourneysPage = lazy(() => import('./pages/ViewingJourneysPage'));
const HiddenDealsPage = lazy(() => import('./pages/HiddenDealsPage'));
const CtnDeliveryPage = lazy(() => import('./pages/CtnDeliveryPage'));
const BookingEventsPage = lazy(() => import('./pages/BookingEventsPage'));
const TagsPage = lazy(() => import('./pages/TagsPage'));
const CallsPage = lazy(() => import('./pages/CallsPage'));
const CallCampaignsPage = lazy(() => import('./pages/CallCampaignsPage'));
const LineHealthPage = lazy(() => import('./pages/LineHealthPage'));
const LineRichMenuPage = lazy(() => import('./pages/LineRichMenuPage'));
const PriceListPage = lazy(() => import('./pages/PriceListPage'));
const VenioHub = lazy(() => import('./pages/VenioHub'));
const AgencyHub = lazy(() => import('./pages/AgencyHub'));
const SalesAgencyListPage = lazy(() => import('./pages/SalesAgencyListPage'));
const ReportsHub = lazy(() => import('./pages/ReportsHub'));
// One page over every activity, customer, holding, sale and task (owner, 2026-12-24); the API decides
// whether the reader sees the company, their team or their own work, so both menus open it
const ManagementDashboardPage = lazy(() => import('./pages/ManagementDashboardPage'));
const SocialHub = lazy(() => import('./pages/social/SocialHub'));
const OnlineLeadsPage = lazy(() => import('./pages/online-sale/OnlineLeadsPage'));
const OnlineDashboardPage = lazy(() => import('./pages/online-sale/OnlineDashboardPage'));
const InboxPage = lazy(() => import('./pages/online-sale/InboxPage'));
const SocialSettingsPage = lazy(() => import('./pages/social/SocialSettingsPage'));
const ZohoConnectionPage = lazy(() => import('./pages/ZohoConnectionPage'));
const MetaConnectionPage = lazy(() => import('./pages/MetaConnectionPage'));
const LineAccountsPage = lazy(() => import('./pages/LineAccountsPage'));
const MetaCampaignsPage = lazy(() => import('./pages/MetaCampaignsPage'));
const MetaLeadsPage = lazy(() => import('./pages/MetaLeadsPage'));
const WhatsAppInboxPage = lazy(() => import('./pages/WhatsAppInboxPage'));
const MarketingBudgetsPage = lazy(() => import('./pages/MarketingBudgetsPage'));
const AdDraftsPage = lazy(() => import('./pages/AdDraftsPage'));
const AdDraftEditorPage = lazy(() => import('./pages/AdDraftEditorPage'));
const MetaAudiencesPage = lazy(() => import('./pages/MetaAudiencesPage'));
const CreativeLibraryPage = lazy(() => import('./pages/CreativeLibraryPage'));
const CampaignResultsPage = lazy(() => import('./pages/CampaignResultsPage'));
const ContentPlannerPage = lazy(() => import('./pages/marketing/ContentPlannerPage'));
const SeoRankingPage = lazy(() => import('./pages/marketing/seo/SeoRankingPage'));
const SocialCenterPage = lazy(() => import('./pages/social-center/SocialCenterPage'));

// Events module (CEMS). Public pages need no login; the internal pages answer 404 from the API unless EVENTS_ENABLED=1.
const PublicEventsPage = lazy(() => import('./pages/events/PublicEventsPage'));
const PublicEventPage = lazy(() => import('./pages/events/PublicEventPage'));
const MyTicketsPage = lazy(() => import('./pages/events/MyTicketsPage'));
const EventsAdminPage = lazy(() => import('./pages/events/EventsAdminPage'));
const EventDetailPage = lazy(() => import('./pages/events/EventDetailPage'));
const CheckinPage = lazy(() => import('./pages/events/CheckinPage'));
const CheckinHomePage = lazy(() => import('./pages/events/CheckinHomePage'));

function Splash() {
  return (
    <Box sx={{ display: 'grid', placeItems: 'center', height: '100vh' }}>
      <CircularProgress />
    </Box>
  );
}

export default function App() {
  const { user, loading } = useAuth();
  /*
    Every branch is inside AppThemeProvider, including these two.
    They used not to be, and they were not unthemed — they fell through to the OUTER provider in
    main.tsx, which carried a dark violet palette nothing else in the app has used for a long time.
    So a member of staff tapping "Link LINE" from a sage-and-blue app landed on a dark violet page,
    and the loading spinner before every cold start was violet too.
  */
  if (loading) return <AppThemeProvider><Splash /></AppThemeProvider>;

  // Public LIFF page (no auth). Accept /line too — the LIFF Endpoint URL is configured as /line,
  // so both paths must resolve to the account-linking page.
  if (['/line-link', '/line'].includes(window.location.pathname)) {
    return (
      <AppThemeProvider>
        <Routes>
          <Route path="/line-link" element={<LineLinkPage />} />
          <Route path="/line" element={<LineLinkPage />} />
        </Routes>
      </AppThemeProvider>
    );
  }

  if (isPublicEventsPath(window.location.pathname, window.location.hostname)) {
    return (
      <AppThemeProvider>
        <Suspense fallback={<Splash />}>
          <Routes>
            {/* event.chaithanin.com itself: the open event, or the list when there are several */}
            <Route path="/" element={<PublicEventsPage frontDoor />} />
            <Route path="/events" element={<PublicEventsPage />} />
            <Route path="/events/:slug" element={<PublicEventPage />} />
            <Route path="/my-tickets" element={<MyTicketsPage />} />
            <Route path="*" element={<Navigate to="/events" replace />} />
          </Routes>
        </Suspense>
      </AppThemeProvider>
    );
  }

  if (!user) {
    return (
      <AppThemeProvider>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/sso/booking" element={<SsoBookingPage />} />
          <Route path="*" element={<ToSignIn />} />
        </Routes>
      </AppThemeProvider>
    );
  }

  // Either role decides which route tree mounts: a switcher left at `sales` is a view, not a
  // withdrawal of privileges (see auth/roleAccess).
  const isManager = isAboveSales(user);

  const tree = (
    <AppThemeProvider>
      {/* Exports, prints, downloads and copying out: Admin accounts only (owner, 2027-01-01). */}
      <DataGuard />
      {/* The daily data-property warning: nothing below mounts until it is accepted (2026-12-10). */}
      <DataNoticeGate>
      <PermissionGate>
      <ExportProvider>
      <Layout>
      <Suspense fallback={<Splash />}>
      <Routes>
        <Route path="/marketing-requisitions" element={<StaffListPage />} />
        <Route path="/marketing-requisitions/:id" element={<StaffDetailPage />} />
        {isManager ? (
          <>
            <Route path="/" element={<Navigate to="/home" replace />} />
            <Route path="/dashboard" element={<DashboardPage />} />
            <Route path="/agencies" element={<AgencyHub />} />
            <Route path="/agency-transfers" element={<AgencyTransfersPage />} />
            <Route path="/agencies/:id/form" element={<AgencyInfoFormPage />} />
            <Route path="/agencies/:id" element={<AgencyDetailPage />} />
            <Route path="/agency-care/promotions" element={<AgencyPromotionsPage />} />
            <Route path="/agency-care/promotions/create" element={<AgencyPromotionFormPage />} />
            <Route path="/agency-care/promotion-templates" element={<AgencyPromotionTemplatesPage />} />
            <Route path="/agency-care/promotions/:id" element={<AgencyPromotionDetailPage />} />
            <Route path="/agency-care/promotions/:id/edit" element={<AgencyPromotionFormPage />} />
            <Route path="/agency-care/promotions/:id/print" element={<AgencyPromotionPrintPage />} />
            <Route path="/agency-care/discount-requests" element={<AgencyDiscountRequestsPage />} />
            <Route path="/agency-care/activity" element={<AgencyActivityPage />} />
            <Route path="/agency-location-verification" element={<AgencyLocationVerificationPage />} />
            {/* Folded into the Activity Plan page's Office tab — but the fold must CARRY the
                query, which a bare <Navigate to="/plans?tab=office"> could not.

                `eventHref` sends an office-visit entry to `/office-visits?open=<id>`, and
                OfficeVisitsPage reads `?open=` and fetches that one visit. The old redirect threw
                the parameter away, so clicking a single activity in the agency timeline landed on
                the FULL list with nothing opened — "it takes us to all activities together".

                Only this branch was affected. The non-manager branch below renders
                OfficeVisitsPage directly and always honoured `?open=`, so the same click behaved
                differently depending on who made it. That branch must keep its own route: `/plans`
                is declared only here, so redirecting a salesperson there would reach no route. */}
            <Route
              path="/office-visits"
              element={(
                <FoldedRoute
                  to="/plans"
                  preset={{ tab: 'office' }}
                  carry={['open', 'from', 'to']}
                  legacy={<OfficeVisitsPage />}
                />
              )}
            />
            <Route path="/help-requests" element={<HelpRequestsPage />} />
            <Route path="/news" element={<NewsFeedPage />} />
            <Route path="/promotions" element={<PromotionsPage />} />
            <Route path="/promotion-messages" element={<PromotionMessagesPage />} />
            <Route path="/selling-quota" element={<SellingQuotaPage />} />
            <Route path="/regulations" element={<RegulationsPage />} />
            <Route path="/employees" element={<EmployeesPage />} />
            <Route path="/staff-calendar" element={<StaffCalendarPage />} />
            <Route path="/people/master" element={<PeopleMasterPage />} />
            <Route path="/people/roles" element={<RolesPage />} />
            <Route path="/plans" element={<ActivityPlanPage />} />
            {/* My Day is the Today tab of My Day & Tasks (2026-12-04); ?legacy=1 still shows the old page */}
            <Route path="/my-day" element={<FoldedRoute to="/tasks" preset={{ tab: 'today' }} legacy={<MyDayPage />} />} />
            {/* Agency Requests: one page, six tabs, Agency Approvals among them (/agency-approvals, below). The tab is the URL - see tabForPath. */}
            <Route path="/advertising" element={<AgencyRequestsPage />} />
            <Route path="/advertising/:id" element={<AgencyRequestsPage />} />
            <Route path="/material-requests" element={<AgencyRequestsPage />} />
            <Route path="/material-requests/:id" element={<AgencyRequestsPage />} />
            {/* Agencies a seller put forward for management sign-off: the Agency Approvals tab of the same
                page (2026-12-10), served to the same people as the other four addresses of it */}
            <Route path="/agency-approvals" element={<AgencyRequestsPage />} />
            <Route path="/posm" element={<PosmPage />} />
            <Route path="/inventory" element={<InventoryPage />} />
            <Route path="/products" element={<ProductsPage />} />
            <Route path="/models" element={<ModelsPage />} />
            <Route path="/kpi" element={<Navigate to="/reports?section=kpi" replace />} />
            <Route path="/assignments" element={<AssignmentManagementPage />} />
            <Route path="/assignment-planner" element={<Navigate to="/assignments" replace />} />
            <Route path="/auto-assign" element={<Navigate to="/assignments?tab=quick" replace />} />
            <Route path="/quick-assign" element={<Navigate to="/assignments?tab=quick" replace />} />
            <Route path="/scheduling" element={<SchedulingPage />} />
            <Route path="/calendar" element={<CalendarPage />} />
            <Route path="/seller-performance" element={<SellerPerformancePage />} />
            <Route path="/pipeline" element={<PipelinePage />} />
            {/* one staff page (owner, 2026-11-27): login accounts are the Employees page's second tab */}
            {['manager', 'super_admin', 'admin'].includes(user.role) && <Route path="/users" element={<Navigate to="/employees?tab=accounts" replace />} />}
            <Route path="/analytics" element={<Navigate to="/ai-center?section=insight" replace />} />
            {/* Phase 5 — folded into Visits. The routes STAY: people have them bookmarked and
                EmployeeFilePage links to one of them. `?legacy=1` still renders the original page,
                and /…/original keeps it reachable so the numbers can be compared line by line. */}
            <Route
              path="/site-visit-report"
              element={(
                <FoldedRoute
                  to="/visits"
                  preset={{ visitType: 'site_visit' }}
                  carry={['from', 'to', 'agencyId', 'projectId']}
                  employeeIdAs="saleId"
                  legacy={<SiteVisitReportPage />}
                />
              )}
            />
            <Route path="/site-visit-report/original" element={<SiteVisitReportPage />} />
            <Route
              path="/visit-summary-report"
              element={(
                <FoldedRoute
                  to="/visits"
                  carry={['from', 'to', 'agencyId', 'projectId']}
                  employeeIdAs="saleId"
                  legacy={<VisitSummaryReportPage />}
                />
              )}
            />
            <Route path="/visit-summary-report/original" element={<VisitSummaryReportPage />} />
            <Route path="/reports" element={<ReportsHub />} />
            <Route path="/management-dashboard" element={<ManagementDashboardPage />} />
            <Route path="/leave" element={<LeavePage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="/notification-settings" element={<NotificationSettingsPage />} />
            {/* What a whole ROLE receives. The server has read these since the outbox was built;
                until now nothing could set them — see RoleNotificationDefaultsPage. */}
            <Route path="/notification-role-defaults" element={<RoleNotificationDefaultsPage />} />
            {/* respond.io, hidden on the owner's instruction (2026-10-26). The routes are
                dropped so a bookmark lands on the app's own not-found rather than a page that
                renders and then shows a 404 from every request it makes. */}
            {featureOn(user, 'respondIo') && (
              <Route path="/conversations" element={<ConversationsPage />} />
            )}
            {featureOn(user, 'respondIo') && (
              <Route path="/settings/respondio" element={<RespondIoSettingsPage />} />
            )}
            <Route path="/settings/seller-mapping" element={<SellerMappingPage />} />
            <Route path="/sale-assessments" element={<SaleAssessmentPage />} />
            <Route path="/assessment-dashboard" element={<AssessmentDashboardPage />} />
            <Route path="/daily-compliance-settings" element={<DailyComplianceSettingsPage />} />
            <Route path="/management" element={<ManagementDashboard />} />
            <Route path="/management/tasks" element={<ManagementTasks />} />
            <Route path="/management/tasks/:id" element={<TaskDetailPage />} />
            {/* the managers' day, printable (owner, 2026-12-10); the server lets management only */}
            <Route path="/management/daily-report" element={<DailyReportPage />} />
            <Route path="/management/team" element={<MgmtTeamPage />} />
            <Route path="/management/my-tasks" element={<MyTasksPage />} />
            <Route path="/management/documents" element={<MgmtDocumentsPage />} />
            <Route path="/management/meetings" element={<MgmtMeetingsPage />} />
            <Route path="/management/meetings/:id" element={<MgmtMeetingDetailPage />} />
            <Route path="/notification-center" element={<NotificationCenterPage />} />
            <Route path="/approvals" element={<ApprovalCenterPage />} />
            <Route path="/ai-center" element={<AiHub />} />
            <Route path="/audit" element={<AuditPage />} />
            <Route path="/master-data" element={<MasterDataPage />} />
            <Route path="/employees/:id/file" element={<EmployeeFilePage />} />
            <Route path="/expenses" element={<ExpensePage />} />
            <Route path="/training" element={<TrainingPage />} />
            <Route path="/training-test" element={<TrainingTestPage />} />
            <Route path="/agency-scores" element={<Navigate to="/agencies?section=scores" replace />} />
            <Route path="/evaluations" element={<EvaluationPage />} />
            <Route path="/appointments" element={<AppointmentPage />} />
            <Route path="/ai-risk" element={<Navigate to="/ai-center?section=risk" replace />} />
            <Route path="/ai-forecast" element={<Navigate to="/ai-center?section=forecast" replace />} />
            <Route path="/ai-health" element={<Navigate to="/ai-center?section=health" replace />} />
            <Route path="/agency-acquisition" element={<Navigate to="/agencies?section=acquisition&part=recruiting" replace />} />
            <Route path="/deposits" element={<DepositTrackingPage />} />
            <Route path="/onboarding" element={<OnboardingPage />} />
            <Route path="/projects" element={<ProjectsPage />} />
            <Route path="/construction" element={<ConstructionPage />} />
            <Route path="/price-list" element={<PriceListPage />} />
            <Route path="/venio" element={<VenioHub />} />
            <Route path="/expenses-venio" element={<Navigate to="/venio?section=expense" replace />} />
            <Route path="/deals-venio" element={<Navigate to="/venio?section=deals" replace />} />
            <Route path="/venio-insights" element={<Navigate to="/venio?section=insights" replace />} />
            <Route path="/broadcast" element={<BroadcastPage />} />
            {/* Phase 5 — the Follow-up Board leaves the menu; payment reminders and follow-ups are
                tasks now. The route stays and hands over to /tasks, with the board itself still
                reachable. NOTE: @Get('workflow-board') in api visit.controller.ts is an API
                endpoint that merely shares the name — it is untouched. */}
            <Route
              path="/workflow-board"
              element={<FoldedRoute to="/tasks" legacy={<WorkflowBoardPage />} />}
            />
            <Route path="/workflow-board/original" element={<WorkflowBoardPage />} />
          </>
        ) : (
          <>
            <Route path="/" element={<Navigate to="/agency-matrix" replace />} />
            {/* Salesperson Agency List — trimmed, scoped to the caller's assigned agencies (backend-enforced).
                Manager/admin /agencies (AgencyHub) is served in the isManager branch above and is untouched. */}
            <Route path="/agencies" element={<SalesAgencyListPage />} />
            <Route path="/my-visits" element={<OfficeVisitsPage summary />} />
            {/* "My Dashboard": the Management Dashboard over their own work (their team's, for a team leader) */}
            <Route path="/management-dashboard" element={<ManagementDashboardPage />} />
            <Route path="/management/my-tasks" element={<MyTasksPage />} />
            <Route path="/management/tasks/:id" element={<TaskDetailPage />} />
            <Route path="/management/documents" element={<MgmtDocumentsPage />} />
            <Route path="/management/meetings" element={<MgmtMeetingsPage />} />
            <Route path="/management/meetings/:id" element={<MgmtMeetingDetailPage />} />
            <Route path="/office-visits" element={<OfficeVisitsPage />} />
            <Route path="/help-requests" element={<HelpRequestsPage />} />
            <Route path="/news" element={<NewsFeedPage />} />
            <Route path="/promotions" element={<PromotionsPage />} />
            <Route path="/promotion-messages" element={<PromotionMessagesPage />} />
            <Route path="/regulations" element={<RegulationsPage />} />
            <Route path="/agency-location-verification" element={<AgencyLocationVerificationPage />} />
            <Route path="/price-list" element={<PriceListPage />} />
            {/* My Day is the Today tab of My Day & Tasks (2026-12-04); ?legacy=1 still shows the old page */}
            <Route path="/my-day" element={<FoldedRoute to="/tasks" preset={{ tab: 'today' }} legacy={<MyDayPage />} />} />
            <Route path="/calendar" element={<CalendarPage />} />
            <Route path="/activity-calendar" element={<PremiumActivityCalendar />} />
            <Route path="/appointments" element={<AppointmentPage />} />
          </>
        )}
        <Route path="/event-admin" element={<EventsAdminPage />} />
        <Route path="/event-admin/:id" element={<EventDetailPage />} />
        <Route path="/event-checkin" element={<CheckinHomePage />} />
        <Route path="/event-checkin/:id" element={<CheckinPage />} />
        <Route path="/modern-dashboard" element={<ModernDashboard />} />
        <Route path="/route" element={<RoutePage />} />
        <Route path="/tasks" element={<TasksPage />} />
        {/* All tasks for the sales team (owner, 2026-12-10): everybody, for whom the server lets them see */}
        <Route path="/management/sales-tasks" element={<SalesTasksPage />} />
        <Route path="/workflows" element={<WorkflowsPage />} />
        <Route path="/home" element={<HomePage />} />
        <Route path="/team" element={<TeamPage />} />
        <Route path="/contacts" element={<ContactPage />} />
        <Route path="/customers" element={<CustomerManagementPage />} />
        <Route path="/leads-registration" element={<LeadsRegistrationReportPage />} />
        <Route path="/customers/:id" element={<CustomerDetailPage />} />
        <Route path="/leave" element={<LeavePage />} />
        <Route path="/pr" element={<PrPage />} />
        <Route path="/pr/create" element={<PrFormPage />} />
        <Route path="/pr/:id" element={<PrDetailPage />} />
        <Route path="/pr/:id/edit" element={<PrFormPage />} />
        <Route path="/docs" element={<DocsPage />} />
        <Route path="/docs/new" element={<DocCreatePage />} />
        <Route path="/docs/:id" element={<DocDetailPage />} />
        <Route path="/docs/:id/edit" element={<DocCreatePage />} />
        <Route path="/docs/:id/print" element={<DocPrintPage />} />
        <Route path="/blueprint" element={<BlueprintPage />} />
        <Route path="/agency-matrix" element={<AgencyMatrixPage />} />
        {/* Booking (owner, 2026-11-20): one page, three tabs; the tab is the path (utils/bookingTabs).
            The two old addresses still answer and hand over to their tab; ?legacy=1 shows the old page.
            Management only since 2026-12-09: the hub guards itself, and the two old pages are guarded here. */}
        <Route path="/bookings" element={<BookingHubPage />} />
        <Route path="/bookings/holding" element={<BookingHubPage />} />
        <Route path="/bookings/sold" element={<BookingHubPage />} />
        <Route path="/holdings" element={<FoldedRoute to="/bookings/holding" legacy={<ManagementOnly page="Booking"><HoldingUnitsPage /></ManagementOnly>} />} />
        <Route path="/deals" element={<DealsPage key="sales" pipeline="sales" />} />
        <Route path="/closed-deals" element={<FoldedRoute to="/bookings/sold" legacy={<ManagementOnly page="Booking"><ClosedDealsPage /></ManagementOnly>} />} />
        {/* Open deals whose seller has left — they are in nobody's figures until somebody takes them on */}
        <Route path="/deals/departed" element={<DepartedDealsPage />} />
        {/* Open deals the board draws nowhere — imported history, a switched-off stage, or too old */}
        <Route path="/deals/hidden" element={<HiddenDealsPage />} />
        {/* The after-viewing journey, each seller's pipeline and customers per agency (owner, 2026-12-15, #32) */}
        <Route path="/deals/journeys" element={<ViewingJourneysPage />} />
            <Route path="/ctn-delivery" element={<CtnDeliveryPage />} />
        {/* Unit sales Booking reported under an agency name that matches nobody — credited to no one */}
        <Route path="/booking-events" element={<BookingEventsPage />} />
        {/* The one tag vocabulary leads and deals share */}
        <Route path="/settings/tags" element={<TagsPage />} />
        <Route path="/payments" element={<PaymentsPage />} />
        <Route path="/payment-plans" element={<PaymentPlansPage />} />
        <Route path="/commissions" element={<CommissionsPage />} />
        <Route path="/calls" element={<CallsPage />} />
        <Route path="/calls/invites" element={<CallCampaignsPage />} />
        <Route path="/line-checker" element={<LineHealthPage />} />
        <Route path="/line-rich-menu" element={<LineRichMenuPage />} />
        <Route path="/social" element={<MarketingOnly><SocialHub /></MarketingOnly>} />
        <Route path="/settings/integrations/social" element={<MarketingOnly><SocialSettingsPage /></MarketingOnly>} />
        <Route path="/settings/integrations/zoho" element={<ZohoConnectionPage />} />
        <Route path="/settings/integrations/meta" element={<MetaConnectionPage />} />
        <Route path="/settings/integrations/line" element={<LineAccountsPage />} />
        <Route path="/marketing/campaigns" element={<MarketingOnly><MetaCampaignsPage /></MarketingOnly>} />
        <Route path="/marketing/leads" element={<MarketingOnly><MetaLeadsPage /></MarketingOnly>} />
        <Route path="/marketing/whatsapp" element={<MarketingOnly><WhatsAppInboxPage /></MarketingOnly>} />
        <Route path="/marketing/budgets" element={<MarketingOnly><MarketingBudgetsPage /></MarketingOnly>} />
        <Route path="/marketing/drafts" element={<MarketingOnly><AdDraftsPage /></MarketingOnly>} />
        <Route path="/marketing/drafts/:id" element={<MarketingOnly><AdDraftEditorPage /></MarketingOnly>} />
        <Route path="/marketing/audiences" element={<MarketingOnly><MetaAudiencesPage /></MarketingOnly>} />
        <Route path="/marketing/creatives" element={<MarketingOnly><CreativeLibraryPage /></MarketingOnly>} />
        <Route path="/marketing/results" element={<MarketingOnly><CampaignResultsPage /></MarketingOnly>} />
        {/* the Content Planner: marketing staff and managers (owner, 2026-12-30); the server decides who, as for the rest */}
        <Route path="/marketing/content" element={<ContentPlannerOnly><ContentPlannerPage /></ContentPlannerOnly>} />
        {/* SEO keyword ranking (owner, 2026-12-31): the same people as the Content Planner; the server decides who */}
        <Route path="/marketing/seo-ranking" element={<SeoRankingOnly><SeoRankingPage /></SeoRankingOnly>} />
        <Route path="/social-center" element={<MarketingOnly><SocialCenterPage /></MarketingOnly>} />
        <Route path="/social-center/:tab" element={<MarketingOnly><SocialCenterPage /></MarketingOnly>} />
        <Route path="/social-center/:tab/:id" element={<MarketingOnly><SocialCenterPage /></MarketingOnly>} />
        <Route path="/online-sale" element={<OnlineSaleOnly><OnlineLeadsPage /></OnlineSaleOnly>} />
        <Route path="/online-sale/dashboard" element={<OnlineSaleOnly><OnlineDashboardPage /></OnlineSaleOnly>} />
        <Route path="/online-sale/inbox" element={<OnlineSaleOnly><InboxPage /></OnlineSaleOnly>} />
        {/* The chats with agencies, for the agencies' sellers and managers (owner, 2026-12-10) */}
        <Route path="/agency-inbox" element={<AgencyInboxOnly><InboxPage key="agency" space="agency" /></AgencyInboxOnly>} />
        {/* The online deals' own board (owner, 2026-11-30) - the Sales team's Leads no longer show them. */}
        <Route path="/online-sale/pipeline" element={<OnlineSaleOnly><DealsPage key="online" pipeline="online" /></OnlineSaleOnly>} />
        <Route path="/notifications" element={<NotificationsPage />} />
        <Route path="/chat" element={<ChatPage />} />
        <Route path="/chat/:conversationId" element={<ChatPage />} />
        <Route path="/visits" element={<VisitsPage />} />
        <Route path="/visits/:id" element={<VisitDetailPage />} />
        <Route path="/record-chat/:type/:id" element={<RecordChatPage />} />
        <Route path="/profile" element={<ProfilePage />} />
        <Route path="/line-connection" element={<LineConnectionPage />} />
        {/* just signed in: back to the page the session ended on, if it ended on one */}
        <Route path="/login" element={<AfterSignIn />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      </Suspense>
    </Layout>
      </ExportProvider>
      </PermissionGate>
      </DataNoticeGate>
    </AppThemeProvider>
  );
  // An agency's own login gets the requisition portal when it is switched on; otherwise the screens it always had.
  if (user.role === 'agency_user') return <AgencyPortalEntry fallback={tree} />;
  return tree;
}
