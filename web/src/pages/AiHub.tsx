import HubTabs from '../components/HubTabs';
import AiCenterPage from './AiCenterPage';
import AssistantPage from './AssistantPage';
import AnalyticsPage from './AnalyticsPage';
import AiRiskPage from './AiRiskPage';
import AiForecastPage from './AiForecastPage';
import AiHealthPage from './AiHealthPage';

// Combines all AI pages into one (Center / Insight / Risk / Forecast / Health)
export default function AiHub() {
  return (
    <HubTabs
      tabs={[
        // The employee assistant, first tab because it is the one people will open (owner,
        // 2026-10-27). The server 404s every assistant route while the flag is off, so this
        // tab shows its error state rather than a working chat until it is switched on.
        { key: 'assistant', label: 'Ask the assistant', render: () => <AssistantPage /> },
        { key: 'center', label: 'AI Center', render: () => <AiCenterPage /> },
        { key: 'insight', label: 'Performance Insight', render: () => <AnalyticsPage /> },
        { key: 'risk', label: 'Risk', render: () => <AiRiskPage /> },
        { key: 'forecast', label: 'Forecast', render: () => <AiForecastPage /> },
        { key: 'health', label: 'Health', render: () => <AiHealthPage /> },
      ]}
    />
  );
}
