import { Suspense, lazy, useState } from 'react';
import { Button, CircularProgress } from '@mui/material';
import InsightsRoundedIcon from '@mui/icons-material/InsightsRounded';

// The report carries its charts; the board should not load them until somebody asks for it.
const OnlineSummaryReport = lazy(() => import('./OnlineSummaryReport'));

/**
 * "Summary report" on the Online Pipeline's toolbar (owner, 2026-12-10, the red box beside History).
 * Its own state, so the board only has to place it.
 */
export default function OnlineSummaryButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="small" variant="outlined" startIcon={<InsightsRoundedIcon />} onClick={() => setOpen(true)}
        sx={{ textTransform: 'none', fontWeight: 700, borderRadius: 5 }}>
        Summary report
      </Button>
      {open && (
        <Suspense fallback={<CircularProgress size={20} sx={{ ml: 1 }} />}>
          <OnlineSummaryReport onClose={() => setOpen(false)} />
        </Suspense>
      )}
    </>
  );
}
