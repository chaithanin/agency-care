import { useEffect, useState } from 'react';
import {
  Dialog, DialogTitle, DialogContent, DialogActions, Button, Tabs, Tab, Stack,
  TextField, Select, MenuItem, FormControl, InputLabel, Alert, Chip, Box, Typography,
} from '@mui/material';
import { api, errMsg } from '../api/client';
import WorkflowStartFields from './workflow/WorkflowStartFields';
// pre-filled from where the dialog is opened: the rule and the request body are in utils/workflowStart.ts
import { dialogPayload, initialStart, type DialogContext, type StartForm } from '../utils/workflowStart';

interface Step { title: string; tag?: string; offsetDays?: number }
interface Template { id: string; name: string; category?: string; steps: Step[] }
interface Emp { id: string; name: string; code: string }

const TAGS = ['', 'call', 'visit', 'orientation', 'customer', 'followup', 'followup_hold', 'delivery', 'event', 'other'];

/**
 * Reusable dialog to create a single task OR run a multi-step workflow tied to an entity (agency /
 * appointment / customer / deal / staff member). A workflow is started with the same fields as the
 * Workflow page: the staff tagged to follow it, what it is for, and the agency taking part.
 */
export default function CreateWorkflowDialog({
  entityType, entityId, entityName, agencyId, agencyName, onClose, onCreated,
}: {
  entityType: string; entityId?: string; entityName?: string; agencyId?: string; agencyName?: string;
  onClose: () => void; onCreated?: () => void;
}) {
  const ctx: DialogContext = { entityType, entityId, entityName, agencyId, agencyName };
  const [tab, setTab] = useState(0);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [employees, setEmployees] = useState<Emp[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // workflow tab
  const [tplId, setTplId] = useState('');
  const [start, setStart] = useState<StartForm>(() => initialStart(ctx));

  // single task tab
  const [assignee, setAssignee] = useState('');
  const [shareWith, setShareWith] = useState<string[]>([]);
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

  const chosen = templates.find(t => t.id === tplId);

  const runWorkflow = async () => {
    if (!tplId || !start.staff.length) return;
    setBusy(true); setError('');
    try {
      await api.post('/workflows/instances', {
        templateId: tplId,
        ...dialogPayload({ ...start, name: start.name || chosen?.name || '' }, ctx),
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

  const linkedRecord = (entityType === 'appointment' || entityType === 'deal') && entityId && !start.subjectType;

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
                {templates.length === 0 && <MenuItem value="" disabled>No templates yet — a manager creates them on the Workflow page</MenuItem>}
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
            <WorkflowStartFields value={start} onChange={setStart} employees={employees} />
            {linkedRecord && (
              <Typography variant="caption" color="text.secondary">
                The workflow stays linked to this {entityType === 'deal' ? 'deal' : 'appointment'}.
              </Typography>
            )}
            <Alert severity="info">The first step is created immediately and the tagged staff are notified. Subsequent steps are created automatically once the previous one is completed.</Alert>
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
          ? <Button variant="contained" onClick={runWorkflow} disabled={busy || !tplId || !start.staff.length}>Start Workflow</Button>
          : <Button variant="contained" onClick={createTask} disabled={busy || !taskTitle.trim() || !assignee}>Create Task</Button>}
      </DialogActions>
    </Dialog>
  );
}
