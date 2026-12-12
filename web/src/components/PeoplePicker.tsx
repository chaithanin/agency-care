import { Autocomplete, Chip, TextField } from '@mui/material';

export interface Person { id: string; name: string; code?: string | null; position?: string | null }

const prettyRole = (p?: string | null) => (p ? p.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) : '');
/** "Harry - Closer" — the numeric/employee code stays out of the label but remains searchable. */
export const personLabel = (p: Person) => (p.position ? `${p.name} - ${prettyRole(p.position)}` : p.name);

interface Common { label: string; options: Person[]; required?: boolean; size?: 'small' | 'medium'; placeholder?: string; disabled?: boolean }

const filter = (opts: Person[], { inputValue }: { inputValue: string }) => {
  const q = inputValue.trim().toLowerCase();
  if (!q) return opts;
  return opts.filter((p) => `${p.name} ${p.code ?? ''} ${p.position ?? ''}`.toLowerCase().includes(q));
};

/** Searchable single-user picker. */
export function PersonSelect({ value, onChange, label, options, required, size = 'small', placeholder, disabled, allLabel }: Common & { value: string; onChange: (id: string) => void; allLabel?: string }) {
  return (
    <Autocomplete size={size} fullWidth disabled={disabled} options={options} filterOptions={filter}
      getOptionLabel={personLabel} isOptionEqualToValue={(a, b) => a.id === b.id}
      value={options.find((o) => o.id === value) ?? null}
      onChange={(_, v) => onChange(v?.id ?? '')}
      renderInput={(params) => <TextField {...params} label={label} required={required} placeholder={placeholder ?? allLabel ?? 'Search name…'} />} />
  );
}

/** Searchable multi-user picker with chips. */
export function PeopleMultiSelect({ value, onChange, label, options, size = 'small', placeholder, disabled }: Common & { value: string[]; onChange: (ids: string[]) => void }) {
  return (
    <Autocomplete multiple size={size} fullWidth disabled={disabled} options={options} filterOptions={filter}
      getOptionLabel={personLabel} isOptionEqualToValue={(a, b) => a.id === b.id}
      value={options.filter((o) => value.includes(o.id))}
      onChange={(_, v) => onChange(v.map((x) => x.id))}
      renderTags={(v, getTagProps) => v.map((o, i) => <Chip {...getTagProps({ index: i })} key={o.id} size="small" label={personLabel(o)} />)}
      renderInput={(params) => <TextField {...params} label={label} placeholder={placeholder ?? 'Search name…'} />} />
  );
}
