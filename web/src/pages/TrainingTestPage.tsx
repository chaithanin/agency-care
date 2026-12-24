import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert, Autocomplete, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle,
  Divider, FormControl, FormControlLabel, Grid, MenuItem, Paper, Radio, RadioGroup, Stack, Tab,
  Table, TableBody, TableCell, TableHead, TableRow, Tabs, TextField, Typography,
} from '@mui/material';
import SchoolIcon from '@mui/icons-material/School';
import AddIcon from '@mui/icons-material/Add';
import WorkspacePremiumIcon from '@mui/icons-material/WorkspacePremium';
import { api, errMsg } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { formatDate } from '../utils/format';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import { CardSkeleton, TableSkeleton, TableSkeletonBlock } from '../components/Skeletons';
import { useUnsavedGuard } from '../hooks/useUnsavedGuard';
import { useDraft } from '../hooks/useDraft';
import { usePageState } from '../hooks/usePageState';
import {
  SOURCE_TYPES, TAttendees, TAttemptRow, TClientQuestion, TCourse, TOutstanding, TQuestionInput, trainingTest,
} from '../api/trainingTest';
import TrainingStagesDialog from '../components/training/TrainingStagesDialog';

interface EmpOption { id: string; name: string; code: string }
/** The people a course can be given to — the same picker every assignment uses. */
function useEmployeeOptions() {
  const [emps, setEmps] = useState<EmpOption[]>([]);
  useEffect(() => { api.get<EmpOption[]>('/employees/options').then((r) => setEmps(r.data ?? [])).catch(() => setEmps([])); }, []);
  return emps;
}

const STATUS_CHIP: Record<string, { label: string; color: 'success' | 'error' | 'default' }> = {
  passed: { label: 'Passed', color: 'success' },
  failed: { label: 'Not passed', color: 'error' },
  not_taken: { label: 'Not taken yet', color: 'default' },
};

/**
 * Who attends a course and whether they passed (owner, 2026-11-26: "add a few people to attend the
 * course and see if they passed or not"). Adding people goes through the course's existing assign
 * route, which notifies each of them; the list is the server's — passed if any attempt passed.
 */
function AttendeesDialog({ course, onClose }: { course: TCourse; onClose: () => void }) {
  const emps = useEmployeeOptions();
  const [data, setData] = useState<TAttendees | null>(null);
  const [error, setError] = useState('');
  const [adding, setAdding] = useState<EmpOption[]>([]);
  const [due, setDue] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => {
    trainingTest.attendees(course.id).then((r) => { setData(r); setError(''); }).catch((e) => setError(errMsg(e)));
  }, [course.id]);
  useEffect(load, [load]);
  const add = async () => {
    if (!adding.length) return;
    setBusy(true); setError('');
    try { await trainingTest.assign(course.id, adding.map((e) => e.id), due); setAdding([]); load(); }
    catch (e) { setError(errMsg(e)); } finally { setBusy(false); }
  };
  const already = new Set((data?.rows ?? []).filter((r) => r.assigned).map((r) => r.employeeId));
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>Attendees — {course.title}
        <Typography variant="caption" color="text.secondary" display="block">Pass mark {course.passingScore}% · each person added is notified</Typography>
      </DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="error" sx={{ mb: 1.5 }}>{error}</Alert>}
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'flex-start' }} mb={2}>
          <Autocomplete multiple size="small" sx={{ flex: 1 }} options={emps.filter((e) => !already.has(e.id))} value={adding}
            onChange={(_, v) => setAdding(v)} getOptionLabel={(e) => `${e.name} (${e.code})`} isOptionEqualToValue={(a, b) => a.id === b.id}
            renderInput={(p) => <TextField {...p} label="Add people" />} />
          <TextField size="small" type="date" label="Complete by" value={due} onChange={(e) => setDue(e.target.value)} InputLabelProps={{ shrink: true }} />
          <Button variant="contained" onClick={add} disabled={busy || !adding.length}>{busy ? 'Adding…' : 'Add'}</Button>
        </Stack>
        {!data ? <TableSkeletonBlock rows={4} /> : !data.rows.length ? (
          <Typography variant="body2" color="text.secondary">Nobody is on this course yet. Add the people who should take it.</Typography>
        ) : (
          <>
            <Stack direction="row" gap={1} mb={1} flexWrap="wrap">
              <Chip size="small" label={`${data.summary.total} people`} />
              <Chip size="small" color="success" label={`${data.summary.passed} passed`} />
              <Chip size="small" color="error" variant="outlined" label={`${data.summary.failed} not passed`} />
              <Chip size="small" variant="outlined" label={`${data.summary.notTaken} not taken`} />
            </Stack>
            <Box sx={{ overflowX: 'auto' }}>
              <Table size="small">
                <TableHead><TableRow sx={{ '& th': { fontWeight: 700 } }}>
                  <TableCell>Person</TableCell><TableCell>Result</TableCell><TableCell align="right">Best score</TableCell>
                  <TableCell align="right">Attempts</TableCell><TableCell>Last attempt</TableCell><TableCell>Complete by</TableCell>
                </TableRow></TableHead>
                <TableBody>
                  {data.rows.map((r) => (
                    <TableRow key={r.employeeId}>
                      <TableCell>{r.name}<Typography variant="caption" color="text.secondary" display="block">{r.code}{r.assigned ? '' : ' · took it without being added'}</Typography></TableCell>
                      <TableCell><Chip size="small" label={STATUS_CHIP[r.status].label} color={STATUS_CHIP[r.status].color} variant={r.status === 'passed' ? 'filled' : 'outlined'} /></TableCell>
                      <TableCell align="right">{r.bestScore === null ? '—' : `${r.bestScore}%`}</TableCell>
                      <TableCell align="right">{r.attempts || '—'}</TableCell>
                      <TableCell>{r.lastAttemptAt ? formatDate(r.lastAttemptAt) : '—'}</TableCell>
                      <TableCell>{r.dueDate ? formatDate(r.dueDate) : '—'}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Box>
          </>
        )}
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Close</Button></DialogActions>
    </Dialog>
  );
}
import { canOwnTrainingContent } from '../utils/trainingAccess';

/**
 * SOP → Training & Test (module 7). Learners read the material and take a 5-question
 * test; grading is server-side and a certificate is generated on a pass. Managers
 * create courses. The legacy Training Records page is untouched — this is separate.
 */
export default function TrainingTestPage() {
  const { user } = useAuth();
  /**
   * Who may write the material: a management ROLE or a management POSITION (owner, 2026-10-07).
   *
   * This was `['admin','super_admin','manager'].includes(user.role)`, which hid the Create button
   * from a department head whose role is `sales` — the same half-check the server had. The rule now
   * lives in one place on each side, and a test compares the two lists so they cannot drift.
   */
  const isOwner = canOwnTrainingContent(user);
  const [tab, setTab] = usePageState('training.tab', 0);
  return (
    <Box>
      <Stack direction="row" alignItems="center" spacing={1} mb={2}>
        <SchoolIcon color="primary" />
        <Typography variant="h5" fontWeight={800}>Training &amp; Test</Typography>
      </Stack>
      <Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ mb: 2 }}>
        <Tab label="Courses" />
        <Tab label="My Results" />
        {isOwner && <Tab label="Who still owes" />}
      </Tabs>
      {tab === 0 && <CoursesTab isManager={isOwner} />}
      {tab === 1 && <ResultsTab />}
      {tab === 2 && isOwner && <OutstandingTab />}
    </Box>
  );
}

/**
 * Who has not passed the required courses yet (A8).
 *
 * Driven by POSITION — Sales and Closer must pass every active course — not by who someone
 * remembered to assign, which is precisely what cannot find the people nobody remembered.
 */
function OutstandingTab() {
  const [data, setData] = useState<TOutstanding | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    trainingTest.outstanding()
      .then(setData)
      .catch((e) => setError(errMsg(e)))
      .finally(() => setLoading(false));
  }, []);
  useEffect(load, [load]);

  if (loading) return <TableSkeletonBlock rows={5} />;
  if (error) return <LoadError what="who still owes training" error={error} onRetry={load} />;
  if (!data) return null;
  if (!data.courses) {
    return <EmptyState title="No active courses" message="Create a course first — then this shows who still owes it." />;
  }
  if (!data.rows.length) {
    return (
      <EmptyState
        title="Everyone is up to date"
        message={`All ${data.people} people in Sales and Closer have passed all ${data.courses} active courses.`}
      />
    );
  }
  return (
    <Paper variant="outlined">
      <Box sx={{ p: 2, pb: 1 }}>
        <Typography fontWeight={700}>
          {data.rows.length} of {data.people} still owe training
        </Typography>
        <Typography variant="body2" color="text.secondary">
          Sales and Closer must pass every active course ({data.courses}). A course counts only once it is passed.
        </Typography>
        {data.note && <Alert severity="info" sx={{ mt: 1 }}>{data.note}</Alert>}
      </Box>
      <Divider />
      <Table size="small">
        <TableHead>
          <TableRow>
            <TableCell>Code</TableCell>
            <TableCell>Name</TableCell>
            <TableCell>Position</TableCell>
            <TableCell align="right">Done</TableCell>
            <TableCell>Still to pass</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {data.rows.map((r) => (
            <TableRow key={r.employeeId} hover>
              <TableCell sx={{ fontFamily: 'ui-monospace,Menlo,monospace' }}>{r.code}</TableCell>
              <TableCell>{r.name}</TableCell>
              <TableCell><Chip size="small" label={r.position} /></TableCell>
              <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                {r.done}/{r.total}
              </TableCell>
              <TableCell>
                <Stack direction="row" gap={0.5} flexWrap="wrap">
                  {r.missing.map((m) => <Chip key={m.id} size="small" color="warning" variant="outlined" label={m.title} />)}
                </Stack>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Paper>
  );
}

function CoursesTab({ isManager }: { isManager: boolean }) {
  const [courses, setCourses] = useState<TCourse[]>([]);
  const [loading, setLoading] = useState(true);
  const [create, setCreate] = useState(false);
  const [take, setTake] = useState<TCourse | null>(null);
  const [attendeesOf, setAttendeesOf] = useState<TCourse | null>(null);
  // the steps of a course and who is where on them (owner, 2026-12-15, #30)
  const [stagesOf, setStagesOf] = useState<TCourse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    setLoading(true);
    trainingTest.courses()
      .then((r) => { setCourses(r); setError(null); })
      .catch((e) => setError(errMsg(e)))
      .finally(() => setLoading(false));
  }, []);
  useEffect(load, [load]);

  return (
    <Box>
      {isManager && <Button variant="contained" startIcon={<AddIcon />} sx={{ mb: 2, borderRadius: 999 }} onClick={() => setCreate(true)}>New Course</Button>}
      {error ? <LoadError what="courses" error={error} onRetry={load} /> : loading ? <CardSkeleton count={3} height={130} /> : (
        <Grid container spacing={2}>
          {courses.map((c) => (
            <Grid item xs={12} sm={6} md={4} key={c.id}>
              <Paper sx={{ p: 2, borderRadius: 3, height: '100%' }}>
                <Chip size="small" label={SOURCE_TYPES.find((s) => s.key === c.sourceType)?.label ?? c.sourceType} sx={{ mb: 1 }} />
                <Typography variant="subtitle1" fontWeight={800}>{c.title}</Typography>
                <Typography variant="caption" color="text.secondary">v{c.version} · pass {c.passingScore}%</Typography>
                <Stack direction="row" gap={1} mt={1.5} flexWrap="wrap">
                  <Button size="small" variant="contained" onClick={() => setTake(c)}>Take the test</Button>
                  {isManager && <Button size="small" variant="outlined" onClick={() => setAttendeesOf(c)}>Attendees</Button>}
                  <Button size="small" variant="outlined" onClick={() => setStagesOf(c)}>Stages</Button>
                </Stack>
              </Paper>
            </Grid>
          ))}
          {courses.length === 0 && (
            <Grid item xs={12}>
              <Paper sx={{ borderRadius: 3 }}>
                <EmptyState icon={<SchoolIcon />} title="No courses yet"
                  message={isManager ? 'Create a course from an SOP with a short test so the team can learn and certify.' : 'Courses you can take will appear here once a manager publishes them.'}
                  onCreate={isManager ? () => setCreate(true) : undefined} createLabel="New Course" />
              </Paper>
            </Grid>
          )}
        </Grid>
      )}
      {create && <CreateCourseDialog onClose={() => setCreate(false)} onDone={() => { setCreate(false); load(); }} />}
      {take && <TakeTestDialog course={take} onClose={() => setTake(null)} />}
      {attendeesOf && <AttendeesDialog course={attendeesOf} onClose={() => setAttendeesOf(null)} />}
      {stagesOf && <TrainingStagesDialog course={stagesOf} isOwner={isManager} onClose={() => setStagesOf(null)} />}
    </Box>
  );
}

function TakeTestDialog({ course, onClose }: { course: TCourse; onClose: () => void }) {
  const [material, setMaterial] = useState<{ material: string; questions: TClientQuestion[] } | null>(null);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [result, setResult] = useState<{ score: number; passed: boolean; attemptId?: string; hasCertificate: boolean } | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    trainingTest.learnerCourse(course.id).then((d) => setMaterial({ material: d.course.material, questions: d.questions })).catch((e) => setErr(errMsg(e)));
  }, [course.id]);

  const submit = async () => {
    if (!material) return;
    setBusy(true); setErr('');
    try {
      const ordered = material.questions.map((q) => answers[q.id] ?? -1);
      const r = await trainingTest.submit(course.id, ordered);
      setResult({ score: r.score, passed: r.passed, attemptId: r.attemptId, hasCertificate: r.hasCertificate });
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };

  const allAnswered = material ? material.questions.every((q) => answers[q.id] !== undefined) : false;

  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{course.title} <Typography component="span" variant="caption" color="text.secondary">v{course.version}</Typography></DialogTitle>
      <DialogContent dividers>
        {err && <Alert severity="error" sx={{ mb: 2 }}>{err}</Alert>}
        {result ? (
          <Box textAlign="center" py={2}>
            <Typography variant="h3" fontWeight={800} color={result.passed ? 'success.main' : 'error.main'}>{result.score}%</Typography>
            <Typography variant="h6" color={result.passed ? 'success.main' : 'error.main'}>{result.passed ? 'Passed' : 'Not passed'}</Typography>
            {result.passed && result.attemptId && (
              <Button sx={{ mt: 2 }} variant="outlined" startIcon={<WorkspacePremiumIcon />} href={trainingTest.certificateUrl(result.attemptId)} target="_blank" rel="noreferrer">
                Download certificate
              </Button>
            )}
            {!result.passed && <Typography variant="body2" color="text.secondary" mt={1}>You can review the material and try again.</Typography>}
          </Box>
        ) : !material ? <CircularProgress size={24} /> : (
          <>
            <Typography variant="subtitle2" fontWeight={700}>Learning material</Typography>
            <Paper variant="outlined" sx={{ p: 1.5, my: 1, whiteSpace: 'pre-wrap', maxHeight: 200, overflow: 'auto' }}>{material.material}</Paper>
            <Divider sx={{ my: 2 }} />
            {material.questions.map((q, i) => (
              <Box key={q.id} mb={2}>
                <Typography variant="body2" fontWeight={700}>{i + 1}. {q.prompt}</Typography>
                <FormControl>
                  <RadioGroup value={answers[q.id] ?? ''} onChange={(e) => setAnswers({ ...answers, [q.id]: Number(e.target.value) })}>
                    {q.options.map((o, idx) => <FormControlLabel key={idx} value={idx} control={<Radio size="small" />} label={o} />)}
                  </RadioGroup>
                </FormControl>
              </Box>
            ))}
          </>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{result ? 'Close' : 'Cancel'}</Button>
        {!result && material && <Button variant="contained" disabled={busy || !allAnswered} onClick={submit}>Submit</Button>}
      </DialogActions>
    </Dialog>
  );
}

const blankQuestion = (): TQuestionInput => ({ prompt: '', options: ['', '', '', ''], correctIndex: 0 });

function CreateCourseDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [form, setForm] = useState({ title: '', sourceType: 'sop', sourceRef: '', material: '', passingScore: 80 });
  const [questions, setQuestions] = useState<TQuestionInput[]>([blankQuestion(), blankQuestion(), blankQuestion(), blankQuestion(), blankQuestion()]);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  // Attendees chosen with the course (owner, 2026-11-26) — assigned, and notified, once it exists.
  const emps = useEmployeeOptions();
  const [attendees, setAttendees] = useState<EmpOption[]>([]);
  const [attendDue, setAttendDue] = useState('');

  // Unsaved-changes guard + auto-saved draft for a new course (UX-017).
  const typed = !!(form.title.trim() || form.material.trim() || form.sourceRef.trim()
    || questions.some((q) => q.prompt.trim() || q.options.some((o) => o.trim())));
  const guard = useUnsavedGuard(typed);
  const draftValue = useMemo(() => ({ form, questions }), [form, questions]);
  const draft = useDraft('training-course-new', draftValue);
  const [draftHandled, setDraftHandled] = useState(false);
  const showRestore = !draftHandled && !!(draft.saved?.form?.title || draft.saved?.form?.material || draft.saved?.questions?.some((q) => q.prompt));

  const setQ = (i: number, patch: Partial<TQuestionInput>) => setQuestions((qs) => qs.map((q, j) => j === i ? { ...q, ...patch } : q));
  const setOpt = (i: number, oi: number, val: string) => setQuestions((qs) => qs.map((q, j) => j === i ? { ...q, options: q.options.map((o, k) => k === oi ? val : o) } : q));

  const save = async () => {
    if (!form.title.trim()) { setErr('Enter the course title.'); return; }
    if (!form.material.trim()) { setErr('Enter the learning material.'); return; }
    if (!Number.isFinite(form.passingScore) || form.passingScore < 0 || form.passingScore > 100) { setErr('Passing % must be between 0 and 100.'); return; }
    setBusy(true); setErr('');
    let created: TCourse | null = null;
    try { created = await trainingTest.create({ ...form, questions }); draft.clear(); }
    catch (e) { setErr(errMsg(e)); setBusy(false); return; }
    // The course exists now. If assigning fails, say so rather than lose the course behind an error.
    if (attendees.length && created?.id) {
      try { await trainingTest.assign(created.id, attendees.map((a) => a.id), attendDue); }
      catch (e) { setBusy(false); setErr(`The course was created, but the attendees were not added: ${errMsg(e)} — add them from the course's Attendees button.`); return; }
    }
    setBusy(false);
    onDone();
  };

  return (
    <Dialog open onClose={guard(onClose)} maxWidth="md" fullWidth>
      <DialogTitle>New Course</DialogTitle>
      <DialogContent dividers>
        {err && <Alert severity="error" sx={{ mb: 2 }}>{err}</Alert>}
        {showRestore && (
          <Alert severity="info" sx={{ mb: 1.5 }}
            action={<>
              <Button color="inherit" size="small" onClick={() => { if (draft.saved) { if (draft.saved.form) setForm(draft.saved.form); if (draft.saved.questions?.length) setQuestions(draft.saved.questions); } setDraftHandled(true); }}>Restore</Button>
              <Button color="inherit" size="small" onClick={() => { draft.clear(); setDraftHandled(true); }}>Discard</Button>
            </>}>
            You have an unsaved draft from before.
          </Alert>
        )}
        <Grid container spacing={2} sx={{ mt: 0 }}>
          <Grid item xs={12} sm={6}><TextField fullWidth size="small" label="Title" required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></Grid>
          <Grid item xs={6} sm={3}>
            <TextField select fullWidth size="small" label="Source" value={form.sourceType} onChange={(e) => setForm({ ...form, sourceType: e.target.value })}>
              {SOURCE_TYPES.map((s) => <MenuItem key={s.key} value={s.key}>{s.label}</MenuItem>)}
            </TextField>
          </Grid>
          <Grid item xs={6} sm={3}><TextField fullWidth size="small" type="number" label="Passing %" inputProps={{ min: 0, max: 100 }} value={form.passingScore} onChange={(e) => setForm({ ...form, passingScore: Number(e.target.value) })} /></Grid>
          <Grid item xs={12}><TextField fullWidth size="small" label="Reference (optional link)" value={form.sourceRef} onChange={(e) => setForm({ ...form, sourceRef: e.target.value })} /></Grid>
          <Grid item xs={12}><TextField fullWidth size="small" label="Learning material" required multiline minRows={4} value={form.material} onChange={(e) => setForm({ ...form, material: e.target.value })} /></Grid>
          <Grid item xs={12} sm={8}>
            <Autocomplete multiple size="small" options={emps} value={attendees} onChange={(_, v) => setAttendees(v)}
              getOptionLabel={(e) => `${e.name} (${e.code})`} isOptionEqualToValue={(a, b) => a.id === b.id}
              renderInput={(p) => <TextField {...p} label="Attendees (optional)" helperText="Each is notified; see who passed from the course's Attendees button" />} />
          </Grid>
          <Grid item xs={12} sm={4}>
            <TextField fullWidth size="small" type="date" label="Complete by" value={attendDue} onChange={(e) => setAttendDue(e.target.value)} InputLabelProps={{ shrink: true }} disabled={!attendees.length} />
          </Grid>
        </Grid>
        <Divider sx={{ my: 2 }}><Chip label="5 Questions" size="small" /></Divider>
        {questions.map((q, i) => (
          <Paper key={i} variant="outlined" sx={{ p: 1.5, mb: 1.5 }}>
            <TextField fullWidth size="small" label={`Question ${i + 1}`} value={q.prompt} onChange={(e) => setQ(i, { prompt: e.target.value })} sx={{ mb: 1 }} />
            <RadioGroup value={q.correctIndex} onChange={(e) => setQ(i, { correctIndex: Number(e.target.value) })}>
              {q.options.map((o, oi) => (
                <Stack key={oi} direction="row" alignItems="center" spacing={1}>
                  <FormControlLabel value={oi} control={<Radio size="small" />} label="" sx={{ m: 0 }} />
                  <TextField fullWidth size="small" placeholder={`Option ${oi + 1}`} value={o} onChange={(e) => setOpt(i, oi, e.target.value)} />
                </Stack>
              ))}
            </RadioGroup>
            <Typography variant="caption" color="text.secondary">Select the radio next to the correct answer.</Typography>
          </Paper>
        ))}
      </DialogContent>
      <DialogActions>
        <Button onClick={guard(onClose)}>Cancel</Button>
        <Button variant="contained" disabled={busy || !form.title.trim() || !form.material.trim()} onClick={save}>Create</Button>
      </DialogActions>
    </Dialog>
  );
}

function ResultsTab() {
  const [rows, setRows] = useState<TAttemptRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    setLoading(true);
    trainingTest.myHistory()
      .then((r) => { setRows(r); setError(null); })
      .catch((e) => setError(errMsg(e)))
      .finally(() => setLoading(false));
  }, []);
  useEffect(load, [load]);
  if (error) return <LoadError what="your test results" error={error} onRetry={load} />;
  return (
    <Paper sx={{ borderRadius: 3, overflowX: 'auto' }}>
      <Table size="small">
        <TableHead><TableRow sx={{ '& th': { fontWeight: 700 } }}>
          <TableCell>Course</TableCell><TableCell>Version</TableCell><TableCell>Attempt</TableCell>
          <TableCell align="right">Score</TableCell><TableCell>Result</TableCell><TableCell>When</TableCell><TableCell>Certificate</TableCell>
        </TableRow></TableHead>
        <TableBody>
          {loading && <TableSkeleton rows={4} cols={7} />}
          {!loading && rows.map((r) => (
            <TableRow key={r.id}>
              <TableCell sx={{ fontWeight: 600 }}>{r.courseTitle}</TableCell>
              <TableCell>v{r.version}</TableCell>
              <TableCell>#{r.attemptNo}</TableCell>
              <TableCell align="right" sx={{ fontWeight: 700 }}>{r.score}%</TableCell>
              <TableCell><Chip size="small" color={r.passed ? 'success' : 'error'} label={r.passed ? 'Passed' : 'Failed'} /></TableCell>
              <TableCell sx={{ whiteSpace: 'nowrap' }}>{formatDate(r.submittedAt)}</TableCell>
              <TableCell>{r.hasCertificate ? <Button size="small" startIcon={<WorkspacePremiumIcon />} href={trainingTest.certificateUrl(r.id)} target="_blank" rel="noreferrer">PDF</Button> : '—'}</TableCell>
            </TableRow>
          ))}
          {!loading && rows.length === 0 && (
            <TableRow><TableCell colSpan={7} sx={{ p: 0 }}>
              <EmptyState icon={<SchoolIcon />} title="No attempts yet" message="Take a test from the Courses tab — your scores and certificates will be listed here." />
            </TableCell></TableRow>
          )}
        </TableBody>
      </Table>
    </Paper>
  );
}
