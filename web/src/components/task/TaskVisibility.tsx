import { useEffect, useState } from 'react';
import { Chip, FormControl, FormControlLabel, FormHelperText, FormLabel, Radio, RadioGroup } from '@mui/material';
import LockRoundedIcon from '@mui/icons-material/LockRounded';
import { api, errMsg } from '../../api/client';

/**
 * Who can see a task (owner, 2026-12-08: "visible to all manager or only to you and the manager above
 * you"). The rule is the server's (api/src/task/task-private.rules.ts); this asks it whether the
 * person signed in has the choice, and names the manager who would still see the task.
 */
export type TaskVisibility = 'managers' | 'private';

interface Choice { allowed: boolean; manager: string | null; note: string | null }

export function TaskVisibilityField({ value, onChange, fontSize }: {
  value: TaskVisibility; onChange: (v: TaskVisibility) => void;
  /** The Management pages are set in larger type. */
  fontSize?: number;
}) {
  const [choice, setChoice] = useState<Choice | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    api.get<Choice>('/tasks/visibility')
      .then((r) => { if (live) setChoice(r.data); })
      .catch((e) => { if (live) setError(errMsg(e)); });
    return () => { live = false; };
  }, []);
  const label = { '& .MuiFormControlLabel-label': { fontSize } };
  return (
    <FormControl>
      <FormLabel id="task-visibility" sx={{ fontSize, fontWeight: 700 }}>Who can see it?</FormLabel>
      <RadioGroup aria-labelledby="task-visibility" value={value} onChange={(_, v) => onChange(v as TaskVisibility)}>
        <FormControlLabel value="managers" control={<Radio />} label="All managers" sx={label} />
        <FormControlLabel value="private" control={<Radio />} disabled={value !== 'private' && !choice?.allowed} sx={label}
          label={choice?.allowed && !choice.manager ? 'Only me' : `Only me and the manager above me${choice?.manager ? ` (${choice.manager})` : ''}`} />
      </RadioGroup>
      <FormHelperText sx={{ mx: 0 }}>
        {error ? `Couldn't check who your manager is. ${error}`
          : choice?.note ?? 'The people you put on the task always see it.'}
      </FormHelperText>
    </FormControl>
  );
}

/** Shown on a task that not every manager sees. Nothing on the others. */
export function PrivateTaskChip({ visibility, to }: { visibility?: string; to?: string[] }) {
  if (visibility !== 'private') return null;
  return (
    <Chip size="small" variant="outlined" icon={<LockRoundedIcon />}
      label={to?.length ? `Private: ${to.join(' and ')}` : 'Private'} sx={{ fontWeight: 700 }} />
  );
}
