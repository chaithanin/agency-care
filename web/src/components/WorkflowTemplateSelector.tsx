import { useState } from 'react';
import { MenuItem, TextField, InputAdornment, Tooltip } from '@mui/material';
import LockIcon from '@mui/icons-material/Lock';
import { api, errMsg } from '../api/client';
import type { WorkflowProgress } from './VisitWorkflowPanel';
import { isTemplateActive } from '../constants/templates';

/**
 * #template-availability / #visit-agency-redesign — the shared Visit Workflow template selector.
 *
 * Requirements:
 *  - stays visible on the workflow page for every template (Visit Agency AND Call / Text);
 *  - only the currently-active templates may be chosen (Requirement 1B), but the plan's OWN current
 *    template is always listed so an existing plan on any template still renders its real value;
 *  - switching is allowed only BEFORE meaningful workflow progress; once any persisted step beyond
 *    Plan is done the selector locks (disabled + lock affordance) — Requirement 1C Option A.
 *
 * "Meaningful progress" is derived from the authoritative backend progress (wf.steps), NOT a local
 * flag: switching only clears/reinitialises template-specific state when there is none yet (Plan
 * fields — Purpose/Notes/Checklist — are shared by both active templates), so no data is destroyed.
 */
export function hasMeaningfulProgress(wf: WorkflowProgress | null): boolean {
  return !!wf?.steps.some((s) => s.key !== 'plan' && s.done);
}

export default function WorkflowTemplateSelector({
  wf,
  isSales,
  onChanged,
}: {
  wf: WorkflowProgress | null;
  isSales: boolean;
  onChanged: (wf: WorkflowProgress) => void;
}) {
  const [err, setErr] = useState('');
  if (!wf) return null;
  const locked = hasMeaningfulProgress(wf);
  // Active templates + the plan's current template (so a plan already on a non-active template still
  // shows its real value and is never silently rewritten).
  const options = wf.templates.filter((t) => isTemplateActive(t.key) || t.key === wf.template);

  const change = async (template: string) => {
    if (template === wf.template || !isTemplateActive(template)) return;
    setErr('');
    try {
      const { data } = await api.patch<WorkflowProgress>(`/visits/plans/${wf.planId}/workflow/template`, { template });
      onChanged(data);
    } catch (e) {
      setErr(errMsg(e));
    }
  };

  return (
    <TextField
      select
      size="small"
      label="Template"
      value={wf.template}
      disabled={!isSales || locked}
      error={!!err}
      helperText={err || (locked ? 'Locked after workflow progress' : undefined)}
      onChange={(e) => change(e.target.value)}
      sx={{ minWidth: 190 }}
      InputProps={
        locked
          ? {
              startAdornment: (
                <InputAdornment position="start">
                  <Tooltip title="Template is locked once the workflow has progressed beyond Plan">
                    <LockIcon fontSize="small" color="disabled" />
                  </Tooltip>
                </InputAdornment>
              ),
            }
          : undefined
      }
    >
      {options.map((t) => (
        <MenuItem key={t.key} value={t.key}>
          {t.label}
        </MenuItem>
      ))}
    </TextField>
  );
}
