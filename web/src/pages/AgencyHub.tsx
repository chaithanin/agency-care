import HubTabs from '../components/HubTabs';
import AgenciesPage from './AgenciesPage';
import AgencyAcquisitionPage from './AgencyAcquisitionPage';
import AgencyScorePage from './AgencyScorePage';
import AgencyPerformancePage from './AgencyPerformancePage';
import FocusListPage from './FocusListPage';

// Combine Agency pages into one (all agencies / new acquisition / scores)
export default function AgencyHub() {
  return (
    <HubTabs
      tabs={[
        { key: 'all', label: 'All Agencies', render: () => <AgenciesPage /> },
        { key: 'focus', label: 'Focus List', render: () => <FocusListPage /> },
        { key: 'acquisition', label: 'New Acquisition', render: () => <AgencyAcquisitionPage /> },
        { key: 'scores', label: 'Scores', render: () => <AgencyScorePage /> },
        { key: 'performance', label: 'Performance', render: () => <AgencyPerformancePage /> },
      ]}
    />
  );
}
