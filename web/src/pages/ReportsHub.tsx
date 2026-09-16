import HubTabs from '../components/HubTabs';
import ReportsPage from './ReportsPage';
import KpiPage from './KpiPage';
import Crm360FlowPage from './Crm360FlowPage';
import OmnichannelOverviewPage from './OmnichannelOverviewPage';

// Combines Reports + KPI + CRM 360° into one page
export default function ReportsHub() {
  return (
    <HubTabs
      tabs={[
        { key: 'crm360', label: 'CRM 360°', render: () => <Crm360FlowPage /> },
        { key: 'reports', label: 'Reports', render: () => <ReportsPage /> },
        { key: 'kpi', label: 'KPI', render: () => <KpiPage /> },
        { key: 'omnichannel', label: 'Omnichannel Overview', render: () => <OmnichannelOverviewPage /> },
      ]}
    />
  );
}
