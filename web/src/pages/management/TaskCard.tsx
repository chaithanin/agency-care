import { type ReactNode } from 'react';
import { Avatar, Box, Button, Link, Paper, Stack, Typography } from '@mui/material';
import ChevronRightRoundedIcon from '@mui/icons-material/ChevronRightRounded';
import { Link as RouterLink, useNavigate } from 'react-router-dom';
import { initialsOf } from '../../components/PersonChip';
import { PrivateTaskChip } from '../../components/task/TaskVisibility';
import { ChannelChip } from '../../components/ActivityChannel';
import WrittenReport from '../../components/WrittenReport';
import { formatDate, formatDateTime } from '../../utils/format';
import { personColor } from './personColor';
import { QuickRow, ROW_BUTTON } from './quickRow';
import TaskQuickUpdate from '../../components/task/TaskQuickUpdate';
import { LATE, LATE_TEXT, PRIORITY, dayText, delayText, dueText, isLate, statusOf, type TaskRow, type Written } from './mgmt';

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

/**
 * Who, when, by whom: one tidy block of label and value rows (owner, 2026-12-29, a phone screenshot of a
 * card: "make the visual of this place more smart design arrangement of space and information"). On a
 * phone it sits under the words, on a wide screen beside them.
 */
/** The due date under the label "Due": the day it was first due once late, else today / tomorrow / in N days / the day. */
function dueValue(t: TaskRow): string {
  if (!t.dueDate) return 'No due date';
  if (isLate(t) || t.status === 'cancelled') return dayText(t.firstDue ?? t.dueDate);
  const s = dueText(t.dueDate).replace(/^Due /, '');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function TaskFacts({ t, people, focus, late, showAssigner }: {
  t: TaskRow; people: ReturnType<typeof peopleOf>; focus: string[]; late: boolean; showAssigner: boolean;
}) {
  const label = (text: string) => <Typography variant="body2" color="text.secondary" sx={{ fontWeight: 600, whiteSpace: 'nowrap', pt: 0.25 }}>{text}</Typography>;
  const finished = t.status === 'done' && t.doneAt;
  return (
    <Box sx={{ display: 'grid', gridTemplateColumns: 'auto minmax(0, 1fr)', columnGap: 1.5, rowGap: 1, alignItems: 'start',
      p: 1.25, borderRadius: 1.5, bgcolor: 'action.hover', width: { md: 320 }, flexShrink: 0, alignSelf: { md: 'flex-start' } }}>
      {label('Responsible')}
      <Stack spacing={0.75} sx={{ minWidth: 0 }}>
        {people.length === 0 && <Typography sx={{ fontSize: 16 }}>—</Typography>}
        {people.slice(0, 4).map((p, i) => {
          const picked = focus.includes(p.id);
          return (
            <Stack key={p.id || p.name} direction="row" spacing={1} alignItems="center" sx={{ minWidth: 0 }}>
              <Face name={p.name} photoUrl={p.photoUrl} size={i === 0 ? 36 : 28} ring={picked ? personColor(p.id) : undefined} />
              <Box sx={{ minWidth: 0 }}>
                <Typography sx={{ fontSize: 16, fontWeight: 700, lineHeight: 1.25, overflowWrap: 'anywhere' }}>{p.name}</Typography>
                {/* the position the server sends is the lead's; with somebody else first it would be theirs */}
                {i === 0 && p.id === t.people?.[0]?.id && t.assigneePosition && <Typography variant="body2" color="text.secondary" sx={{ lineHeight: 1.25 }}>{t.assigneePosition}</Typography>}
                {picked && focus.length < (t.people?.length ?? 0) && <Typography variant="body2" sx={{ fontWeight: 700, color: 'primary.main' }}>The person you looked for</Typography>}
              </Box>
            </Stack>
          );
        })}
        {people.length > 4 && <Typography variant="body2" color="text.secondary">and {people.length - 4} more</Typography>}
      </Stack>

      {label(finished ? 'Finished' : 'Due')}
      <Typography sx={{ fontSize: 16, fontWeight: 700, color: late ? LATE_TEXT : 'text.primary', pt: 0.1 }}>
        {finished ? formatDate(t.doneAt) : dueValue(t)}
      </Typography>

      {t.createdAt && <>{label('Created')}<Typography sx={{ fontSize: 15, pt: 0.1 }}>{formatDate(t.createdAt)}</Typography></>}

      {showAssigner && t.assignedBy && (
        <>
          {label('Assigned by')}
          <Stack direction="row" spacing={0.75} alignItems="center" sx={{ minWidth: 0 }}>
            <Face name={t.assignedBy} photoUrl={t.assignedByPhoto} size={24} />
            <Typography sx={{ fontSize: 15, minWidth: 0, overflowWrap: 'anywhere' }}>
              {t.assignedBy}{t.assignedByPosition && <Box component="span" sx={{ color: 'text.secondary' }}>, {t.assignedByPosition}</Box>}
            </Typography>
          </Stack>
        </>
      )}
    </Box>
  );
}

/**
 * A task's card: what it is (title, what it is about, its marks, its words) on top; who and when in
 * one block of rows; and the buttons together in one row along the bottom (TaskQuick's, laid out as a
 * row through QuickRow, then the card's own Open). Before (owner's phone screenshot, 2026-12-29) every
 * part was its own full-width line: a big face, the due date, Start, Done, Comment, Attach and Open one
 * under the other.
 */
export default function TaskCard({ t, query = '', action = 'Open', showAssigner = true, extra, focus = [], onChanged }: {
  t: TaskRow;
  /** The people picked or searched for: shown first among the people responsible, and marked. */
  focus?: string[];
  /** The search above the list: a text that holds one of its words opens by itself. */
  query?: string;
  action?: string;
  showAssigner?: boolean;
  extra?: ReactNode;
  /** After the Update box beside the status changed the task: the list reloads. */
  onChanged?: () => void;
}) {
  const nav = useNavigate();
  const to = `/management/tasks/${t.id}`;
  const late = isLate(t);
  const people = peopleOf(t, focus);
  const about = aboutTask(t);
  return (
    <Paper onClick={() => nav(to)}
      sx={{ p: { xs: 1.75, sm: 2.25 }, borderLeft: `6px solid ${late ? LATE : statusOf(t.status).bg}`, borderRadius: 2, cursor: 'pointer', '&:hover': { boxShadow: 5 } }}>
      <Stack direction={{ xs: 'column', md: 'row' }} gap={{ xs: 1.5, md: 2.5 }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Link component={RouterLink} to={to} underline="hover" color="text.primary" onClick={(e) => e.stopPropagation()}
            sx={{ fontSize: { xs: 18, sm: 20 }, fontWeight: 800, lineHeight: 1.3, overflowWrap: 'anywhere' }}>{t.title}</Link>
          {about && <Typography sx={{ fontSize: 15, mt: 0.25 }} color="text.secondary">{about}</Typography>}
          <Stack direction="row" spacing={0.75} useFlexGap flexWrap="wrap" alignItems="center" sx={{ mt: 1 }}>
            <DelayMark task={t} size={14} />
            <ProgressMark status={t.status} size={14} />
            <TaskQuickUpdate taskId={t.id} title={t.title} onChanged={onChanged} />
            {(t.priority === 'high' || t.priority === 'urgent') && <Typography component="span" sx={{ fontSize: 14, fontWeight: 800, color: t.priority === 'urgent' ? LATE_TEXT : (th) => (th.palette.mode === 'dark' ? '#FDBA74' : '#9A3412') }}>{PRIORITY[t.priority].label}</Typography>}
            <PrivateTaskChip visibility={t.visibility} />
            <ChannelChip channel={t.channel} />
          </Stack>
          {t.description
            ? <Box sx={{ mt: 1 }}><WrittenReport text={t.description} query={query} fontSize={16} /></Box>
            : !t.lastWritten && <Typography variant="body2" sx={{ mt: 1 }} color="text.secondary">Nothing written on it yet.</Typography>}
          <LastWords t={t} query={query} />
        </Box>
        <TaskFacts t={t} people={people} focus={focus} late={late} showAssigner={showAssigner} />
      </Stack>
      {/* the buttons: two big ones (Start, Done) side by side on a phone, the rest in a row under them */}
      <Box onClick={(e) => e.stopPropagation()}
        sx={{ mt: 1.5, pt: 1.5, borderTop: 1, borderColor: 'divider', display: 'flex', flexWrap: 'wrap', gap: 1, alignItems: 'center', justifyContent: { md: 'flex-end' } }}>
        <QuickRow.Provider value>{extra}</QuickRow.Provider>
        <Button variant="outlined" endIcon={<ChevronRightRoundedIcon />} onClick={() => nav(to)} aria-label={`${action}: ${t.title}`}
          sx={{ ...ROW_BUTTON, flex: { xs: '1 1 0', md: '0 0 auto' }, borderWidth: 2, '&:hover': { borderWidth: 2 } }}>
          {action}
        </Button>
      </Box>
    </Paper>
  );
}
