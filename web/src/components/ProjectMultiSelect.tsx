import { Checkbox, ListItemText, MenuItem, TextField } from '@mui/material';
import { PROJECTS, MAX_INTERESTED_PROJECTS } from '../api/projects';

/**
 * "Interested Project" multi-select — the fixed canonical project list, checkbox items showing the
 * current selection, capped at `max` (unselected options disable once the cap is reached).
 */
export default function ProjectMultiSelect({
  value, onChange, max = MAX_INTERESTED_PROJECTS, label = 'Interested Project', size = 'small',
}: {
  value: string[];
  onChange: (v: string[]) => void;
  max?: number;
  label?: string;
  size?: 'small' | 'medium';
}) {
  return (
    <TextField
      select
      label={`${label} (up to ${max})`}
      size={size}
      fullWidth
      value={value}
      InputLabelProps={{ shrink: true }}
      SelectProps={{
        multiple: true,
        displayEmpty: true,
        renderValue: (sel) => (sel as string[]).join(', '),
      }}
      onChange={(e) => {
        const v = e.target.value;
        onChange((typeof v === 'string' ? v.split(',') : (v as unknown as string[])).slice(0, max));
      }}
    >
      {PROJECTS.map((p) => {
        const checked = value.includes(p);
        return (
          <MenuItem key={p} value={p} disabled={!checked && value.length >= max}>
            <Checkbox checked={checked} size="small" sx={{ py: 0.25 }} />
            <ListItemText primary={p} />
          </MenuItem>
        );
      })}
    </TextField>
  );
}
