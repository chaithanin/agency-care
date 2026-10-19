import { Box } from '@mui/material';
import HubTabs from '../components/HubTabs';
import VenioStatusBanner from '../components/VenioStatusBanner';
import LegacyDataPage from './LegacyDataPage';
import VenioDealPage from './VenioDealPage';
import VenioExpensePage from './VenioExpensePage';
import VenioInsightsPage from './VenioInsightsPage';
import VenioProbePage from './VenioProbePage';

// Combine all Venio pages into one view (Deals / Expense / Insights / Conversation Sync)
export default function VenioHub() {
  return (
    <Box>
      <VenioStatusBanner />
      <HubTabs
        tabs={[
          { key: 'legacy', label: 'Legacy Data', render: () => <LegacyDataPage /> },
          { key: 'deals', label: 'Deals', render: () => <VenioDealPage /> },
          { key: 'expense', label: 'Expense', render: () => <VenioExpensePage /> },
          { key: 'insights', label: 'Insights', render: () => <VenioInsightsPage /> },
          { key: 'sync', label: 'Conversation Sync', render: () => <VenioProbePage /> },
        ]}
      />
    </Box>
  );
}
