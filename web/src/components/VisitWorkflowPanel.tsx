import { useCallback, useEffect, useState } from 'react';
import {
  Box, Paper, Stack, Typography, Chip, Button, LinearProgress, Checkbox, FormControlLabel,
  MenuItem, TextField, Alert, CircularProgress, Divider,
} from '@mui/material';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import RadioButtonUncheckedIcon from '@mui/icons-material/RadioButtonUnchecked';
import { api, errMsg } from '../api/client';
import WorkflowTemplateSelector from './WorkflowTemplateSelector';

interface Step { key: string; label: string; done: boolean; manual?: boolean }
interface ChecklistItem { key: string; label: string; done: boolean }
export interface WorkflowProgress {
  planId: string;
  template: string; templateLabel: string;
  templates: { key: string; label: string }[];
  hasChecklist: boolean;
  steps: Step[];
  checklist: { items: ChecklistItem[]; completed: number; total: number };
  currentStep: string; currentLabel: string; percent: number;
  outcome: string | null; nextActionType: string | null; nextActionAt: string | null;
  canCheckout: boolean;
}

// ผลการเข้าพบ (Visit Outcome) — แยกจาก "ทำตามแผนหรือไม่"
// agency_closed = ไปถึงตามแผนแล้วแต่ Agency ปิด → นับว่าทำตามแผน แต่ไม่ใช่ visit สำเร็จ
const OUTCOMES = [
  { key: 'success', label: '🟢 Successful Visit' },
  { key: 'follow_up', label: '🟡 Follow-up' },
  { key: 'agency_closed', label: '🔒 Agency Closed', needsNote: true },
  { key: 'customer_not_available', label: '🟠 Customer Not Available' },
  { key: 'cannot_contact', label: '⚫ No Contact' },
  { key: 'cancelled_by_agency', label: '🔴 Cancelled by Agency' },
  { key: 'no_interest', label: '🔴 No Interest' },
  { key: 'need_manager', label: '🟣 Need Manager' },
];
const NEXT_ACTIONS = [
  { key: 'call_again', label: 'Call Again' }, { key: 'visit_again', label: 'Visit Again' },
  { key: 'send_promotion', label: 'Send Promotion' }, { key: 'send_price', label: 'Send Price' },
  { key: 'prepare_contract', label: 'Prepare Contract' }, { key: 'bring_customer', label: 'Bring Customer' },
  { key: 'training', label: 'Training' }, { key: 'other', label: 'Other' },
];

export default function VisitWorkflowPanel({
  planId, isSales, onChanged, refreshKey,
}: { planId: string; isSales: boolean; onChanged?: (p: WorkflowProgress) => void; refreshKey?: number }) {
  const [wf, setWf] = useState<WorkflowProgress | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');
  const [nextType, setNextType] = useState('');
  const [nextAt, setNextAt] = useState('');

  const apply = useCallback((p: WorkflowProgress) => { setWf(p); onChanged?.(p); }, [onChanged]);

  // #routine-visit-redesign — refreshKey lets a sibling/parent component (e.g. the new Routine
  // Visit Plan-stage UI, which saves Purpose/Notes/Checklist through its own API calls) force a
  // re-fetch here so the stepper reflects those changes.
  const load = useCallback(() => {
    setLoading(true);
    api.get<WorkflowProgress>(`/visits/plans/${planId}/workflow`)
      .then((r) => apply(r.data)).catch((e) => setErr(errMsg(e))).finally(() => setLoading(false));
  }, [planId, apply, refreshKey]);
  useEffect(() => { load(); }, [load]);

  const toggle = async (key: string, val: boolean) => {
    if (!wf) return;
    const next: Record<string, boolean> = {};
    for (const i of wf.checklist.items) next[i.key] = i.key === key ? val : i.done;
    try { const { data } = await api.patch<WorkflowProgress>(`/visits/plans/${planId}/workflow/checklist`, next); apply(data); }
    catch (e) { setErr(errMsg(e)); }
  };
  const toggleStep = async (step: string, done: boolean) => {
    try { const { data } = await api.patch<WorkflowProgress>(`/visits/plans/${planId}/workflow/step`, { step, done }); apply(data); }
    catch (e) { setErr(errMsg(e)); }
  };
  const setOutcome = async (outcome: string) => {
    // Agency Closed ต้องมีเหตุผล (ฝั่ง API ยังบังคับ GPS check-in + รูปถ่ายด้วย)
    let note: string | undefined;
    if (OUTCOMES.find((o) => o.key === outcome)?.needsNote) {
      const r = window.prompt('เหตุผล / Reason (บังคับ)\nเช่น "Office closed due to holiday"\n\nระบบต้องมี GPS check-in และรูปถ่ายเป็นหลักฐานด้วย');
      if (r === null) return;                       // กด Cancel
      if (!r.trim()) { setErr('ต้องระบุเหตุผล'); return; }
      note = r.trim();
    }
    try { const { data } = await api.patch<WorkflowProgress>(`/visits/plans/${planId}/workflow/outcome`, { outcome, note }); apply(data); }
    catch (e) { setErr(errMsg(e)); }
  };
  const saveNext = async () => {
    if (!nextType) return;
    try {
      const { data } = await api.patch<WorkflowProgress>(`/visits/plans/${planId}/workflow/next-action`, { type: nextType, at: nextAt || undefined });
      apply(data); setNextType(''); setNextAt('');
    } catch (e) { setErr(errMsg(e)); }
  };

  if (loading && !wf) return <Paper sx={{ p: 2, mb: 2, textAlign: 'center' }}><CircularProgress size={22} /></Paper>;
  if (!wf) return null;

  return (
    <Paper sx={{ p: 2, mb: 2 }}>
      <Stack direction="row" justifyContent="space-between" alignItems="center" mb={1} flexWrap="wrap" gap={1}>
        <Typography variant="h6" fontWeight={700}>Workflow</Typography>
        <Stack direction="row" spacing={1} alignItems="center">
          {/* #template-availability — shared selector: stays visible, active-templates-only, locks
              after meaningful progress. Replaces the old unrestricted inline dropdown. */}
          <WorkflowTemplateSelector wf={wf} isSales={isSales} onChanged={apply} />
          <Chip size="small" color={wf.percent === 100 ? 'success' : 'primary'}
            label={wf.percent === 100 ? 'Completed' : `${wf.percent}% · ${wf.currentLabel}`} />
        </Stack>
      </Stack>
      {err && <Alert severity="error" sx={{ mb: 1 }} onClose={() => setErr('')}>{err}</Alert>}

      <LinearProgress variant="determinate" value={wf.percent} sx={{ height: 8, borderRadius: 4, mb: 1.5 }} />

      {/* stepper ●────●────● */}
      <Stack direction="row" spacing={0} mb={2} sx={{ overflowX: 'auto', pb: 0.5 }}>
        {wf.steps.map((s, i) => (
          <Stack key={s.key} direction="row" alignItems="center" sx={{ flexShrink: 0 }}>
            <Stack alignItems="center" sx={{ minWidth: 68, cursor: s.manual && isSales ? 'pointer' : 'default' }}
              onClick={s.manual && isSales ? () => toggleStep(s.key, !s.done) : undefined}
              title={s.manual && isSales ? 'Click to mark this step done' : undefined}>
              {s.done
                ? <CheckCircleIcon fontSize="small" color="success" />
                : <RadioButtonUncheckedIcon fontSize="small" color={s.key === wf.currentStep ? 'primary' : 'disabled'} />}
              <Typography variant="caption" sx={{ fontSize: 10, mt: 0.3, textAlign: 'center' }}
                color={s.done ? 'success.main' : s.key === wf.currentStep ? 'primary.main' : 'text.disabled'}
                fontWeight={s.key === wf.currentStep ? 700 : 400}>
                {s.label}{s.manual ? ' *' : ''}
              </Typography>
            </Stack>
            {i < wf.steps.length - 1 && (
              <Box sx={{ width: 18, height: 2, bgcolor: s.done ? 'success.main' : 'divider', mb: 2 }} />
            )}
          </Stack>
        ))}
      </Stack>

      {/* Step 2 — Before-visit checklist (only on templates that have one) */}
      {wf.hasChecklist && (<>
      <Divider sx={{ my: 1 }}>
        <Typography variant="caption" color="text.secondary">
          Before Visit Checklist — {wf.checklist.completed}/{wf.checklist.total} completed
        </Typography>
      </Divider>
      <Stack direction="row" flexWrap="wrap" useFlexGap>
        {wf.checklist.items.map((i) => (
          <FormControlLabel key={i.key} sx={{ width: { xs: '100%', sm: '48%' } }}
            control={<Checkbox size="small" checked={i.done} disabled={!isSales} onChange={(e) => toggle(i.key, e.target.checked)} />}
            label={<Typography variant="body2">{i.label}</Typography>} />
        ))}
      </Stack>
      </>)}

      {/* Outcome — template-aware: only rendered for templates whose step list includes 'outcome'.
          #visit-agency-redesign — Visit Agency (routine_visit) and Call / Text (call_appointment) have
          no 'outcome' step, so these generic controls no longer appear for them. */}
      {wf.steps.some((s) => s.key === 'outcome') && (<>
      <Divider sx={{ my: 1.5 }}><Typography variant="caption" color="text.secondary">Outcome</Typography></Divider>
      <Stack direction="row" spacing={0.7} flexWrap="wrap" useFlexGap>
        {OUTCOMES.map((o) => (
          <Chip key={o.key} size="small" label={o.label} clickable={isSales}
            variant={wf.outcome === o.key ? 'filled' : 'outlined'}
            color={wf.outcome === o.key ? 'primary' : 'default'}
            onClick={isSales ? () => setOutcome(o.key) : undefined} />
        ))}
      </Stack>
      </>)}

      {/* Next Action (auto-creates a task) — template + stage aware: only for templates whose step
          list includes 'next_action', and never while still at the Plan stage (the screenshot
          complaint). It stays available from Check-in onward — including the Unable-to-Check-in
          branch, which routes here while currentStep is still 'checkin' (see RoutineVisitCheckinPrompt
          → "Complete Next Action above"). */}
      {wf.steps.some((s) => s.key === 'next_action') && (wf.currentStep !== 'plan' || !!wf.nextActionType) && (<>
      <Divider sx={{ my: 1.5 }}><Typography variant="caption" color="text.secondary">Next Action</Typography></Divider>
      {wf.nextActionType ? (
        <Chip size="small" color="success"
          label={`${NEXT_ACTIONS.find((n) => n.key === wf.nextActionType)?.label ?? wf.nextActionType}${wf.nextActionAt ? ` · ${new Date(wf.nextActionAt).toLocaleDateString()}` : ''} — task created`} />
      ) : isSales ? (
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
          <TextField select size="small" label="Next action" value={nextType} onChange={(e) => setNextType(e.target.value)} sx={{ minWidth: 180 }}>
            {NEXT_ACTIONS.map((n) => <MenuItem key={n.key} value={n.key}>{n.label}</MenuItem>)}
          </TextField>
          <TextField size="small" type="date" label={wf.template === 'routine_visit' ? 'Due date *' : 'When'} value={nextAt} onChange={(e) => setNextAt(e.target.value)} InputLabelProps={{ shrink: true }} />
          {/* #routine-visit-redesign — Task + Due Date are both required for this template; other templates keep the date optional. */}
          <Button size="small" variant="contained" onClick={saveNext} disabled={!nextType || (wf.template === 'routine_visit' && !nextAt)}>Save</Button>
        </Stack>
      ) : <Typography variant="body2" color="text.secondary">—</Typography>}
      </>)}

      {wf.steps.some((s) => s.manual) && isSales && (
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1.5 }}>
          * Steps marked with an asterisk are ticked manually — click the circle above.
        </Typography>
      )}

      {!wf.canCheckout && (
        <Alert severity="info" sx={{ mt: 2 }}>Conversation is required before you can check out.</Alert>
      )}
    </Paper>
  );
}
