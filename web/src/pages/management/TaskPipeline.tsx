import { Box, Button, Link, Paper, Stack, Typography } from '@mui/material';
import { Link as RouterLink, useNavigate } from 'react-router-dom';
import { PrivateTaskChip } from '../../components/task/TaskVisibility';
import WrittenReport from '../../components/WrittenReport';
import { formatDate } from '../../utils/format';
import { LATE_TEXT, dueLine, isLate, statusOf, type TaskRow } from './mgmt';
import { personColor } from './personColor';
import { DelayMark, Face, aboutTask, peopleOf } from './TaskCard';
import TaskQuick from './TaskQuick';
import TaskQuickUpdate from '../../components/task/TaskQuickUpdate';

export interface PipelineColumn { key: string; label: string; total: number; late: number; rows: TaskRow[] }

/**
 * The tasks by where they stand. A card OPENS the task and is not dragged: handing a task in needs its
 * report filled, closing it needs a manager's approval, and a task that belongs to a request is closed
 * by the decision on that request. A card dropped on "Completed" would jump all three.
 */
export default function TaskPipeline({ columns, query, onMore, onChanged, focus = [] }: {
  columns: PipelineColumn[]; query: string;
  /** After a quick button on a card changed its task (TaskQuick): ask for the columns again. */ onChanged?: () => void;
  /** None: the server sends no more of a column than this. */ onMore?: () => void;
  /** The people picked or searched for: each card shows them first, in their colour. */ focus?: string[];
}) {
  return (
    <Box>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>Press a card to open the task and move it on: a report or an approval may be needed first.</Typography>
      <Box sx={{ overflowX: 'auto', pb: 1.5 }} tabIndex={0} role="region" aria-label="Tasks by status">
        <Stack direction="row" spacing={1.5} alignItems="flex-start" sx={{ minWidth: 'max-content' }}>
          {columns.map((c) => {
            const st = statusOf(c.key);
            return (
              <Box key={c.key} component="section" aria-label={c.label} sx={{ width: { xs: 285, md: 300 }, flexShrink: 0, p: 1, borderRadius: 2, bgcolor: 'action.hover' }}>
                <Box sx={{ p: 1.25, mb: 1, borderRadius: 1.5, bgcolor: 'background.paper', borderTop: `6px solid ${st.bg}` }}>
                  <Typography component="h2" sx={{ fontSize: 18, fontWeight: 800 }}>{c.label} ({c.total})</Typography>
                  <Typography sx={{ fontSize: 15, fontWeight: c.late ? 800 : 400, color: c.late ? LATE_TEXT : 'text.secondary' }}>{c.late ? `${c.late} delayed` : 'None delayed'}</Typography>
                </Box>
                <Stack spacing={1}>
                  {c.rows.map((t) => <PipelineTask key={t.id} t={t} query={query} focus={focus} onChanged={onChanged} />)}
                  {c.total === 0 && <Typography sx={{ p: 1.5, fontSize: 16 }} color="text.secondary">No tasks here.</Typography>}
                  {c.total > c.rows.length && !onMore && <Typography sx={{ p: 1, fontSize: 15 }} color="text.secondary">{c.total - c.rows.length} more: search, or choose a person, to see them.</Typography>}
                  {c.total > c.rows.length && onMore && (
                    <Button onClick={onMore} sx={{ textTransform: 'none', fontSize: 16, fontWeight: 700 }}>Show more ({c.total - c.rows.length} left)</Button>
                  )}
                </Stack>
              </Box>
            );
          })}
        </Stack>
      </Box>
    </Box>
  );
}

function PipelineTask({ t, query, focus, onChanged }: { t: TaskRow; query: string; focus: string[]; onChanged?: () => void }) {
  const nav = useNavigate();
  const to = `/management/tasks/${t.id}`;
  const people = peopleOf(t, focus);
  const words = t.theirLast?.text || t.lastWritten?.text || t.description;
  const about = aboutTask(t);
  return (
    <Paper onClick={() => nav(to)}
      sx={{ p: 1.5, borderRadius: 1.5, cursor: 'pointer', borderLeft: `6px solid ${personColor(people[0]?.id)}`, '&:hover': { boxShadow: 4 } }}>
      <Link component={RouterLink} to={to} underline="hover" color="text.primary" onClick={(e) => e.stopPropagation()}
        sx={{ fontSize: 16, fontWeight: 800, lineHeight: 1.3, display: 'block', overflowWrap: 'anywhere' }}>{t.title}</Link>
      {about && <Typography variant="body2" color="text.secondary">{about}</Typography>}
      <Stack spacing={0.5} sx={{ my: 1 }}>
        {people.slice(0, 3).map((p) => (
          <Stack key={p.id || p.name} direction="row" spacing={1} alignItems="center">
            <Face name={p.name} photoUrl={p.photoUrl} size={32} ring={personColor(p.id)} />
            <Typography sx={{ fontSize: 15, fontWeight: 700, minWidth: 0, overflowWrap: 'anywhere' }}>{p.name}</Typography>
          </Stack>
        ))}
        {people.length > 3 && <Typography variant="body2" color="text.secondary">and {people.length - 3} more</Typography>}
      </Stack>
      <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center">
        <DelayMark task={t} size={14} />
        <Typography sx={{ fontSize: 15, fontWeight: 700, color: isLate(t) ? LATE_TEXT : 'text.primary' }}>
          {t.status === 'done' && t.doneAt ? `Finished ${formatDate(t.doneAt)}` : dueLine(t)}
        </Typography>
        <TaskQuickUpdate taskId={t.id} title={t.title} onChanged={onChanged} />
        <PrivateTaskChip visibility={t.visibility} />
      </Stack>
      {words && <Box sx={{ mt: 0.75 }}><WrittenReport text={words} lines={2} query={query} fontSize={14} /></Box>}
      <Typography variant="body2" color="text.secondary" sx={{ mt: 0.75 }}>
        {t.createdAt ? `Created ${formatDate(t.createdAt)}` : ''}{t.assignedBy ? ` by ${t.assignedBy}` : ''}
      </Typography>
      {onChanged && <TaskQuick t={t} onChanged={onChanged} />}
    </Paper>
  );
}
