import { useEffect, useRef, useState } from 'react';
import {
  Box, Typography, Paper, Grid, Card, CardContent, Chip, Table, TableHead,
  TableRow, TableCell, TableBody, Button, TextField, Select, MenuItem,
  FormControl, InputLabel, Dialog, DialogTitle, DialogContent, DialogActions,
  Alert, IconButton, CircularProgress, Switch, FormControlLabel, Autocomplete,
  Stack, Link, Tooltip,
} from '@mui/material';
import {
  Add, Refresh, Edit, Delete, School, UploadFile, Download, AttachFile,
  InsertDriveFile, Close, PictureAsPdf, Hub,
} from '@mui/icons-material';
import { api, errMsg } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { ExportPdfButton } from '../components/ExportPdfButton';
import { ExportOnly } from '../auth/exportAccess';
import { ddmmyy } from '../utils/exportName';
import { formatDate } from '../utils/format';
import { confirmAction } from '../components/confirm';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import { TableSkeleton } from '../components/Skeletons';
import StaffName from '../components/StaffName';
import { useUnsavedGuard } from '../hooks/useUnsavedGuard';
import { useDraft } from '../hooks/useDraft';
import { usePageState } from '../hooks/usePageState';
import { isAboveSales } from '../auth/roleAccess';

interface Attachment { name: string; url: string; type?: string; size?: number }
interface Training {
  id: string; trainingName: string; description?: string; trainingDate: string;
  hours?: number; score?: number; passed: boolean; certificate?: string; notes?: string;
  trainerId?: string; trainerName?: string; participantIds?: string[]; tags?: string[];
  attachments?: Attachment[];
  employee: { id: string; name: string; code: string };
  createdBy: { name: string };
}
interface Emp { id: string; name: string; code: string }

const TAG_OPTIONS = [
  'Product Knowledge', 'Sales Skills', 'Objection Handling', 'Closing Techniques',
  'Compliance', 'System / Tools', 'Onboarding', 'Soft Skills', 'Market Update', 'Agency Relations',
];

const EMPTY = {
  employeeId: '', trainingName: '', description: '', trainingDate: '', hours: '', score: '',
  passed: false, notes: '', trainerId: '', trainerName: '',
  participantIds: [] as string[], tags: [] as string[], attachments: [] as Attachment[],
};
type FormT = typeof EMPTY & { id?: string };

export default function TrainingPage() {
  const { user } = useAuth();
  const isManager = isAboveSales(user);
  const [items, setItems] = useState<Training[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [formErr, setFormErr] = useState('');
  const [saving, setSaving] = useState(false);
  const [success, setSuccess] = useState('');
  const [editItem, setEditItem] = useState<FormT | null>(null);
  const [employees, setEmployees] = useState<Emp[]>([]);
  const [filterEmp, setFilterEmp] = usePageState('training.employee', '', { url: 'employee' });
  const [searchText, setSearchText] = usePageState('training.q', '', { url: 'q' });
  const [filterStatus, setFilterStatus] = usePageState<'all' | 'passed' | 'failed'>('training.status', 'all', { url: 'status' });
  /**
   * Date range (owner, #87 — "filter training by date range").
   *
   * The server side of this already existed and was unreachable: /training has taken from/to since
   * 2026-10-02, and this page only ever sent employeeId, so neither the range NOR the year filter
   * behind it could be used from the UI. Nothing on the server changed here; the page simply started
   * sending what it accepts.
   *
   * It narrows on the SERVER, unlike the search box and status below which narrow the loaded rows,
   * because a date range is how you avoid loading years of records in the first place.
   */
  const [dateFrom, setDateFrom] = usePageState('training.from', '');
  const [dateTo, setDateTo] = usePageState('training.to', '');
  const [uploading, setUploading] = useState(false);
  const importRef = useRef<HTMLInputElement>(null);

  // Unsaved-changes guard (UX-017): snapshot the form when the dialog opens.
  const editOpen = !!editItem;
  const [editStart, setEditStart] = useState('');
  useEffect(() => { setEditStart(editItem ? JSON.stringify(editItem) : ''); }, [editOpen, editItem?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const guard = useUnsavedGuard(editOpen && editStart !== '' && JSON.stringify(editItem) !== editStart);
  // Draft only for a new training record.
  const isNew = editOpen && !editItem?.id;
  const draft = useDraft<FormT | null>(isNew ? 'training-new' : null, editItem, isNew);
  const [draftHandled, setDraftHandled] = useState(false);
  const showRestore = isNew && !draftHandled && !!draft.saved && JSON.stringify(draft.saved) !== JSON.stringify(EMPTY);

  const empName = (id?: string) => employees.find(e => e.id === id)?.name ?? '';

  const load = async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (filterEmp) params.set('employeeId', filterEmp);
      // Half a range still narrows — "from 1 Jan" with no end is a reasonable thing to ask for, and
      // the server already treats either side as optional.
      if (dateFrom) params.set('from', dateFrom);
      if (dateTo) params.set('to', dateTo);
      const res = await api.get<Training[]>(`/training?${params}`);
      setItems(res.data ?? []);
      setLoadErr(null);
    } catch (e) { setLoadErr(errMsg(e)); }
    setLoading(false);
  };

  useEffect(() => {
    load();
    api.get<Emp[]>('/employees').then(r => setEmployees(r.data ?? [])).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterEmp, dateFrom, dateTo]);

  const filteredItems = items.filter(item => {
    const s = searchText.toLowerCase();
    const matchesSearch = !searchText ||
      item.trainingName.toLowerCase().includes(s) ||
      item.description?.toLowerCase().includes(s) ||
      item.employee?.name.toLowerCase().includes(s) ||
      item.employee?.code.toLowerCase().includes(s) ||
      (item.tags ?? []).some(t => t.toLowerCase().includes(s)) ||
      (item.trainerName ?? empName(item.trainerId)).toLowerCase().includes(s);
    const matchesStatus = filterStatus === 'all' ||
      (filterStatus === 'passed' && item.passed) || (filterStatus === 'failed' && !item.passed);
    return matchesSearch && matchesStatus;
  });
  const hasActiveFilters = searchText !== '' || filterStatus !== 'all' || dateFrom !== '' || dateTo !== '';

  const save = async () => {
    if (!editItem) return;
    if (!editItem.employeeId) { setFormErr('Choose the primary trainee.'); return; }
    if (!editItem.trainingName.trim()) { setFormErr('Enter the course name.'); return; }
    if (!editItem.trainingDate) { setFormErr('Enter the training date.'); return; }
    if (editItem.hours !== '' && Number(editItem.hours) < 0) { setFormErr('Hours can\'t be negative.'); return; }
    if (editItem.score !== '' && (Number(editItem.score) < 0 || Number(editItem.score) > 100)) { setFormErr('Score must be between 0 and 100.'); return; }
    setFormErr(''); setSaving(true);
    try {
      const body = {
        ...editItem,
        hours: editItem.hours ? Number(editItem.hours) : undefined,
        score: editItem.score ? Number(editItem.score) : undefined,
        trainerName: editItem.trainerId ? empName(editItem.trainerId) : editItem.trainerName,
      };
      if (editItem.id) await api.patch(`/training/${editItem.id}`, body);
      else { await api.post('/training', body); draft.clear(); }
      setSuccess(editItem.id ? 'Saved successfully' : 'Added successfully');
      setEditItem(null);
      load();
    } catch (e) { setFormErr(errMsg(e)); }
    setSaving(false);
    setTimeout(() => setSuccess(''), 3000);
  };

  const remove = async (id: string) => {
    if (!(await confirmAction({ title: 'Delete this training record?', message: 'The record and its attachment links will be removed. This can\'t be undone.', destructive: true }))) return;
    try { await api.delete(`/training/${id}`); load(); } catch (e) { setError(errMsg(e)); }
  };

  const handleUpload = async (files: FileList | null) => {
    if (!files || !editItem) return;
    setUploading(true);
    try {
      const uploaded: Attachment[] = [];
      for (const file of Array.from(files)) {
        const fd = new FormData();
        fd.append('file', file);
        const { data } = await api.post<Attachment>('/training/upload', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
        uploaded.push(data);
      }
      setEditItem(f => ({ ...f!, attachments: [...(f!.attachments ?? []), ...uploaded] }));
    } catch (e) { setFormErr(errMsg(e)); }
    setUploading(false);
  };

  // ── Export CSV ──
  const exportCsv = () => {
    const cols = ['Course', 'Employee', 'Code', 'Date', 'Hours', 'Score', 'Passed', 'Trainer', 'Participants', 'Tags', 'Files', 'Notes'];
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = filteredItems.map(t => [
      t.trainingName, t.employee?.name, t.employee?.code,
      new Date(t.trainingDate).toLocaleDateString('en-GB'),
      t.hours ?? '', t.score ?? '', t.passed ? 'Yes' : 'No',
      t.trainerName ?? empName(t.trainerId),
      (t.participantIds ?? []).map(empName).filter(Boolean).join('; '),
      (t.tags ?? []).join('; '),
      (t.attachments ?? []).map(a => a.name).join('; '),
      t.notes ?? '',
    ].map(esc).join(','));
    const csv = [cols.map(esc).join(','), ...rows].join('\n');
    const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `training-${ddmmyy()}.csv`;
    a.click();
  };

  // ── Import CSV (headers: employeeCode,trainingName,trainingDate,hours,score,passed,trainerName,tags,notes) ──
  const importCsv = async (file: File) => {
    setError('');
    try {
      const text = await file.text();
      const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter(l => l.trim());
      if (lines.length < 2) { setError('The CSV file is empty or has no data'); return; }
      const parseLine = (l: string) => {
        const out: string[] = []; let cur = '', q = false;
        for (let i = 0; i < l.length; i++) {
          const c = l[i];
          if (c === '"') { if (q && l[i + 1] === '"') { cur += '"'; i++; } else q = !q; }
          else if (c === ',' && !q) { out.push(cur); cur = ''; }
          else cur += c;
        }
        out.push(cur); return out;
      };
      const header = parseLine(lines[0]).map(h => h.trim().toLowerCase());
      const idx = (name: string) => header.findIndex(h => h.includes(name));
      const codeI = idx('code'), nameI = idx('training') >= 0 ? idx('training') : idx('course'), dateI = idx('date'),
        hoursI = idx('hour'), scoreI = idx('score'), passI = idx('pass'), trainerI = idx('trainer'), tagI = idx('tag'), noteI = idx('note');
      const byCode = new Map(employees.map(e => [e.code.toLowerCase(), e.id]));
      const rows = lines.slice(1).map(parseLine).map(c => {
        const code = (c[codeI] ?? '').trim().toLowerCase();
        return {
          employeeId: byCode.get(code) ?? '',
          trainingName: (c[nameI] ?? '').trim(),
          trainingDate: (c[dateI] ?? '').trim(),
          hours: hoursI >= 0 && c[hoursI] ? Number(c[hoursI]) : undefined,
          score: scoreI >= 0 && c[scoreI] ? Number(c[scoreI]) : undefined,
          passed: passI >= 0 ? /^(yes|true|1|passed)/i.test((c[passI] ?? '').trim()) : false,
          trainerName: trainerI >= 0 ? (c[trainerI] ?? '').trim() : undefined,
          tags: tagI >= 0 && c[tagI] ? c[tagI].split(/;|,/).map(x => x.trim()).filter(Boolean) : [],
          notes: noteI >= 0 ? (c[noteI] ?? '').trim() : undefined,
        };
      }).filter(r => r.employeeId && r.trainingName && r.trainingDate);
      if (!rows.length) { setError('No valid rows found (make sure employeeCode matches the employee code)'); return; }
      const { data } = await api.post<{ created: number; total: number }>('/training/import', { rows });
      setSuccess(`Imported ${data.created}/${data.total} records successfully`);
      load();
      setTimeout(() => setSuccess(''), 4000);
    } catch (e) { setError(errMsg(e)); }
  };

  const total = filteredItems.length;
  const passed = filteredItems.filter(t => t.passed).length;
  const totalHours = filteredItems.reduce((s, t) => s + (t.hours ?? 0), 0);
  const avgScore = total ? Math.round(filteredItems.reduce((s, t) => s + (t.score ?? 0), 0) / total) : 0;

  const fileIcon = (type?: string) => /pdf/i.test(type ?? '') ? <PictureAsPdf fontSize="small" color="error" /> : /^image/i.test(type ?? '') ? <AttachFile fontSize="small" color="primary" /> : <InsertDriveFile fontSize="small" />;

  return (
    <Box p={3}>
      <Box display="flex" justifyContent="space-between" alignItems="center" mb={2} flexWrap="wrap" gap={1}>
        <Box>
          <Typography variant="h5" fontWeight={700}>Training History</Typography>
          <Typography variant="body2" color="text.secondary">Trainer · Participants · Topic tags · Attachments</Typography>
        </Box>
        <Box display="flex" gap={1} flexWrap="wrap">
          <Button size="small" variant="outlined" color="secondary" startIcon={<Hub />} href="/blueprint">Company Blueprint</Button>
          <Tooltip title="Refresh"><IconButton aria-label="Refresh" onClick={load}><Refresh /></IconButton></Tooltip>
          <ExportOnly><Button size="small" variant="outlined" startIcon={<Download />} onClick={exportCsv}>Export CSV</Button></ExportOnly>
          {isManager && (
            <Button size="small" variant="outlined" startIcon={<UploadFile />} onClick={() => importRef.current?.click()}>Import CSV</Button>
          )}
          <input ref={importRef} type="file" accept=".csv" hidden onChange={e => { if (e.target.files?.[0]) importCsv(e.target.files[0]); e.target.value = ''; }} />
          <ExportPdfButton tableId="training-table" filename="training" title="Training" size="small" variant="outlined" />
          {isManager && <Button startIcon={<Add />} variant="contained" onClick={() => { setFormErr(''); setEditItem({ ...EMPTY }); }}>Add Training</Button>}
        </Box>
      </Box>

      {success && <Alert severity="success" sx={{ mb: 2 }}>{success}</Alert>}
      {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError('')}>{error}</Alert>}

      <Grid container spacing={2} mb={2}>
        {([
          ['Total Trainings', total, '#4F46E5'],
          ['Passed', passed, '#16A34A'],
          ['Total Hours', totalHours, '#2563EB'],
          ['Avg. Score', avgScore ? `${avgScore}%` : '—', '#D97706'],
        ] as [string, string | number, string][]).map(([l, v, c]) => (
          <Grid item xs={6} sm={3} key={String(l)}>
            <Card variant="outlined" sx={{ borderTop: `3px solid ${c}`, textAlign: 'center' }}>
              <CardContent sx={{ py: 1.5, px: 2, '&:last-child': { pb: 1.5 } }}>
                <Typography variant="h5" fontWeight={700} sx={{ color: c }}>{v}</Typography>
                <Typography variant="caption" color="text.secondary">{l}</Typography>
              </CardContent>
            </Card>
          </Grid>
        ))}
      </Grid>

      <Paper sx={{ p: 2, mb: 2 }}>
        <Box display="flex" flexDirection={{ xs: 'column', sm: 'row' }} gap={2} alignItems={{ xs: 'stretch', sm: 'flex-end' }} flexWrap="wrap">
          <TextField size="small" placeholder="Search course / employee / trainer / tag..." value={searchText} onChange={e => setSearchText(e.target.value)} sx={{ minWidth: 250, flexGrow: 1 }} />
          <FormControl size="small" sx={{ minWidth: 150 }}>
            <InputLabel>Status</InputLabel>
            <Select value={filterStatus} label="Status" onChange={e => setFilterStatus(e.target.value as 'all' | 'passed' | 'failed')}>
              <MenuItem value="all">All</MenuItem><MenuItem value="passed">Passed</MenuItem><MenuItem value="failed">Failed</MenuItem>
            </Select>
          </FormControl>
          {isManager && (
            <FormControl size="small" sx={{ minWidth: 200 }}>
              <InputLabel>Filter Employee</InputLabel>
              <Select value={filterEmp} label="Filter Employee" onChange={e => setFilterEmp(e.target.value)}>
                <MenuItem value="">All Employees</MenuItem>
                {employees.map(e => <MenuItem key={e.id} value={e.id}>{e.name}</MenuItem>)}
              </Select>
            </FormControl>
          )}
          <TextField size="small" type="date" label="From" InputLabelProps={{ shrink: true }}
            value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} sx={{ minWidth: 150 }} />
          <TextField size="small" type="date" label="To" InputLabelProps={{ shrink: true }}
            value={dateTo} onChange={(e) => setDateTo(e.target.value)} sx={{ minWidth: 150 }}
            error={!!dateFrom && !!dateTo && dateTo < dateFrom}
            helperText={!!dateFrom && !!dateTo && dateTo < dateFrom ? 'Ends before it starts' : undefined} />
          {hasActiveFilters && <Button size="small" onClick={() => { setSearchText(''); setFilterStatus('all'); setDateFrom(''); setDateTo(''); }} sx={{ whiteSpace: 'nowrap' }}>Clear Filters</Button>}
        </Box>
        <Typography variant="caption" color="text.secondary" sx={{ mt: 1.5, display: 'block' }}>
          Showing {total} of {items.length} training record{items.length !== 1 ? 's' : ''}{hasActiveFilters && ` (filtered)`}
        </Typography>
      </Paper>

      <Paper sx={{ overflowX: 'auto' }}>
        {loadErr ? <LoadError what="training records" error={loadErr} onRetry={load} /> : (
          <Table id="training-table" size="small">
            <TableHead><TableRow sx={{ bgcolor: 'action.hover' }}>
              {['Course', 'Employee', 'Trainer', 'Participants', 'Tags', 'Files', 'Date', 'Score', 'Passed', 'Actions'].map(h => <TableCell key={h} sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>{h}</TableCell>)}
            </TableRow></TableHead>
            <TableBody>
              {loading ? <TableSkeleton rows={6} cols={10} /> : filteredItems.length === 0 ? (
                <TableRow><TableCell colSpan={10} sx={{ p: 0 }}>
                  {items.length === 0
                    ? <EmptyState icon={<School />} title={filterEmp ? 'No training records for this employee' : 'No training records yet'}
                        message={isManager ? 'Add a training session, or import a CSV of past trainings.' : 'Your completed trainings will be listed here.'}
                        onCreate={isManager ? () => { setFormErr(''); setEditItem({ ...EMPTY }); } : undefined} createLabel="Add Training"
                        onImport={isManager ? () => importRef.current?.click() : undefined} importLabel="Import CSV" />
                    : <EmptyState title="No matching records" message="Nothing matches this search and status. Clear the filters to see every record." />}
                </TableCell></TableRow>
              ) : filteredItems.map(t => (
                <TableRow key={t.id} hover>
                  <TableCell>
                    <Typography variant="body2" fontWeight={600}>{t.trainingName}</Typography>
                    {t.description && <Typography variant="caption" color="text.secondary">{t.description}</Typography>}
                  </TableCell>
                  <TableCell><StaffName name={t.employee?.name} employeeId={t.employee?.id} sub={t.employee?.code} /></TableCell>
                  <TableCell><StaffName name={t.trainerName || empName(t.trainerId)} employeeId={t.trainerId || undefined} /></TableCell>
                  <TableCell>
                    {(t.participantIds ?? []).length
                      ? <Tooltip title={(t.participantIds ?? []).map(empName).filter(Boolean).join(', ')}><Chip size="small" label={`${(t.participantIds ?? []).length} people`} /></Tooltip>
                      : <Typography variant="caption" color="text.disabled">—</Typography>}
                  </TableCell>
                  <TableCell>
                    <Box display="flex" gap={0.3} flexWrap="wrap" sx={{ maxWidth: 180 }}>
                      {(t.tags ?? []).map(tg => <Chip key={tg} size="small" label={tg} variant="outlined" color="primary" sx={{ height: 20, fontSize: 10 }} />)}
                      {!(t.tags ?? []).length && <Typography variant="caption" color="text.disabled">—</Typography>}
                    </Box>
                  </TableCell>
                  <TableCell>
                    {(t.attachments ?? []).length
                      ? <Stack spacing={0.2}>{(t.attachments ?? []).slice(0, 3).map((a, i) => (
                          <Link key={i} href={a.url} target="_blank" rel="noopener" sx={{ display: 'flex', alignItems: 'center', gap: 0.3, fontSize: 11 }}>{fileIcon(a.type)}<span style={{ maxWidth: 90, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.name}</span></Link>
                        ))}</Stack>
                      : <Typography variant="caption" color="text.disabled">—</Typography>}
                  </TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{formatDate(t.trainingDate)}</TableCell>
                  <TableCell>{t.score ? `${t.score}%` : '—'}</TableCell>
                  <TableCell><Chip label={t.passed ? 'Passed' : 'Failed'} size="small" color={t.passed ? 'success' : 'error'} /></TableCell>
                  <TableCell>
                    {isManager && (
                      <Box display="flex" gap={0.5}>
                        <IconButton size="small" aria-label={`Edit ${t.trainingName}`} onClick={() => { setFormErr(''); setEditItem({
                          ...EMPTY, ...t, employeeId: t.employee?.id ?? '', hours: String(t.hours ?? ''), score: String(t.score ?? ''),
                          participantIds: t.participantIds ?? [], tags: t.tags ?? [], attachments: t.attachments ?? [],
                          trainerId: t.trainerId ?? '', trainerName: t.trainerName ?? '', id: t.id,
                        } as FormT); }}><Edit fontSize="small" /></IconButton>
                        <Tooltip title="Delete record"><IconButton size="small" color="error" aria-label={`Delete ${t.trainingName}`} onClick={() => remove(t.id)}><Delete fontSize="small" /></IconButton></Tooltip>
                      </Box>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Paper>

      {/* Form Dialog */}
      <Dialog open={!!editItem} onClose={guard(() => setEditItem(null))} maxWidth="md" fullWidth>
        <DialogTitle><School sx={{ mr: 1, verticalAlign: 'middle' }} />{editItem?.id ? 'Edit' : 'Add'} Training</DialogTitle>
        <DialogContent>
          {formErr && <Alert severity="error" sx={{ mt: 1 }} onClose={() => setFormErr('')}>{formErr}</Alert>}
          {showRestore && (
            <Alert severity="info" sx={{ mt: 1 }}
              action={<>
                <Button color="inherit" size="small" onClick={() => { if (draft.saved) setEditItem({ ...EMPTY, ...draft.saved, id: undefined }); setDraftHandled(true); }}>Restore</Button>
                <Button color="inherit" size="small" onClick={() => { draft.clear(); setDraftHandled(true); }}>Discard</Button>
              </>}>
              You have an unsaved draft from before.
            </Alert>
          )}
          <Grid container spacing={2} sx={{ mt: 0.5 }}>
            <Grid item xs={12} sm={6}>
              <FormControl fullWidth size="small" required>
                <InputLabel>Primary Trainee (Employee)</InputLabel>
                <Select value={editItem?.employeeId ?? ''} label="Primary Trainee (Employee)" onChange={e => setEditItem(f => ({ ...f!, employeeId: e.target.value }))}>
                  {employees.map(e => <MenuItem key={e.id} value={e.id}>{e.name} ({e.code})</MenuItem>)}
                </Select>
              </FormControl>
            </Grid>
            <Grid item xs={12} sm={6}>
              <Autocomplete
                size="small" options={employees} getOptionLabel={o => `${o.name} (${o.code})`}
                value={employees.find(e => e.id === editItem?.trainerId) ?? null}
                onChange={(_, v) => setEditItem(f => ({ ...f!, trainerId: v?.id ?? '', trainerName: v?.name ?? f!.trainerName }))}
                renderInput={p => <TextField {...p} label="Trainer" placeholder="Select an employee" />}
              />
            </Grid>
            <Grid item xs={12}>
              <TextField label="Course Name" required fullWidth size="small" value={editItem?.trainingName ?? ''} onChange={e => setEditItem(f => ({ ...f!, trainingName: e.target.value }))} />
            </Grid>
            <Grid item xs={12}>
              <Autocomplete
                multiple size="small" options={employees} getOptionLabel={o => `${o.name} (${o.code})`}
                value={employees.filter(e => (editItem?.participantIds ?? []).includes(e.id))}
                onChange={(_, v) => setEditItem(f => ({ ...f!, participantIds: v.map(x => x.id) }))}
                renderInput={p => <TextField {...p} label="Participants" placeholder="Select multiple" />}
              />
            </Grid>
            <Grid item xs={12}>
              <Autocomplete
                multiple freeSolo size="small" options={TAG_OPTIONS}
                value={editItem?.tags ?? []}
                onChange={(_, v) => setEditItem(f => ({ ...f!, tags: v as string[] }))}
                renderTags={(value, getTagProps) => value.map((option, index) => <Chip size="small" color="primary" variant="outlined" label={option} {...getTagProps({ index })} key={option} />)}
                renderInput={p => <TextField {...p} label="Topic Tags" placeholder="Select or type to add" />}
              />
            </Grid>
            <Grid item xs={12} sm={4}>
              <TextField label="Training Date" required type="date" fullWidth size="small" value={editItem?.trainingDate ?? ''} onChange={e => setEditItem(f => ({ ...f!, trainingDate: e.target.value }))} InputLabelProps={{ shrink: true }} />
            </Grid>
            <Grid item xs={6} sm={4}>
              <TextField label="Hours" type="number" inputProps={{ min: 0 }} fullWidth size="small" value={editItem?.hours ?? ''} onChange={e => setEditItem(f => ({ ...f!, hours: e.target.value }))} />
            </Grid>
            <Grid item xs={6} sm={4}>
              <TextField label="Score (%)" type="number" inputProps={{ min: 0, max: 100 }} fullWidth size="small" value={editItem?.score ?? ''} onChange={e => setEditItem(f => ({ ...f!, score: e.target.value }))} />
            </Grid>
            <Grid item xs={12}>
              <TextField label="Details" multiline rows={2} fullWidth size="small" value={editItem?.description ?? ''} onChange={e => setEditItem(f => ({ ...f!, description: e.target.value }))} />
            </Grid>

            {/* Attachments */}
            <Grid item xs={12}>
              <Box display="flex" alignItems="center" gap={1} mb={1}>
                <Button component="label" size="small" variant="outlined" startIcon={uploading ? <CircularProgress size={16} /> : <AttachFile />} disabled={uploading}>
                  Attach files / images
                  <input type="file" hidden multiple onChange={e => handleUpload(e.target.files)} />
                </Button>
                <Typography variant="caption" color="text.secondary">Supports images, PDFs, documents (max 15MB/file)</Typography>
              </Box>
              <Stack spacing={0.5}>
                {(editItem?.attachments ?? []).map((a, i) => (
                  <Box key={i} display="flex" alignItems="center" gap={1} sx={{ bgcolor: 'action.hover', px: 1, py: 0.5, borderRadius: 1 }}>
                    {fileIcon(a.type)}
                    <Link href={a.url} target="_blank" rel="noopener" sx={{ flex: 1, fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.name}</Link>
                    <Tooltip title="Remove file"><IconButton size="small" aria-label={`Remove ${a.name}`} onClick={() => setEditItem(f => ({ ...f!, attachments: (f!.attachments ?? []).filter((_, j) => j !== i) }))}><Close fontSize="small" /></IconButton></Tooltip>
                  </Box>
                ))}
              </Stack>
            </Grid>

            <Grid item xs={12}>
              <FormControlLabel control={<Switch checked={editItem?.passed ?? false} onChange={e => setEditItem(f => ({ ...f!, passed: e.target.checked }))} />} label="Passed" />
            </Grid>
          </Grid>
        </DialogContent>
        <DialogActions>
          <Button onClick={guard(() => setEditItem(null))}>Cancel</Button>
          <Button variant="contained" onClick={save} disabled={!editItem?.trainingName || !editItem?.trainingDate || !editItem?.employeeId || saving || uploading}>Save</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
