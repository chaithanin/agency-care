import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Autocomplete, Box, Chip, CircularProgress, MenuItem, Stack, TextField, Typography,
} from '@mui/material';
import { api, errMsg } from '../api/client';
import { formatMoney } from '../utils/format';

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
 */

export interface PickableUnit {
  id: string;
  room: string;
  building?: string | null;
  floor?: string | null;
  roomType?: string | null;
  size?: string | null;
  status: string;
  priceTC?: number | null;
  bookingId?: string | null;
}

interface Props {
  dealId: string;
  value: string[];
  onChange: (unitIds: string[]) => void;
  /** True once the deal's stage means the picked units are actually held. */
  held: boolean;
  disabled?: boolean;
}

const label = (u: PickableUnit) =>
  [u.building, u.floor, u.room].filter(Boolean).join(' · ') + (u.roomType ? ` (${u.roomType})` : '');

export default function DealUnitsPicker({ dealId, value, onChange, held, disabled }: Props) {
  const [units, setUnits] = useState<PickableUnit[]>([]);
  const [projects, setProjects] = useState<string[]>([]);
  const [project, setProject] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback((wanted?: string) => {
    setLoading(true); setError('');
    api.get<{ project: string | null; projects: string[]; units: PickableUnit[] }>(
      `/deals/${dealId}/units`, { params: wanted ? { project: wanted } : {} },
    )
      .then((r) => {
        setUnits(r.data?.units ?? []);
        setProjects(r.data?.projects ?? []);
        if (r.data?.project) setProject(r.data.project);
      })
      // Reported, not swallowed: an empty picker and a failed fetch look identical, and the first
      // reads as "this project is sold out".
      .catch((e) => { setUnits([]); setError(errMsg(e)); })
      .finally(() => setLoading(false));
  }, [dealId]);

  useEffect(() => { load(); }, [load]);

  const chosen = units.filter((u) => value.includes(u.id));
  // A unit the deal holds from a project that is not the one on screen is still part of the deal.
  // Showing only what this project returned would make it look as though the pick had been lost.
  const unknownCount = value.length - chosen.length;

  return (
    <Stack spacing={1}>
      <Stack direction="row" alignItems="center" spacing={1} flexWrap="wrap" useFlexGap>
        <Typography variant="subtitle2" fontWeight={700}>Units</Typography>
        {loading && <CircularProgress size={14} />}
        <Chip
          size="small"
          color={held ? 'warning' : 'default'}
          variant={held ? 'filled' : 'outlined'}
          label={held ? 'Held for this deal' : 'Not held yet'}
        />
        <Typography variant="caption" color="text.secondary">
          {held
            ? 'This deal has reached Holding / Reservation, so these units are off the available list.'
            : 'Units are held once the deal reaches Holding / Reservation.'}
        </Typography>
      </Stack>

      {error && <Alert severity="error" sx={{ py: 0 }}>{error}</Alert>}

      {projects.length > 1 && (
        <TextField
          select size="small" label="Project" value={project} disabled={disabled}
          onChange={(e) => { setProject(e.target.value); load(e.target.value); }}
          sx={{ maxWidth: 280 }}
          helperText="This deal is interested in more than one"
        >
          {projects.map((p) => <MenuItem key={p} value={p}>{p}</MenuItem>)}
        </TextField>
      )}

      <Autocomplete
        multiple
        disabled={disabled}
        options={units}
        value={chosen}
        getOptionLabel={label}
        isOptionEqualToValue={(a, b) => a.id === b.id}
        onChange={(_, next) => onChange(next.map((u) => u.id))}
        renderOption={(props, u) => (
          <Box component="li" {...props} key={u.id}>
            <Stack direction="row" spacing={1} alignItems="baseline" sx={{ width: '100%' }}>
              <Typography variant="body2" fontWeight={600}>{label(u)}</Typography>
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

      {unknownCount > 0 && (
        <Typography variant="caption" color="text.secondary">
          {unknownCount} more unit{unknownCount === 1 ? '' : 's'} on this deal {unknownCount === 1 ? 'is' : 'are'} in
          another project — switch the project above to see {unknownCount === 1 ? 'it' : 'them'}.
        </Typography>
      )}
    </Stack>
  );
}
