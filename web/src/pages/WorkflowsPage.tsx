import { useEffect, useState } from 'react';
import {
  Box, Typography, Paper, Stack, Button, Tabs, Tab, Chip, Dialog, DialogTitle,
  DialogContent, DialogActions, TextField, Select, MenuItem, FormControl, InputLabel,
  IconButton, Table, TableHead, TableRow, TableCell, TableBody, LinearProgress,
  Alert, Divider, Tooltip, useMediaQuery, FormControlLabel, Switch,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/Delete';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import AccountTreeIcon from '@mui/icons-material/AccountTree';
import SaveAsIcon from '@mui/icons-material/SaveAs';
import PlaylistAddCheckIcon from '@mui/icons-material/PlaylistAddCheck';
import { api, errMsg } from '../api/client';
import { statusColor } from '../utils/status';
import { formatDate } from '../utils/format';
import EmptyState from '../components/EmptyState';
import SearchField, { NoMatchRow, useTextFilter } from '../components/SearchField';
import LoadError from '../components/LoadError';
import { ListSkeleton, TableSkeleton } from '../components/Skeletons';
import { usePagination } from '../hooks/usePagination';
import { usePageState } from '../hooks/usePageState';
import TablePager from '../components/TablePager';
import { useDraft } from '../hooks/useDraft';
import StaffName from '../components/StaffName';
import WorkflowStartFields, { EMPTY_START, SUBJECT_LABEL, StartForm, startPayload } from '../components/workflow/WorkflowStartFields';
import SubtaskRowsEditor from '../components/workflow/SubtaskRowsEditor';
import {
  EMPTY_SUBTASK, StaffOption, SubtaskRow, isMainTask, mainTaskPayload, rowsToSend, subtaskProblem, subtaskRowsFromSteps,
  subtasksSelfOnly,
} from '../utils/workflowStart';
import { businessToday } from '../utils/today';
import { useAuth } from '../auth/AuthContext';
import { ADMIN_ROLES, can } from '../auth/roleAccess';
import { TASK_TYPES } from '../utils/taskTypes';
import TaskQuickUpdate from '../components/task/TaskQuickUpdate';

// owner 'role' = people holding assigneeRole; otherwise the staff tagged when the workflow starts
interface Step { title: string; tag?: string; offsetDays?: number; description?: string; owner?: 'tagged' | 'role'; assigneeRole?: string }
interface Template { id: string; name: string; description?: string; category?: string; steps: Step[] }
interface WfTask { id: string; title: string; status: string; tag?: string; dueDate?: string; dueTime?: string | null; workflowStep?: number; assignedToId?: string; assigneeIds?: string[] }
interface Instance {
  id: string; name: string; entityType?: string; entityId?: string; status: string; currentStep: number; totalSteps: number;
  assignedToId?: string; assigneeIds?: string[]; createdAt: string; tasks: WfTask[];
  subject?: { type: string; id: string; name: string | null } | null;
  agency?: { id: string; name: string | null; code: string | null } | null;
  /** A main task's steps carry their own date and person (utils/workflowStart.ts isMainTask). */
  steps?: unknown;
}
interface Emp { id: string; name: string; code: string; isActive?: boolean }

type TplForm = { name: string; category: string; description: string; steps: Step[] };
const EMPTY_TPL: TplForm = { name: '', category: 'general', description: '', steps: [{ title: '', tag: '', offsetDays: 0 }] };

const CATEGORIES = ['general', 'agency', 'customer', 'onboarding', 'appointment'];
// who does a step: '' = the tagged staff; otherwise a role (server list: workflow-step-owner.rules.ts)
const STEP_ROLES: [string, string][] = [['manager', 'Manager'], ['closer', 'Closer'], ['sales', 'Sales'], ['admin', 'Admin'], ['hr', 'HR'], ['marketing', 'Marketing']];
const roleLabel = (r?: string) => STEP_ROLES.find(([k]) => k === r)?.[1] ?? r ?? '';
const stepOwnerValue = (s: Step) => (s.owner === 'role' && s.assigneeRole ? s.assigneeRole : '');
/** Everybody tagged on a workflow, main owner first — Employee ids. */
const taggedOf = (i: Instance) => [...new Set([i.assignedToId, ...(i.assigneeIds ?? [])].filter((x): x is string => !!x))];

export default function WorkflowsPage() {
  const isMobile = useMediaQuery('(max-width:600px)');
  const { user } = useAuth();
  // Templates are kept by management, by EITHER role (owner, 2026-11-18). Running one stays open to all;
  // the server refuses the rest with a 403 (workflow.controller.ts).
  const canManageTemplates = can(user, ADMIN_ROLES);
  const [tab, setTab] = usePageState('workflows.tab', 0);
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
  const [runForm, setRunForm] = useState<StartForm>({ ...EMPTY_START });
  // template editor: start it straight away as well (owner: "when creating a workflow save it as a template")
  const [startNow, setStartNow] = useState(false);
  const [tplStart, setTplStart] = useState<StartForm>({ ...EMPTY_START });
  // save a running workflow's steps as a template
  const [saveFrom, setSaveFrom] = useState<Instance | null>(null);
  const [saveName, setSaveName] = useState('');
  // A main task with titled sub-tasks (owner, 2026-12-15): each on its own date for its own person,
  // all created at once. Started by whoever may start a workflow; the server checks every sub-task.
  const today = businessToday();
  // a seller gives sub-tasks only to themselves (owner, 2026-12-16); the server decides
  const selfOnly = subtasksSelfOnly(user);
  const meId = user?.employee?.id ?? null;
  const me: StaffOption | null = meId ? (employees.find((e) => e.id === meId) ?? { id: meId, name: user?.name ?? 'Me' }) : null;
  const fixedPerson = selfOnly ? me : undefined;
  const firstRow = (): SubtaskRow[] => [{ ...EMPTY_SUBTASK, dueDate: businessToday() }];
  const [mainOpen, setMainOpen] = useState(false);
  const [mainForm, setMainForm] = useState<StartForm>({ ...EMPTY_START });
  const [mainRows, setMainRows] = useState<SubtaskRow[]>(firstRow);
  // Run a template as sub-tasks: every step now, each with its own date and person
  const [runAsSubtasks, setRunAsSubtasks] = useState(false);
  const [runRows, setRunRows] = useState<SubtaskRow[]>([]);

  const load = async () => {
    setLoadError('');
    try {
      const [t, i, e] = await Promise.all([
        api.get<Template[]>('/workflows/templates'),
        api.get<Instance[]>('/workflows/instances'),
        // names only - `/employees` is admin/closer, and starting a workflow is open to everyone
        api.get<Emp[]>('/employees/options'),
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
    (t) => [t.name, t.description, t.category, ...t.steps.map((st) => st.title)], '', 'workflows.tplQ',
  );
  const shownTemplates = tplFilter.filter(templates);

  const instFilter = useTextFilter<Instance>(
    (i) => [i.name, i.entityType, i.status, ...taggedOf(i).map(empName), i.subject?.name, i.agency?.name, ...i.tasks.map((tk) => tk.title)], '', 'workflows.instQ',
  );
  const shownInstances = instFilter.filter(instances);
  const instPg = usePagination(shownInstances, 'workflows.instances');

  const saveTemplate = async (andStart: boolean) => {
    if (saving) return;
    if (tplForm.steps.some(s => (s.offsetDays ?? 0) < 0)) { setDialogError('Step day offsets cannot be negative'); return; }
    if (andStart && !tplStart.staff.length) { setDialogError('Tag at least one staff member to start the workflow'); return; }
    setSaving(true); setDialogError('');
    try {
      // the template is always saved first, so the same steps can be run again under other staff
      const tpl = await api.post<Template>('/workflows/templates', { ...tplForm, steps: tplForm.steps.filter(s => s.title.trim()) });
      if (andStart) {
        await api.post('/workflows/instances', { templateId: tpl.data.id, ...startPayload({ ...tplStart, name: tplStart.name || tplForm.name }) });
      }
      setTplOpen(false);
      setTplForm({ ...EMPTY_TPL });
      setTplStart({ ...EMPTY_START });
      setStartNow(false);
      tplDraft.clear();
      if (andStart) setTab(1);
      load();
    } catch (err) { setDialogError(errMsg(err)); load(); }
    finally { setSaving(false); }
  };

  const saveInstanceAsTemplate = async () => {
    if (!saveFrom || saving) return;
    setSaving(true); setDialogError('');
    try {
      await api.post(`/workflows/instances/${saveFrom.id}/save-as-template`, { name: saveName.trim() || undefined });
      setSaveFrom(null);
      setTab(0);
      load();
    } catch (err) { setDialogError(errMsg(err)); }
    finally { setSaving(false); }
  };

  const setStep = (i: number, patch: Partial<Step>) => {
    const st = [...tplForm.steps]; st[i] = { ...st[i], ...patch }; setTplForm({ ...tplForm, steps: st });
  };

  const runWorkflow = async () => {
    if (!runTpl || saving) return;
    const runSent = rowsToSend(runRows, selfOnly, me);
    if (runAsSubtasks) {
      const why = subtaskProblem(runSent, businessToday());
      if (why) { setDialogError(why); return; }
    } else if (!runForm.staff.length) return;
    setSaving(true); setDialogError('');
    try {
      const form = { ...runForm, name: runForm.name || runTpl.name };
      await api.post('/workflows/instances', runAsSubtasks
        ? { templateId: runTpl.id, ...mainTaskPayload(form, runSent) }
        : { templateId: runTpl.id, ...startPayload(form) });
      setRunOpen(false);
      setTab(1);
      load();
    } catch (err) { setDialogError(errMsg(err)); }
    finally { setSaving(false); }
  };

  const openMainTask = () => {
    setMainForm({ ...EMPTY_START }); setMainRows(firstRow()); setDialogError(''); setMainOpen(true);
  };

  const startMainTask = async () => {
    if (saving) return;
    if (!mainForm.name.trim()) { setDialogError('Give the main task a title'); return; }
    const sent = rowsToSend(mainRows, selfOnly, me);
    const why = subtaskProblem(sent, businessToday());
    if (why) { setDialogError(why); return; }
    setSaving(true); setDialogError('');
    try {
      await api.post('/workflows/instances', mainTaskPayload(mainForm, sent));
      setMainOpen(false);
      setTab(1);
      load();
    } catch (err) { setDialogError(errMsg(err)); }
    finally { setSaving(false); }
  };

  return (
    <Box>
      <Stack direction="row" alignItems="center" spacing={1} mb={2} flexWrap="wrap" useFlexGap>
        <AccountTreeIcon color="primary" />
        <Typography variant="h5" fontWeight={800} sx={{ flexGrow: 1 }}>Workflow / Task Automation</Typography>
        <Button variant="contained" startIcon={<PlaylistAddCheckIcon />} onClick={openMainTask}>New main task</Button>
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
            {canManageTemplates && (
              <Button variant="contained" startIcon={<AddIcon />} onClick={() => { setDialogError(''); setTplOpen(true); }}>Create Template</Button>
            )}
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
                {canManageTemplates ? (
                  <EmptyState title="No templates yet" message="Create an automated workflow (e.g. Visit → Call → Orientation → Close deal)."
                    createLabel="Create Template" onCreate={() => { setDialogError(''); setTplOpen(true); }} />
                ) : (
                  <EmptyState title="No templates yet" message="A manager creates workflow templates. Once there is one, you can run it here." />
                )}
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
                          label={`${i + 1}. ${s.title}${s.tag ? ` [${s.tag}]` : ''}${s.offsetDays ? ` +${s.offsetDays}d` : ''}${stepOwnerValue(s) ? ` · ${roleLabel(s.assigneeRole)}` : ''}`} />
                      ))}
                    </Stack>
                  </Box>
                  <Button variant="outlined" startIcon={<PlayArrowIcon />} onClick={() => { setRunTpl(t); setRunForm({ ...EMPTY_START, name: t.name, subjectType: t.category === 'agency' || t.category === 'customer' ? t.category : '' }); setRunAsSubtasks(false); setRunRows(subtaskRowsFromSteps(t.steps, businessToday())); setDialogError(''); setRunOpen(true); }}>Run</Button>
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
              <EmptyState title="No active workflows yet" message="Run a template from the Templates tab, or create a main task with sub-tasks." />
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
                <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap>
                  <Typography fontWeight={700}>{inst.name}</Typography>
                  {isMainTask(inst.steps) && <Chip size="small" variant="outlined" color="secondary" label="Main task" />}
                </Stack>
                <Chip size="small" label={inst.status} color={statusColor(inst.status)} />
              </Stack>
              <Stack spacing={0.75} sx={{ mt: 1 }}>
                <Box>
                  <Typography variant="caption" color="text.secondary" display="block">Tagged staff</Typography>
                  <TaggedStaff inst={inst} empName={empName} />
                </Box>
                <Box>
                  <Typography variant="caption" color="text.secondary" display="block">For</Typography>
                  <SubjectCell inst={inst} />
                </Box>
                <Box>
                  <Typography variant="caption" color="text.secondary" display="block">Progress</Typography>
                  <Stack direction="row" alignItems="center" spacing={1}>
                    <LinearProgress variant="determinate" value={inst.totalSteps ? (inst.currentStep / inst.totalSteps) * 100 : 0} sx={{ flex: 1, height: 6, borderRadius: 3 }} />
                    <Typography variant="caption">{inst.currentStep}/{inst.totalSteps}</Typography>
                  </Stack>
                </Box>
                <Box>
                  <Typography variant="caption" color="text.secondary" display="block">{isMainTask(inst.steps) ? 'Sub-tasks' : 'Step'}</Typography>
                  <StepChips inst={inst} empName={empName} onChanged={() => void load()} />
                </Box>
                {canManageTemplates && (
                  <Box>
                    <Button size="small" startIcon={<SaveAsIcon />} onClick={() => { setSaveFrom(inst); setSaveName(inst.name); setDialogError(''); }}>Save as template</Button>
                  </Box>
                )}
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
                <TableCell>Tagged staff</TableCell>
                <TableCell>For</TableCell>
                <TableCell sx={{ width: 200 }}>Progress</TableCell>
                <TableCell>Step / sub-tasks</TableCell>
                <TableCell>Status</TableCell>
                <TableCell />
              </TableRow>
            </TableHead>
            <TableBody>
              {loading && <TableSkeleton cols={7} rows={4} />}
              {!loading && instances.length === 0 && (
                <TableRow><TableCell colSpan={7} sx={{ p: 0 }}>
                  <EmptyState title="No active workflows yet" message="Run a template from the Templates tab, or create a main task with sub-tasks." />
                </TableCell></TableRow>
              )}
              {!loading && instances.length > 0 && shownInstances.length === 0 && (
                <NoMatchRow query={instFilter.query} cols={7} what="workflow"
                  onClear={() => instFilter.setQuery('')} />
              )}
              {instPg.pageRows.map(inst => (
                <TableRow key={inst.id} hover>
                  <TableCell>
                    <Typography fontWeight={600}>{inst.name}</Typography>
                    {isMainTask(inst.steps) && <Chip size="small" variant="outlined" color="secondary" label="Main task" sx={{ mt: 0.5 }} />}
                  </TableCell>
                  <TableCell><TaggedStaff inst={inst} empName={empName} /></TableCell>
                  <TableCell><SubjectCell inst={inst} /></TableCell>
                  <TableCell>
                    <Stack direction="row" alignItems="center" spacing={1}>
                      <LinearProgress variant="determinate" value={inst.totalSteps ? (inst.currentStep / inst.totalSteps) * 100 : 0} sx={{ flex: 1, height: 6, borderRadius: 3 }} />
                      <Typography variant="caption">{inst.currentStep}/{inst.totalSteps}</Typography>
                    </Stack>
                  </TableCell>
                  <TableCell><StepChips inst={inst} empName={empName} onChanged={() => void load()} /></TableCell>
                  <TableCell><Chip size="small" label={inst.status} color={statusColor(inst.status)} /></TableCell>
                  <TableCell>
                    {canManageTemplates && (
                      <Tooltip title="Save these steps as a template, to run again under other staff">
                        <IconButton size="small" aria-label={`Save ${inst.name} as a template`} onClick={() => { setSaveFrom(inst); setSaveName(inst.name); setDialogError(''); }}><SaveAsIcon fontSize="small" /></IconButton>
                      </Tooltip>
                    )}
                  </TableCell>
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
        <DialogContent sx={{ overflowX: 'hidden' }}>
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
            {/* A long divider label is nowrap by default and pushed the dialog into a horizontal scroll. */}
            <Divider textAlign="left" sx={{ '& .MuiDivider-wrapper': { whiteSpace: 'normal' } }}>Steps</Divider>
            <Typography variant="caption" color="text.secondary" sx={{ mt: '4px !important' }}>
              When one step is completed, the system creates the next one. “Who” is the staff tagged when the workflow starts, or everyone holding a role.
            </Typography>
            {tplForm.steps.map((s, i) => (
              <Stack key={i} direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ minWidth: 0 }}>
                <Typography variant="caption" sx={{ minWidth: 18 }}>{i + 1}.</Typography>
                <TextField size="small" label="Task name" value={s.title} onChange={e => setStep(i, { title: e.target.value })} sx={{ flex: '1 1 180px', minWidth: 0 }} />
                <FormControl size="small" sx={{ width: 120 }}>
                  <InputLabel>Tag</InputLabel>
                  <Select value={s.tag ?? ''} label="Tag" onChange={e => setStep(i, { tag: e.target.value })}>
                    <MenuItem value="">—</MenuItem>
                    {TASK_TYPES.map((t) => <MenuItem key={t.key} value={t.key}>{t.label}</MenuItem>)}
                  </Select>
                </FormControl>
                <TextField size="small" label="+days" type="number" inputProps={{ min: 0 }} value={s.offsetDays ?? 0} onChange={e => setStep(i, { offsetDays: Number(e.target.value) })} sx={{ width: 76 }} />
                <FormControl size="small" sx={{ width: 150 }}>
                  <InputLabel>Who</InputLabel>
                  <Select value={stepOwnerValue(s)} label="Who"
                    onChange={e => setStep(i, e.target.value ? { owner: 'role', assigneeRole: e.target.value } : { owner: undefined, assigneeRole: undefined })}>
                    <MenuItem value="">Tagged staff</MenuItem>
                    {STEP_ROLES.map(([k, l]) => <MenuItem key={k} value={k}>Role: {l}</MenuItem>)}
                  </Select>
                </FormControl>
                <Tooltip title="Remove step"><IconButton size="small" aria-label={`Remove step ${i + 1}`} onClick={() => setTplForm({ ...tplForm, steps: tplForm.steps.filter((_, j) => j !== i) })}><DeleteIcon fontSize="small" /></IconButton></Tooltip>
              </Stack>
            ))}
            <Button size="small" startIcon={<AddIcon />} sx={{ alignSelf: 'flex-start' }} onClick={() => setTplForm({ ...tplForm, steps: [...tplForm.steps, { title: '', tag: '', offsetDays: 0 }] })}>Add step</Button>
            <Divider />
            <FormControlLabel control={<Switch checked={startNow} onChange={e => setStartNow(e.target.checked)} />}
              label="Also start it now — tag the staff and choose what it is for" />
            {startNow && <WorkflowStartFields value={tplStart} onChange={setTplStart} employees={employees} showName={false} />}
          </Stack>
        </DialogContent>
        <DialogActions sx={{ flexWrap: 'wrap', gap: 1 }}>
          <Button onClick={() => setTplOpen(false)}>Cancel</Button>
          {startNow ? (
            <Button variant="contained" onClick={() => saveTemplate(true)} disabled={saving || !tplForm.name.trim() || !tplForm.steps.some(s => s.title.trim()) || !tplStart.staff.length}>Save template &amp; start</Button>
          ) : (
            <Button variant="contained" onClick={() => saveTemplate(false)} disabled={saving || !tplForm.name.trim() || !tplForm.steps.some(s => s.title.trim())}>Save template</Button>
          )}
        </DialogActions>
      </Dialog>

      {/* Run workflow */}
      <Dialog open={runOpen} onClose={() => setRunOpen(false)} maxWidth={runAsSubtasks ? 'md' : 'sm'} fullWidth>
        <DialogTitle>Start Workflow: {runTpl?.name}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            {dialogError && <Alert severity="error">{dialogError}</Alert>}
            <WorkflowStartFields value={runForm} onChange={setRunForm} employees={employees}
              {...(runAsSubtasks ? { staffLabel: 'Main task owner and followers (optional)', staffHelp: MAIN_STAFF_HELP, staffRequired: false } : {})} />
            <FormControlLabel control={<Switch checked={runAsSubtasks} onChange={e => { setRunAsSubtasks(e.target.checked); setDialogError(''); }} />}
              label="Give each step its own date and person, and create them all now (a main task with sub-tasks)" />
            {runAsSubtasks
              ? <SubtaskRowsEditor rows={runRows} onChange={setRunRows} employees={employees} today={today} fixedPerson={fixedPerson} />
              : <Alert severity="info">The first step is created immediately and the tagged staff are notified. Subsequent steps are created automatically once the previous one is completed.</Alert>}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setRunOpen(false)}>Cancel</Button>
          <Button variant="contained" onClick={runWorkflow} disabled={(!runAsSubtasks && !runForm.staff.length) || saving}>{runAsSubtasks ? 'Create main task' : 'Start Workflow'}</Button>
        </DialogActions>
      </Dialog>

      {/* A main task with titled sub-tasks (owner, 2026-12-15) */}
      <Dialog open={mainOpen} onClose={() => setMainOpen(false)} maxWidth="md" fullWidth>
        <DialogTitle>New main task</DialogTitle>
        <DialogContent sx={{ overflowX: 'hidden' }}>
          <Stack spacing={2} sx={{ mt: 1 }}>
            {dialogError && <Alert severity="error">{dialogError}</Alert>}
            <TextField label="Main task title" required value={mainForm.name} inputProps={{ maxLength: 200 }}
              onChange={e => setMainForm({ ...mainForm, name: e.target.value })} fullWidth />
            <WorkflowStartFields value={mainForm} onChange={setMainForm} employees={employees} showName={false}
              staffLabel="Main task owner and followers (optional)" staffHelp={MAIN_STAFF_HELP} staffRequired={false} />
            <Divider textAlign="left" sx={{ '& .MuiDivider-wrapper': { whiteSpace: 'normal' } }}>Sub-tasks</Divider>
            <Typography variant="caption" color="text.secondary" sx={{ mt: '4px !important' }}>
              Each sub-task is a task for its own person on its own date, created now. It shows in their My Day and calendars, they are notified, and the usual reminders apply.
            </Typography>
            <SubtaskRowsEditor rows={mainRows} onChange={setMainRows} employees={employees} today={today} fixedPerson={fixedPerson} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setMainOpen(false)}>Cancel</Button>
          <Button variant="contained" onClick={startMainTask} disabled={saving || !mainForm.name.trim()}>Create main task</Button>
        </DialogActions>
      </Dialog>

      {/* Save a running workflow as a template */}
      <Dialog open={!!saveFrom} onClose={() => setSaveFrom(null)} maxWidth="xs" fullWidth>
        <DialogTitle>Save as Template</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            {dialogError && <Alert severity="error">{dialogError}</Alert>}
            <TextField label="Template name" value={saveName} onChange={e => setSaveName(e.target.value)} fullWidth />
            <Typography variant="body2" color="text.secondary">
              The steps are copied. The tagged staff and what the workflow is for are not — choose them each time you run it.
            </Typography>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setSaveFrom(null)}>Cancel</Button>
          <Button variant="contained" onClick={saveInstanceAsTemplate} disabled={saving}>Save template</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

const MAIN_STAFF_HELP = 'They follow the whole main task; the first is its owner. Left empty, the first sub-task’s person owns it. Each sub-task goes only to its own person.';

/**
 * A workflow's step tasks as chips. A main task's sub-tasks also say their date, time and person: they
 * all run at once, so who and when is what the row is for.
 */
function StepChips({ inst, empName, onChanged }: { inst: Instance; empName: (id?: string) => string; onChanged?: () => void }) {
  const main = isMainTask(inst.steps);
  return (
    <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
      {inst.tasks.map(tk => {
        const when = tk.dueDate ? `${formatDate(tk.dueDate)}${tk.dueTime ? ` ${tk.dueTime}` : ''}` : '';
        return (
          <Box key={tk.id} component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.25 }}>
            <Tooltip title={main ? `${empName(tk.assignedToId)}${when ? ` · due ${when}` : ''}` : tk.dueDate ? `Due ${formatDate(tk.dueDate)}` : ''}>
              <Chip size="small"
                label={main ? `${(tk.workflowStep ?? 0) + 1}. ${tk.title} · ${when || '—'} · ${empName(tk.assignedToId)}` : `${(tk.workflowStep ?? 0) + 1}. ${tk.title}`}
                color={statusColor(tk.status)}
                variant={tk.status === 'done' ? 'filled' : 'outlined'} />
            </Tooltip>
            {/* a step's status is only the chip's colour: the pencil keeps the row of steps short */}
            <TaskQuickUpdate taskId={tk.id} title={tk.title} variant="icon" onChanged={onChanged} />
          </Box>
        );
      })}
    </Stack>
  );
}

/** Everybody tagged on a workflow, with faces. assignedToId / assigneeIds are EMPLOYEE ids. */
function TaggedStaff({ inst, empName }: { inst: Instance; empName: (id?: string) => string }) {
  const ids = taggedOf(inst);
  if (!ids.length) return <Typography variant="body2" color="text.secondary">—</Typography>;
  return (
    <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap>
      {ids.map((id) => <StaffName key={id} name={empName(id)} employeeId={id} size={20} variant="caption" />)}
    </Stack>
  );
}

/** What the workflow is for (customer / staff / agency), and the agency taking part. */
function SubjectCell({ inst }: { inst: Instance }) {
  const sub = inst.subject;
  const agency = inst.agency;
  const showAgency = agency && !(sub?.type === 'agency' && sub.id === agency.id);
  return (
    <Stack spacing={0.25}>
      {sub ? (
        sub.type === 'employee'
          ? <Stack direction="row" spacing={0.5} alignItems="center"><Typography variant="caption" color="text.secondary">Staff:</Typography><StaffName name={sub.name} employeeId={sub.id} size={18} variant="caption" /></Stack>
          : <Typography variant="body2"><Box component="span" sx={{ color: 'text.secondary' }}>{SUBJECT_LABEL[sub.type]}:</Box> {sub.name ?? '—'}</Typography>
      ) : (
        <Typography variant="body2" color="text.secondary">{inst.entityType && inst.entityType !== 'general' ? inst.entityType : '—'}</Typography>
      )}
      {showAgency && (
        <Typography variant="caption"><Box component="span" sx={{ color: 'text.secondary' }}>Agency:</Box> {agency!.name ?? agency!.code ?? '—'}</Typography>
      )}
    </Stack>
  );
}
