import { useEffect, useMemo, useState } from 'react';
import {
  Alert, Autocomplete, Box, Chip, Divider, FormControlLabel, Paper, Radio, RadioGroup, Stack, TextField, ToggleButton,
  ToggleButtonGroup, Typography,
} from '@mui/material';
import { api, errMsg } from '../api/client';
import { ACTIVITY_KINDS, kindOf, type ActivityKind, type ProjectsShownMode } from '../constants/activityKinds';
import { toast } from './toast';

// #activity-overhaul — the plan page's "Type of activity" selector (all 11 kinds, grouped so a seller
// can pick quickly) plus who/what/when: participants, co-user, projects shown and the start time.
// One panel, used for every workflow template — the same names appear everywhere else in the app.

interface Opt { id: string; name: string }

export interface KindPlan {
  id: string;
  status: string;
  activityKind?: string | null;
  workflowTemplate?: string | null;
  communicationType?: string | null;
  employeeId?: string;
  participantEmployeeIds?: string[];
  coUserIds?: string[];
  projectsShownMode?: string | null;
  projectsShownIds?: string[];
  startTime?: string | null;
  checkin?: unknown;
  report?: unknown;
}

const GROUPS: { title: string; keys: ActivityKind[] }[] = [
  { title: 'Call / Text (plan to call or text)', keys: ['call_agency', 'text_agency', 'agency_called_us', 'agency_texted_us'] },
  { title: 'Meetings & visits', keys: ['visit_agency_office', 'agency_visits_us', 'orientation', 'new_agency'] },
  { title: 'Customers', keys: ['new_customer_by_agency', 'old_customer', 'walk_in_customer'] },
];

export default function ActivityKindPanel({
  plan, isSales, reload, bumpWf,
}: { plan: KindPlan; isSales: boolean; reload: () => Promise<void>; bumpWf: () => void }) {
  const kind = kindOf(plan);
  const locked = plan.status === 'done' || plan.status === 'cancelled';
  const [err, setErr] = useState('');
  const [employees, setEmployees] = useState<Opt[]>([]);
  const [users, setUsers] = useState<Opt[]>([]);
  const [projects, setProjects] = useState<Opt[]>([]);

  const [mode, setMode] = useState<ProjectsShownMode | ''>((plan.projectsShownMode as ProjectsShownMode) ?? '');
  const [projIds, setProjIds] = useState<string[]>(plan.projectsShownIds ?? []);
  useEffect(() => { setMode((plan.projectsShownMode as ProjectsShownMode) ?? ''); setProjIds(plan.projectsShownIds ?? []); }, [plan.projectsShownMode, plan.projectsShownIds]);

  useEffect(() => {
    void Promise.all([
      api.get<Opt[]>('/employees').then((r) => r.data ?? []).catch(() => []),
      api.get<Opt[] | { users: Opt[] }>('/users', { params: { limit: 200, active: true } })
        .then((r) => (Array.isArray(r.data) ? r.data : r.data?.users ?? [])).catch(() => []),
      api.get<Opt[]>('/projects').then((r) => r.data ?? []).catch(() => []),
    ]).then(([e, u, p]) => { setEmployees(e); setUsers(u); setProjects(p); });
  }, []);

  const participants = useMemo(() => employees.filter((e) => (plan.participantEmployeeIds ?? []).includes(e.id)), [employees, plan.participantEmployeeIds]);
  const coUsers = useMemo(() => users.filter((u) => (plan.coUserIds ?? []).includes(u.id)), [users, plan.coUserIds]);
  const shown = useMemo(() => projects.filter((p) => projIds.includes(p.id)), [projects, projIds]);

  const patch = async (path: string, body: unknown, ok?: string) => {
    setErr('');
    try {
      await api.patch(`/visits/plans/${plan.id}/${path}`, body);
      await reload(); bumpWf();
      if (ok) toast.success(ok);
    } catch (e) { setErr(errMsg(e)); }
  };

  const changeKind = (next: ActivityKind | null) => {
    if (!next || next === kind) return;
    void patch('activity-kind', { activityKind: next }, `Type: ${ACTIVITY_KINDS[next].label}`);
  };

  const saveProjects = (m: ProjectsShownMode, ids: string[]) => {
    setMode(m); setProjIds(ids);
    // incomplete picks are saved as soon as they are valid, so a half-finished choice never errors
    if (m === 'none' || (m === 'one' && ids.length === 1) || (m === 'several' && ids.length >= 2)) {
      void patch('extras', { projectsShownMode: m, projectsShownIds: ids });
    }
  };

  return (
    <Paper sx={{ p: 2, mb: 2 }}>
      <Stack direction="row" justifyContent="space-between" alignItems="center" flexWrap="wrap" gap={1} mb={1}>
        <Typography variant="h6" fontWeight={700}>Type of activity</Typography>
        {kind
          ? <Chip color={ACTIVITY_KINDS[kind].color} label={`${ACTIVITY_KINDS[kind].emoji} ${ACTIVITY_KINDS[kind].label}`} />
          : <Chip color="warning" variant="outlined" label="Not chosen yet — pick call or text below" />}
      </Stack>
      {err && <Alert severity="error" sx={{ mb: 1 }} onClose={() => setErr('')}>{err}</Alert>}

      <Stack spacing={1.2}>
        {GROUPS.map((g) => (
          <Box key={g.title}>
            <Typography variant="caption" color="text.secondary">{g.title}</Typography>
            <ToggleButtonGroup
              exclusive size="small" value={kind} disabled={!isSales || locked} sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5, mt: 0.3 }}
              onChange={(_, v) => changeKind(v as ActivityKind | null)}
            >
              {g.keys.map((k) => (
                <ToggleButton key={k} value={k} sx={{ textTransform: 'none', borderRadius: '8px !important', border: '1px solid', borderColor: 'divider' }}>
                  {ACTIVITY_KINDS[k].emoji}&nbsp;{ACTIVITY_KINDS[k].label}
                </ToggleButton>
              ))}
            </ToggleButtonGroup>
          </Box>
        ))}
      </Stack>

      <Divider sx={{ my: 2 }} />

      <Stack spacing={2}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2}>
          <Autocomplete
            multiple fullWidth size="small" options={employees.filter((e) => e.id !== plan.employeeId)} value={participants}
            disabled={!isSales || locked}
            getOptionLabel={(o) => o.name ?? ''} isOptionEqualToValue={(a, b) => a.id === b.id}
            onChange={(_, v) => patch('extras', { participantEmployeeIds: v.map((x) => x.id) })}
            renderInput={(p) => <TextField {...p} label="Other salespeople on this activity" placeholder="Add a participant" />}
          />
          <Autocomplete
            multiple fullWidth size="small" options={users} value={coUsers} disabled={!isSales || locked}
            getOptionLabel={(o) => o.name ?? ''} isOptionEqualToValue={(a, b) => a.id === b.id}
            onChange={(_, v) => patch('extras', { coUserIds: v.map((x) => x.id) })}
            renderInput={(p) => <TextField {...p} label="Co-user (another user profile)" placeholder="Add a user" />}
          />
          <TextField
            size="small" type="time" label="Time" value={plan.startTime ?? ''} InputLabelProps={{ shrink: true }}
            disabled={!isSales || locked} sx={{ minWidth: 130 }}
            onChange={(e) => patch('extras', { startTime: e.target.value || null })}
          />
        </Stack>

        <Box>
          <Typography variant="caption" color="text.secondary">Projects shown</Typography>
          <RadioGroup
            row value={mode}
            onChange={(e) => saveProjects(e.target.value as ProjectsShownMode, e.target.value === 'none' ? [] : projIds)}
          >
            <FormControlLabel value="none" control={<Radio size="small" disabled={!isSales || locked} />} label="No project shown" />
            <FormControlLabel value="one" control={<Radio size="small" disabled={!isSales || locked} />} label="One project" />
            <FormControlLabel value="several" control={<Radio size="small" disabled={!isSales || locked} />} label="Several projects" />
          </RadioGroup>
          {(mode === 'one' || mode === 'several') && (
            <Autocomplete
              multiple fullWidth size="small" options={projects} value={shown} disabled={!isSales || locked}
              getOptionLabel={(o) => o.name ?? ''} isOptionEqualToValue={(a, b) => a.id === b.id}
              getOptionDisabled={() => mode === 'one' && projIds.length >= 1}
              onChange={(_, v) => saveProjects(mode, v.map((x) => x.id))}
              renderInput={(p) => (
                <TextField {...p} label={mode === 'one' ? 'Project shown (1)' : 'Projects shown (2 or more)'}
                  helperText={mode === 'several' && projIds.length < 2 ? 'Pick at least two projects to save' : undefined} />
              )}
            />
          )}
        </Box>
      </Stack>
    </Paper>
  );
}
