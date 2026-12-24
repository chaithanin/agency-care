import { useEffect, useState } from 'react';
import {
  Box, Typography, Paper, Grid, Card, CardContent, Chip, Table, TableHead,
  TableRow, TableCell, TableBody, Button, TextField, Select, MenuItem,
  FormControl, InputLabel, Dialog, DialogTitle, DialogContent, DialogActions,
  Alert, IconButton, LinearProgress, Slider, Tooltip,
} from '@mui/material';
import { useUnsavedGuard } from '../hooks/useUnsavedGuard';
import { useDraft } from '../hooks/useDraft';
import { Add, Refresh, Edit, Delete, Assessment } from '@mui/icons-material';
import { api, errMsg } from '../api/client';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import { TableSkeleton } from '../components/Skeletons';
import TablePager from '../components/TablePager';
import StaffName from '../components/StaffName';
import { confirmAction } from '../components/confirm';
import { toast } from '../components/toast';
import { usePagination } from '../hooks/usePagination';
import { usePageState } from '../hooks/usePageState';
import { formatDate } from '../utils/format';

const GRADE_COLOR: Record<string,string> = { A:'#16A34A', B:'#2563EB', C:'#D97706', D:'#DC2626' };
const MONTH_TH = ['','Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
/** "Sep 2026" — evaluation period in the house date style (Gregorian year). */
const periodLabel = (month: number, year: number) => formatDate(new Date(year, month - 1, 1), { month: 'short', year: 'numeric' });

interface Eval {
  id: string; month: number; year: number;
  kpiScore?: number; behaviorScore?: number; overallScore?: number; grade?: string;
  strengths?: string; improvements?: string; goals?: string;
  employee: { id: string; name: string; code: string; position: string };
  evaluatedBy: { id?: string; name: string };
}

const EMPTY = {
  employeeId: '', month: new Date().getMonth() + 1, year: new Date().getFullYear(),
  kpiScore: 80, behaviorScore: 80, overallScore: 80, grade: 'B',
  strengths: '', improvements: '', goals: '',
};

function gradeFromScore(score: number) {
  if (score >= 90) return 'A';
  if (score >= 75) return 'B';
  if (score >= 60) return 'C';
  return 'D';
}

export default function EvaluationPage() {
  const [items, setItems] = useState<Eval[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [saving, setSaving] = useState(false);
  const [success, setSuccess] = useState('');
  const [editItem, setEditItem] = useState<typeof EMPTY & { id?: string } | null>(null);
  const [employees, setEmployees] = useState<{ id: string; name: string; code: string; position: string }[]>([]);
  const [filterEmp, setFilterEmp] = usePageState('evaluations.employee', '', { url: 'employee' });
  const [filterYear, setFilterYear] = usePageState('evaluations.year', new Date().getFullYear(), { url: 'year' });
  const [searchText, setSearchText] = usePageState('evaluations.q', '', { url: 'q' });

  const words = searchText.toLowerCase().split(/\s+/).filter(Boolean);
  const filteredItems = items.filter((e) => {
    if (!words.length) return true;
    const hay = [e.employee?.name, e.employee?.code, e.employee?.position, gradeFromScore((e as { totalScore?: number }).totalScore ?? 0), String(e.month), String(e.year)].filter(Boolean).join(' ').toLowerCase();
    return words.every((w) => hay.includes(w));
  });
  const pg = usePagination(filteredItems, 'evaluations');

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ year: String(filterYear) });
      if (filterEmp) params.set('employeeId', filterEmp);
      const res = await api.get<Eval[]>(`/evaluations?${params}`);
      setItems(res.data ?? []);
    } catch (e) { setError(errMsg(e)); }
    setLoading(false);
  };

  useEffect(() => {
    load();
    api.get<typeof employees>('/employees').then(r => setEmployees(r.data ?? [])).catch(() => {});
  }, [filterEmp, filterYear]);

  // Unsaved-changes guard (UX-017): compare the form to what it was when opened.
  const [formInitial, setFormInitial] = useState('');
  const [draftHandled, setDraftHandled] = useState(false);
  const openForm = (item: typeof EMPTY & { id?: string }) => {
    setEditItem(item); setFormInitial(JSON.stringify(item)); setDraftHandled(false); setSaveError('');
  };
  const dirty = !!editItem && JSON.stringify(editItem) !== formInitial;
  const guard = useUnsavedGuard(dirty);
  const isNew = !!editItem && !editItem.id;
  // Drafts only for new evaluations, never for edits of an existing record.
  const draft = useDraft<typeof EMPTY>(isNew ? 'new-evaluation' : null, editItem ?? EMPTY, isNew);
  const showRestore = isNew && !draftHandled && !!draft.saved;
  const closeForm = () => { setEditItem(null); setSaveError(''); };

  const save = async () => {
    if (!editItem) return;
    if (!editItem.employeeId) { setSaveError('Choose the employee being evaluated.'); return; }
    setSaveError('');
    setSaving(true);
    try {
      if (editItem.id) await api.patch(`/evaluations/${editItem.id}`, editItem);
      else { await api.post('/evaluations', editItem); draft.clear(); }
      setSuccess(editItem.id ? 'Saved successfully' : 'Evaluation created successfully');
      closeForm();
      load();
    } catch (e) { setSaveError(errMsg(e)); }
    finally { setSaving(false); }
    setTimeout(() => setSuccess(''), 3000);
  };

  const remove = async (id: string) => {
    if (!(await confirmAction({ title: 'Delete this evaluation?', message: "The evaluation record will be removed. This can't be undone.", confirmLabel: 'Delete', destructive: true }))) return;
    try { await api.delete(`/evaluations/${id}`); load(); } catch (e) { toast.error(errMsg(e)); }
  };

  const byGrade = (g: string) => items.filter(e => e.grade === g).length;
  const avgScore = items.length ? Math.round(items.reduce((s, e) => s + (e.overallScore ?? 0), 0) / items.length) : 0;

  const updateScore = (field: 'kpiScore' | 'behaviorScore', val: number) => {
    setEditItem(p => {
      if (!p) return p;
      const updated = { ...p, [field]: val };
      const overall = Math.round((updated.kpiScore * 0.6) + (updated.behaviorScore * 0.4));
      return { ...updated, overallScore: overall, grade: gradeFromScore(overall) };
    });
  };

  return (
    <Box p={3}>
      <Box display="flex" justifyContent="space-between" alignItems="center" mb={2}>
        <Box>
          <Box display="flex" alignItems="center" gap={1}><Assessment sx={{ color:'#4F46E5' }} /><Typography variant="h5" fontWeight={700}>Employee Evaluation</Typography></Box>
          <Typography variant="body2" color="text.secondary">Monthly employee evaluation results</Typography>
        </Box>
        <Box display="flex" gap={1}>
          <Tooltip title="Refresh"><IconButton onClick={load} aria-label="Refresh"><Refresh /></IconButton></Tooltip>
          <Button startIcon={<Add />} variant="contained" onClick={() => openForm({ ...EMPTY })}>Create Evaluation</Button>
        </Box>
      </Box>

      {success && <Alert severity="success" sx={{ mb:2 }}>{success}</Alert>}

      <Grid container spacing={2} mb={2}>
        {(['A','B','C','D'] as const).map(g => (
          <Grid item xs={6} sm={2.4} key={g}>
            <Card variant="outlined" sx={{ borderTop:`4px solid ${GRADE_COLOR[g]}`, textAlign:'center' }}>
              <CardContent sx={{ py:1.5, px:2, '&:last-child':{pb:1.5} }}>
                <Typography variant="h4" fontWeight={900} sx={{ color:GRADE_COLOR[g] }}>{g}</Typography>
                <Typography fontWeight={700}>{byGrade(g)}</Typography>
                <Typography variant="caption" color="text.secondary">people</Typography>
              </CardContent>
            </Card>
          </Grid>
        ))}
        <Grid item xs={12} sm={2.4}>
          <Card variant="outlined" sx={{ borderTop:'4px solid #7C3AED', textAlign:'center' }}>
            <CardContent sx={{ py:1.5, px:2, '&:last-child':{pb:1.5} }}>
              <Typography variant="h4" fontWeight={900} sx={{ color:'#7C3AED' }}>{avgScore}</Typography>
              <Typography variant="caption" color="text.secondary">Average Score</Typography>
            </CardContent>
          </Card>
        </Grid>
      </Grid>

      {/* Filters */}
      <Paper sx={{ p:2, mb:2 }}>
        <Box display="flex" gap={2} alignItems="center" flexWrap="wrap">
          <FormControl size="small" sx={{ minWidth:200 }}>
            <InputLabel>Employee</InputLabel>
            <Select value={filterEmp} label="Employee" onChange={e => setFilterEmp(e.target.value)}>
              <MenuItem value="">All</MenuItem>
              {employees.map(e=><MenuItem key={e.id} value={e.id}>{e.name}</MenuItem>)}
            </Select>
          </FormControl>
          <TextField size="small" label="Year" type="number" value={filterYear} onChange={e=>setFilterYear(Number(e.target.value))} sx={{ width:100 }} />
          <TextField size="small" placeholder="Search multiple terms — name/code/position/grade" value={searchText} onChange={e=>setSearchText(e.target.value)} sx={{ minWidth:280, flexGrow:1 }} />
        </Box>
      </Paper>

      <Paper sx={{ overflowX: 'auto' }}>
        {error && !loading ? <Box px={2}><LoadError what="evaluations" error={error} onRetry={load} /></Box> : (
          <>
          <Table size="small">
            <TableHead><TableRow sx={{ bgcolor: 'action.hover' }}>
              {['Employee','Month','KPI (60%)','Behavior (40%)','Total','Grade','Evaluated By','Actions'].map(h=>(
                <TableCell key={h} sx={{ fontWeight:700 }}>{h}</TableCell>
              ))}
            </TableRow></TableHead>
            <TableBody>
              {loading ? (
                <TableSkeleton rows={6} cols={8} />
              ) : filteredItems.length === 0 ? (
                <TableRow><TableCell colSpan={8} sx={{ p: 0 }}>
                  {words.length || filterEmp ? (
                    <EmptyState title="No matching evaluations" message="Try different search words, or set the employee filter back to All." />
                  ) : (
                    <EmptyState title="No evaluations yet" message={`No evaluations recorded for ${filterYear}. Create one to start tracking results.`}
                      onCreate={() => openForm({ ...EMPTY })} createLabel="Create Evaluation" />
                  )}
                </TableCell></TableRow>
              ) : pg.pageRows.map(e => (
                <TableRow key={e.id} hover>
                  <TableCell>
                    <StaffName name={e.employee?.name} employeeId={e.employee?.id} sub={`${e.employee?.code} · ${e.employee?.position}`} bold />
                  </TableCell>
                  <TableCell>{periodLabel(e.month, e.year)}</TableCell>
                  <TableCell>
                    <Box>
                      <Typography variant="body2">{e.kpiScore ?? '—'}</Typography>
                      {e.kpiScore != null && <LinearProgress variant="determinate" value={e.kpiScore} sx={{ height:4, borderRadius:2, bgcolor:'#E2E8F0' }} />}
                    </Box>
                  </TableCell>
                  <TableCell>
                    <Box>
                      <Typography variant="body2">{e.behaviorScore ?? '—'}</Typography>
                      {e.behaviorScore != null && <LinearProgress variant="determinate" value={e.behaviorScore} sx={{ height:4, borderRadius:2, bgcolor:'#E2E8F0' }} />}
                    </Box>
                  </TableCell>
                  <TableCell><Typography fontWeight={700}>{e.overallScore ?? '—'}</Typography></TableCell>
                  <TableCell>
                    <Chip label={e.grade ?? '—'} size="small" sx={{ bgcolor: GRADE_COLOR[e.grade??'']??'#E2E8F0', color: GRADE_COLOR[e.grade??'']?'#fff':'inherit', fontWeight:700 }} />
                  </TableCell>
                  <TableCell><StaffName name={e.evaluatedBy?.name} userId={e.evaluatedBy?.id} /></TableCell>
                  <TableCell>
                    <Box display="flex" gap={0.5}>
                      <Tooltip title="Edit evaluation"><IconButton size="small" aria-label="Edit evaluation" onClick={() => openForm({ ...e, employeeId: e.employee?.id ?? '' } as typeof EMPTY & {id:string})}><Edit fontSize="small" /></IconButton></Tooltip>
                      <Tooltip title="Delete evaluation"><IconButton size="small" color="error" aria-label="Delete evaluation" onClick={() => remove(e.id)}><Delete fontSize="small" /></IconButton></Tooltip>
                    </Box>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {!loading && filteredItems.length > 0 && <TablePager {...pg.pager} />}
          </>
        )}
      </Paper>

      {/* Form Dialog */}
      <Dialog open={!!editItem} onClose={guard(closeForm)} maxWidth="md" fullWidth>
        <DialogTitle>{editItem?.id ? 'Edit' : 'Create'} Evaluation</DialogTitle>
        <DialogContent>
          {showRestore && (
            <Alert severity="info" sx={{ mt: 1 }}
              action={<>
                <Button color="inherit" size="small" onClick={() => { if (draft.saved) setEditItem({ ...draft.saved }); setDraftHandled(true); }}>Restore</Button>
                <Button color="inherit" size="small" onClick={() => { draft.clear(); setDraftHandled(true); }}>Discard</Button>
              </>}>
              You have an unsaved draft evaluation from before.
            </Alert>
          )}
          {saveError && <Alert severity="error" sx={{ mt: 1 }} onClose={() => setSaveError('')}>{saveError}</Alert>}
          <Grid container spacing={2} sx={{ mt:0.5 }}>
            <Grid item xs={12} sm={6}>
              <FormControl fullWidth size="small" required>
                <InputLabel>Employee</InputLabel>
                <Select value={editItem?.employeeId??''} label="Employee *" onChange={e => setEditItem(f=>({...f!, employeeId:e.target.value}))}>
                  {employees.map(e=><MenuItem key={e.id} value={e.id}>{e.name} ({e.code})</MenuItem>)}
                </Select>
              </FormControl>
            </Grid>
            <Grid item xs={6} sm={3}>
              <FormControl fullWidth size="small">
                <InputLabel>Month</InputLabel>
                <Select value={editItem?.month??1} label="Month" onChange={e => setEditItem(f=>({...f!, month:Number(e.target.value)}))}>
                  {MONTH_TH.filter(Boolean).map((m,i)=><MenuItem key={i+1} value={i+1}>{m}</MenuItem>)}
                </Select>
              </FormControl>
            </Grid>
            <Grid item xs={6} sm={3}>
              <TextField size="small" label="Year" type="number" fullWidth required inputProps={{ min: 2000, max: 2100 }} value={editItem?.year??2024} onChange={e=>setEditItem(f=>({...f!, year:Number(e.target.value)}))} />
            </Grid>

            <Grid item xs={12} sm={6}>
              <Typography variant="subtitle2" gutterBottom>KPI Score (60%): {editItem?.kpiScore}</Typography>
              <Slider value={editItem?.kpiScore??80} min={0} max={100} onChange={(_, v) => updateScore('kpiScore', v as number)} marks step={5} />
            </Grid>
            <Grid item xs={12} sm={6}>
              <Typography variant="subtitle2" gutterBottom>Behavior Score (40%): {editItem?.behaviorScore}</Typography>
              <Slider value={editItem?.behaviorScore??80} min={0} max={100} onChange={(_, v) => updateScore('behaviorScore', v as number)} marks step={5} />
            </Grid>

            <Grid item xs={6} textAlign="center">
              <Typography variant="caption" color="text.secondary">Total Score</Typography>
              <Typography variant="h3" fontWeight={700} sx={{ color: GRADE_COLOR[editItem?.grade??'B']??'#666' }}>{editItem?.overallScore}</Typography>
            </Grid>
            <Grid item xs={6} textAlign="center">
              <Typography variant="caption" color="text.secondary">Grade</Typography>
              <Typography variant="h2" fontWeight={900} sx={{ color: GRADE_COLOR[editItem?.grade??'B']??'#666' }}>{editItem?.grade}</Typography>
            </Grid>

            <Grid item xs={12}>
              <TextField label="Strengths" multiline rows={2} fullWidth size="small" value={editItem?.strengths??''} onChange={e=>setEditItem(f=>({...f!, strengths:e.target.value}))} />
            </Grid>
            <Grid item xs={12}>
              <TextField label="Areas for Improvement" multiline rows={2} fullWidth size="small" value={editItem?.improvements??''} onChange={e=>setEditItem(f=>({...f!, improvements:e.target.value}))} />
            </Grid>
            <Grid item xs={12}>
              <TextField label="Next Month Goals" multiline rows={2} fullWidth size="small" value={editItem?.goals??''} onChange={e=>setEditItem(f=>({...f!, goals:e.target.value}))} />
            </Grid>
          </Grid>
        </DialogContent>
        <DialogActions>
          <Button onClick={guard(closeForm)}>Cancel</Button>
          <Button variant="contained" onClick={save} disabled={!editItem?.employeeId || saving}>{saving ? 'Saving…' : 'Save'}</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
