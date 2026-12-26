import HubTabs from '../components/HubTabs';
import AgenciesPage from './AgenciesPage';
import NewAcquisitionPage from './NewAcquisitionPage';
import AgencyScorePage from './AgencyScorePage';
import AgencyPerformancePage from './AgencyPerformancePage';
import FocusListPage from './FocusListPage';
import AgencySalesPage from './AgencySalesPage';
import MangoCommissionPage from './MangoCommissionPage';
import SalesAgencyListPage from './SalesAgencyListPage';
import { useAuth } from '../auth/AuthContext';
import { ADMIN_ROLES, can } from '../auth/roleAccess';
import { PageHistoryButton } from '../components/ActivityHistoryDrawer';

/** Agency Sales carries prices, payments and customer names: managers and admins only (owner, 2026-11-20). */
const AGENCY_SALES_ROLES = ['manager', 'super_admin', 'admin'] as const;

/**
 * The Master Agency list - every agency with its figures, its import and its export - is for
 * managers and admins only (owner, 2026-12-10: "this data base is only for admin user, its
 * restricted for staff to see this page as its confidential").
 *
 * Everyone else who reaches this hub (a closer, HR, marketing...) gets "My Agencies" in its place:
 * the agencies they or their team look after, the list a salesperson already has. Each of those
 * agencies' own pages stays open to them. `?section=all` from an old link falls back to the first
 * tab, which for them is My Agencies. The server closes the list's figures and its import the same
 * way (`GET /agencies/master-stats`, `POST /agencies/bulk-import`).
 */
export const MASTER_AGENCY_ROLES = ADMIN_ROLES;

/**
 * Scores - the Agency Report, Score Ranking and Score List - set every agency's figures side by
 * side too, so they are management's as well (owner, 2026-12-10). The server closes them the same
 * way: the whole `agency-scores` controller answers these roles only.
 */
const SCORES_ROLES = ADMIN_ROLES;

// Combine Agency pages into one (all agencies / new acquisition / scores)
export default function AgencyHub() {
  const { user } = useAuth();
  return (
    <HubTabs
      actions={<PageHistoryButton />}
      tabs={[
        can(user, MASTER_AGENCY_ROLES)
          ? { key: 'all', label: 'All Agencies', render: () => <AgenciesPage /> }
          : { key: 'mine', label: 'My Agencies', render: () => <SalesAgencyListPage /> },
        { key: 'focus', label: 'Focus List', render: () => <FocusListPage /> },
        // the new agencies being onboarded, as a board like Leads; the recruiting workflow one click away (owner, 2026-12-26)
        { key: 'acquisition', label: 'New Acquisition', render: () => <NewAcquisitionPage /> },
        ...(can(user, SCORES_ROLES) ? [{ key: 'scores', label: 'Scores', render: () => <AgencyScorePage /> }] : []),
        { key: 'performance', label: 'Performance', render: () => <AgencyPerformancePage /> },
        ...(can(user, AGENCY_SALES_ROLES) ? [{ key: 'sales', label: 'Agency Sales', render: () => <AgencySalesPage /> }] : []),
        // the commission report exported from Mango, imported day by day (owner, 2026-12-05)
        ...(can(user, AGENCY_SALES_ROLES) ? [{ key: 'commission', label: 'Mango Commission', render: () => <MangoCommissionPage /> }] : []),
      ]}
    />
  );
}
