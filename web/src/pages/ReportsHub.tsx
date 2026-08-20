import HubTabs from '../components/HubTabs';
import ReportsPage from './ReportsPage';
import KpiPage from './KpiPage';
import Crm360Page from './Crm360Page';

// Combines Reports + KPI + CRM 360° into one page
export default function ReportsHub() {
  return (
    <HubTabs
      tabs={[
        { key: 'crm360', label: 'CRM 360°', render: () => <Crm360Page /> },
        { key: 'reports', label: 'Reports', render: () => <ReportsPage /> },
        { key: 'kpi', label: 'KPI', render: () => <KpiPage /> },
      ]}
    />
  );
}
