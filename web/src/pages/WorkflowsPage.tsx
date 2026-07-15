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

interface Step { title: string; tag?: string; offsetDays?: number; description?: string }
interface Template { id: string; name: string; description?: string; category?: string; steps: Step[] }
interface WfTask { id: string; title: string; status: string; tag?: string; dueDate?: string; workflowStep?: number }
interface Instance { id: string; name: string; entityType?: string; entityId?: string; status: string; currentStep: number; totalSteps: number; assignedToId?: string; createdAt: string; tasks: WfTask[] }
interface Emp { id: string; name: string; code: string }

const TAGS = ['', 'call', 'visit', 'orientation', 'customer', 'followup', 'followup_hold', 'delivery', 'event', 'other'];
const CATEGORIES = ['general', 'agency', 'customer', 'onboarding', 'appointment'];

export default function WorkflowsPage() {
  const isMobile = useMediaQuery('(max-width:600px)');
  const [tab, setTab] = useState(0);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [instances, setInstances] = useState<Instance[]>([]);
  const [employees, setEmployees] = useState<Emp[]>([]);
  const [error, setError] = useState('');

  // template editor
  const [tplOpen, setTplOpen] = useState(false);
  const [tplForm, setTplForm] = useState<{ name: string; category: string; description: string; steps: Step[] }>({ name: '', category: 'general', description: '', steps: [{ title: '', tag: '', offsetDays: 0 }] });

  // run dialog
  const [runOpen, setRunOpen] = useState(false);
  const [runTpl, setRunTpl] = useState<Template | null>(null);
  const [runForm, setRunForm] = useState<{ assignedToId: string; entityType: string; entityId: string; name: string }>({ assignedToId: '', entityType: 'general', entityId: '', name: '' });

  const load = async () => {
    try {
      const [t, i, e] = await Promise.all([
        api.get<Template[]>('/workflows/templates'),
        api.get<Instance[]>('/workflows/instances'),
        api.get<Emp[]>('/employees'),
      ]);
      setTemplates(t.data ?? []);
      setInstances(i.data ?? []);
      setEmployees(e.data ?? []);
    } catch (err) { setError(errMsg(err)); }
  };
  useEffect(() => { load(); }, []);

  const saveTemplate = async () => {
    try {
      await api.post('/workflows/templates', { ...tplForm, steps: tplForm.steps.filter(s => s.title.trim()) });
      setTplOpen(false);
      setTplForm({ name: '', category: 'general', description: '', steps: [{ title: '', tag: '', offsetDays: 0 }] });
      load();
    } catch (err) { setError(errMsg(err)); }
  };

  const runWorkflow = async () => {
    if (!runTpl || !runForm.assignedToId) return;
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
    } catch (err) { setError(errMsg(err)); }
  };

  const empName = (id?: string) => employees.find(e => e.id === id)?.name ?? '—';

  return (
    <Box>
      <Stack direction="row" alignItems="center" spacing={1} mb={2}>
        <AccountTreeIcon color="primary" />
        <Typography variant="h5" fontWeight={800}>Workflow / Task Automation</Typography>
      </Stack>
      {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError('')}>{error}</Alert>}

      <Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ mb: 2 }}>
        <Tab label={`Templates (${templates.length})`} />
        <Tab label={`Active Workflows (${instances.filter(i => i.status === 'active').length})`} />
      </Tabs>

      {tab === 0 && (
        <Box>
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => setTplOpen(true)} sx={{ mb: 2 }}>Create Template</Button>
          <Stack spacing={1.5}>
            {templates.length === 0 && <Paper sx={{ p: 4, textAlign: 'center', color: 'text.secondary' }}>No templates yet — create an automated workflow (e.g. Visit → Call → Orientation → Close deal)</Paper>}
            {templates.map(t => (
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
                  <Button variant="outlined" startIcon={<PlayArrowIcon />} onClick={() => { setRunTpl(t); setRunForm({ assignedToId: '', entityType: t.category ?? 'general', entityId: '', name: t.name }); setRunOpen(true); }}>Run</Button>
                </Stack>
              </Paper>
            ))}
          </Stack>
        </Box>
      )}

      {tab === 1 && (isMobile ? (
        <Stack spacing={1}>
          {instances.length === 0 && <Paper variant="outlined" sx={{ p: 1.5, textAlign: 'center', color: 'text.secondary' }}>No active workflows yet</Paper>}
          {instances.map(inst => (
            <Paper key={inst.id} variant="outlined" sx={{ p: 1.5 }}>
              <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1}>
                <Typography fontWeight={700}>{inst.name}</Typography>
                <Chip size="small" label={inst.status} color={inst.status === 'done' ? 'success' : inst.status === 'active' ? 'primary' : 'default'} />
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
                      <Tooltip key={tk.id} title={tk.dueDate ? `Due ${new Date(tk.dueDate).toLocaleDateString('en-GB')}` : ''}>
                        <Chip size="small" label={`${(tk.workflowStep ?? 0) + 1}. ${tk.title}`}
                          color={tk.status === 'done' ? 'success' : tk.status === 'overdue' ? 'error' : 'default'}
                          variant={tk.status === 'done' ? 'filled' : 'outlined'} />
                      </Tooltip>
                    ))}
                  </Stack>
                </Box>
              </Stack>
            </Paper>
          ))}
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
              {instances.length === 0 && <TableRow><TableCell colSpan={6} align="center" sx={{ py: 5, color: 'text.secondary' }}>No active workflows yet</TableCell></TableRow>}
              {instances.map(inst => (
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
                        <Tooltip key={tk.id} title={tk.dueDate ? `Due ${new Date(tk.dueDate).toLocaleDateString('en-GB')}` : ''}>
                          <Chip size="small" label={`${(tk.workflowStep ?? 0) + 1}. ${tk.title}`}
                            color={tk.status === 'done' ? 'success' : tk.status === 'overdue' ? 'error' : 'default'}
                            variant={tk.status === 'done' ? 'filled' : 'outlined'} />
                        </Tooltip>
                      ))}
                    </Stack>
                  </TableCell>
                  <TableCell><Chip size="small" label={inst.status} color={inst.status === 'done' ? 'success' : inst.status === 'active' ? 'primary' : 'default'} /></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Paper>
      ))}

      {/* Template editor */}
      <Dialog open={tplOpen} onClose={() => setTplOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>Create Workflow Template</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField label="Template name" value={tplForm.name} onChange={e => setTplForm({ ...tplForm, name: e.target.value })} fullWidth />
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
                <TextField size="small" label="+days" type="number" value={s.offsetDays ?? 0} onChange={e => { const st = [...tplForm.steps]; st[i] = { ...st[i], offsetDays: Number(e.target.value) }; setTplForm({ ...tplForm, steps: st }); }} sx={{ width: 80 }} />
                <IconButton size="small" onClick={() => setTplForm({ ...tplForm, steps: tplForm.steps.filter((_, j) => j !== i) })}><DeleteIcon fontSize="small" /></IconButton>
              </Stack>
            ))}
            <Button size="small" startIcon={<AddIcon />} onClick={() => setTplForm({ ...tplForm, steps: [...tplForm.steps, { title: '', tag: '', offsetDays: 0 }] })}>Add step</Button>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setTplOpen(false)}>Cancel</Button>
          <Button variant="contained" onClick={saveTemplate} disabled={!tplForm.name.trim() || !tplForm.steps.some(s => s.title.trim())}>Save</Button>
        </DialogActions>
      </Dialog>

      {/* Run workflow */}
      <Dialog open={runOpen} onClose={() => setRunOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>Start Workflow: {runTpl?.name}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField label="Name (e.g. customer/agency name)" value={runForm.name} onChange={e => setRunForm({ ...runForm, name: e.target.value })} fullWidth />
            <FormControl fullWidth size="small">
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
          <Button variant="contained" onClick={runWorkflow} disabled={!runForm.assignedToId}>Start Workflow</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
