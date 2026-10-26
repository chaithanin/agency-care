import { Box, Tabs, Tab } from '@mui/material';
import DirectionsWalkRoundedIcon from '@mui/icons-material/DirectionsWalkRounded';
import AddBusinessRoundedIcon from '@mui/icons-material/AddBusinessRounded';
import { useSearchParams } from 'react-router-dom';
import PlansPage from './PlansPage';
import OfficeVisitsPage from './OfficeVisitsPage';

// รวม 2 หน้าเดิม (/plans + /office-visits) เป็นหน้าเดียวแบบแท็บ
// deep link: /plans?tab=office
export default function ActivityPlanPage() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'office' ? 'office' : 'plans';

  // Pushes, so Back returns to the tab you were on rather than leaving the page. A filter that
  // syncs on every keystroke still replaces — see VisitsPage — but a tab is one deliberate click.
  const setTab = (_: unknown, v: 'plans' | 'office') => {
    const next = new URLSearchParams(params);
    if (v === 'office') next.set('tab', 'office');
    else next.delete('tab');
    setParams(next);
  };

  return (
    <Box>
      <Tabs value={tab} onChange={setTab} sx={{ mb: 2, borderBottom: 1, borderColor: 'divider' }}>
        <Tab value="plans" label="Routine Visits, Calls & Text" icon={<DirectionsWalkRoundedIcon />} iconPosition="start" sx={{ minHeight: 48 }} />
        <Tab value="office" label="Office Visits" icon={<AddBusinessRoundedIcon />} iconPosition="start" sx={{ minHeight: 48 }} />
      </Tabs>
      {tab === 'plans' ? <PlansPage /> : <OfficeVisitsPage />}
    </Box>
  );
}
