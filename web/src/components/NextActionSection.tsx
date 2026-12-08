import { useState } from 'react';
import { Alert, Button, Stack } from '@mui/material';
import { api, errMsg } from '../api/client';
import type { WorkflowProgress } from './VisitWorkflowPanel';
import { useFollowUpForm } from '../hooks/useFollowUpForm';
import FollowUpFields, { StillMissing } from './FollowUpFields';

/**
 * The original visibility rule, exported so a caller can decide whether to render a surrounding
 * container (e.g. Visit Agency wraps this in its own <Paper>) without duplicating the gate.
 */
export function nextActionVisible(wf: WorkflowProgress | null): boolean {
  return !!wf && wf.steps.some((s) => s.key === 'next_action') && (wf.currentStep !== 'plan' || !!wf.nextActionType);
}

/**
 * The follow-up asked on its own, where there is no report form to ask it in: after "Unable to Check-in",
 * and on the earlier templates before their check-in. It is the same three answers as in the report form -
 * next step, day and time - and makes the same activity, task and ring (owner, 2026-12-08). Once set, the
 * follow-up card of the page shows it.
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
  const next = useFollowUpForm(null, true);
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);

  if (!wf || !isSales || wf.nextActionType || !nextActionVisible(wf)) return null;

  const save = async () => {
    if (saving || next.missing.length) return;
    setSaving(true); setErr('');
    try {
      const { data } = await api.patch<WorkflowProgress>(`/visits/plans/${wf.planId}/workflow/next-action`, {
        type: next.value.type, at: next.value.date, time: next.value.time,
      });
      onChanged(data);
      next.reset();
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Stack spacing={1.5} sx={{ mt: 1.5 }}>
      {err && <Alert severity="error" onClose={() => setErr('')}>{err}</Alert>}
      <FollowUpFields form={next} />
      <StillMissing items={next.missing} />
      <Button variant="contained" sx={{ alignSelf: 'flex-start' }} onClick={save} disabled={saving || next.missing.length > 0}>
        {saving ? 'Saving...' : 'Save the follow-up'}
      </Button>
    </Stack>
  );
}
