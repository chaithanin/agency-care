import { useEffect, useState } from 'react';
import {
  Autocomplete, Box, Chip, FormControl, InputLabel, MenuItem, Select, Stack, TextField, Typography,
} from '@mui/material';
import { api } from '../../api/client';
import StaffName from '../StaffName';

/**
 * Who a workflow runs under, and what it is for (owner, 2026-11-18: "tag staff that need to follow
 * this workflow, tag agency that need to participate ... set it up under customer, staff, agency").
 *
 * Every id here is of a stated kind: staff are EMPLOYEE ids (Task.assignedToId is an employee id),
 * a customer is a CustomerLead id, an agency an Agency id.
 */

export interface StaffOption { id: string; name: string; code?: string; isActive?: boolean }
interface Pick { id: string; name: string; code?: string }

export type SubjectType = '' | 'customer' | 'employee' | 'agency';
export interface StartForm {
  name: string;
  subjectType: SubjectType;
  subject: Pick | null;
  staff: StaffOption[];
  agency: Pick | null;
}
export const EMPTY_START: StartForm = { name: '', subjectType: '', subject: null, staff: [], agency: null };

export const SUBJECT_LABEL: Record<string, string> = { customer: 'Customer', employee: 'Staff', agency: 'Agency' };

/** The body POST /workflows/instances takes, from the form. */
export function startPayload(f: StartForm) {
  const agencyId = f.agency?.id ?? (f.subjectType === 'agency' ? f.subject?.id : undefined);
  return {
    name: f.name.trim() || undefined,
    entityType: f.subjectType && f.subject ? f.subjectType : 'general',
    entityId: f.subjectType && f.subject ? f.subject.id : undefined,
    assigneeIds: f.staff.map((s) => s.id),
    agencyId,
  };
}

/** A type-ahead over one list; `load(q)` returns the matches. */
function SearchPick({ label, value, onChange, load, helperText }: {
  label: string; value: Pick | null; onChange: (v: Pick | null) => void;
  load: (q: string) => Promise<Pick[]>; helperText?: string;
}) {
  const [q, setQ] = useState('');
  const [opts, setOpts] = useState<Pick[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    setBusy(true);
    const t = setTimeout(() => {
      load(q.trim()).then((r) => { if (alive) setOpts(r); }).catch(() => { if (alive) setOpts([]); })
        .finally(() => { if (alive) setBusy(false); });
    }, 300);
    return () => { alive = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);
  return (
    <Autocomplete
      size="small" value={value} options={opts} loading={busy}
      filterOptions={(x) => x}
      getOptionLabel={(o) => (o.code ? `${o.name} (${o.code})` : o.name)}
      isOptionEqualToValue={(a, b) => a.id === b.id}
      onChange={(_, v) => onChange(v)}
      onInputChange={(_, v, reason) => { if (reason === 'input' || reason === 'clear') setQ(v); }}
      renderInput={(p) => <TextField {...p} label={label} helperText={helperText} />}
    />
  );
}

const loadLeads = async (q: string): Promise<Pick[]> => {
  const r = await api.get<unknown>('/customer-leads', { params: { search: q || undefined, limit: 20 } });
  const d = r.data as { items?: Pick[] } | Pick[];
  const rows = Array.isArray(d) ? d : (d?.items ?? []);
  // the list mixes agencies in as "ag:" rows; a customer subject is a lead
  return rows.filter((x) => x?.id && !String(x.id).startsWith('ag:')).map((x) => ({ id: x.id, name: x.name }));
};
const loadAgencies = async (q: string): Promise<Pick[]> => {
  const r = await api.get<{ items: Pick[] }>('/agencies/picker', { params: { q: q || undefined } });
  return (r.data?.items ?? []).slice(0, 50).map((a) => ({ id: a.id, name: a.name ?? a.code ?? a.id, code: a.code }));
};

export default function WorkflowStartFields({ value, onChange, employees, showName = true }: {
  value: StartForm; onChange: (v: StartForm) => void; employees: StaffOption[]; showName?: boolean;
}) {
  const set = (patch: Partial<StartForm>) => onChange({ ...value, ...patch });
  const staffOptions = employees.filter((e) => e.isActive !== false);
  const loadStaff = async (q: string): Promise<Pick[]> => {
    const t = q.toLowerCase();
    return staffOptions.filter((e) => !t || e.name.toLowerCase().includes(t) || (e.code ?? '').toLowerCase().includes(t)).slice(0, 50);
  };

  return (
    <Stack spacing={2}>
      {showName && (
        <TextField size="small" label="Workflow name (e.g. customer or agency name)" value={value.name}
          onChange={(e) => set({ name: e.target.value })} fullWidth />
      )}
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
        <FormControl size="small" sx={{ minWidth: 160 }}>
          <InputLabel>For</InputLabel>
          <Select value={value.subjectType} label="For"
            onChange={(e) => set({ subjectType: e.target.value as SubjectType, subject: null })}>
            <MenuItem value="">Nothing specific</MenuItem>
            <MenuItem value="customer">A customer</MenuItem>
            <MenuItem value="employee">A staff member</MenuItem>
            <MenuItem value="agency">An agency</MenuItem>
          </Select>
        </FormControl>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          {value.subjectType === 'customer' && (
            <SearchPick key="customer" label="Customer" value={value.subject} load={loadLeads}
              onChange={(v) => set({ subject: v })} />
          )}
          {value.subjectType === 'employee' && (
            <SearchPick key="employee" label="Staff member" value={value.subject} load={loadStaff}
              onChange={(v) => set({ subject: v })} />
          )}
          {value.subjectType === 'agency' && (
            <SearchPick key="agency" label="Agency" value={value.subject} load={loadAgencies}
              onChange={(v) => set({ subject: v, agency: null })} />
          )}
        </Box>
      </Stack>

      <Autocomplete
        multiple size="small" options={staffOptions} value={value.staff}
        getOptionLabel={(o) => (o.code ? `${o.name} (${o.code})` : o.name)}
        isOptionEqualToValue={(a, b) => a.id === b.id}
        onChange={(_, v) => set({ staff: v })}
        renderOption={(props, o) => (
          <li {...props} key={o.id}><StaffName name={o.name} employeeId={o.id} size={22} sub={o.code} /></li>
        )}
        renderTags={(vals, getTagProps) => vals.map((o, i) => {
          const { key, ...tagProps } = getTagProps({ index: i });
          return <Chip key={key} {...tagProps} size="small" label={<StaffName name={o.name} employeeId={o.id} size={18} variant="caption" />} />;
        })}
        renderInput={(p) => (
          <TextField {...p} label="Tag staff who follow this workflow" required
            helperText="Steps set to “Tagged staff” go to these people. The first is the main owner." />
        )}
      />

      {value.subjectType !== 'agency' && (
        <SearchPick label="Agency taking part (optional)" value={value.agency} load={loadAgencies}
          onChange={(v) => set({ agency: v })}
          helperText="Its tasks show on the agency’s Tasks tab." />
      )}
      {value.subjectType === 'agency' && (
        <Typography variant="caption" color="text.secondary">
          The tasks show on this agency’s Tasks tab.
        </Typography>
      )}
    </Stack>
  );
}
