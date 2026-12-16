import { useMemo, useState } from 'react';
import {
  Checkbox, Divider, FormControl, InputAdornment, InputLabel, ListItemText, ListSubheader, MenuItem, Select, TextField,
} from '@mui/material';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import { ALL_PEOPLE, nextPick, peopleMatching, pickLabel, type PersonOption } from '../utils/peopleFilter';

/**
 * A filter of several people with a search box at the top of its list and an "All" line (owner,
 * 2026-12-15: "add search box to search per seller, and also add 'all sales'").
 *
 * Nothing picked means everyone, and reads `allLabel`. The search box stays at the top while the list
 * scrolls; it only narrows what is shown and never changes the pick, so a person picked earlier stays
 * picked while another name is searched. The rules are in utils/peopleFilter.ts.
 */
export default function PeopleFilterSelect({
  label, allLabel, noun, people, known, value, onChange, minWidth = 180,
}: {
  label: string;
  /** What the filter reads with nobody picked, and the first line of its list: "All Sales". */
  allLabel: string;
  /** One of the people, for the search box and the count: "seller" gives "Search sellers", "3 sellers". */
  noun: string;
  /** Who can be picked. */
  people: readonly PersonOption[];
  /** Where a picked id finds its name, when it can be wider than `people`. */
  known?: readonly PersonOption[];
  value: string[];
  onChange: (ids: string[]) => void;
  minWidth?: number;
}) {
  const [query, setQuery] = useState('');
  const shown = useMemo(() => peopleMatching(people, query), [people, query]);

  return (
    <FormControl size="small" sx={{ minWidth }}>
      <InputLabel shrink>{label}</InputLabel>
      <Select
        multiple
        displayEmpty
        notched
        value={value}
        label={label}
        onChange={(e) => onChange(nextPick(e.target.value as string[] | string))}
        onClose={() => setQuery('')}
        renderValue={(sel) => pickLabel(sel as string[], known ?? people, allLabel, noun)}
        // the search box takes the focus, not the first line of the list
        MenuProps={{ autoFocus: false, PaperProps: { sx: { maxHeight: 440 } } }}
      >
        <ListSubheader sx={{ pt: 1, pb: 0.75, lineHeight: 'normal' }}>
          <TextField
            size="small"
            autoFocus
            fullWidth
            placeholder={`Search ${noun}s`}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            // keys belong to the box: the list would otherwise jump to the name starting with each letter
            onKeyDown={(e) => { if (e.key !== 'Escape') e.stopPropagation(); }}
            inputProps={{ 'aria-label': `Search ${noun}s` }}
            InputProps={{ startAdornment: <InputAdornment position="start"><SearchRoundedIcon fontSize="small" /></InputAdornment> }}
          />
        </ListSubheader>
        <MenuItem value={ALL_PEOPLE} dense>
          <Checkbox size="small" checked={!value.length} sx={{ py: 0.25 }} />
          <ListItemText primary={allLabel} primaryTypographyProps={{ fontWeight: 600 }} />
        </MenuItem>
        <Divider />
        {shown.map((p) => (
          <MenuItem key={p.id} value={p.id} dense>
            <Checkbox size="small" checked={value.includes(p.id)} sx={{ py: 0.25 }} />
            <ListItemText primary={p.name} />
          </MenuItem>
        ))}
        {!shown.length && (
          <MenuItem disabled dense>
            <ListItemText primary={query.trim() ? `No ${noun} matches "${query.trim()}"` : `No ${noun}s to pick`} />
          </MenuItem>
        )}
      </Select>
    </FormControl>
  );
}
