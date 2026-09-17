import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle,
  Divider, FormControl, FormControlLabel, Grid, MenuItem, Paper, Radio, RadioGroup, Stack, Tab,
  Table, TableBody, TableCell, TableHead, TableRow, Tabs, TextField, Typography,
} from '@mui/material';
import SchoolIcon from '@mui/icons-material/School';
import AddIcon from '@mui/icons-material/Add';
import WorkspacePremiumIcon from '@mui/icons-material/WorkspacePremium';
import { errMsg } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import {
  SOURCE_TYPES, TAttemptRow, TClientQuestion, TCourse, TQuestionInput, trainingTest,
} from '../api/trainingTest';

/**
 * SOP → Training & Test (module 7). Learners read the material and take a 5-question
 * test; grading is server-side and a certificate is generated on a pass. Managers
 * create courses. The legacy Training Records page is untouched — this is separate.
 */
export default function TrainingTestPage() {
  const { user } = useAuth();
  const isManager = ['admin', 'super_admin', 'manager'].includes(user?.role ?? '');
  const [tab, setTab] = useState(0);
  return (
    <Box>
      <Stack direction="row" alignItems="center" spacing={1} mb={2}>
        <SchoolIcon color="primary" />
        <Typography variant="h5" fontWeight={800}>Training &amp; Test</Typography>
      </Stack>
      <Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ mb: 2 }}>
        <Tab label="Courses" />
        <Tab label="My Results" />
      </Tabs>
      {tab === 0 && <CoursesTab isManager={isManager} />}
      {tab === 1 && <ResultsTab />}
    </Box>
  );
}

function CoursesTab({ isManager }: { isManager: boolean }) {
  const [courses, setCourses] = useState<TCourse[]>([]);
  const [loading, setLoading] = useState(true);
  const [create, setCreate] = useState(false);
  const [take, setTake] = useState<TCourse | null>(null);

  const load = useCallback(() => {
    setLoading(true);
    trainingTest.courses().then(setCourses).catch(() => setCourses([])).finally(() => setLoading(false));
  }, []);
  useEffect(load, [load]);

  return (
    <Box>
      {isManager && <Button variant="contained" startIcon={<AddIcon />} sx={{ mb: 2, borderRadius: 999 }} onClick={() => setCreate(true)}>New Course</Button>}
      {loading ? <Box sx={{ p: 6, textAlign: 'center' }}><CircularProgress /></Box> : (
        <Grid container spacing={2}>
          {courses.map((c) => (
            <Grid item xs={12} sm={6} md={4} key={c.id}>
              <Paper sx={{ p: 2, borderRadius: 3, height: '100%' }}>
                <Chip size="small" label={SOURCE_TYPES.find((s) => s.key === c.sourceType)?.label ?? c.sourceType} sx={{ mb: 1 }} />
                <Typography variant="subtitle1" fontWeight={800}>{c.title}</Typography>
                <Typography variant="caption" color="text.secondary">v{c.version} · pass {c.passingScore}%</Typography>
                <Box mt={1.5}><Button size="small" variant="contained" onClick={() => setTake(c)}>Take the test</Button></Box>
              </Paper>
            </Grid>
          ))}
          {courses.length === 0 && <Grid item xs={12}><Paper sx={{ p: 6, textAlign: 'center', color: 'text.secondary', borderRadius: 3 }}>No courses yet</Paper></Grid>}
        </Grid>
      )}
      {create && <CreateCourseDialog onClose={() => setCreate(false)} onDone={() => { setCreate(false); load(); }} />}
      {take && <TakeTestDialog course={take} onClose={() => setTake(null)} />}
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

  const setQ = (i: number, patch: Partial<TQuestionInput>) => setQuestions((qs) => qs.map((q, j) => j === i ? { ...q, ...patch } : q));
  const setOpt = (i: number, oi: number, val: string) => setQuestions((qs) => qs.map((q, j) => j === i ? { ...q, options: q.options.map((o, k) => k === oi ? val : o) } : q));

  const save = async () => {
    setBusy(true); setErr('');
    try { await trainingTest.create({ ...form, questions }); onDone(); }
    catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };

  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>New Course</DialogTitle>
      <DialogContent dividers>
        {err && <Alert severity="error" sx={{ mb: 2 }}>{err}</Alert>}
        <Grid container spacing={2} sx={{ mt: 0 }}>
          <Grid item xs={12} sm={6}><TextField fullWidth size="small" label="Title" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></Grid>
          <Grid item xs={6} sm={3}>
            <TextField select fullWidth size="small" label="Source" value={form.sourceType} onChange={(e) => setForm({ ...form, sourceType: e.target.value })}>
              {SOURCE_TYPES.map((s) => <MenuItem key={s.key} value={s.key}>{s.label}</MenuItem>)}
            </TextField>
          </Grid>
          <Grid item xs={6} sm={3}><TextField fullWidth size="small" type="number" label="Passing %" value={form.passingScore} onChange={(e) => setForm({ ...form, passingScore: Number(e.target.value) })} /></Grid>
          <Grid item xs={12}><TextField fullWidth size="small" label="Reference (optional link)" value={form.sourceRef} onChange={(e) => setForm({ ...form, sourceRef: e.target.value })} /></Grid>
          <Grid item xs={12}><TextField fullWidth size="small" label="Learning material" multiline minRows={4} value={form.material} onChange={(e) => setForm({ ...form, material: e.target.value })} /></Grid>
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
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" disabled={busy || !form.title.trim() || !form.material.trim()} onClick={save}>Create</Button>
      </DialogActions>
    </Dialog>
  );
}

function ResultsTab() {
  const [rows, setRows] = useState<TAttemptRow[]>([]);
  const [loading, setLoading] = useState(true);
  useEffect(() => { trainingTest.myHistory().then(setRows).catch(() => setRows([])).finally(() => setLoading(false)); }, []);
  if (loading) return <Box sx={{ p: 6, textAlign: 'center' }}><CircularProgress /></Box>;
  return (
    <Paper sx={{ borderRadius: 3, overflowX: 'auto' }}>
      <Table size="small">
        <TableHead><TableRow sx={{ '& th': { fontWeight: 700 } }}>
          <TableCell>Course</TableCell><TableCell>Version</TableCell><TableCell>Attempt</TableCell>
          <TableCell align="right">Score</TableCell><TableCell>Result</TableCell><TableCell>When</TableCell><TableCell>Certificate</TableCell>
        </TableRow></TableHead>
        <TableBody>
          {rows.map((r) => (
            <TableRow key={r.id}>
              <TableCell sx={{ fontWeight: 600 }}>{r.courseTitle}</TableCell>
              <TableCell>v{r.version}</TableCell>
              <TableCell>#{r.attemptNo}</TableCell>
              <TableCell align="right" sx={{ fontWeight: 700 }}>{r.score}%</TableCell>
              <TableCell><Chip size="small" color={r.passed ? 'success' : 'error'} label={r.passed ? 'Passed' : 'Failed'} /></TableCell>
              <TableCell sx={{ whiteSpace: 'nowrap' }}>{new Date(r.submittedAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}</TableCell>
              <TableCell>{r.hasCertificate ? <Button size="small" startIcon={<WorkspacePremiumIcon />} href={trainingTest.certificateUrl(r.id)} target="_blank" rel="noreferrer">PDF</Button> : '—'}</TableCell>
            </TableRow>
          ))}
          {rows.length === 0 && <TableRow><TableCell colSpan={7} align="center" sx={{ py: 4, color: 'text.secondary' }}>No attempts yet</TableCell></TableRow>}
        </TableBody>
      </Table>
    </Paper>
  );
}
