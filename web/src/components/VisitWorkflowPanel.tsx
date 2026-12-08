import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Box, Paper, Stack, Typography, Chip, LinearProgress, Checkbox, FormControlLabel,
  Alert, CircularProgress, Divider,
} from '@mui/material';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import RadioButtonUncheckedIcon from '@mui/icons-material/RadioButtonUnchecked';
import { api, errMsg } from '../api/client';
import WorkflowTemplateSelector from './WorkflowTemplateSelector';
import NextActionSection from './NextActionSection';
import LoadError from './LoadError';
import ReasonDialog from './ReasonDialog';
import { isReportOnly } from '../utils/reportTypes';

interface Step { key: string; label: string; done: boolean; manual?: boolean }
interface ChecklistItem { key: string; label: string; done: boolean }
export interface WorkflowProgress {
  planId: string;
  template: string; templateLabel: string;
  templates: { key: string; label: string }[];
  /** 'call' | 'text' recorded on the activity, else what was planned. */
  callOrText?: string | null;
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
export default function VisitWorkflowPanel({
  planId, isSales, onChanged, refreshKey, askNextAction = true,
}: {
  planId: string; isSales: boolean; onChanged?: (p: WorkflowProgress) => void; refreshKey?: number;
  /** False once the report form is on the page: the follow-up is asked there, with the report (2026-12-08). */
  askNextAction?: boolean;
}) {
  const [wf, setWf] = useState<WorkflowProgress | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');
  const [noteFor, setNoteFor] = useState<string | null>(null);

  // Held in a ref: the page passes a new function on every render, and `apply` -> `load` -> the effect
  // below would otherwise read the workflow again after every answer, without end.
  const changed = useRef(onChanged);
  changed.current = onChanged;
  const apply = useCallback((p: WorkflowProgress) => { setWf(p); changed.current?.(p); }, []);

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
  const sendOutcome = async (outcome: string, note?: string) => {
    try { const { data } = await api.patch<WorkflowProgress>(`/visits/plans/${planId}/workflow/outcome`, { outcome, note }); apply(data); }
    catch (e) { setErr(errMsg(e)); }
  };
  const setOutcome = async (outcome: string) => {
    // Agency Closed ต้องมีเหตุผล (ฝั่ง API ยังบังคับ GPS check-in + รูปถ่ายด้วย)
    if (OUTCOMES.find((o) => o.key === outcome)?.needsNote) { setNoteFor(outcome); return; }
    await sendOutcome(outcome);
  };

  if (loading && !wf) return <Paper sx={{ p: 2, mb: 2, textAlign: 'center' }}><CircularProgress size={22} /></Paper>;
  // the primary load failed — say so instead of silently rendering nothing
  if (!wf) return err ? <LoadError what="the visit workflow" error={err} onRetry={load} /> : null;

  return (
    <Paper sx={{ p: 2, mb: 2 }}>
      <Stack direction="row" justifyContent="space-between" alignItems="center" mb={1} flexWrap="wrap" gap={1}>
        <Typography variant="h6" fontWeight={700}>Workflow</Typography>
        <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap">
          {/* #template-availability — shared selector: stays visible, active-templates-only, locks
              after meaningful progress. Replaces the old unrestricted inline dropdown. */}
          <WorkflowTemplateSelector wf={wf} isSales={isSales} onChanged={apply} />
          <Chip color={wf.percent === 100 ? 'success' : 'primary'}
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
              <Typography variant="body2" sx={{ mt: 0.3, px: 0.5, textAlign: 'center' }}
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

      {/* Next Action — extracted to <NextActionSection>. #visit-agency-redesign (Option A): for
          Visit Agency (routine_visit) it is rendered at the END of the stage content (see
          RoutineVisitFlow in VisitDetailPage), NOT here in the header panel above the content. The
          report-only types ask for it in their report form. Every other template that uses this
          shared panel has Next Action here until its report form is on the page. */}
      {askNextAction && wf.template !== 'routine_visit' && !isReportOnly(wf.template) && (
        <NextActionSection wf={wf} isSales={isSales} onChanged={apply} />
      )}

      {wf.steps.some((s) => s.manual) && isSales && (
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1.5 }}>
          * Steps marked with an asterisk are ticked manually — click the circle above.
        </Typography>
      )}

      {!wf.canCheckout && (
        <Alert severity="info" sx={{ mt: 2 }}>Conversation is required before you can check out.</Alert>
      )}

      <ReasonDialog
        open={!!noteFor}
        title={`Mark as ${OUTCOMES.find((o) => o.key === noteFor)?.label ?? 'this outcome'}`}
        label="Reason"
        description={'Say why, for example "Office closed due to holiday".\nA GPS check-in and a photo are still required as evidence.'}
        required
        confirmLabel="Save outcome"
        onCancel={() => setNoteFor(null)}
        onConfirm={(note) => { const o = noteFor; setNoteFor(null); if (o) sendOutcome(o, note); }}
      />
    </Paper>
  );
}
