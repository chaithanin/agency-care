import { Routes, Route, Navigate } from 'react-router-dom';
import { CircularProgress, Box } from '@mui/material';
import { useAuth } from './auth/AuthContext';
import { AppThemeProvider } from './theme/ThemeContext';
import { ExportProvider } from './context/ExportContext';
import Layout from './components/Layout';
import LoginPage from './pages/LoginPage';
import DashboardPage from './pages/DashboardPage';
import EmployeesPage from './pages/EmployeesPage';
import ActivityPlanPage from './pages/ActivityPlanPage';
import PosmPage from './pages/PosmPage';
import ProductsPage from './pages/ProductsPage';
import ModelsPage from './pages/ModelsPage';
import RoutePage from './pages/RoutePage';
import AssignmentManagementPage from './pages/AssignmentManagementPage';
import MyVisitsPage from './pages/MyVisitsPage';
import OfficeVisitsPage from './pages/OfficeVisitsPage';
import HelpRequestsPage from './pages/HelpRequestsPage';
import NewsFeedPage from './pages/NewsFeedPage';
import PromotionsPage from './pages/PromotionsPage';
import RegulationsPage from './pages/RegulationsPage';
import AgencyLocationVerificationPage from './pages/AgencyLocationVerificationPage';
import VisitDetailPage from './pages/VisitDetailPage';
import SchedulingPage from './pages/SchedulingPage';
import MyDayPage from './pages/MyDayPage';
import SellerPerformancePage from './pages/SellerPerformancePage';
import PipelinePage from './pages/PipelinePage';
import UsersPage from './pages/UsersPage';
import PeopleMasterPage from './pages/PeopleMasterPage';
import RolesPage from './pages/RolesPage';
import AgencyTransfersPage from './pages/AgencyTransfersPage';
import CalendarPage from './pages/CalendarPage';
import PremiumActivityCalendar from './pages/PremiumActivityCalendar';
import ModernDashboard from './pages/ModernDashboard';
import TasksPage from './pages/TasksPage';
import WorkflowsPage from './pages/WorkflowsPage';
import WorkflowBoardPage from './pages/WorkflowBoardPage';
import PermissionGate from './components/PermissionGate';
import CustomerManagementPage from './pages/CustomerManagementPage';
import CustomerDetailPage from './pages/CustomerDetailPage';
import HomePage from './pages/HomePage';
import TeamPage from './pages/TeamPage';
import ContactPage from './pages/ContactPage';
import NotificationsPage from './pages/NotificationsPage';
import SiteVisitReportPage from './pages/SiteVisitReportPage';
import VisitSummaryReportPage from './pages/VisitSummaryReportPage';
import AgencyInfoFormPage from './pages/AgencyInfoFormPage';
import AgencyDetailPage from './pages/AgencyDetailPage';
import AgencyPromotionsPage from './pages/AgencyPromotionsPage';
import AgencyPromotionFormPage from './pages/AgencyPromotionFormPage';
import AgencyPromotionDetailPage from './pages/AgencyPromotionDetailPage';
import AgencyPromotionPrintPage from './pages/AgencyPromotionPrintPage';
import AgencyPromotionTemplatesPage from './pages/AgencyPromotionTemplatesPage';
import LeadsRegistrationReportPage from './pages/LeadsRegistrationReportPage';
import SettingsPage from './pages/SettingsPage';
import DailyComplianceSettingsPage from './pages/DailyComplianceSettingsPage';
import ManagementDashboard from './pages/management/ManagementDashboard';
import ManagementTasks from './pages/management/ManagementTasks';
import TaskDetailPage from './pages/management/TaskDetailPage';
import MyTasksPage from './pages/management/MyTasksPage';
import MgmtTeamPage from './pages/management/TeamPage';
import LeavePage from './pages/LeavePage';
import NotificationCenterPage from './pages/NotificationCenterPage';
import PrPage from './pages/PrPage';
import PrFormPage from './pages/PrFormPage';
import PrDetailPage from './pages/PrDetailPage';
import DocsPage from './pages/DocsPage';
import DocCreatePage from './pages/DocCreatePage';
import DocDetailPage from './pages/DocDetailPage';
import DocPrintPage from './pages/DocPrintPage';
import EmployeeFilePage from './pages/EmployeeFilePage';
import ApprovalCenterPage from './pages/ApprovalCenterPage';
import AuditPage from './pages/AuditPage';
import MasterDataPage from './pages/MasterDataPage';
import ExpensePage from './pages/ExpensePage';
import TrainingPage from './pages/TrainingPage';
import EvaluationPage from './pages/EvaluationPage';
import ProfilePage from './pages/ProfilePage';
import LineLinkPage from './pages/LineLinkPage';
import LineConnectionPage from './pages/LineConnectionPage';
import BroadcastPage from './pages/BroadcastPage';
import AppointmentPage from './pages/AppointmentPage';
import DepositTrackingPage from './pages/DepositTrackingPage';
import AiHub from './pages/AiHub';
import OnboardingPage from './pages/OnboardingPage';
import ProjectsPage from './pages/ProjectsPage';
import BlueprintPage from './pages/BlueprintPage';
import AgencyMatrixPage from './pages/AgencyMatrixPage';
import BookingPage from './pages/BookingPage';
import DealsPage from './pages/DealsPage';
import PriceListPage from './pages/PriceListPage';
import VenioHub from './pages/VenioHub';
import AgencyHub from './pages/AgencyHub';
import ReportsHub from './pages/ReportsHub';

function Splash() {
  return (
    <Box sx={{ display: 'grid', placeItems: 'center', height: '100vh' }}>
      <CircularProgress />
    </Box>
  );
}

export default function App() {
  const { user, loading } = useAuth();
  if (loading) return <Splash />;

  // Public LIFF page (no auth). Accept /line too — the LIFF Endpoint URL is configured as /line,
  // so both paths must resolve to the account-linking page.
  if (['/line-link', '/line'].includes(window.location.pathname)) {
    return (
      <Routes>
        <Route path="/line-link" element={<LineLinkPage />} />
        <Route path="/line" element={<LineLinkPage />} />
      </Routes>
    );
  }

  if (!user) {
    return (
      <AppThemeProvider>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="*" element={<Navigate to="/login" replace />} />
        </Routes>
      </AppThemeProvider>
    );
  }

  const isManager = user.activeRole !== 'sales';

  return (
    <AppThemeProvider>
      <PermissionGate>
      <ExportProvider>
      <Layout>
      <Routes>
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
            <Route path="/agency-location-verification" element={<AgencyLocationVerificationPage />} />
            <Route path="/office-visits" element={<Navigate to="/plans?tab=office" replace />} />
            <Route path="/help-requests" element={<HelpRequestsPage />} />
            <Route path="/news" element={<NewsFeedPage />} />
            <Route path="/promotions" element={<PromotionsPage />} />
            <Route path="/regulations" element={<RegulationsPage />} />
            <Route path="/employees" element={<EmployeesPage />} />
            <Route path="/people/master" element={<PeopleMasterPage />} />
            <Route path="/people/roles" element={<RolesPage />} />
            <Route path="/plans" element={<ActivityPlanPage />} />
            <Route path="/posm" element={<PosmPage />} />
            <Route path="/products" element={<ProductsPage />} />
            <Route path="/models" element={<ModelsPage />} />
            <Route path="/kpi" element={<Navigate to="/reports?section=kpi" replace />} />
            <Route path="/assignments" element={<AssignmentManagementPage />} />
            <Route path="/assignment-planner" element={<Navigate to="/assignments" replace />} />
            <Route path="/auto-assign" element={<Navigate to="/assignments?tab=1" replace />} />
            <Route path="/quick-assign" element={<Navigate to="/assignments?tab=1" replace />} />
            <Route path="/scheduling" element={<SchedulingPage />} />
            <Route path="/calendar" element={<CalendarPage />} />
            <Route path="/seller-performance" element={<SellerPerformancePage />} />
            <Route path="/pipeline" element={<PipelinePage />} />
            {['manager', 'super_admin', 'admin'].includes(user.role) && <Route path="/users" element={<UsersPage />} />}
            <Route path="/analytics" element={<Navigate to="/ai-center?section=insight" replace />} />
            <Route path="/site-visit-report" element={<SiteVisitReportPage />} />
            <Route path="/visit-summary-report" element={<VisitSummaryReportPage />} />
            <Route path="/reports" element={<ReportsHub />} />
            <Route path="/leave" element={<LeavePage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="/daily-compliance-settings" element={<DailyComplianceSettingsPage />} />
            <Route path="/management" element={<ManagementDashboard />} />
            <Route path="/management/tasks" element={<ManagementTasks />} />
            <Route path="/management/tasks/:id" element={<TaskDetailPage />} />
            <Route path="/management/team" element={<MgmtTeamPage />} />
            <Route path="/management/my-tasks" element={<MyTasksPage />} />
            <Route path="/notification-center" element={<NotificationCenterPage />} />
            <Route path="/approvals" element={<ApprovalCenterPage />} />
            <Route path="/ai-center" element={<AiHub />} />
            <Route path="/audit" element={<AuditPage />} />
            <Route path="/master-data" element={<MasterDataPage />} />
            <Route path="/employees/:id/file" element={<EmployeeFilePage />} />
            <Route path="/expenses" element={<ExpensePage />} />
            <Route path="/training" element={<TrainingPage />} />
            <Route path="/agency-scores" element={<Navigate to="/agencies?section=scores" replace />} />
            <Route path="/evaluations" element={<EvaluationPage />} />
            <Route path="/appointments" element={<AppointmentPage />} />
            <Route path="/ai-risk" element={<Navigate to="/ai-center?section=risk" replace />} />
            <Route path="/ai-forecast" element={<Navigate to="/ai-center?section=forecast" replace />} />
            <Route path="/ai-health" element={<Navigate to="/ai-center?section=health" replace />} />
            <Route path="/agency-acquisition" element={<Navigate to="/agencies?section=acquisition" replace />} />
            <Route path="/deposits" element={<DepositTrackingPage />} />
            <Route path="/onboarding" element={<OnboardingPage />} />
            <Route path="/projects" element={<ProjectsPage />} />
            <Route path="/price-list" element={<PriceListPage />} />
            <Route path="/venio" element={<VenioHub />} />
            <Route path="/expenses-venio" element={<Navigate to="/venio?section=expense" replace />} />
            <Route path="/deals-venio" element={<Navigate to="/venio?section=deals" replace />} />
            <Route path="/venio-insights" element={<Navigate to="/venio?section=insights" replace />} />
            <Route path="/broadcast" element={<BroadcastPage />} />
            <Route path="/workflow-board" element={<WorkflowBoardPage />} />
          </>
        ) : (
          <>
            <Route path="/" element={<Navigate to="/agency-matrix" replace />} />
            <Route path="/my-visits" element={<MyVisitsPage />} />
            <Route path="/management/my-tasks" element={<MyTasksPage />} />
            <Route path="/management/tasks/:id" element={<TaskDetailPage />} />
            <Route path="/office-visits" element={<OfficeVisitsPage />} />
            <Route path="/help-requests" element={<HelpRequestsPage />} />
            <Route path="/news" element={<NewsFeedPage />} />
            <Route path="/promotions" element={<PromotionsPage />} />
            <Route path="/regulations" element={<RegulationsPage />} />
            <Route path="/agency-location-verification" element={<AgencyLocationVerificationPage />} />
            <Route path="/price-list" element={<PriceListPage />} />
            <Route path="/my-day" element={<MyDayPage />} />
            <Route path="/calendar" element={<CalendarPage />} />
            <Route path="/activity-calendar" element={<PremiumActivityCalendar />} />
            <Route path="/appointments" element={<AppointmentPage />} />
          </>
        )}
        <Route path="/modern-dashboard" element={<ModernDashboard />} />
        <Route path="/route" element={<RoutePage />} />
        <Route path="/tasks" element={<TasksPage />} />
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
        <Route path="/bookings" element={<BookingPage />} />
        <Route path="/deals" element={<DealsPage />} />
        <Route path="/notifications" element={<NotificationsPage />} />
        <Route path="/visits/:id" element={<VisitDetailPage />} />
        <Route path="/profile" element={<ProfilePage />} />
        <Route path="/line-connection" element={<LineConnectionPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Layout>
      </ExportProvider>
      </PermissionGate>
    </AppThemeProvider>
  );
}
