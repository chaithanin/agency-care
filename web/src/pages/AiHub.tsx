import HubTabs from '../components/HubTabs';
import AiCenterPage from './AiCenterPage';
import AnalyticsPage from './AnalyticsPage';
import AiRiskPage from './AiRiskPage';
import AiForecastPage from './AiForecastPage';
import AiHealthPage from './AiHealthPage';

// Combines all AI pages into one (Center / Insight / Risk / Forecast / Health)
export default function AiHub() {
  return (
    <HubTabs
      tabs={[
        { key: 'center', label: 'AI Center', render: () => <AiCenterPage /> },
        { key: 'insight', label: 'Performance Insight', render: () => <AnalyticsPage /> },
        { key: 'risk', label: 'Risk', render: () => <AiRiskPage /> },
        { key: 'forecast', label: 'Forecast', render: () => <AiForecastPage /> },
        { key: 'health', label: 'Health', render: () => <AiHealthPage /> },
      ]}
    />
  );
}
