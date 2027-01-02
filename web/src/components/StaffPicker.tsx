import { Autocomplete, Avatar, Chip, InputAdornment, TextField } from '@mui/material';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import StaffName from './StaffName';
import { initialsOf } from './PersonChip';
import { staffPhotoFor, useStaffPhotos } from '../hooks/useStaffPhotos';
import { textMatches } from '../utils/textMatch';

/**
 * Pick staff by typing their name, with each person's face (owner, 2027-01-01, on New Task's
 * Assign To: "add search so we can search the name of the seller and we need to see the seller
 * photo profile picture").
 *
 * The people are EMPLOYEE rows (`Task.assignedToId`), so the face is found by `employeeId`. The
 * search matches every word typed against the name and the staff code, in any order.
 *
 *   <StaffPicker label="Assign To" people={employees} value={id} onChange={setId} emptyLabel="— Unassigned (Self) —" />
 *   <StaffMultiPicker label="Share with (optional)" people={employees} value={ids} onChange={setIds} />
 */
export interface StaffOption { id: string; name: string; code?: string | null }

const label = (o: StaffOption) => (o.code ? `${o.name} (${o.code})` : o.name);
const filterPeople = <T extends StaffOption>(options: T[], { inputValue }: { inputValue: string }) =>
  options.filter((o) => !o.id || textMatches([o.name, o.code], inputValue));

const option = (props: React.HTMLAttributes<HTMLLIElement> & { key?: React.Key }, o: StaffOption) => {
  const { key, ...li } = props;
  return (
    <li key={key ?? o.id} {...li}>
      {o.id
        ? <StaffName name={o.name} employeeId={o.id} size={32} sub={o.code || undefined} />
        : <span>{o.name}</span>}
    </li>
  );
};

/** One person. `''` is nobody, shown as `emptyLabel` (e.g. "— Unassigned (Self) —"), the first line of the list. */
export function StaffPicker({ label: fieldLabel, people, value, onChange, emptyLabel, helperText, disabled }: {
  label: string;
  people: readonly StaffOption[];
  value: string;
  onChange: (id: string) => void;
  emptyLabel: string;
  helperText?: React.ReactNode;
  disabled?: boolean;
}) {
  const photos = useStaffPhotos();
  const none: StaffOption = { id: '', name: emptyLabel };
  const options = [none, ...people];
  const picked = people.find((p) => p.id === value) ?? none;
  return (
    <Autocomplete
      size="small" fullWidth disabled={disabled}
      options={options} value={picked}
      onChange={(_, v) => onChange(v?.id ?? '')}
      getOptionLabel={(o) => (o.id ? label(o) : o.name)}
      isOptionEqualToValue={(a, b) => a.id === b.id}
      filterOptions={filterPeople}
      renderOption={option}
      // tapping the box selects its text, so typing a name replaces it at once
      selectOnFocus handleHomeEndKeys openOnFocus disableClearable={!value}
      noOptionsText="Nobody by that name"
      renderInput={(params) => (
        <TextField {...params} label={fieldLabel} placeholder="Type a name to search" helperText={helperText}
          InputProps={{
            ...params.InputProps,
            startAdornment: (
              <InputAdornment position="start" sx={{ ml: 0.5 }}>
                {picked.id
                  ? <Avatar src={staffPhotoFor(photos, { employeeId: picked.id })} sx={{ width: 26, height: 26, fontSize: 11 }}>{initialsOf(picked.name)}</Avatar>
                  : <SearchRoundedIcon fontSize="small" sx={{ color: 'text.disabled' }} />}
              </InputAdornment>
            ),
          }} />
      )}
    />
  );
}

/** Several people, each a chip with their face. */
export function StaffMultiPicker({ label: fieldLabel, people, value, onChange, helperText }: {
  label: string;
  people: readonly StaffOption[];
  value: string[];
  onChange: (ids: string[]) => void;
  helperText?: React.ReactNode;
}) {
  const photos = useStaffPhotos();
  const picked = value.map((id) => people.find((p) => p.id === id) ?? { id, name: id });
  return (
    <Autocomplete
      multiple size="small" fullWidth disableCloseOnSelect
      options={[...people]} value={picked}
      onChange={(_, v) => onChange(v.map((o) => o.id))}
      getOptionLabel={label}
      isOptionEqualToValue={(a, b) => a.id === b.id}
      filterOptions={filterPeople}
      renderOption={option}
      noOptionsText="Nobody by that name"
      renderTags={(list, getTagProps) => list.map((o, i) => (
        <Chip {...getTagProps({ index: i })} key={o.id} size="small" label={o.name}
          avatar={<Avatar src={staffPhotoFor(photos, { employeeId: o.id })}>{initialsOf(o.name)}</Avatar>} />
      ))}
      renderInput={(params) => (
        <TextField {...params} label={fieldLabel} placeholder={value.length ? '' : 'Type a name to search'} helperText={helperText} />
      )}
    />
  );
}
