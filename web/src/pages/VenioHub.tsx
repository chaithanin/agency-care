import HubTabs from '../components/HubTabs';
import VenioDealPage from './VenioDealPage';
import VenioExpensePage from './VenioExpensePage';
import VenioInsightsPage from './VenioInsightsPage';
import VenioProbePage from './VenioProbePage';

// Combine all Venio pages into one view (Deals / Expense / Insights / Conversation Sync)
export default function VenioHub() {
  return (
    <HubTabs
      tabs={[
        { key: 'deals', label: 'Deals', render: () => <VenioDealPage /> },
        { key: 'expense', label: 'Expense', render: () => <VenioExpensePage /> },
        { key: 'insights', label: 'Insights', render: () => <VenioInsightsPage /> },
        { key: 'sync', label: 'Conversation Sync', render: () => <VenioProbePage /> },
      ]}
    />
  );
}
