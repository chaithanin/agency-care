import { useState } from 'react';
import { MenuItem, TextField, InputAdornment, Tooltip } from '@mui/material';
import LockIcon from '@mui/icons-material/Lock';
import { api, errMsg } from '../api/client';
import type { WorkflowProgress } from './VisitWorkflowPanel';
import { isTemplateActive } from '../constants/templates';
import { useAuth } from '../auth/AuthContext';
import { can } from '../auth/roleAccess';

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
 *
 * #fix-wrong-category (owner, 2026-10-30) — a manager is not subject to the lock. A category filed
 * wrongly only becomes visible once the work is done, which is precisely when the lock closed, and
 * the lock was shut to managers as well (`disabled={!isSales}`) — so a mis-filed row could not be
 * corrected by anyone. The backend enforces the same two rules now, so this is an affordance, not
 * the gate.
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
  const { user } = useAuth();
  const [err, setErr] = useState('');
  if (!wf) return null;
  // Same three roles the API checks, so the control and the server agree on who may correct a row.
  const canOverride = can(user, ['manager', 'admin', 'super_admin']);
  const locked = hasMeaningfulProgress(wf) && !canOverride;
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
      disabled={(!isSales && !canOverride) || locked}
      error={!!err}
      helperText={
        err
        || (locked ? 'Locked after workflow progress' : undefined)
        || (canOverride && hasMeaningfulProgress(wf) ? 'Manager correction — the change is recorded' : undefined)
      }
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
