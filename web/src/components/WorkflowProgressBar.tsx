import { Box, Chip, LinearProgress, Paper, Stack, Typography } from '@mui/material';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import RadioButtonUncheckedIcon from '@mui/icons-material/RadioButtonUnchecked';
import type { ReactNode } from 'react';
import type { WorkflowProgress } from './VisitWorkflowPanel';

/**
 * Read-only workflow progress header — percent chip + bar + step dots. Standalone so templates that
 * render their own bespoke stage UI (e.g. Call / Text) still show the same progress indicator that
 * the generic VisitWorkflowPanel shows for Visit Agency. `action` sits in its heading (the type of report),
 * so there is one Workflow card and not two on top of each other (owner, 2026-12-08).
 */
export default function WorkflowProgressBar({ wf, action }: { wf: WorkflowProgress | null; action?: ReactNode }) {
  if (!wf) return null;
  return (
    <Paper sx={{ p: 2, mb: 2 }}>
      <Stack direction="row" justifyContent="space-between" alignItems="center" mb={1} flexWrap="wrap" gap={1}>
        <Typography variant="h6" fontWeight={700}>Workflow</Typography>
        <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap">
          {action}
          <Chip color={wf.percent === 100 ? 'success' : 'primary'}
            label={wf.percent === 100 ? 'Completed' : `${wf.percent}% · ${wf.currentLabel}`} />
        </Stack>
      </Stack>

      <LinearProgress variant="determinate" value={wf.percent} aria-label={`Workflow ${wf.percent}% complete`} sx={{ height: 8, borderRadius: 4, mb: 1.5 }} />

      {/* stepper ●────●────● */}
      <Stack direction="row" spacing={0} sx={{ overflowX: 'auto', pb: 0.5 }}>
        {wf.steps.map((s, i) => (
          <Stack key={s.key} direction="row" alignItems="center" sx={{ flexShrink: 0 }}>
            <Stack alignItems="center" sx={{ minWidth: 68 }}>
              {s.done
                ? <CheckCircleIcon fontSize="small" color="success" titleAccess="Done" />
                : <RadioButtonUncheckedIcon fontSize="small" color={s.key === wf.currentStep ? 'primary' : 'disabled'}
                    titleAccess={s.key === wf.currentStep ? 'Current step' : 'Not started'} />}
              <Typography variant="body2" sx={{ mt: 0.3, px: 0.5, textAlign: 'center' }}
                color={s.done ? 'success.main' : s.key === wf.currentStep ? 'primary.main' : 'text.disabled'}
                fontWeight={s.key === wf.currentStep ? 700 : 400}>
                {s.label}
              </Typography>
            </Stack>
            {i < wf.steps.length - 1 && (
              <Box sx={{ width: 18, height: 2, bgcolor: s.done ? 'success.main' : 'divider', mb: 2 }} />
            )}
          </Stack>
        ))}
      </Stack>
    </Paper>
  );
}
