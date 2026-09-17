import { Alert, Button } from '@mui/material';
import RefreshRoundedIcon from '@mui/icons-material/RefreshRounded';

/**
 * A failed load, said plainly, with a way out (UX Phase 2). Use where a list or page failed
 * to fetch its data — instead of a silent `.catch(() => {})` that leaves a blank screen or a
 * misleading "No items" empty state.
 *
 * `<LoadError what="tasks" error={error} onRetry={load} />`
 */
export default function LoadError({ what, error, onRetry, compact }: {
  /** Plural noun for what failed to load: "tasks", "bookings". */
  what: string;
  /** The server/network message, if any (e.g. from errMsg(e)). */
  error?: string | null;
  onRetry?: () => void;
  /** Tighter spacing for use inside a card or dialog. */
  compact?: boolean;
}) {
  return (
    <Alert
      severity="error"
      role="alert"
      sx={{ my: compact ? 1 : 2, alignItems: 'center' }}
      action={onRetry && (
        <Button color="inherit" size="small" startIcon={<RefreshRoundedIcon />} onClick={onRetry}>
          Try again
        </Button>
      )}
    >
      Couldn't load {what}.{error ? ` ${error}` : ' Check your connection and try again.'}
    </Alert>
  );
}
