import HubTabs from '../components/HubTabs';
import ReportsPage from './ReportsPage';
import KpiPage from './KpiPage';

// Combines Reports + KPI into one page
export default function ReportsHub() {
  return (
    <HubTabs
      tabs={[
        { key: 'reports', label: 'Reports', render: () => <ReportsPage /> },
        { key: 'kpi', label: 'KPI', render: () => <KpiPage /> },
      ]}
    />
  );
}
