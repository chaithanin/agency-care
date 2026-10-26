import HubTabs from '../components/HubTabs';
import ReportsPage from './ReportsPage';
import KpiPage from './KpiPage';
import Crm360FlowPage from './Crm360FlowPage';
import OmnichannelOverviewPage from './OmnichannelOverviewPage';
import { featureOn, useAuth } from '../auth/AuthContext';

// Combines Reports + KPI + CRM 360° into one page
export default function ReportsHub() {
  const { user } = useAuth();
  const tabs = [
    { key: 'crm360', label: 'CRM 360°', render: () => <Crm360FlowPage /> },
    { key: 'reports', label: 'Reports', render: () => <ReportsPage /> },
    { key: 'kpi', label: 'KPI', render: () => <KpiPage /> },
  ];
  // Omnichannel Overview goes dark with respond.io (owner, 2026-10-26): its message volumes come
  // from respond.io's mirror tables. It also carries our OWN LINE and broadcast figures, which are
  // hidden along with it — the deliberate cost of the quick hide, written down in the server's
  // feature-flags.ts and in the PR rather than left to be discovered.
  if (featureOn(user, 'omnichannel')) {
    tabs.push({ key: 'omnichannel', label: 'Omnichannel Overview', render: () => <OmnichannelOverviewPage /> });
  }
  return <HubTabs tabs={tabs} />;
}
