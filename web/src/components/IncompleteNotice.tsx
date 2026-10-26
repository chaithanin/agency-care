import { Alert, Button } from '@mui/material';

/**
 * Says that some of the figures on a report could not be loaded.
 *
 * The report services wrapped their own source reads in `.catch(() => [])`, so a failed query
 * became an empty list and an empty list became a zero on screen — and in the PDF and CSV exports
 * those screens produce. The reads are still allowed to fail, because one bad query should not
 * blank a report somebody is halfway through; what was missing was saying so.
 *
 * One wording, used by CRM 360 and the weekly activity report, so the same situation reads the same
 * wherever it happens. It never guesses how much is missing: a figure presented as a total when it
 * is not is the thing this exists to stop.
 */
export default function IncompleteNotice({
  missing, onReload,
}: { missing?: string[]; onReload?: () => void }) {
  return (
    <Alert
      severity="warning"
      sx={{ mb: 2 }}
      action={onReload ? <Button size="small" onClick={onReload}>Reload</Button> : undefined}
    >
      <b>Some figures could not be loaded, so the numbers below are short.</b>{' '}
      Missing: {(missing ?? []).join(', ') || 'one or more sources'}. Reload before you read these as
      the period&apos;s totals or export them.
    </Alert>
  );
}
