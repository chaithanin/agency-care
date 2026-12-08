import { useState } from 'react';
import { ListItemText, MenuItem, TextField, InputAdornment, Tooltip } from '@mui/material';
import LockIcon from '@mui/icons-material/Lock';
import { api, errMsg } from '../api/client';
import type { WorkflowProgress } from './VisitWorkflowPanel';
import { REPORT_TYPES, planReportType, reportTypeByKey } from '../utils/reportTypes';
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
 *
 * Type of report (owner, 2026-12-08) — it offered two values, Visit Agency and Call / Text, so a
 * report about a customer an agency brought had to be filed as a call. It now offers the eight types
 * of utils/reportTypes.ts, with Call and Text as two of them. An activity on an earlier template, or a
 * Call / Text nobody has said which of the two, keeps its own value in the list until it is changed.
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
  const current = planReportType({ workflowTemplate: wf.template, communicationType: wf.callOrText });
  // Not one of the eight: its real value is shown, and never silently rewritten.
  const own = current ? null : { key: `template:${wf.template}`, label: wf.templateLabel };

  const change = async (key: string) => {
    const next = reportTypeByKey(key);
    if (!next || next.key === current?.key) return;
    setErr('');
    try {
      const { data } = await api.patch<WorkflowProgress>(`/visits/plans/${wf.planId}/workflow/template`, {
        template: next.template, ...(next.callOrText ? { callOrText: next.callOrText } : {}),
      });
      onChanged(data);
    } catch (e) {
      setErr(errMsg(e));
    }
  };

  return (
    <TextField
      select
      size="small"
      label="Type of report"
      value={current?.key ?? own!.key}
      disabled={(!isSales && !canOverride) || locked}
      error={!!err}
      helperText={
        err
        || (locked ? 'Locked after workflow progress' : undefined)
        || (canOverride && hasMeaningfulProgress(wf) ? 'Manager correction — the change is recorded' : undefined)
      }
      onChange={(e) => change(e.target.value)}
      sx={{ minWidth: 250 }}
      SelectProps={{ renderValue: () => current?.label ?? own!.label }}
      InputProps={
        locked
          ? {
              startAdornment: (
                <InputAdornment position="start">
                  <Tooltip title="The type is locked once the work has started. A manager can still correct it.">
                    <LockIcon fontSize="small" color="disabled" />
                  </Tooltip>
                </InputAdornment>
              ),
            }
          : undefined
      }
    >
      {own && <MenuItem value={own.key}>{own.label}</MenuItem>}
      {REPORT_TYPES.map((t) => (
        <MenuItem key={t.key} value={t.key}>
          <ListItemText primary={t.label} secondary={t.hint} sx={{ my: 0 }}
            primaryTypographyProps={{ variant: 'body2' }} secondaryTypographyProps={{ variant: 'caption' }} />
        </MenuItem>
      ))}
    </TextField>
  );
}
