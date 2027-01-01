import { Link as RouterLink } from 'react-router-dom';
import { Box, Button, Paper, Stack, Typography } from '@mui/material';
import EventRepeatRoundedIcon from '@mui/icons-material/EventRepeatRounded';
import { followUpWhen, type FollowUpView, type PlanFollowUps } from '../utils/followUp';
import { NEXT_ACTION_LABELS } from '../utils/nextActions';
import { formatDate } from '../utils/format';
import FollowUpChip from './FollowUpChip';
import LoadError from './LoadError';
import TaskQuickUpdate from './task/TaskQuickUpdate';

/**
 * The follow-up of an activity, above everything but the report: the one its report set, and the one it is
 * itself. "Pending follow-up" stays red until a report is written on the follow-up (owner, 2026-12-08: "if he
 * does not make another report it will show like pending").
 */
export default function FollowUpCard({ followUps, error, onRetry, old }: {
  followUps: PlanFollowUps | null;
  error?: string;
  onRetry?: () => void;
  /** A next action saved before 2026-12-08: it has a task, and no activity or ring of its own. */
  old?: { type?: string | null; at?: string | null };
}) {
  const next = followUps?.next ?? null;
  const of = followUps?.of ?? null;
  const before = !next && followUps && old?.type ? { label: NEXT_ACTION_LABELS[old.type] ?? old.type.replace(/_/g, ' '), at: old.at } : null;
  if (error) return <LoadError compact what="the follow-up" error={error} onRetry={onRetry} />;
  if (!next && !of && !before) return null;
  const pending = next?.state === 'pending' || of?.state === 'pending';
  return (
    <Paper variant="outlined" sx={{ p: 2, mb: 2, borderWidth: pending ? 2 : 1, borderColor: pending ? 'error.main' : 'divider' }}>
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
        <EventRepeatRoundedIcon color={pending ? 'error' : 'primary'} />
        <Typography variant="h6" component="h2" fontWeight={800}>Follow-up</Typography>
      </Stack>
      <Stack spacing={2}>
        {of && (
          <Line f={of} what="This activity is a follow-up"
            hint={of.state === 'pending' ? 'Its time has come. Write the report on this page to finish it.' : undefined}>
            <Button component={RouterLink} size="small" variant="outlined"
              to={of.originType === 'visit_plan' ? `/visits/${of.originId}` : `/record-chat/${of.originType}/${of.originId}`}>
              {of.originType === 'visit_plan' ? 'Open the report before it' : 'Open the visit before it'}
            </Button>
          </Line>
        )}
        {next && (
          <Line f={next} what="Next" hint={next.state === 'pending' ? 'Its time has come and no report was written on it.' : undefined}>
            {next.planId && <Button component={RouterLink} size="small" variant={next.state === 'pending' ? 'contained' : 'outlined'} color={next.state === 'pending' ? 'error' : 'primary'} to={`/visits/${next.planId}`}>Open the follow-up</Button>}
            {next.taskId && <Button component={RouterLink} size="small" variant="outlined" to={`/management/tasks/${next.taskId}`}>Open the task</Button>}
            {next.taskId && <TaskQuickUpdate taskId={next.taskId} title="the follow-up's task" />}
          </Line>
        )}
        {before && <Typography variant="body1" fontWeight={700}>{before.label}{before.at ? ` · ${formatDate(before.at)}` : ''}</Typography>}
      </Stack>
    </Paper>
  );
}

function Line({ f, what, hint, children }: { f: FollowUpView; what: string; hint?: string; children: React.ReactNode }) {
  return (
    <Box>
      <Typography variant="body2" color="text.secondary">{what}</Typography>
      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
        <Typography variant="h6" component="p" fontWeight={700}>{f.label} · {followUpWhen(f)}</Typography>
        <FollowUpChip state={f.state} />
      </Stack>
      {hint && <Typography variant="body1" color="error.main" sx={{ mt: 0.5 }}>{hint}</Typography>}
      <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>{children}</Stack>
    </Box>
  );
}
