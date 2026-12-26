import { Box, ToggleButton, ToggleButtonGroup } from '@mui/material';
import { usePageState } from '../hooks/usePageState';
import NewAgencyPipeline from '../components/onboarding/NewAgencyPipeline';
import AgencyAcquisitionPage from './AgencyAcquisitionPage';

/**
 * Agencies → New Acquisition (owner, 2026-12-26): the new agencies being onboarded, as a board like
 * the Leads board, connected to the Onboarding list (`NewAgencyPipeline`).
 *
 * The agency-recruiting workflow the tab held until then (prospects worked from New Lead to Active
 * Agency, `/acquisition/leads`) is one click away, unchanged: it holds records the board does not,
 * and nothing that was reachable became unreachable.
 */
export default function NewAcquisitionPage() {
  const [part, setPart] = usePageState<'pipeline' | 'recruiting'>('acq.part', 'pipeline', { url: 'part' });
  return (
    <Box>
      <ToggleButtonGroup size="small" exclusive value={part} onChange={(_, v) => v && setPart(v)} sx={{ mb: 2 }}>
        <ToggleButton value="pipeline" sx={{ textTransform: 'none', px: 1.5 }}>New agencies (onboarding)</ToggleButton>
        <ToggleButton value="recruiting" sx={{ textTransform: 'none', px: 1.5 }}>Agency recruiting leads</ToggleButton>
      </ToggleButtonGroup>
      {part === 'recruiting' ? <AgencyAcquisitionPage /> : <NewAgencyPipeline />}
    </Box>
  );
}
