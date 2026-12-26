import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  Box, Typography, Paper, Button, TextField, Select, MenuItem, FormControl, InputLabel,
  Grid, Table, TableHead, TableRow, TableCell, TableBody, IconButton, Alert, CircularProgress,
  Divider, Chip, Accordion, AccordionSummary, AccordionDetails, FormHelperText, Tooltip,
} from '@mui/material';
import PageBreadcrumbs from '../components/PageBreadcrumbs';
import { useUnsavedGuard } from '../hooks/useUnsavedGuard';
import { useBackTo } from '../hooks/useBackTo';
import { useDraft } from '../hooks/useDraft';
import { ArrowBack, Add, Delete, AutoAwesome, ExpandMore, Save } from '@mui/icons-material';
import { api, errMsg } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import LoadError from '../components/LoadError';

type FieldErrors = Partial<Record<'employeeId' | 'month' | 'year' | 'kpi', string>>;

const MONTH_TH = ['','January','February','March','April','May','June',
  'July','August','September','October','November','December'];

const DOC_TITLE: Record<string, string> = {
  sva: 'Site Visit Assignment', svr: 'Site Visit Completion Report', mpa: 'Monthly Performance Acknowledgement',
};

interface Employee { id: string; name: string; code: string; position: string; zone?: string }
interface User { id: string; name: string }
interface Agency { id: string; name: string; code: string; province?: string; level?: string }

interface ScheduleRow {
  visitDate: string; visitTime: string; agencyName: string; contactPerson: string;
  province: string; visitType: string; priority: string; note: string;
}

const VISIT_TYPES = ['site_visit','follow_up','training','new_agency'];
const VISIT_TYPE_TH: Record<string, string> = {
  site_visit: 'Site Visit', follow_up: 'Follow-up', training: 'Training', new_agency: 'New Agency',
};
const PRIORITIES = ['high','medium','low'];
const LEVELS = ['VIP','A','B','C','D'];

export default function DocCreatePage() {
  const navigate = useNavigate();
  const { id } = useParams<{ id?: string }>();
  const [searchParams] = useSearchParams();
  useAuth();
  const docType = (searchParams.get('type') ?? 'sva') as 'sva' | 'svr' | 'mpa';
  const isEdit = Boolean(id);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [agencies, setAgencies] = useState<Agency[]>([]);
  const [generating, setGenerating] = useState(false);

  // Form state
  const [form, setForm] = useState({
    employeeId: '', supervisorId: '', closerId: '',
    month: new Date().getMonth() + 1, year: new Date().getFullYear(),
    companyName: 'TTG Holding Co., Ltd.',
    kpiSiteVisit: '', kpiFollowup: '', kpiNewAgency: '', kpiTraining: '', kpiSales: '',
    notes: '',
    declaration: 'I acknowledge the Site Visit work plan and will carry out the assigned plan.',
  });

  // SVA schedule rows
  const [rows, setRows] = useState<ScheduleRow[]>([
    { visitDate: '', visitTime: '09:00', agencyName: '', contactPerson: '', province: '', visitType: 'site_visit', priority: 'medium', note: '' },
  ]);

  // AI generate: selected agencies with levels
  const [selectedAgencies, setSelectedAgencies] = useState<Array<{ id?: string; name: string; province: string; level: string; contactPerson: string }>>([]);
  const [docId, setDocId] = useState<string | null>(null);

  // Unsaved-changes guard (UX-017): snapshot the form when opened / after an existing doc loads.
  const [initial, setInitial] = useState<string | null>(null);
  const current = JSON.stringify({ form, rows });
  useEffect(() => { if (initial === null) setInitial(current); }, [initial, current]);
  const dirty = initial !== null && current !== initial;
  const guard = useUnsavedGuard(dirty && !saving, { page: true });
  const backToDocs = useBackTo('/docs');
  const draftValue = useMemo(() => ({ form, rows }), [form, rows]);
  const draft = useDraft<{ form: typeof form; rows: ScheduleRow[] }>(isEdit ? null : `new-doc-${docType}`, draftValue, !isEdit && dirty);
  const [draftHandled, setDraftHandled] = useState(false);
  const showRestore = !isEdit && !draftHandled && !!draft.saved && !dirty;

  useEffect(() => {
    fetchEmployees();
    fetchUsers();
    fetchAgencies();
    if (isEdit && id) fetchDoc(id);
  }, [id]);

  const fetchEmployees = async () => {
    try { const r = await api.get<{ items: Employee[] }>('/employees?limit=200'); setEmployees(r.data.items ?? []); } catch { /* ignore */ }
  };
  const fetchUsers = async () => {
    try { const r = await api.get<{ items: User[] }>('/users?limit=200'); setUsers(r.data.items ?? []); } catch { /* ignore */ }
  };
  const fetchAgencies = async () => {
    try { const r = await api.get<{ items: Agency[] }>('/agencies?limit=500&status=active'); setAgencies(r.data.items ?? []); } catch { /* ignore */ }
  };
  const fetchDoc = async (docId: string) => {
    setLoadError('');
    try {
      const r = await api.get<{ employeeId: string; supervisorId?: string; closerId?: string; month: number; year: number; companyName: string; kpiSiteVisit?: number; kpiFollowup?: number; kpiNewAgency?: number; kpiTraining?: number; kpiSales?: number; notes?: string; declaration?: string; rows: ScheduleRow[] }>(`/docs/${docId}`);
      const d = r.data;
      setForm({
        employeeId: d.employeeId, supervisorId: d.supervisorId ?? '', closerId: d.closerId ?? '',
        month: d.month, year: d.year, companyName: d.companyName,
        kpiSiteVisit: d.kpiSiteVisit?.toString() ?? '', kpiFollowup: d.kpiFollowup?.toString() ?? '',
        kpiNewAgency: d.kpiNewAgency?.toString() ?? '', kpiTraining: d.kpiTraining?.toString() ?? '',
        kpiSales: d.kpiSales?.toString() ?? '', notes: d.notes ?? '', declaration: d.declaration ?? '',
      });
      if (d.rows?.length) setRows(d.rows as ScheduleRow[]);
      setInitial(null); // re-snapshot the loaded document as the clean state
    } catch (e) { setLoadError(errMsg(e)); }
  };

  const setF = (k: string, v: string | number) => {
    setForm(p => ({ ...p, [k]: v }));
    const fk = (k.startsWith('kpi') ? 'kpi' : k) as keyof FieldErrors;
    if (fieldErrors[fk]) setFieldErrors(fe => ({ ...fe, [fk]: undefined }));
  };

  const addRow = () => setRows(p => [...p, { visitDate: '', visitTime: '09:00', agencyName: '', contactPerson: '', province: '', visitType: 'site_visit', priority: 'medium', note: '' }]);
  const removeRow = (i: number) => setRows(p => p.filter((_, idx) => idx !== i));
  const setRow = (i: number, k: string, v: string) => setRows(p => p.map((r, idx) => idx === i ? { ...r, [k]: v } : r));

  const handleSubmit = async () => {
    if (saving) return;
    const fe: FieldErrors = {};
    if (!form.employeeId) fe.employeeId = 'Choose the employee this document is for';
    if (!form.month) fe.month = 'Choose the month';
    const yr = Number(form.year);
    if (!form.year || !Number.isInteger(yr) || yr < 2000 || yr > 2100) fe.year = 'Enter a 4-digit year (e.g. 2026)';
    if ([form.kpiSiteVisit, form.kpiFollowup, form.kpiNewAgency, form.kpiTraining, form.kpiSales].some(v => v !== '' && Number(v) < 0)) {
      fe.kpi = 'KPI targets cannot be negative';
    }
    setFieldErrors(fe);
    if (Object.keys(fe).length) { setError(''); return; }
    setSaving(true); setError('');
    try {
      const payload = {
        docType, ...form,
        month: Number(form.month), year: Number(form.year),
        kpiSiteVisit: form.kpiSiteVisit ? Number(form.kpiSiteVisit) : undefined,
        kpiFollowup: form.kpiFollowup ? Number(form.kpiFollowup) : undefined,
        kpiNewAgency: form.kpiNewAgency ? Number(form.kpiNewAgency) : undefined,
        kpiTraining: form.kpiTraining ? Number(form.kpiTraining) : undefined,
        kpiSales: form.kpiSales ? Number(form.kpiSales) : undefined,
        supervisorId: form.supervisorId || undefined,
        closerId: form.closerId || undefined,
      } as Record<string, unknown>;
      let newId: string;
      if (isEdit && id) {
        await api.patch(`/docs/${id}`, payload);
        newId = id;
      } else {
        const r = await api.post<{ id: string }>('/docs', payload);
        newId = r.data.id;
        draft.clear();
        setDocId(newId);
        // Add SVA schedule rows
        if (docType === 'sva') {
          for (const row of rows.filter(r => r.agencyName)) {
            await api.post(`/docs/${newId}/rows`, { rowType: 'schedule', ...row });
          }
        }
      }
      // the form gives way to what it made: Back from the document goes where the form was opened from
      navigate(`/docs/${newId}`, { replace: true });
    } catch (e) { setError(errMsg(e)); }
    finally { setSaving(false); }
  };

  const addAgency = (ag: Agency) => {
    if (!selectedAgencies.find(a => a.id === ag.id)) {
      setSelectedAgencies(p => [...p, { id: ag.id, name: ag.name, province: ag.province ?? '', level: ag.level ?? 'C', contactPerson: '' }]);
    }
  };

  const generateSchedule = async () => {
    if (!docId && !isEdit) { setError('Please save the document first before generating a schedule'); return; }
    if (!selectedAgencies.length) { setError('Please select at least one Agency'); return; }
    setGenerating(true);
    try {
      const targetId = docId ?? id!;
      await api.post(`/docs/${targetId}/generate-schedule`, { agencies: selectedAgencies });
      navigate(`/docs/${targetId}`, { replace: true });
    } catch (e) { setError(errMsg(e)); }
    finally { setGenerating(false); }
  };

  return (
    <Box p={3} maxWidth={960} mx="auto">
      <PageBreadcrumbs items={[{ label: 'Signed Forms', to: '/docs' }, { label: isEdit ? `Edit ${DOC_TITLE[docType]}` : `New ${DOC_TITLE[docType]}` }]} />
      <Box display="flex" alignItems="center" gap={1} mb={3}>
        <Tooltip title="Back to Signed Forms">
          <IconButton aria-label="Back to Signed Forms" onClick={guard(backToDocs)}><ArrowBack /></IconButton>
        </Tooltip>
        <Box>
          <Typography variant="h5" fontWeight={700}>{isEdit ? 'Edit' : 'Create'} {DOC_TITLE[docType]}</Typography>
          <Chip label={docType.toUpperCase()} size="small" variant="outlined" sx={{ mt: 0.5 }} />
        </Box>
      </Box>

      {showRestore && (
        <Alert severity="info" sx={{ mb: 2 }}
          action={<>
            <Button color="inherit" size="small" onClick={() => { if (draft.saved) { setForm((f) => ({ ...f, ...draft.saved!.form })); if (draft.saved.rows?.length) setRows(draft.saved.rows); } setDraftHandled(true); }}>Restore</Button>
            <Button color="inherit" size="small" onClick={() => { draft.clear(); setDraftHandled(true); }}>Discard</Button>
          </>}>
          You have an unsaved document draft from before.
        </Alert>
      )}
      {loadError && id && <LoadError what="this document" error={loadError} onRetry={() => fetchDoc(id)} />}
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}

      {/* Basic Info */}
      <Paper sx={{ p: 3, mb: 2 }}>
        <Typography variant="subtitle1" fontWeight={700} mb={2}>Document Information</Typography>
        <Grid container spacing={2}>
          <Grid item xs={12} sm={6}>
            <TextField label="Company" value={form.companyName} onChange={e => setF('companyName', e.target.value)} fullWidth />
          </Grid>
          <Grid item xs={6} sm={3}>
            <FormControl fullWidth required error={!!fieldErrors.month}>
              <InputLabel>Month</InputLabel>
              <Select value={form.month} label="Month" onChange={e => setF('month', e.target.value as number)}>
                {MONTH_TH.slice(1).map((m, i) => <MenuItem key={i + 1} value={i + 1}>{m}</MenuItem>)}
              </Select>
              {fieldErrors.month && <FormHelperText>{fieldErrors.month}</FormHelperText>}
            </FormControl>
          </Grid>
          <Grid item xs={6} sm={3}>
            <TextField label="Year" type="number" value={form.year} onChange={e => setF('year', e.target.value)} fullWidth required
              inputProps={{ min: 2000, max: 2100 }} error={!!fieldErrors.year} helperText={fieldErrors.year} />
          </Grid>
          <Grid item xs={12} sm={4}>
            <FormControl fullWidth required error={!!fieldErrors.employeeId}>
              <InputLabel>Employee</InputLabel>
              <Select value={form.employeeId} label="Employee" onChange={e => setF('employeeId', e.target.value as string)}>
                {employees.map(e => <MenuItem key={e.id} value={e.id}>{e.name} ({e.code})</MenuItem>)}
              </Select>
              {fieldErrors.employeeId && <FormHelperText>{fieldErrors.employeeId}</FormHelperText>}
            </FormControl>
          </Grid>
          <Grid item xs={12} sm={4}>
            <FormControl fullWidth>
              <InputLabel>Supervisor</InputLabel>
              <Select value={form.supervisorId} label="Supervisor" onChange={e => setF('supervisorId', e.target.value as string)}>
                <MenuItem value="">— Not specified —</MenuItem>
                {users.map(u => <MenuItem key={u.id} value={u.id}>{u.name}</MenuItem>)}
              </Select>
            </FormControl>
          </Grid>
          <Grid item xs={12} sm={4}>
            <FormControl fullWidth>
              <InputLabel>Closer</InputLabel>
              <Select value={form.closerId} label="Closer" onChange={e => setF('closerId', e.target.value as string)}>
                <MenuItem value="">— Not specified —</MenuItem>
                {users.map(u => <MenuItem key={u.id} value={u.id}>{u.name}</MenuItem>)}
              </Select>
            </FormControl>
          </Grid>
        </Grid>
      </Paper>

      {/* KPI */}
      <Paper sx={{ p: 3, mb: 2 }}>
        <Typography variant="subtitle1" fontWeight={700} mb={2}>Monthly KPI</Typography>
        <Grid container spacing={2}>
          {[['kpiSiteVisit','Site Visit (times)'],['kpiFollowup','Follow-up (times)'],
            ['kpiNewAgency','New Agency (count)'],['kpiTraining','Training (times)'],['kpiSales','Sales Target (THB)']].map(([k,l]) => (
            <Grid item xs={6} sm={4} md={2.4} key={k}>
              <TextField label={l} type="number" value={(form as Record<string,unknown>)[k] as string} onChange={e => setF(k, e.target.value)} fullWidth size="small"
                inputProps={{ min: 0 }} error={!!fieldErrors.kpi && Number((form as Record<string,unknown>)[k]) < 0} />
            </Grid>
          ))}
        </Grid>
        {fieldErrors.kpi && <FormHelperText error sx={{ mt: 1 }}>{fieldErrors.kpi}</FormHelperText>}
      </Paper>

      {/* SVA: Schedule */}
      {docType === 'sva' && (
        <Paper sx={{ p: 3, mb: 2 }}>
          <Box display="flex" justifyContent="space-between" alignItems="center" mb={2}>
            <Typography variant="subtitle1" fontWeight={700}>Schedule Plan</Typography>
            <Box display="flex" gap={1}>
              <Button size="small" startIcon={<Add />} onClick={addRow}>Add Row</Button>
            </Box>
          </Box>
          <Box sx={{ overflowX: 'auto' }}>
            <Table size="small">
              <TableHead>
                <TableRow sx={{ bgcolor: 'action.hover' }}>
                  {['Date','Time','Agency','Contact Person','Province','Type','Priority','Notes',''].map(h => (
                    <TableCell key={h} sx={{ fontWeight: 600, whiteSpace: 'nowrap' }}>{h}</TableCell>
                  ))}
                </TableRow>
              </TableHead>
              <TableBody>
                {rows.map((row, i) => (
                  <TableRow key={i}>
                    <TableCell><TextField size="small" type="date" value={row.visitDate} onChange={e => setRow(i,'visitDate',e.target.value)} sx={{ width: 130 }} InputLabelProps={{ shrink: true }} /></TableCell>
                    <TableCell><TextField size="small" type="time" value={row.visitTime} onChange={e => setRow(i,'visitTime',e.target.value)} sx={{ width: 100 }} /></TableCell>
                    <TableCell><TextField size="small" value={row.agencyName} onChange={e => setRow(i,'agencyName',e.target.value)} sx={{ width: 140 }} /></TableCell>
                    <TableCell><TextField size="small" value={row.contactPerson} onChange={e => setRow(i,'contactPerson',e.target.value)} sx={{ width: 120 }} /></TableCell>
                    <TableCell><TextField size="small" value={row.province} onChange={e => setRow(i,'province',e.target.value)} sx={{ width: 110 }} /></TableCell>
                    <TableCell>
                      <Select size="small" value={row.visitType} onChange={e => setRow(i,'visitType',e.target.value)} sx={{ width: 120 }}>
                        {VISIT_TYPES.map(t => <MenuItem key={t} value={t}>{VISIT_TYPE_TH[t]}</MenuItem>)}
                      </Select>
                    </TableCell>
                    <TableCell>
                      <Select size="small" value={row.priority} onChange={e => setRow(i,'priority',e.target.value)} sx={{ width: 100 }}>
                        {PRIORITIES.map(p => <MenuItem key={p} value={p}>{p}</MenuItem>)}
                      </Select>
                    </TableCell>
                    <TableCell><TextField size="small" value={row.note} onChange={e => setRow(i,'note',e.target.value)} sx={{ width: 120 }} /></TableCell>
                    <TableCell><IconButton size="small" aria-label={`Remove schedule row ${i + 1}`} title="Remove row" onClick={() => removeRow(i)} disabled={rows.length === 1}><Delete fontSize="small" /></IconButton></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Box>

          {/* AI Generate Section */}
          <Divider sx={{ my: 3 }} />
          <Accordion variant="outlined">
            <AccordionSummary expandIcon={<ExpandMore />}>
              <Box display="flex" alignItems="center" gap={1}>
                <AutoAwesome sx={{ color: '#7C3AED' }} />
                <Typography fontWeight={600}>AI Schedule Generator — Select agencies and let the system build the schedule</Typography>
              </Box>
            </AccordionSummary>
            <AccordionDetails>
              <Box mb={2}>
                <Typography variant="body2" color="text.secondary" mb={1}>Select agencies to visit:</Typography>
                <Box display="flex" flexWrap="wrap" gap={1} mb={2}>
                  {agencies.slice(0, 50).map(ag => (
                    <Chip key={ag.id} label={`${ag.name} (${ag.level ?? 'C'})`} size="small"
                      onClick={() => addAgency(ag)}
                      color={selectedAgencies.find(a => a.id === ag.id) ? 'primary' : 'default'}
                      variant={selectedAgencies.find(a => a.id === ag.id) ? 'filled' : 'outlined'} />
                  ))}
                </Box>
                {selectedAgencies.length > 0 && (
                  <Box mb={2}>
                    <Typography variant="body2" mb={1} fontWeight={600}>Selected Agencies ({selectedAgencies.length}):</Typography>
                    {selectedAgencies.map((ag, i) => (
                      <Box key={i} display="flex" gap={1} mb={0.5} alignItems="center">
                        <Typography variant="body2" sx={{ minWidth: 160 }}>{ag.name}</Typography>
                        <Select size="small" value={ag.level} sx={{ width: 80 }} onChange={e => setSelectedAgencies(p => p.map((a, idx) => idx === i ? { ...a, level: e.target.value } : a))}>
                          {LEVELS.map(l => <MenuItem key={l} value={l}>{l}</MenuItem>)}
                        </Select>
                        <TextField size="small" placeholder="Province" value={ag.province} onChange={e => setSelectedAgencies(p => p.map((a, idx) => idx === i ? { ...a, province: e.target.value } : a))} sx={{ width: 120 }} />
                        <Tooltip title={`Remove ${ag.name}`}>
                          <IconButton size="small" aria-label={`Remove ${ag.name}`} onClick={() => setSelectedAgencies(p => p.filter((_, idx) => idx !== i))}><Delete fontSize="small" /></IconButton>
                        </Tooltip>
                      </Box>
                    ))}
                  </Box>
                )}
                <Button variant="contained" startIcon={generating ? <CircularProgress size={16} color="inherit" /> : <AutoAwesome />}
                  onClick={generateSchedule} disabled={generating || !selectedAgencies.length}
                  sx={{ bgcolor: '#7C3AED', '&:hover': { bgcolor: '#6D28D9' } }}>
                  {generating ? 'Generating...' : 'AI Generate Schedule'}
                </Button>
              </Box>
            </AccordionDetails>
          </Accordion>
        </Paper>
      )}

      {/* Notes & Declaration */}
      <Paper sx={{ p: 3, mb: 2 }}>
        <Typography variant="subtitle1" fontWeight={700} mb={2}>Notes & Declaration</Typography>
        <Grid container spacing={2}>
          <Grid item xs={12}>
            <TextField label="Notes" value={form.notes} onChange={e => setF('notes', e.target.value)} fullWidth multiline rows={3} />
          </Grid>
          <Grid item xs={12}>
            <TextField label="Declaration Text" value={form.declaration} onChange={e => setF('declaration', e.target.value)} fullWidth multiline rows={2} />
          </Grid>
        </Grid>
      </Paper>

      {/* Actions */}
      <Box display="flex" gap={2} justifyContent="flex-end">
        <Button variant="outlined" onClick={guard(() => navigate('/docs'))}>Cancel</Button>
        <Button variant="contained" startIcon={saving ? <CircularProgress size={16} color="inherit" /> : <Save />} onClick={handleSubmit} disabled={saving}>
          {saving ? 'Saving...' : 'Save'}
        </Button>
      </Box>
    </Box>
  );
}
