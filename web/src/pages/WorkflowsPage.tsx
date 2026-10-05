import { useEffect, useState } from 'react';
import {
  Box, Typography, Paper, Stack, Button, Tabs, Tab, Chip, Dialog, DialogTitle,
  DialogContent, DialogActions, TextField, Select, MenuItem, FormControl, InputLabel,
  IconButton, Table, TableHead, TableRow, TableCell, TableBody, LinearProgress,
  Alert, Divider, Tooltip, useMediaQuery,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/Delete';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import AccountTreeIcon from '@mui/icons-material/AccountTree';
import { api, errMsg } from '../api/client';
import { statusColor } from '../utils/status';
import { formatDate } from '../utils/format';
import EmptyState from '../components/EmptyState';
import SearchField, { NoMatchRow, useTextFilter } from '../components/SearchField';
import LoadError from '../components/LoadError';
import { ListSkeleton, TableSkeleton } from '../components/Skeletons';
import { usePagination } from '../hooks/usePagination';
import TablePager from '../components/TablePager';
import { useDraft } from '../hooks/useDraft';

interface Step { title: string; tag?: string; offsetDays?: number; description?: string }
interface Template { id: string; name: string; description?: string; category?: string; steps: Step[] }
interface WfTask { id: string; title: string; status: string; tag?: string; dueDate?: string; workflowStep?: number }
interface Instance { id: string; name: string; entityType?: string; entityId?: string; status: string; currentStep: number; totalSteps: number; assignedToId?: string; createdAt: string; tasks: WfTask[] }
interface Emp { id: string; name: string; code: string }

type TplForm = { name: string; category: string; description: string; steps: Step[] };
const EMPTY_TPL: TplForm = { name: '', category: 'general', description: '', steps: [{ title: '', tag: '', offsetDays: 0 }] };

const TAGS = ['', 'call', 'visit', 'orientation', 'customer', 'followup', 'followup_hold', 'delivery', 'event', 'other'];
const CATEGORIES = ['general', 'agency', 'customer', 'onboarding', 'appointment'];

export default function WorkflowsPage() {
  const isMobile = useMediaQuery('(max-width:600px)');
  const [tab, setTab] = useState(0);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [instances, setInstances] = useState<Instance[]>([]);
  const [employees, setEmployees] = useState<Emp[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [saving, setSaving] = useState(false);
  const [dialogError, setDialogError] = useState('');

  // template editor
  const [tplOpen, setTplOpen] = useState(false);
  const [tplForm, setTplForm] = useState<TplForm>({ ...EMPTY_TPL });
  const tplDirty = JSON.stringify(tplForm) !== JSON.stringify(EMPTY_TPL);
  // No close guard: the template form survives closing the dialog; the draft covers refresh/navigation loss.
  const tplDraft = useDraft<TplForm>('new-workflow-template', tplForm, tplOpen);
  const [tplDraftHandled, setTplDraftHandled] = useState(false);
  const showTplRestore = tplOpen && !tplDraftHandled && !!tplDraft.saved && !tplDirty;

  // run dialog
  const [runOpen, setRunOpen] = useState(false);
  const [runTpl, setRunTpl] = useState<Template | null>(null);
  const [runForm, setRunForm] = useState<{ assignedToId: string; entityType: string; entityId: string; name: string }>({ assignedToId: '', entityType: 'general', entityId: '', name: '' });

  const load = async () => {
    setLoadError('');
    try {
      const [t, i, e] = await Promise.all([
        api.get<Template[]>('/workflows/templates'),
        api.get<Instance[]>('/workflows/instances'),
        api.get<Emp[]>('/employees'),
      ]);
      setTemplates(t.data ?? []);
      setInstances(i.data ?? []);
      setEmployees(e.data ?? []);
    } catch (err) { setLoadError(errMsg(err)); }
    finally { setLoading(false); }
  };
  useEffect(() => { load(); }, []);

  const empName = (id?: string) => employees.find(e => e.id === id)?.name ?? '—';

  // Each tab searches its own list: a single box would have to mean different things depending on
  // which tab is open. Both filter before paging.
  const tplFilter = useTextFilter<Template>(
    (t) => [t.name, t.description, t.category, ...t.steps.map((st) => st.title)],
  );
  const shownTemplates = tplFilter.filter(templates);

  const instFilter = useTextFilter<Instance>(
    (i) => [i.name, i.entityType, i.status, empName(i.assignedToId), ...i.tasks.map((tk) => tk.title)],
  );
  const shownInstances = instFilter.filter(instances);
  const instPg = usePagination(shownInstances, 'workflows.instances');

  const saveTemplate = async () => {
    if (saving) return;
    if (tplForm.steps.some(s => (s.offsetDays ?? 0) < 0)) { setDialogError('Step day offsets cannot be negative'); return; }
    setSaving(true); setDialogError('');
    try {
      await api.post('/workflows/templates', { ...tplForm, steps: tplForm.steps.filter(s => s.title.trim()) });
      setTplOpen(false);
      setTplForm({ ...EMPTY_TPL });
      tplDraft.clear();
      load();
    } catch (err) { setDialogError(errMsg(err)); }
    finally { setSaving(false); }
  };

  const runWorkflow = async () => {
    if (!runTpl || !runForm.assignedToId || saving) return;
    setSaving(true); setDialogError('');
    try {
      await api.post('/workflows/instances', {
        templateId: runTpl.id,
        name: runForm.name || runTpl.name,
        assignedToId: runForm.assignedToId,
        entityType: runForm.entityType,
        entityId: runForm.entityId || undefined,
      });
      setRunOpen(false);
      setTab(1);
      load();
    } catch (err) { setDialogError(errMsg(err)); }
    finally { setSaving(false); }
  };

  return (
    <Box>
      <Stack direction="row" alignItems="center" spacing={1} mb={2}>
        <AccountTreeIcon color="primary" />
        <Typography variant="h5" fontWeight={800}>Workflow / Task Automation</Typography>
      </Stack>
      {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError('')}>{error}</Alert>}
      {loadError && <LoadError what="workflows" error={loadError} onRetry={load} />}

      <Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ mb: 2 }}>
        <Tab label={`Templates (${templates.length})`} />
        <Tab label={`Active Workflows (${instances.filter(i => i.status === 'active').length})`} />
      </Tabs>

      {tab === 0 && !loadError && (
        <Box>
          <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 2 }} flexWrap="wrap" useFlexGap>
            <Button variant="contained" startIcon={<AddIcon />} onClick={() => { setDialogError(''); setTplOpen(true); }}>Create Template</Button>
            <Box flexGrow={1} />
            <SearchField value={tplFilter.query} onChange={tplFilter.setQuery}
              placeholder="Search template, category or step" width={300} />
            {tplFilter.active && (
              <Typography variant="caption" color="text.secondary">
                {shownTemplates.length} of {templates.length}
              </Typography>
            )}
          </Stack>
          <Stack spacing={1.5}>
            {loading && <Paper><ListSkeleton rows={3} /></Paper>}
            {!loading && templates.length === 0 && (
              <Paper>
                <EmptyState title="No templates yet" message="Create an automated workflow (e.g. Visit → Call → Orientation → Close deal)."
                  createLabel="Create Template" onCreate={() => { setDialogError(''); setTplOpen(true); }} />
              </Paper>
            )}
            {!loading && templates.length > 0 && shownTemplates.length === 0 && (
              <Paper>
                <EmptyState title={`No template matches “${tplFilter.query}”`}
                  message="The search looks at the template name, its description, its category and the title of every step." />
              </Paper>
            )}
            {shownTemplates.map(t => (
              <Paper key={t.id} sx={{ p: 2 }}>
                <Stack direction="row" justifyContent="space-between" alignItems="center">
                  <Box>
                    <Stack direction="row" spacing={1} alignItems="center">
                      <Typography fontWeight={700}>{t.name}</Typography>
                      {t.category && <Chip size="small" label={t.category} variant="outlined" />}
                      <Chip size="small" label={`${t.steps.length} steps`} color="primary" />
                    </Stack>
                    {t.description && <Typography variant="body2" color="text.secondary">{t.description}</Typography>}
                    <Stack direction="row" spacing={0.5} mt={1} flexWrap="wrap" useFlexGap>
                      {t.steps.map((s, i) => (
                        <Chip key={i} size="small" variant="outlined"
                          label={`${i + 1}. ${s.title}${s.tag ? ` [${s.tag}]` : ''}${s.offsetDays ? ` +${s.offsetDays}d` : ''}`} />
                      ))}
                    </Stack>
                  </Box>
                  <Button variant="outlined" startIcon={<PlayArrowIcon />} onClick={() => { setRunTpl(t); setRunForm({ assignedToId: '', entityType: t.category ?? 'general', entityId: '', name: t.name }); setDialogError(''); setRunOpen(true); }}>Run</Button>
                </Stack>
              </Paper>
            ))}
          </Stack>
        </Box>
      )}

      {tab === 1 && !loadError && (<>
        <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1.5 }} flexWrap="wrap" useFlexGap>
          <SearchField value={instFilter.query} onChange={instFilter.setQuery}
            placeholder="Search workflow, assignee, entity or step" width={320} />
          {instFilter.active && (
            <Typography variant="caption" color="text.secondary">
              {shownInstances.length} of {instances.length}
            </Typography>
          )}
        </Stack>
        {isMobile ? (
        <Stack spacing={1}>
          {loading && <Paper variant="outlined"><ListSkeleton rows={4} /></Paper>}
          {!loading && instances.length === 0 && (
            <Paper variant="outlined">
              <EmptyState title="No active workflows yet" message="Run a template from the Templates tab to start one." />
            </Paper>
          )}
          {!loading && instances.length > 0 && shownInstances.length === 0 && (
            <Paper variant="outlined">
              <EmptyState title={`No workflow matches “${instFilter.query}”`}
                message="The search looks at the workflow name, its assignee, its entity, its status and the title of every step." />
            </Paper>
          )}
          {instPg.pageRows.map(inst => (
            <Paper key={inst.id} variant="outlined" sx={{ p: 1.5 }}>
              <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1}>
                <Typography fontWeight={700}>{inst.name}</Typography>
                <Chip size="small" label={inst.status} color={statusColor(inst.status)} />
              </Stack>
              <Stack spacing={0.75} sx={{ mt: 1 }}>
                <Typography variant="caption" color="text.secondary">Assignee: <Box component="span" sx={{ color: 'text.primary' }}>{empName(inst.assignedToId)}</Box></Typography>
                <Typography variant="caption" color="text.secondary">Entity: <Box component="span" sx={{ color: 'text.primary' }}>{inst.entityType ?? '—'}</Box></Typography>
                <Box>
                  <Typography variant="caption" color="text.secondary" display="block">Progress</Typography>
                  <Stack direction="row" alignItems="center" spacing={1}>
                    <LinearProgress variant="determinate" value={inst.totalSteps ? (inst.currentStep / inst.totalSteps) * 100 : 0} sx={{ flex: 1, height: 6, borderRadius: 3 }} />
                    <Typography variant="caption">{inst.currentStep}/{inst.totalSteps}</Typography>
                  </Stack>
                </Box>
                <Box>
                  <Typography variant="caption" color="text.secondary" display="block">Step</Typography>
                  <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
                    {inst.tasks.map(tk => (
                      <Tooltip key={tk.id} title={tk.dueDate ? `Due ${formatDate(tk.dueDate)}` : ''}>
                        <Chip size="small" label={`${(tk.workflowStep ?? 0) + 1}. ${tk.title}`}
                          color={statusColor(tk.status)}
                          variant={tk.status === 'done' ? 'filled' : 'outlined'} />
                      </Tooltip>
                    ))}
                  </Stack>
                </Box>
              </Stack>
            </Paper>
          ))}
          <TablePager {...instPg.pager} />
        </Stack>
      ) : (
        <Paper sx={{ overflowX: 'auto' }}>
          <Table size="small">
            <TableHead>
              <TableRow sx={{ '& th': { fontWeight: 700 } }}>
                <TableCell>Workflow</TableCell>
                <TableCell>Assignee</TableCell>
                <TableCell>Entity</TableCell>
                <TableCell sx={{ width: 200 }}>Progress</TableCell>
                <TableCell>Step</TableCell>
                <TableCell>Status</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {loading && <TableSkeleton cols={6} rows={4} />}
              {!loading && instances.length === 0 && (
                <TableRow><TableCell colSpan={6} sx={{ p: 0 }}>
                  <EmptyState title="No active workflows yet" message="Run a template from the Templates tab to start one." />
                </TableCell></TableRow>
              )}
              {!loading && instances.length > 0 && shownInstances.length === 0 && (
                <NoMatchRow query={instFilter.query} cols={6} what="workflow"
                  onClear={() => instFilter.setQuery('')} />
              )}
              {instPg.pageRows.map(inst => (
                <TableRow key={inst.id} hover>
                  <TableCell><Typography fontWeight={600}>{inst.name}</Typography></TableCell>
                  <TableCell>{empName(inst.assignedToId)}</TableCell>
                  <TableCell>{inst.entityType ?? '—'}</TableCell>
                  <TableCell>
                    <Stack direction="row" alignItems="center" spacing={1}>
                      <LinearProgress variant="determinate" value={inst.totalSteps ? (inst.currentStep / inst.totalSteps) * 100 : 0} sx={{ flex: 1, height: 6, borderRadius: 3 }} />
                      <Typography variant="caption">{inst.currentStep}/{inst.totalSteps}</Typography>
                    </Stack>
                  </TableCell>
                  <TableCell>
                    <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
                      {inst.tasks.map(tk => (
                        <Tooltip key={tk.id} title={tk.dueDate ? `Due ${formatDate(tk.dueDate)}` : ''}>
                          <Chip size="small" label={`${(tk.workflowStep ?? 0) + 1}. ${tk.title}`}
                            color={statusColor(tk.status)}
                            variant={tk.status === 'done' ? 'filled' : 'outlined'} />
                        </Tooltip>
                      ))}
                    </Stack>
                  </TableCell>
                  <TableCell><Chip size="small" label={inst.status} color={statusColor(inst.status)} /></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <TablePager {...instPg.pager} />
        </Paper>
      )}</>)}

      {/* Template editor */}
      <Dialog open={tplOpen} onClose={() => setTplOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>Create Workflow Template</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            {showTplRestore && (
              <Alert severity="info"
                action={<>
                  <Button color="inherit" size="small" onClick={() => { if (tplDraft.saved) setTplForm({ ...EMPTY_TPL, ...tplDraft.saved }); setTplDraftHandled(true); }}>Restore</Button>
                  <Button color="inherit" size="small" onClick={() => { tplDraft.clear(); setTplDraftHandled(true); }}>Discard</Button>
                </>}>
                You have an unsaved template draft from before.
              </Alert>
            )}
            {dialogError && <Alert severity="error">{dialogError}</Alert>}
            <TextField label="Template name" required value={tplForm.name} onChange={e => setTplForm({ ...tplForm, name: e.target.value })} fullWidth />
            <FormControl fullWidth size="small">
              <InputLabel>Category</InputLabel>
              <Select value={tplForm.category} label="Category" onChange={e => setTplForm({ ...tplForm, category: e.target.value })}>
                {CATEGORIES.map(c => <MenuItem key={c} value={c}>{c}</MenuItem>)}
              </Select>
            </FormControl>
            <TextField label="Description" value={tplForm.description} onChange={e => setTplForm({ ...tplForm, description: e.target.value })} fullWidth />
            <Divider>Steps (when one step is completed, the system automatically creates the next step)</Divider>
            {tplForm.steps.map((s, i) => (
              <Stack key={i} direction="row" spacing={1} alignItems="center">
                <Typography variant="caption" sx={{ minWidth: 18 }}>{i + 1}.</Typography>
                <TextField size="small" label="Task name" value={s.title} onChange={e => { const st = [...tplForm.steps]; st[i] = { ...st[i], title: e.target.value }; setTplForm({ ...tplForm, steps: st }); }} sx={{ flex: 1 }} />
                <FormControl size="small" sx={{ width: 130 }}>
                  <InputLabel>tag</InputLabel>
                  <Select value={s.tag ?? ''} label="tag" onChange={e => { const st = [...tplForm.steps]; st[i] = { ...st[i], tag: e.target.value }; setTplForm({ ...tplForm, steps: st }); }}>
                    {TAGS.map(t => <MenuItem key={t} value={t}>{t || '—'}</MenuItem>)}
                  </Select>
                </FormControl>
                <TextField size="small" label="+days" type="number" inputProps={{ min: 0 }} value={s.offsetDays ?? 0} onChange={e => { const st = [...tplForm.steps]; st[i] = { ...st[i], offsetDays: Number(e.target.value) }; setTplForm({ ...tplForm, steps: st }); }} sx={{ width: 80 }} />
                <Tooltip title="Remove step"><IconButton size="small" aria-label={`Remove step ${i + 1}`} onClick={() => setTplForm({ ...tplForm, steps: tplForm.steps.filter((_, j) => j !== i) })}><DeleteIcon fontSize="small" /></IconButton></Tooltip>
              </Stack>
            ))}
            <Button size="small" startIcon={<AddIcon />} onClick={() => setTplForm({ ...tplForm, steps: [...tplForm.steps, { title: '', tag: '', offsetDays: 0 }] })}>Add step</Button>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setTplOpen(false)}>Cancel</Button>
          <Button variant="contained" onClick={saveTemplate} disabled={saving || !tplForm.name.trim() || !tplForm.steps.some(s => s.title.trim())}>Save</Button>
        </DialogActions>
      </Dialog>

      {/* Run workflow */}
      <Dialog open={runOpen} onClose={() => setRunOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>Start Workflow: {runTpl?.name}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            {dialogError && <Alert severity="error">{dialogError}</Alert>}
            <TextField label="Name (e.g. customer/agency name)" value={runForm.name} onChange={e => setRunForm({ ...runForm, name: e.target.value })} fullWidth />
            <FormControl fullWidth size="small" required>
              <InputLabel>Assign to</InputLabel>
              <Select value={runForm.assignedToId} label="Assign to" onChange={e => setRunForm({ ...runForm, assignedToId: e.target.value })}>
                {employees.map(e => <MenuItem key={e.id} value={e.id}>{e.name} ({e.code})</MenuItem>)}
              </Select>
            </FormControl>
            <Alert severity="info">The first step is created immediately and the assignee is notified. Subsequent steps are created automatically once the previous one is completed.</Alert>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setRunOpen(false)}>Cancel</Button>
          <Button variant="contained" onClick={runWorkflow} disabled={!runForm.assignedToId || saving}>Start Workflow</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
