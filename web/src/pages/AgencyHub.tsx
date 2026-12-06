import HubTabs from '../components/HubTabs';
import AgenciesPage from './AgenciesPage';
import AgencyAcquisitionPage from './AgencyAcquisitionPage';
import AgencyScorePage from './AgencyScorePage';
import AgencyPerformancePage from './AgencyPerformancePage';
import FocusListPage from './FocusListPage';
import AgencySalesPage from './AgencySalesPage';
import MangoCommissionPage from './MangoCommissionPage';
import { useAuth } from '../auth/AuthContext';
import { can } from '../auth/roleAccess';
import { PageHistoryButton } from '../components/ActivityHistoryDrawer';

/** Agency Sales carries prices, payments and customer names: managers and admins only (owner, 2026-11-20). */
const AGENCY_SALES_ROLES = ['manager', 'super_admin', 'admin'] as const;

// Combine Agency pages into one (all agencies / new acquisition / scores)
export default function AgencyHub() {
  const { user } = useAuth();
  return (
    <HubTabs
      actions={<PageHistoryButton />}
      tabs={[
        { key: 'all', label: 'All Agencies', render: () => <AgenciesPage /> },
        { key: 'focus', label: 'Focus List', render: () => <FocusListPage /> },
        { key: 'acquisition', label: 'New Acquisition', render: () => <AgencyAcquisitionPage /> },
        { key: 'scores', label: 'Scores', render: () => <AgencyScorePage /> },
        { key: 'performance', label: 'Performance', render: () => <AgencyPerformancePage /> },
        ...(can(user, AGENCY_SALES_ROLES) ? [{ key: 'sales', label: 'Agency Sales', render: () => <AgencySalesPage /> }] : []),
        // the commission report exported from Mango, imported day by day (owner, 2026-12-05)
        ...(can(user, AGENCY_SALES_ROLES) ? [{ key: 'commission', label: 'Mango Commission', render: () => <MangoCommissionPage /> }] : []),
      ]}
    />
  );
}
