import {
  Autocomplete, Box, Button, FormControl, IconButton, InputLabel, MenuItem, Paper, Select, Stack, TextField, Tooltip, Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/Delete';
import StaffName from '../StaffName';
import { TASK_TYPES } from '../../utils/taskTypes';
import { EMPTY_SUBTASK, SUBTASK_MAX, type StaffOption, type SubtaskRow } from '../../utils/workflowStart';

/**
 * The sub-tasks of a main task (owner, 2026-12-15): a title, a date, an optional time and ONE person
 * each. Every one becomes a real task for that person when the main task starts, so it is in their
 * My Day, calendars and reminders. The rule and its words: utils/workflowStart.ts (subtaskProblem)
 * and, deciding, api/src/workflow/workflow-subtasks.rules.ts.
 *
 * `fixedPerson`: a seller gives sub-tasks only to themselves (owner, 2026-12-16), so every row's person
 * is them and cannot be changed (null: they have no staff record, and the server will refuse).
 */
export default function SubtaskRowsEditor({ rows, onChange, employees, today, fixedPerson }: {
  rows: SubtaskRow[]; onChange: (rows: SubtaskRow[]) => void; employees: StaffOption[]; today: string;
  fixedPerson?: StaffOption | null;
}) {
  const fixed = fixedPerson !== undefined;
  const staff = employees.filter((e) => e.isActive !== false);
  const set = (i: number, patch: Partial<SubtaskRow>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <Stack spacing={1.25}>
      {fixed && (
        <Typography variant="caption" color="text.secondary">
          As a seller you give sub-tasks only to yourself, as with every task.
        </Typography>
      )}
      {rows.map((r, i) => (
        <Paper key={i} variant="outlined" sx={{ p: 1.25 }}>
          <Stack spacing={1}>
            <Stack direction="row" spacing={1} alignItems="center">
              <Typography variant="caption" sx={{ minWidth: 18, fontWeight: 700 }}>{i + 1}.</Typography>
              <TextField size="small" label="Sub-task title" required value={r.title} fullWidth
                onChange={(e) => set(i, { title: e.target.value })} inputProps={{ maxLength: 200 }} />
              <Tooltip title="Remove sub-task">
                <span>
                  <IconButton size="small" aria-label={`Remove sub-task ${i + 1}`} disabled={rows.length === 1}
                    onClick={() => onChange(rows.filter((_, j) => j !== i))}><DeleteIcon fontSize="small" /></IconButton>
                </span>
              </Tooltip>
            </Stack>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ pl: { sm: 3.25 } }}>
              <TextField size="small" label="Date" type="date" required value={r.dueDate}
                onChange={(e) => set(i, { dueDate: e.target.value })}
                InputLabelProps={{ shrink: true }} inputProps={{ min: today }} sx={{ width: { sm: 160 } }} />
              <TextField size="small" label="Time (optional)" type="time" value={r.dueTime}
                onChange={(e) => set(i, { dueTime: e.target.value })}
                InputLabelProps={{ shrink: true }} sx={{ width: { sm: 130 } }} />
              <Autocomplete
                size="small" options={staff} value={fixed ? fixedPerson : r.person} disabled={fixed} sx={{ flex: 1, minWidth: 0 }}
                getOptionLabel={(o) => (o.code ? `${o.name} (${o.code})` : o.name)}
                isOptionEqualToValue={(a, b) => a.id === b.id}
                onChange={(_, v) => set(i, { person: v })}
                renderOption={(props, o) => (
                  <li {...props} key={o.id}><StaffName name={o.name} employeeId={o.id} size={22} sub={o.code} /></li>
                )}
                renderInput={(p) => <TextField {...p} label="Person" required />}
              />
              <FormControl size="small" sx={{ width: { sm: 130 } }}>
                <InputLabel>Tag</InputLabel>
                <Select value={r.tag} label="Tag" onChange={(e) => set(i, { tag: e.target.value })}>
                  <MenuItem value="">—</MenuItem>
                  {TASK_TYPES.map((t) => <MenuItem key={t.key} value={t.key}>{t.label}</MenuItem>)}
                </Select>
              </FormControl>
            </Stack>
          </Stack>
        </Paper>
      ))}
      <Box>
        <Button size="small" startIcon={<AddIcon />} disabled={rows.length >= SUBTASK_MAX}
          onClick={() => onChange([...rows, { ...EMPTY_SUBTASK, dueDate: rows[rows.length - 1]?.dueDate || today, person: fixed ? fixedPerson : null }])}>
          Add sub-task
        </Button>
      </Box>
    </Stack>
  );
}
