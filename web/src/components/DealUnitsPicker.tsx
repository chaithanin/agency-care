import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert, Autocomplete, Box, Chip, CircularProgress, MenuItem, Stack, TextField, Typography,
} from '@mui/material';
import { api, errMsg } from '../api/client';
import { formatMoney } from '../utils/format';
import {
  PickableUnit, chosenUnits, holdSummary, knownUnits, nextUnitIds, optionsFor, pickProblem, unitLabel,
} from '../utils/unitPicks';

/**
 * Which units a deal is for.
 *
 * Until now a deal could not say. The field the Leads dialog calls "Unit" is a QUANTITY
 * (`unitCount`), and the real `Unit` row was attached to a deal in only two places: creating a
 * booking from the Bookings page, and Convert to Sold Deal. A deal sitting in the pipeline held
 * nothing, so two salespeople could both be selling A-1204 and the second found out at conversion.
 *
 * Picking here is NOT a reservation. The exclusive hold is taken by the server when the deal
 * reaches Holding / Reservation, and released when it falls back out or is lost — the owner's
 * choice, 2026-11-17. The panel says which of the two state the deal is in rather than letting
 * people assume the stronger one.
 *
 * Every unit the deal lists is drawn, whichever project is on screen and whatever has happened to
 * it since - see utils/unitPicks.ts for the two faults that came from drawing less.
 */

export type { PickableUnit };

interface Props {
  dealId: string;
  value: string[];
  onChange: (unitIds: string[]) => void;
  /** True once the deal's stage means the picked units are actually held. */
  held: boolean;
  disabled?: boolean;
}

interface UnitsAnswer {
  project: string | null;
  projects: string[];
  units: PickableUnit[];
  /** The deal's own list, each with what is true of it for this deal. */
  picked?: PickableUnit[];
}

export default function DealUnitsPicker({ dealId, value, onChange, held, disabled }: Props) {
  const [units, setUnits] = useState<PickableUnit[]>([]);
  const [picked, setPicked] = useState<PickableUnit[]>([]);
  const [projects, setProjects] = useState<string[]>([]);
  const [project, setProject] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  // Every unit any project has listed since the dialog opened. A unit chosen in project X has to
  // stay drawable after the selector moves to project Y, and X's list is gone by then.
  const seen = useRef<Map<string, PickableUnit>>(new Map());

  const load = useCallback((wanted?: string) => {
    setLoading(true); setError('');
    api.get<UnitsAnswer>(`/deals/${dealId}/units`, { params: wanted ? { project: wanted } : {} })
      .then((r) => {
        const listed = (r.data?.units ?? []).map((u) => ({ ...u, project: u.project ?? r.data?.project ?? null }));
        for (const u of listed) seen.current.set(u.id, u);
        setUnits(listed);
        setPicked(r.data?.picked ?? []);
        setProjects(r.data?.projects ?? []);
        if (r.data?.project) setProject(r.data.project);
      })
      // Reported, not swallowed: an empty picker and a failed fetch look identical, and the first
      // reads as "this project is sold out".
      .catch((e) => { setUnits([]); setError(errMsg(e)); })
      .finally(() => setLoading(false));
  }, [dealId]);

  useEffect(() => { seen.current = new Map(); load(); }, [load]);

  const known = useMemo(() => knownUnits(picked, [...seen.current.values()]), [picked, units]); // eslint-disable-line react-hooks/exhaustive-deps
  const chosen = chosenUnits(value, known);
  const summary = holdSummary(held, chosen);
  // Ids nothing is known about yet. Kept on every change (nextUnitIds) and counted here so the
  // person is told they exist rather than seeing a shorter list than the deal has.
  const undrawn = value.length - chosen.length;

  return (
    <Stack spacing={1}>
      <Stack direction="row" alignItems="center" spacing={1} flexWrap="wrap" useFlexGap>
        <Typography variant="subtitle2" fontWeight={700}>Units</Typography>
        {loading && <CircularProgress size={14} />}
        <Chip
          size="small"
          color={!held ? 'default' : summary.ok ? 'warning' : 'error'}
          variant={held ? 'filled' : 'outlined'}
          label={!held ? 'Not held yet' : summary.ok ? 'Held for this deal' : 'Not all held'}
        />
        <Typography variant="caption" color={summary.ok ? 'text.secondary' : 'error'}>
          {summary.text}
        </Typography>
      </Stack>

      {error && <Alert severity="error" sx={{ py: 0 }}>{error}</Alert>}

      {projects.length > 1 && (
        <TextField
          select size="small" label="Project" value={project} disabled={disabled}
          onChange={(e) => { setProject(e.target.value); load(e.target.value); }}
          sx={{ maxWidth: 280 }}
          helperText="This deal is interested in more than one — units already chosen stay chosen"
        >
          {projects.map((p) => <MenuItem key={p} value={p}>{p}</MenuItem>)}
        </TextField>
      )}

      <Autocomplete
        multiple
        filterSelectedOptions
        disabled={disabled}
        options={optionsFor(units, chosen)}
        value={chosen}
        getOptionLabel={(u) => unitLabel(u, project)}
        isOptionEqualToValue={(a, b) => a.id === b.id}
        onChange={(_, next) => onChange(nextUnitIds(value, next, known))}
        renderTags={(tags, getTagProps) => tags.map((u, index) => {
          const problem = pickProblem(u);
          const { key, ...tagProps } = getTagProps({ index });
          return (
            <Chip
              key={key} size="small" {...tagProps}
              color={problem ? 'error' : 'default'}
              label={problem ? `${unitLabel(u, project)} — ${problem}` : unitLabel(u, project)}
            />
          );
        })}
        renderOption={(props, u) => (
          <Box component="li" {...props} key={u.id}>
            <Stack direction="row" spacing={1} alignItems="baseline" sx={{ width: '100%' }}>
              <Typography variant="body2" fontWeight={600}>{unitLabel(u, project)}</Typography>
              {u.size && <Typography variant="caption" color="text.secondary">{u.size}</Typography>}
              <Box sx={{ flex: 1 }} />
              {u.priceTC != null && <Typography variant="caption">{formatMoney(u.priceTC)}</Typography>}
            </Stack>
          </Box>
        )}
        renderInput={(params) => (
          <TextField
            {...params} size="small" label="Unit / Room"
            placeholder={units.length ? 'Search a room number' : 'No units available in this project'}
          />
        )}
      />

      {undrawn > 0 && !loading && (
        <Typography variant="caption" color="text.secondary">
          {undrawn} more unit{undrawn === 1 ? '' : 's'} on this deal could not be loaded and {undrawn === 1 ? 'is' : 'are'} kept as {undrawn === 1 ? 'it is' : 'they are'}.
        </Typography>
      )}
    </Stack>
  );
}
