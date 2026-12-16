import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, LinearProgress, Stack,
  Tab, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Tabs, TextField, Tooltip, Typography,
} from '@mui/material';
import ArrowUpwardRoundedIcon from '@mui/icons-material/ArrowUpwardRounded';
import ArrowDownwardRoundedIcon from '@mui/icons-material/ArrowDownwardRounded';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import { errMsg } from '../../api/client';
import {
  trainingStages, type TMyStage, type TStage, type TStageProgressRow, type TStageStatus, type TStanding,
} from '../../api/trainingTest';
import EmptyState from '../EmptyState';
import LoadError from '../LoadError';
import { TableSkeletonBlock } from '../Skeletons';
import { confirmAction } from '../confirm';
import { toast } from '../toast';

const STATUS: Record<TStageStatus, { label: string; color: 'default' | 'warning' | 'success' }> = {
  not_started: { label: 'Not started', color: 'default' },
  in_progress: { label: 'In progress', color: 'warning' },
  done: { label: 'Done', color: 'success' },
};
/** One click moves a person on: not started → in progress → done → not started. */
const NEXT: Record<TStageStatus, TStageStatus> = { not_started: 'in_progress', in_progress: 'done', done: 'not_started' };

/**
 * The stages of a course (owner, 2026-12-15, #30: "training stages"). Everybody sees the stages and
 * where they are themselves; the people who own the course content (a manager, or a position above
 * Sales and Closer - the same who assign the course) write the stages and mark each person on them.
 */
export default function TrainingStagesDialog({ course, isOwner, onClose }: { course: { id: string; title: string }; isOwner: boolean; onClose: () => void }) {
  const [tab, setTab] = useState(0);
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>Stages - {course.title}</DialogTitle>
      <DialogContent>
        {isOwner && (
          <Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ mb: 2 }}>
            <Tab label="My stages" />
            <Tab label="People" />
            <Tab label="Edit the stages" />
          </Tabs>
        )}
        {tab === 0 && <MyStages courseId={course.id} />}
        {tab === 1 && isOwner && <PeopleOnStages courseId={course.id} />}
        {tab === 2 && isOwner && <EditStages courseId={course.id} />}
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Close</Button></DialogActions>
    </Dialog>
  );
}

function standingText(s: TStanding): string {
  if (!s.total) return 'This course has no stages yet.';
  if (s.finished) return `All ${s.total} stages done.`;
  return `${s.done} of ${s.total} stages done${s.current ? ` - now on "${s.current.title}"` : ''}.`;
}

function MyStages({ courseId }: { courseId: string }) {
  const [data, setData] = useState<{ stages: TMyStage[]; standing: TStanding } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    setError(null);
    trainingStages.of(courseId).then(setData).catch((e) => setError(errMsg(e)));
  }, [courseId]);
  useEffect(load, [load]);
  if (error) return <LoadError compact what="the stages" error={error} onRetry={load} />;
  if (!data) return <TableSkeletonBlock rows={4} />;
  if (!data.stages.length) return <EmptyState title="No stages yet" message="The stages of this course appear here once its owner writes them." />;
  const pct = data.standing.total ? Math.round((data.standing.done / data.standing.total) * 100) : 0;
  return (
    <Box>
      <Typography fontWeight={700}>{standingText(data.standing)}</Typography>
      <LinearProgress variant="determinate" value={pct} sx={{ my: 1.5, height: 8, borderRadius: 4 }} aria-label={`${pct}% of the stages done`} />
      <Stack spacing={1}>
        {data.stages.map((s, i) => (
          <Stack key={s.id} direction="row" spacing={1.5} alignItems="flex-start" sx={{ p: 1.25, border: 1, borderColor: 'divider', borderRadius: 2 }}>
            <Typography sx={{ fontWeight: 800, minWidth: 24 }}>{i + 1}.</Typography>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography fontWeight={700}>{s.title}</Typography>
              {s.description && <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: 'pre-wrap' }}>{s.description}</Typography>}
            </Box>
            <Chip size="small" color={STATUS[s.status].color} label={STATUS[s.status].label} />
          </Stack>
        ))}
      </Stack>
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1.5 }}>Your trainer marks each stage as you go through it.</Typography>
    </Box>
  );
}

function PeopleOnStages({ courseId }: { courseId: string }) {
  const [data, setData] = useState<{ stages: TStage[]; rows: TStageProgressRow[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState('');
  const load = useCallback(() => {
    setError(null);
    trainingStages.progress(courseId).then(setData).catch((e) => setError(errMsg(e)));
  }, [courseId]);
  useEffect(load, [load]);
  const mark = async (row: TStageProgressRow, stage: TStage) => {
    const now = (row.marks[stage.id]?.status ?? 'not_started') as TStageStatus;
    const key = `${row.employeeId}:${stage.id}`;
    setBusy(key);
    try { await trainingStages.mark(stage.id, row.employeeId, NEXT[now]); load(); }
    catch (e) { toast.error(errMsg(e)); } finally { setBusy(''); }
  };
  if (error) return <LoadError compact what="where people are" error={error} onRetry={load} />;
  if (!data) return <TableSkeletonBlock rows={5} />;
  if (!data.stages.length) return <EmptyState title="No stages yet" message="Write the stages first, under Edit the stages." />;
  if (!data.rows.length) return <EmptyState title="Nobody on this course yet" message="Give the course to people from its Attendees button; they are listed here." />;
  return (
    <Box>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>Press a cell to move the person on: not started, in progress, done.</Typography>
      <TableContainer sx={{ maxHeight: 480 }}>
        <Table size="small" stickyHeader>
          <TableHead>
            <TableRow>
              <TableCell sx={{ fontWeight: 700, bgcolor: 'background.paper' }}>Person</TableCell>
              {data.stages.map((s, i) => <TableCell key={s.id} align="center" sx={{ fontWeight: 700, bgcolor: 'background.paper', minWidth: 110 }}>{i + 1}. {s.title}</TableCell>)}
              <TableCell align="right" sx={{ fontWeight: 700, bgcolor: 'background.paper' }}>Done</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {data.rows.map((r) => (
              <TableRow key={r.employeeId} hover>
                <TableCell>
                  <Typography fontWeight={700} fontSize={14}>{r.name}</Typography>
                  <Typography variant="caption" color="text.secondary">{[r.code, r.team].filter(Boolean).join(' · ')}</Typography>
                </TableCell>
                {data.stages.map((s) => {
                  const st = (r.marks[s.id]?.status ?? 'not_started') as TStageStatus;
                  return (
                    <TableCell key={s.id} align="center">
                      <Chip size="small" clickable color={STATUS[st].color} label={STATUS[st].label} disabled={busy === `${r.employeeId}:${s.id}`}
                        onClick={() => mark(r, s)} aria-label={`${r.name}, ${s.title}: ${STATUS[st].label}. Press to mark ${STATUS[NEXT[st]].label.toLowerCase()}`} />
                    </TableCell>
                  );
                })}
                <TableCell align="right" sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>{r.done} / {r.total}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
    </Box>
  );
}

function EditStages({ courseId }: { courseId: string }) {
  const [stages, setStages] = useState<TStage[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const load = useCallback(() => {
    setError(null);
    trainingStages.of(courseId).then((r) => setStages(r.stages)).catch((e) => setError(errMsg(e)));
  }, [courseId]);
  useEffect(load, [load]);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true); setErr('');
    try { await fn(); load(); } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };
  const add = () => run(async () => { await trainingStages.add(courseId, { title: title.trim(), description: description.trim() || undefined }); setTitle(''); setDescription(''); });
  const move = (i: number, by: -1 | 1) => {
    if (!stages) return;
    const ids = stages.map((s) => s.id);
    const j = i + by;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    void run(() => trainingStages.reorder(courseId, ids));
  };
  const remove = async (s: TStage) => {
    if (!(await confirmAction({ title: `Take "${s.title}" off the course?`, message: 'It is no longer shown or counted. What people already finished on it is kept.', confirmLabel: 'Take it off', destructive: true }))) return;
    void run(() => trainingStages.update(s.id, { isActive: false }));
  };

  if (error) return <LoadError compact what="the stages" error={error} onRetry={load} />;
  if (!stages) return <TableSkeletonBlock rows={4} />;
  return (
    <Box>
      {err && <Alert severity="error" sx={{ mb: 1.5 }} onClose={() => setErr('')}>{err}</Alert>}
      {stages.length === 0 && <Typography color="text.secondary" sx={{ mb: 1.5 }}>No stages yet. Add the first one below.</Typography>}
      <Stack spacing={1} sx={{ mb: 2 }}>
        {stages.map((s, i) => (
          <Stack key={s.id} direction="row" spacing={1} alignItems="center" sx={{ p: 1, border: 1, borderColor: 'divider', borderRadius: 2 }}>
            <Typography sx={{ fontWeight: 800, minWidth: 24 }}>{i + 1}.</Typography>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography fontWeight={700}>{s.title}</Typography>
              {s.description && <Typography variant="body2" color="text.secondary" noWrap>{s.description}</Typography>}
            </Box>
            <Tooltip title="Move up"><span><IconButton size="small" aria-label={`Move ${s.title} up`} disabled={busy || i === 0} onClick={() => move(i, -1)}><ArrowUpwardRoundedIcon fontSize="small" /></IconButton></span></Tooltip>
            <Tooltip title="Move down"><span><IconButton size="small" aria-label={`Move ${s.title} down`} disabled={busy || i === stages.length - 1} onClick={() => move(i, 1)}><ArrowDownwardRoundedIcon fontSize="small" /></IconButton></span></Tooltip>
            <Tooltip title="Take it off the course"><span><IconButton size="small" color="error" aria-label={`Take ${s.title} off the course`} disabled={busy} onClick={() => remove(s)}><DeleteOutlineRoundedIcon fontSize="small" /></IconButton></span></Tooltip>
          </Stack>
        ))}
      </Stack>
      <Stack spacing={1.5}>
        <TextField size="small" label="New stage" required value={title} onChange={(e) => setTitle(e.target.value)} inputProps={{ maxLength: 200 }} />
        <TextField size="small" label="What it covers (optional)" multiline minRows={2} value={description} onChange={(e) => setDescription(e.target.value)} />
        <Box><Button variant="contained" disabled={busy || !title.trim()} onClick={add}>Add the stage</Button></Box>
      </Stack>
    </Box>
  );
}
