import HubTabs from '../components/HubTabs';
import ReportsPage from './ReportsPage';
import KpiPage from './KpiPage';
import Crm360FlowPage from './Crm360FlowPage';
import OmnichannelOverviewPage from './OmnichannelOverviewPage';
import SaleStatusPage from './SaleStatusPage';
import SellerReportPage from './SellerReportPage';
import MarketingReportPage from './MarketingReportPage';
import IncompleteDealsPage from './IncompleteDealsPage';
import ManagerReportPage from './ManagerReportPage';
import SalesHoldingPage from './SalesHoldingPage';
import { seesSalesHolding } from '../utils/salesHolding';
import { featureOn, useAuth } from '../auth/AuthContext';

// Combines Reports + KPI + CRM 360° into one page
export default function ReportsHub() {
  const { user } = useAuth();
  const tabs = [
    { key: 'crm360', label: 'CRM 360°', render: () => <Crm360FlowPage /> },
    { key: 'reports', label: 'Reports', render: () => <ReportsPage /> },
    { key: 'kpi', label: 'KPI', render: () => <KpiPage /> },
    // Seller Report Performance (2026-12-08): what each seller did, kind by kind, from the same records
    // as KPI. Everyone may open it; a seller sees their own work and a closer their team's.
    { key: 'seller-report', label: 'Seller Report', render: () => <SellerReportPage /> },
    // Sale Status (owner, 2026-10-26): agencies per salesperson, and what each has booked —
    // CTN, Deal and Mango side by side, with the disagreements flagged.
    { key: 'sale-status', label: 'Sale Status', render: () => <SaleStatusPage /> },
    // Marketing Report (owner, 2026-10-27): the GTG Ads Pulse dashboard, rebuilt here. Meta ad
    // spend and the enquiries it bought. The figures are a committed snapshot and the page says so
    // — see api/src/marketing-report/marketing-report.service.ts for what making them live needs.
    { key: 'marketing', label: 'Marketing Report', render: () => <MarketingReportPage /> },
    // Incomplete Deals (owner, 2026-10-29): 541 of 541 open deals were stamped incomplete on
    // 26 Oct and leave the grace period together. The board could list them one by one; this says
    // which blank and whose, so the work can be divided before the reminders start.
    { key: 'incomplete-deals', label: 'Incomplete Deals', render: () => <IncompleteDealsPage /> },
  ];
  // Manager Report (owner, 2026-12-05): the whole day for management on one page - visitors, agency
  // visits, calls, online leads, ads, deals, tasks, meetings, photos and each seller against the
  // month's targets - every figure opening its records. First for the roles its API allows
  // (manager-report.controller.ts); everyone else would only meet a refusal there.
  // Sales & Holding (owner, 2027-01-02): Mango's Agency and sales report and the Holding unit report,
  // for any period. After Sale Status; for the roles and positions its API lets in (sales-holding.service.ts).
  if (seesSalesHolding(user)) {
    const at = tabs.findIndex((t) => t.key === 'sale-status');
    tabs.splice(at + 1, 0, { key: 'sales-holding', label: 'Sales & Holding', render: () => <SalesHoldingPage /> });
  }
  if (user && ['super_admin', 'admin', 'manager', 'closer'].includes(user.role)) {
    tabs.unshift({ key: 'manager', label: 'Manager Report', render: () => <ManagerReportPage role={user.role} /> });
  }
  // Omnichannel Overview goes dark with respond.io (owner, 2026-10-26): its message volumes come
  // from respond.io's mirror tables. It also carries our OWN LINE and broadcast figures, which are
  // hidden along with it — the deliberate cost of the quick hide, written down in the server's
  // feature-flags.ts and in the PR rather than left to be discovered.
  if (featureOn(user, 'omnichannel')) {
    tabs.push({ key: 'omnichannel', label: 'Omnichannel Overview', render: () => <OmnichannelOverviewPage /> });
  }
  return <HubTabs tabs={tabs} />;
}
