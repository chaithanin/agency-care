import { useState } from 'react';
import {
  Alert, Box, Button, ButtonBase, Chip, CircularProgress, ListItemButton, ListItemIcon, ListItemText, Paper, Stack, Typography,
} from '@mui/material';
import ApartmentRoundedIcon from '@mui/icons-material/ApartmentRounded';
import BadgeRoundedIcon from '@mui/icons-material/BadgeRounded';
import BusinessRoundedIcon from '@mui/icons-material/BusinessRounded';
import CheckCircleRoundedIcon from '@mui/icons-material/CheckCircleRounded';
import ChevronRightRoundedIcon from '@mui/icons-material/ChevronRightRounded';
import EventNoteRoundedIcon from '@mui/icons-material/EventNoteRounded';
import HandshakeRoundedIcon from '@mui/icons-material/HandshakeRounded';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import OpenInNewRoundedIcon from '@mui/icons-material/OpenInNewRounded';
import PersonRoundedIcon from '@mui/icons-material/PersonRounded';
import TaskAltRoundedIcon from '@mui/icons-material/TaskAltRounded';
import WebRoundedIcon from '@mui/icons-material/WebRounded';
import { api, errMsg } from '../../api/client';
import AddTaskDialog from '../AddTaskDialog';
import AddVisitDialog from '../AddVisitDialog';
import TaskQuickUpdate from '../task/TaskQuickUpdate';
import { useAuth } from '../../auth/AuthContext';
import { isAboveSales } from '../../auth/roleAccess';
import { toast } from '../toast';
import { formatDate } from '../../utils/format';
import {
  MADE_HINT, MADE_OPEN, madeLink, taskBodyToSend, taskMade, visitMade,
  type AgentCard, type AgentReply, type FigureRow, type Made, type MadeKind, type PreparedAction, type RecordType,
} from './agentTypes';

const ICON: Record<RecordType, JSX.Element> = {
  customer: <PersonRoundedIcon fontSize="small" />,
  deal: <HandshakeRoundedIcon fontSize="small" />,
  agency: <BusinessRoundedIcon fontSize="small" />,
  project: <ApartmentRoundedIcon fontSize="small" />,
  user: <BadgeRoundedIcon fontSize="small" />,
};
const TYPE_LABEL: Record<RecordType, string> = { customer: 'Customer', deal: 'Deal', agency: 'Agency', project: 'Project', user: 'Sales' };
const BIG = { minHeight: 44, fontSize: 16, fontWeight: 700, textTransform: 'none' as const, borderRadius: 2 };

/** Written as the page writes it: an agency's money as `฿1,234`, a day as the app's dates. */
function shownValue(r: FigureRow): string {
  if (r.value === null || r.value === undefined || r.value === '') return '—';
  if (r.format === 'money') return `฿${Math.round(Number(r.value)).toLocaleString()}`;
  if (r.format === 'count') return Number(r.value).toLocaleString();
  if (r.format === 'date') return formatDate(String(r.value));
  return String(r.value);
}

/** A day in a prepared action ("2027-01-02 10:00") written as the app writes days: "02 Jan 2027 10:00". */
function shownSummary(value: string): string {
  const m = /^(\d{4}-\d{2}-\d{2})(?: (\d{2}:\d{2}))?$/.exec(value);
  return m ? [formatDate(`${m[1]}T00:00:00`), m[2]].filter(Boolean).join(' ') : value;
}

export type Go = (link: string, hit?: { type: RecordType; id: string; title: string; subtitle: string; link: string }) => void;

function AnswerItem({ c, go }: { c: AgentCard; go: Go }) {
  if (c.kind === 'page') {
    return (
      <ListItemButton onClick={() => go(c.path)} sx={{ borderRadius: 2, minHeight: 52 }}>
        <ListItemIcon sx={{ minWidth: 34, color: 'primary.main' }}><WebRoundedIcon fontSize="small" /></ListItemIcon>
        <ListItemText primary={c.title} secondary={c.group ? `${c.group} · ${c.hint}` : c.hint}
          primaryTypographyProps={{ fontWeight: 700 }} secondaryTypographyProps={{ variant: 'caption', sx: { display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' } }} />
        <Chip size="small" variant="outlined" label="Page" sx={{ height: 20, fontSize: 10 }} />
      </ListItemButton>
    );
  }
  if (c.kind === 'record') {
    return (
      <ListItemButton onClick={() => go(c.link, c)} sx={{ borderRadius: 2, minHeight: 52 }}>
        <ListItemIcon sx={{ minWidth: 34, color: 'text.secondary' }}>{ICON[c.type]}</ListItemIcon>
        <ListItemText primary={c.title} secondary={c.subtitle}
          primaryTypographyProps={{ noWrap: true, fontWeight: 700 }} secondaryTypographyProps={{ noWrap: true, variant: 'caption' }} />
        <Chip size="small" variant="outlined" label={TYPE_LABEL[c.type]} sx={{ height: 20, fontSize: 10 }} />
      </ListItemButton>
    );
  }
  if (c.kind === 'figures') {
    return (
      <Paper variant="outlined" sx={{ p: 1.5, borderRadius: 2 }}>
        <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1 }}>
          <Typography sx={{ flex: 1, fontWeight: 800, fontSize: 16 }} noWrap>{c.title}</Typography>
          <Button size="small" endIcon={<OpenInNewRoundedIcon />} onClick={() => go(c.link)} sx={{ textTransform: 'none', fontWeight: 700 }}>Open</Button>
        </Stack>
        <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 1 }}>
          {/* every figure opens the page it was read from, where its rows are */}
          {c.rows.map((r) => (
            <ButtonBase key={r.label} onClick={() => go(c.link)}
              sx={{ p: 1, borderRadius: 1.5, bgcolor: 'action.hover', minWidth: 0, display: 'block', textAlign: 'left' }}>
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }} noWrap>{r.label}</Typography>
              <Typography sx={{ fontWeight: 800, fontSize: r.format === 'text' ? 15 : 18, overflowWrap: 'anywhere' }}>{shownValue(r)}</Typography>
              {r.hint && <Typography variant="caption" color="text.secondary" sx={{ display: 'block', lineHeight: 1.3 }}>{r.hint}</Typography>}
            </ButtonBase>
          ))}
        </Box>
      </Paper>
    );
  }
  return (
    <Paper variant="outlined" sx={{ p: 1.25, borderRadius: 2 }}>
      <Typography sx={{ fontWeight: 700, fontSize: 15 }}>{c.title}</Typography>
      <Stack direction="row" spacing={0.75} alignItems="center" sx={{ mt: 0.5, flexWrap: 'wrap', rowGap: 0.5 }}>
        <Chip size="small" label={c.status.replace(/_/g, ' ')} sx={{ height: 22, textTransform: 'capitalize' }} />
        {c.dueDate && <Typography variant="caption" color="text.secondary">Due {formatDate(c.dueDate)}</Typography>}
        {c.overdueDays > 0 && <Chip size="small" color="error" label={`${c.overdueDays} d late`} sx={{ height: 22 }} />}
        {(c.agencyName || c.customerName) && <Typography variant="caption" color="text.secondary" noWrap>{[c.agencyName, c.customerName].filter(Boolean).join(' · ')}</Typography>}
      </Stack>
      <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
        <TaskQuickUpdate taskId={c.id} title={c.title} />
        <Button size="small" onClick={() => go(`/management/tasks/${c.id}`)} sx={{ textTransform: 'none', fontWeight: 700 }}>Open</Button>
      </Stack>
    </Paper>
  );
}

const MADE_ICON: Record<MadeKind, JSX.Element> = {
  task: <TaskAltRoundedIcon />, office_visit: <EventNoteRoundedIcon />, activity: <EventNoteRoundedIcon />, agency: <BusinessRoundedIcon />,
};

/**
 * What a Confirm made, as one big row a finger can tap: it opens the thing's own page (the task page,
 * the visit, the activity), where it is edited and added to. It closes the box as any card does, so Back
 * from that page comes back to this chat, with this row still here.
 */
function MadeItem({ m, go }: { m: Made; go: Go }) {
  const link = madeLink(m);
  if (!link) return null;
  return (
    <ButtonBase onClick={() => go(link)} aria-label={`${MADE_OPEN[m.kind]}: ${m.title}`}
      sx={{
        width: '100%', minHeight: 56, px: 1.5, py: 1, gap: 1.25, borderRadius: 2, border: 1, borderColor: 'primary.main',
        justifyContent: 'flex-start', textAlign: 'left', bgcolor: 'background.paper', '&:hover': { bgcolor: 'action.hover' },
      }}>
      <Box sx={{ color: 'primary.main', display: 'flex' }}>{MADE_ICON[m.kind]}</Box>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography sx={{ fontWeight: 800, fontSize: 16, lineHeight: 1.3, overflowWrap: 'anywhere', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
          {m.title}
        </Typography>
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', lineHeight: 1.35 }}>
          <Box component="span" sx={{ color: 'primary.main', fontWeight: 700 }}>{MADE_OPEN[m.kind]}</Box> · {MADE_HINT[m.kind]}
        </Typography>
      </Box>
      <ChevronRightRoundedIcon color="primary" />
    </ButtonBase>
  );
}

const ACTION_TITLE: Record<PreparedAction['kind'], string> = {
  add_task: 'New task', add_information: 'Add information', update_task: 'Update a task',
};

/**
 * A prepared action: exactly what will change, and nothing has yet. Confirm calls the system's own
 * endpoint as the person - which one is fixed here by the kind, never read from the reply.
 *   add_task          POST /tasks with Add task's own fields (taskBodyToSend); Edit opens Add task filled in
 *   add_information   opens Add information filled in (owner, 2027-01-01); its Save saves
 *   update_task       the task's own Update box (TaskQuickUpdate): status, report, @tag
 * Once it is done, what it made stays on the line as a row that opens it (MadeItem).
 */
function PreparedActionBox({ a, done, made, onDone, go }: {
  a: PreparedAction; done?: 'confirmed' | 'cancelled'; made?: Made[]; onDone: Settle; go: Go;
}) {
  const { user } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState(false);

  const confirmTask = async () => {
    if (a.kind !== 'add_task') return;
    setBusy(true); setError('');
    try {
      const { data } = await api.post<{ id?: string; title?: string }>('/tasks', taskBodyToSend(a.body));
      toast.success('Task added.');
      onDone('confirmed', taskMade(data, a.body.title));
    } catch (e) { setError(errMsg(e)); } finally { setBusy(false); }
  };

  return (
    <Paper variant="outlined" sx={{ p: 1.5, borderRadius: 2, borderColor: done ? 'divider' : 'primary.main', borderWidth: done ? 1 : 2 }}>
      <Typography variant="overline" color={done ? 'text.secondary' : 'primary'} sx={{ fontWeight: 800, lineHeight: 1.6 }}>{ACTION_TITLE[a.kind]}</Typography>
      <Box component="dl" sx={{ m: 0, display: 'grid', gridTemplateColumns: 'auto 1fr', columnGap: 1.5, rowGap: 0.5 }}>
        {a.summary.map((s) => (
          <Box key={s.label} sx={{ display: 'contents' }}>
            <Typography component="dt" variant="body2" color="text.secondary">{s.label}</Typography>
            <Typography component="dd" variant="body2" sx={{ m: 0, fontWeight: 600, overflowWrap: 'anywhere' }}>{shownSummary(s.value)}</Typography>
          </Box>
        ))}
      </Box>
      {a.kind === 'add_task' && a.needs && !done && <Alert severity="info" sx={{ mt: 1 }}>{a.needs}</Alert>}
      {error && <Alert severity="error" sx={{ mt: 1 }}>{error}</Alert>}
      {done ? (
        <Stack spacing={1} sx={{ mt: 1 }}>
          <Stack direction="row" spacing={0.75} alignItems="center" sx={{ color: 'text.secondary' }}>
            {done === 'confirmed' && <CheckCircleRoundedIcon fontSize="small" color="success" />}
            <Typography variant="body2">{done === 'confirmed' ? 'Done.' : 'Cancelled. Nothing was changed.'}</Typography>
          </Stack>
          {done === 'confirmed' && made?.map((m) => <MadeItem key={`${m.kind}-${m.id}`} m={m} go={go} />)}
        </Stack>
      ) : (
        <Stack direction="row" spacing={1} sx={{ mt: 1.5, flexWrap: 'wrap', rowGap: 1 }}>
          <Button variant="text" onClick={() => onDone('cancelled')} disabled={busy} sx={BIG}>Cancel</Button>
          {a.kind === 'add_task' && (
            <>
              <Button variant="outlined" onClick={() => setEditing(true)} disabled={busy} sx={BIG}>Edit</Button>
              <Button variant="contained" onClick={() => void confirmTask()} disabled={busy || !!a.needs} sx={{ ...BIG, flex: 1 }}
                startIcon={busy ? <CircularProgress size={16} color="inherit" /> : undefined}>Confirm</Button>
            </>
          )}
          {a.kind === 'add_information' && (
            <Button variant="contained" onClick={() => setForm(true)} sx={{ ...BIG, flex: 1 }}>Confirm: open the form</Button>
          )}
          {a.kind === 'update_task' && (
            <Box sx={{ flex: 1, display: 'flex', '& .MuiButton-root': { ...BIG, flex: 1 } }}>
              <TaskQuickUpdate taskId={a.taskId} title={a.title} onChanged={() => onDone('confirmed', [{ kind: 'task', id: a.taskId, title: a.title }])} />
            </Box>
          )}
        </Stack>
      )}
      {a.kind === 'add_task' && editing && (
        <AddTaskDialog open onClose={() => setEditing(false)} onCreated={(m) => { toast.success('Task added.'); onDone('confirmed', taskMade(m, a.body.title)); }}
          defaultTitle={a.body.title} defaultDueDate={a.body.dueDate} defaultDueTime={a.body.dueTime}
          agencyId={a.body.agencyId} customerLeadId={a.body.customerLeadId} customerName={a.body.customerName} />
      )}
      {a.kind === 'add_information' && form && (
        <AddVisitDialog open agencyId={a.prefill.agencyId} defaultType={a.prefill.type} defaultNote={a.prefill.note}
          onCancel={() => setForm(false)} onSaved={(saved) => { setForm(false); onDone('confirmed', visitMade(saved, isAboveSales(user))); }}
          openSaved={(link) => go(link)} />
      )}
    </Paper>
  );
}

/** How an action is settled: confirmed (with what it made) or cancelled. */
export type Settle = (d: 'confirmed' | 'cancelled', made?: Made[]) => void;

/** One answer of the agent: its lead-in, its cards, where the figures come from, and its action. */
export default function AgentAnswer({ reply, done, made, onDone, go }: {
  reply: AgentReply; done?: 'confirmed' | 'cancelled'; made?: Made[]; onDone: Settle; go: Go;
}) {
  return (
    <Stack spacing={1} sx={{ minWidth: 0 }}>
      {reply.text && <Typography sx={{ fontSize: 16 }}>{reply.text}</Typography>}
      {reply.cards.map((c, i) => <AnswerItem key={`${c.kind}-${'id' in c ? c.id : 'path' in c ? c.path : i}-${i}`} c={c} go={go} />)}
      {reply.source && (
        <Stack direction="row" spacing={0.5} alignItems="flex-start" sx={{ color: 'text.secondary' }}>
          <InfoOutlinedIcon sx={{ fontSize: 16, mt: '2px' }} />
          <Typography variant="caption">{reply.source}</Typography>
        </Stack>
      )}
      {reply.action && <PreparedActionBox a={reply.action} done={done} made={made} onDone={onDone} go={go} />}
      {reply.via === 'words' && (
        <Typography variant="caption" color="text.secondary">The AI did not answer this one: these are the matches for your words.</Typography>
      )}
    </Stack>
  );
}
