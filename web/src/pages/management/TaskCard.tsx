import { type ReactNode } from 'react';
import { Avatar, Box, Button, Grid, Link, Paper, Stack, Typography } from '@mui/material';
import { Link as RouterLink, useNavigate } from 'react-router-dom';
import { initialsOf } from '../../components/PersonChip';
import { PrivateTaskChip } from '../../components/task/TaskVisibility';
import { ChannelChip } from '../../components/ActivityChannel';
import WrittenReport from '../../components/WrittenReport';
import { formatDate, formatDateTime } from '../../utils/format';
import { personColor } from './personColor';
import { LATE, LATE_TEXT, PRIORITY, delayText, dueLine, isLate, statusOf, type TaskRow, type Written } from './mgmt';

/**
 * A task, wherever Management lists one (owner, 2026-12-08: "must show seller photo profile picture,
 * show report text or content of this data, date this data was created, need to show as delay if it is
 * over its time"): whose it is and who gave it, with their faces; what it says and the last thing
 * written on it; when it was made and is due; and a red mark with the days it is late.
 */
export function Face({ name, photoUrl, size = 40, ring }: { name?: string | null; photoUrl?: string | null; size?: number; ring?: string }) {
  return (
    <Avatar src={photoUrl || undefined} alt=""
      sx={{ width: size, height: size, fontSize: Math.round(size * 0.4), flexShrink: 0, bgcolor: ring ?? 'grey.300', color: ring ? '#fff' : 'grey.800', ...(ring ? { border: `2px solid ${ring}` } : {}) }}>
      {initialsOf(name ?? '?')}
    </Avatar>
  );
}

export function DelayMark({ task, size = 15 }: { task: { status: string; overdueDays?: number }; size?: number }) {
  if (!isLate(task)) return null;
  return (
    <Box component="span" sx={{ display: 'inline-block', px: 1.25, py: 0.4, borderRadius: 1.5, bgcolor: LATE, color: '#fff', fontSize: size, fontWeight: 800, whiteSpace: 'nowrap' }}>
      {delayText(task.overdueDays ?? 0)}
    </Box>
  );
}

export function ProgressMark({ status, size = 15 }: { status: string; size?: number }) {
  const st = statusOf(status);
  return <Box component="span" sx={{ display: 'inline-block', px: 1.25, py: 0.4, borderRadius: 1.5, bgcolor: st.bg, color: st.color, fontSize: size, fontWeight: 800, whiteSpace: 'nowrap' }}>{st.label}</Box>;
}

/** What the task is about: the agency, the project and unit, the customer. */
export const aboutTask = (t: TaskRow) => [t.teamRequest ? 'Agency request' : '', t.agencyName, t.projectName, t.unitNo, t.customerName].filter(Boolean).join(' · ');

/**
 * The people responsible; the server's name alone when it has no faces to send. `focus`: the people
 * picked beside the list or named by the search come first (owner, 2026-12-10, 71.jpg: with the lead
 * always first, a task of the person picked read as somebody else's - or hid them in "and 2 more").
 */
export const peopleOf = (t: TaskRow, focus: string[] = []) => {
  const all = t.people?.length ? t.people : t.assignee ? [{ id: '', name: t.assignee, photoUrl: null }] : [];
  return focus.length ? [...all.filter((p) => focus.includes(p.id)), ...all.filter((p) => !focus.includes(p.id))] : all;
};

/**
 * The newest comment or report, with who wrote it and when; and under it the newest of the people on
 * the task, when somebody else wrote after them (owner, 2026-12-10: "show the person's latest comment").
 */
export function LastWords({ t, query, lines = 3, fontSize = 16 }: { t: TaskRow; query?: string; lines?: number; fontSize?: number }) {
  const w = t.lastWritten;
  if (!w && !t.theirLast) return null;
  return (
    <>
      {w && <Words w={w} title={w.kind === 'report' ? 'Report' : 'Last comment'} query={query} lines={lines} fontSize={fontSize} />}
      {t.theirLast && (
        <Words w={t.theirLast} title={`Latest from ${t.theirLast.byName ?? 'the people on it'}`} by={false} query={query} lines={lines} fontSize={fontSize} />
      )}
    </>
  );
}

function Words({ w, title, by = true, query, lines, fontSize }: { w: Written; title: string; by?: boolean; query?: string; lines: number; fontSize: number }) {
  return (
    <Box sx={{ mt: 1, p: 1.25, borderRadius: 1.5, bgcolor: 'action.hover' }}>
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.5 }}>
        {w.byName && <Face name={w.byName} photoUrl={w.byPhoto} size={26} />}
        <Typography variant="body2" color="text.secondary" sx={{ minWidth: 0 }}>
          <b>{title}</b>{by && w.byName ? ` by ${w.byName}` : ''}{w.kind === 'report' && !by ? ' (report)' : ''}{w.at ? `, ${formatDateTime(w.at)}` : ''}
        </Typography>
      </Stack>
      <WrittenReport text={w.text} lines={lines} query={query} fontSize={fontSize} />
    </Box>
  );
}

export default function TaskCard({ t, query = '', action = 'Open', showAssigner = true, extra, focus = [] }: {
  t: TaskRow;
  /** The people picked or searched for: shown first among the people responsible, and marked. */
  focus?: string[];
  /** The search above the list: a text that holds one of its words opens by itself. */
  query?: string;
  action?: string;
  showAssigner?: boolean;
  extra?: ReactNode;
}) {
  const nav = useNavigate();
  const to = `/management/tasks/${t.id}`;
  const late = isLate(t);
  const people = peopleOf(t, focus);
  const about = aboutTask(t);
  return (
    <Paper onClick={() => nav(to)}
      sx={{ p: { xs: 2, sm: 2.5 }, borderLeft: `8px solid ${late ? LATE : statusOf(t.status).bg}`, borderRadius: 2, cursor: 'pointer', '&:hover': { boxShadow: 5 } }}>
      <Grid container spacing={2}>
        <Grid item xs={12} md={7}>
          <Link component={RouterLink} to={to} underline="hover" color="text.primary" onClick={(e) => e.stopPropagation()}
            sx={{ fontSize: 20, fontWeight: 800, lineHeight: 1.3, overflowWrap: 'anywhere' }}>{t.title}</Link>
          {about && <Typography sx={{ fontSize: 16 }} color="text.secondary">{about}</Typography>}
          <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center" sx={{ mt: 1 }}>
            <DelayMark task={t} />
            <ProgressMark status={t.status} />
            {(t.priority === 'high' || t.priority === 'urgent') && <Typography component="span" sx={{ fontSize: 15, fontWeight: 800, color: t.priority === 'urgent' ? LATE_TEXT : (th) => (th.palette.mode === 'dark' ? '#FDBA74' : '#9A3412') }}>{PRIORITY[t.priority].label}</Typography>}
            <PrivateTaskChip visibility={t.visibility} />
            <ChannelChip channel={t.channel} />
          </Stack>
          {t.description
            ? <Box sx={{ mt: 1 }}><WrittenReport text={t.description} query={query} fontSize={17} /></Box>
            : !t.lastWritten && <Typography sx={{ mt: 1, fontSize: 16 }} color="text.secondary">Nothing written on it yet.</Typography>}
          <LastWords t={t} query={query} />
        </Grid>
        <Grid item xs={12} sm={6} md={3}>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 0.5 }}>Responsible</Typography>
          <Stack spacing={0.75}>
            {people.length === 0 && <Typography sx={{ fontSize: 17 }}>—</Typography>}
            {people.slice(0, 4).map((p, i) => {
              const picked = focus.includes(p.id);
              return (
                <Stack key={p.id || p.name} direction="row" spacing={1} alignItems="center">
                  <Face name={p.name} photoUrl={p.photoUrl} size={i === 0 ? 48 : 32} ring={picked ? personColor(p.id) : undefined} />
                  <Box sx={{ minWidth: 0 }}>
                    <Typography sx={{ fontSize: i === 0 ? 17 : 16, fontWeight: 700, overflowWrap: 'anywhere' }}>{p.name}</Typography>
                    {/* the position the server sends is the lead's; with somebody else first it would be theirs */}
                    {i === 0 && p.id === t.people?.[0]?.id && t.assigneePosition && <Typography variant="body2" color="text.secondary">{t.assigneePosition}</Typography>}
                    {picked && focus.length < (t.people?.length ?? 0) && <Typography variant="body2" sx={{ fontWeight: 700, color: 'primary.main' }}>The person you looked for</Typography>}
                  </Box>
                </Stack>
              );
            })}
            {people.length > 4 && <Typography variant="body2" color="text.secondary">and {people.length - 4} more</Typography>}
          </Stack>
          {showAssigner && t.assignedBy && (
            <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 1.25 }}>
              <Face name={t.assignedBy} photoUrl={t.assignedByPhoto} size={32} />
              <Typography variant="body2" sx={{ minWidth: 0 }}>
                <Box component="span" sx={{ color: 'text.secondary' }}>Assigned by </Box>{t.assignedBy}
                {t.assignedByPosition && <Box component="span" sx={{ color: 'text.secondary' }}>, {t.assignedByPosition}</Box>}
              </Typography>
            </Stack>
          )}
        </Grid>
        <Grid item xs={12} sm={6} md={2}>
          <Typography sx={{ fontSize: 17, fontWeight: 700, color: late ? LATE_TEXT : 'text.primary' }}>
            {t.status === 'done' && t.doneAt ? `Finished ${formatDate(t.doneAt)}` : dueLine(t)}
          </Typography>
          {t.createdAt && <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>Created {formatDate(t.createdAt)}</Typography>}
          {extra}
          <Button fullWidth variant="outlined" onClick={(e) => { e.stopPropagation(); nav(to); }} aria-label={`${action}: ${t.title}`}
            sx={{ mt: 1.5, minHeight: 48, fontSize: 17, fontWeight: 700, textTransform: 'none', borderRadius: 2, borderWidth: 2, '&:hover': { borderWidth: 2 } }}>
            {action}
          </Button>
        </Grid>
      </Grid>
    </Paper>
  );
}
