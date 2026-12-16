import { useEffect, useState } from 'react';
import { MenuItem, TextField } from '@mui/material';
import { api } from '../api/client';

export interface DepartmentOption { id: string; name: string }

let cached: Promise<DepartmentOption[]> | null = null;
/** The department list kept under People → Master, asked once per page load. */
export function loadDepartments(): Promise<DepartmentOption[]> {
  cached ??= api.get<DepartmentOption[]>('/people/departments')
    .then((r) => (r.data ?? []).map((d) => ({ id: d.id, name: d.name })))
    .catch(() => { cached = null; return []; });
  return cached;
}

/**
 * A department from People → Master (owner, 2026-12-15, #30: "a filter by department"). Empty means
 * every department - `emptyLabel` says so.
 */
export default function DepartmentSelect({ value, onChange, label = 'Department', emptyLabel = 'All departments', size = 'small', minWidth = 180, helperText }: {
  value: string; onChange: (id: string) => void; label?: string; emptyLabel?: string;
  size?: 'small' | 'medium'; minWidth?: number; helperText?: string;
}) {
  const [options, setOptions] = useState<DepartmentOption[]>([]);
  useEffect(() => { let live = true; loadDepartments().then((d) => { if (live) setOptions(d); }); return () => { live = false; }; }, []);
  return (
    <TextField select size={size} label={label} value={options.some((o) => o.id === value) ? value : ''} onChange={(e) => onChange(e.target.value)}
      sx={{ minWidth }} helperText={helperText}>
      <MenuItem value=""><em>{emptyLabel}</em></MenuItem>
      {options.map((o) => <MenuItem key={o.id} value={o.id}>{o.name}</MenuItem>)}
    </TextField>
  );
}
