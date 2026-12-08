import { Chip, Stack, Tooltip } from '@mui/material';
import ErrorRoundedIcon from '@mui/icons-material/ErrorRounded';

/** The server's answer for one activity: api/src/common/activity-progress.ts `progressOf`. */
export type ReportState = 'written' | 'missing' | 'waiting' | 'cancelled';
export interface ActivityProgress { reportState: ReportState; worked?: boolean; followUpMissing?: boolean }

const MARK: Record<ReportState, { label: string; hint: string; color: 'success' | 'error' | 'default'; filled?: boolean }> = {
  written: { label: 'Report written', hint: 'The seller wrote a report about this activity', color: 'success' },
  missing: { label: 'Report missing', hint: 'The activity was made, or its day has passed, and the seller has not written a report', color: 'error', filled: true },
  waiting: { label: 'Not done yet', hint: 'Planned for today or later', color: 'default' },
  cancelled: { label: 'Cancelled or moved', hint: 'No report is needed', color: 'default' },
};

/** The words of the mark, so a search for "missing" finds the rows that carry it. */
export const reportMarkText = (p: Partial<ActivityProgress>) =>
  p.reportState ? `${MARK[p.reportState].label}${p.followUpMissing ? ' follow-up not set' : ''}` : '';

/**
 * "If report is missing show red mark: report is missing from seller" (2026-12-08). One mark for every
 * list of activities, so a visit is not "Pending" on one page and "Completed" on another.
 */
export default function ReportMark({ reportState, followUpMissing }: Partial<ActivityProgress>) {
  if (!reportState) return null;
  const m = MARK[reportState];
  return (
    <Stack direction="row" gap={0.5} flexWrap="wrap" useFlexGap>
      <Tooltip title={m.hint}>
        <Chip size="small" label={m.label} color={m.color} variant={m.filled ? 'filled' : 'outlined'}
          icon={reportState === 'missing' ? <ErrorRoundedIcon /> : undefined} sx={{ fontWeight: 700 }} />
      </Tooltip>
      {followUpMissing && (
        <Tooltip title="The report is saved. The seller has not chosen the follow-up date yet, so the plan stays open.">
          <Chip size="small" label="Follow-up not set" color="warning" variant="outlined" sx={{ fontWeight: 700 }} />
        </Tooltip>
      )}
    </Stack>
  );
}
