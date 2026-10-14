import { useEffect, useState } from 'react';
import {
  Dialog, DialogTitle, DialogContent, DialogActions, Button, Tabs, Tab, Stack,
  TextField, Select, MenuItem, FormControl, InputLabel, Alert, Chip, Box, Typography,
} from '@mui/material';
import { api, errMsg } from '../api/client';

interface Step { title: string; tag?: string; offsetDays?: number }
interface Template { id: string; name: string; category?: string; steps: Step[] }
interface Emp { id: string; name: string; code: string }

const TAGS = ['', 'call', 'visit', 'orientation', 'customer', 'followup', 'followup_hold', 'delivery', 'event', 'other'];

/**
 * Reusable dialog to create a single task OR run a multi-step workflow tied to an
 * entity (agency / appointment / customer). The assignee gets an in-app + device push.
 */
export default function CreateWorkflowDialog({
  entityType, entityId, entityName, agencyId, onClose, onCreated,
}: {
  entityType: string; entityId?: string; entityName?: string; agencyId?: string;
  onClose: () => void; onCreated?: () => void;
}) {
  const [tab, setTab] = useState(0);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [employees, setEmployees] = useState<Emp[]>([]);
  const [shareWith, setShareWith] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const [tplId, setTplId] = useState('');
  const [assignee, setAssignee] = useState('');

  const [taskTitle, setTaskTitle] = useState('');
  const [taskTag, setTaskTag] = useState('');
  const [taskDue, setTaskDue] = useState('');

  useEffect(() => {
    Promise.all([
      api.get<Template[]>('/workflows/templates'),
      // `/employees` is admin/closer; `/employees/options` is the same roster trimmed to
      // id/name/code and open to any signed-in user. Promise.all meant the 403 on the full list
      // also emptied the template dropdown, so the whole dialog was unusable for a salesperson.
      api.get<Emp[]>('/employees/options'),
    ]).then(([t, e]) => { setTemplates(t.data ?? []); setEmployees(e.data ?? []); }).catch(err => setError(errMsg(err)));
  }, []);

  const runWorkflow = async () => {
    if (!tplId || !assignee) return;
    setBusy(true); setError('');
    try {
      await api.post('/workflows/instances', {
        templateId: tplId, name: entityName, assignedToId: assignee,
        assigneeIds: shareWith.length ? shareWith : undefined,
        entityType, entityId, agencyId: agencyId ?? (entityType === 'agency' ? entityId : undefined),
      });
      onCreated?.(); onClose();
    } catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
  };

  const createTask = async () => {
    if (!taskTitle.trim() || !assignee) return;
    setBusy(true); setError('');
    try {
      await api.post('/tasks', {
        title: taskTitle, tag: taskTag || undefined, dueDate: taskDue || undefined,
        assignedToId: assignee, assigneeIds: shareWith.length ? shareWith : undefined,
        agencyId: agencyId ?? (entityType === 'agency' ? entityId : undefined),
        customerName: entityType === 'customer' ? entityName : undefined,
      });
      onCreated?.(); onClose();
    } catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
  };

  const chosen = templates.find(t => t.id === tplId);

  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Create Task / Workflow{entityName ? ` — ${entityName}` : ''}</DialogTitle>
      <DialogContent>
        {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError('')}>{error}</Alert>}
        <Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ mb: 2 }}>
          <Tab label="Workflow (multi-step)" />
          <Tab label="Single task" />
        </Tabs>

        {tab === 0 && (
          <Stack spacing={2} sx={{ mt: 1 }}>
            <FormControl fullWidth size="small" required>
              <InputLabel>Select Template</InputLabel>
              <Select value={tplId} label="Select Template" onChange={e => setTplId(e.target.value)}>
                {templates.length === 0 && <MenuItem value="" disabled>No templates yet — create one on the Workflow page</MenuItem>}
                {templates.map(t => <MenuItem key={t.id} value={t.id}>{t.name} ({t.steps.length} steps)</MenuItem>)}
              </Select>
            </FormControl>
            {chosen && (
              <Box>
                <Typography variant="caption" color="text.secondary">Steps:</Typography>
                <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap mt={0.5}>
                  {chosen.steps.map((s, i) => <Chip key={i} size="small" variant="outlined" label={`${i + 1}. ${s.title}`} />)}
                </Stack>
              </Box>
            )}
            <FormControl fullWidth size="small" required>
              <InputLabel>Assign to</InputLabel>
              <Select value={assignee} label="Assign to" onChange={e => setAssignee(e.target.value)}>
                {employees.map(e => <MenuItem key={e.id} value={e.id}>{e.name} ({e.code})</MenuItem>)}
              </Select>
            </FormControl>
            <FormControl fullWidth size="small">
              <InputLabel>Share with (optional)</InputLabel>
              <Select multiple value={shareWith} label="Share with (optional)"
                onChange={e => setShareWith(e.target.value as string[])}
                renderValue={sel => (sel as string[]).map(id => employees.find(x => x.id === id)?.name ?? id).join(', ')}>
                {employees.filter(e => e.id !== assignee).map(e => <MenuItem key={e.id} value={e.id}>{e.name} ({e.code})</MenuItem>)}
              </Select>
            </FormControl>
            <Alert severity="info">The first step is created immediately with a push notification to the seller; subsequent steps are created automatically once the previous one is done.</Alert>
          </Stack>
        )}

        {tab === 1 && (
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField label="Task name" required value={taskTitle} onChange={e => setTaskTitle(e.target.value)} fullWidth autoFocus />
            <Stack direction="row" spacing={1}>
              <FormControl size="small" sx={{ flex: 1 }}>
                <InputLabel>Type</InputLabel>
                <Select value={taskTag} label="Type" onChange={e => setTaskTag(e.target.value)}>
                  {TAGS.map(t => <MenuItem key={t} value={t}>{t || '—'}</MenuItem>)}
                </Select>
              </FormControl>
              <TextField size="small" type="date" label="Due date" value={taskDue} onChange={e => setTaskDue(e.target.value)} InputLabelProps={{ shrink: true }} sx={{ flex: 1 }} />
            </Stack>
            <FormControl fullWidth size="small" required>
              <InputLabel>Assign to</InputLabel>
              <Select value={assignee} label="Assign to" onChange={e => setAssignee(e.target.value)}>
                {employees.map(e => <MenuItem key={e.id} value={e.id}>{e.name} ({e.code})</MenuItem>)}
              </Select>
            </FormControl>
            <FormControl fullWidth size="small">
              <InputLabel>Share with (optional)</InputLabel>
              <Select multiple value={shareWith} label="Share with (optional)"
                onChange={e => setShareWith(e.target.value as string[])}
                renderValue={sel => (sel as string[]).map(id => employees.find(x => x.id === id)?.name ?? id).join(', ')}>
                {employees.filter(e => e.id !== assignee).map(e => <MenuItem key={e.id} value={e.id}>{e.name} ({e.code})</MenuItem>)}
              </Select>
            </FormControl>
            <Alert severity="info">The task is added to the seller's schedule with a push notification on mobile.</Alert>
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        {tab === 0
          ? <Button variant="contained" onClick={runWorkflow} disabled={busy || !tplId || !assignee}>Start Workflow</Button>
          : <Button variant="contained" onClick={createTask} disabled={busy || !taskTitle.trim() || !assignee}>Create Task</Button>}
      </DialogActions>
    </Dialog>
  );
}
