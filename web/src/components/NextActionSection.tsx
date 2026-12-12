import { useState } from 'react';
import { Divider, Typography, Stack, Chip, TextField, MenuItem, Button, Alert } from '@mui/material';
import { api, errMsg } from '../api/client';
import type { WorkflowProgress } from './VisitWorkflowPanel';
import { Link as RouterLink } from 'react-router-dom';
import { formatDate } from '../utils/format';

// #routine-visit-redesign — the Next Action options (auto-creates a follow-up task on save).
// Moved verbatim out of VisitWorkflowPanel so the exact same UI/behaviour can be rendered either
// inside the shared panel (generic templates) or at the END of the Visit Agency stage content.
const NEXT_ACTIONS = [
  { key: 'call_again', label: 'Call Again' }, { key: 'visit_again', label: 'Visit Again' },
  { key: 'send_promotion', label: 'Send Promotion' }, { key: 'send_price', label: 'Send Price' },
  { key: 'prepare_contract', label: 'Prepare Contract' }, { key: 'bring_customer', label: 'Bring Customer' },
  { key: 'training', label: 'Training' }, { key: 'other', label: 'Other' },
];

/**
 * The original visibility rule, exported so a caller can decide whether to render a surrounding
 * container (e.g. Visit Agency wraps this in its own <Paper>) without duplicating the gate.
 */
export function nextActionVisible(wf: WorkflowProgress | null): boolean {
  return !!wf && wf.steps.some((s) => s.key === 'next_action') && (wf.currentStep !== 'plan' || !!wf.nextActionType);
}

/**
 * The Next Action section, extracted unchanged from VisitWorkflowPanel. Availability, fields,
 * validation, the PATCH endpoint and the persistence/refresh contract are all identical to the
 * previous inline implementation — this is a render-location extraction only (Option A). The caller
 * decides WHERE it renders (in the panel for generic templates; at the end of RoutineVisitFlow for
 * Visit Agency). The internal gate keeps the original visibility rule: templates whose step list
 * includes 'next_action', and never while still at the Plan stage (or once a next action is set).
 */
export default function NextActionSection({
  wf,
  isSales,
  onChanged,
}: {
  wf: WorkflowProgress | null;
  isSales: boolean;
  onChanged: (wf: WorkflowProgress) => void;
}) {
  const [nextType, setNextType] = useState('');
  const [nextAt, setNextAt] = useState('');
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);

  if (!wf || !nextActionVisible(wf)) return null;

  const saveNext = async () => {
    if (!nextType || saving) return;
    setSaving(true);
    try {
      const { data } = await api.patch<WorkflowProgress>(`/visits/plans/${wf.planId}/workflow/next-action`, { type: nextType, at: nextAt || undefined });
      onChanged(data);
      setNextType('');
      setNextAt('');
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Divider sx={{ my: 1.5 }}><Typography variant="caption" color="text.secondary">Next Action</Typography></Divider>
      {err && <Alert severity="error" sx={{ mb: 1 }} onClose={() => setErr('')}>{err}</Alert>}
      {wf.nextActionType ? (
        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
          <Chip size="small" color="success"
            label={`${NEXT_ACTIONS.find((n) => n.key === wf.nextActionType)?.label ?? wf.nextActionType}${wf.nextActionAt ? ` · ${formatDate(wf.nextActionAt)}` : ''} — task created${wf.nextPlanId ? ' · next plan scheduled' : ''}`} />
          {wf.nextPlanId && (
            <Button size="small" component={RouterLink} to={`/visits/${wf.nextPlanId}`}>
              Open next plan{wf.nextPlanDate ? ` (${formatDate(wf.nextPlanDate)})` : ''}
            </Button>
          )}
        </Stack>
      ) : isSales ? (
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
          <TextField select size="small" label="Next action" value={nextType} onChange={(e) => setNextType(e.target.value)} sx={{ minWidth: 180 }}>
            {NEXT_ACTIONS.map((n) => <MenuItem key={n.key} value={n.key}>{n.label}</MenuItem>)}
          </TextField>
          <TextField size="small" type="date" label="Next plan date" helperText="Picking a date schedules the next activity automatically" required={wf.template === 'routine_visit'} value={nextAt} onChange={(e) => setNextAt(e.target.value)} InputLabelProps={{ shrink: true }} />
          {/* #routine-visit-redesign — Task + Due Date are both required for this template; other templates keep the date optional. */}
          <Button size="small" variant="contained" onClick={saveNext} disabled={saving || !nextType || (wf.template === 'routine_visit' && !nextAt)}>Save</Button>
        </Stack>
      ) : <Typography variant="body2" color="text.secondary">—</Typography>}
    </>
  );
}
