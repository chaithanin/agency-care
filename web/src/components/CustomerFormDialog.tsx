import { useEffect, useState } from 'react';
import {
  Dialog, DialogTitle, DialogContent, DialogActions, Button, Stack, TextField,
  Select, MenuItem, FormControl, InputLabel, Chip, Box, Autocomplete, Divider, Typography,
} from '@mui/material';
import { api, errMsg } from '../api/client';

interface Emp { id: string; name: string; code: string }
interface CustomerForm {
  id?: string;
  firstName: string; lastName: string; companyName: string;
  primaryType: string; customerType: string; sourceOfCustomer: string; interestedIn: string;
  classification: string; group: string; tags: string[];
  telephone: string; mobile: string; email: string;
  languageTag: string; ownerIds: string[];
}

const empty: CustomerForm = {
  firstName: '', lastName: '', companyName: '', primaryType: 'lead', customerType: 'Individual', sourceOfCustomer: '', interestedIn: '',
  classification: '', group: '', tags: [], telephone: '', mobile: '', email: '', languageTag: '', ownerIds: [],
};

const LANGS = ['', 'Eng', 'Tha', 'Rus', 'Ind', 'Chi'];

export default function CustomerFormDialog({ id, onClose, onSaved }: { id?: string; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState<CustomerForm>(empty);
  const [employees, setEmployees] = useState<Emp[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const editing = !!id;

  useEffect(() => {
    api.get<Emp[]>('/employees').then((r) => setEmployees(r.data ?? [])).catch(() => {});
    if (id) {
      api.get(`/customer-leads/${id}`).then((r) => {
        const d = r.data;
        const legacyName = d.name ?? '';
        const isIndiv = (d.companyType ?? '') === 'Individual';
        setForm({
          id: d.id,
          firstName: d.firstName ?? (isIndiv ? legacyName : ''),
          lastName: d.lastName ?? '',
          companyName: d.companyName ?? d.agencyName ?? (!isIndiv ? legacyName : ''),
          primaryType: d.primaryType ?? 'lead', customerType: d.companyType ?? 'Individual', sourceOfCustomer: d.source ?? '', interestedIn: d.interestedIn ?? '',
          classification: d.classification ?? '', group: d.group ?? '', tags: d.tags ?? [],
          telephone: d.phone ?? '', mobile: d.mobile ?? '', email: d.email ?? '',
          languageTag: d.languageTag ?? '', ownerIds: d.ownerIds ?? [],
        });
      }).catch((e) => setError(errMsg(e)));
    }
  }, [id]);

  const fullName = [form.firstName, form.lastName].map((x) => x.trim()).filter(Boolean).join(' ');
  const displayName = fullName || form.companyName.trim();

  const save = async () => {
    // Company is optional; require a first name (or company) + at least one contact channel
    if (!form.firstName.trim() && !form.companyName.trim()) { setError('Please enter a first name (or a company)'); return; }
    if (!form.telephone.trim() && !form.mobile.trim() && !form.email.trim()) { setError('Please enter at least a phone or an email'); return; }
    setBusy(true); setError('');
    const payload = {
      name: displayName,
      firstName: form.firstName.trim() || undefined, lastName: form.lastName.trim() || undefined,
      companyName: form.companyName.trim() || undefined,
      primaryType: form.primaryType, companyType: form.customerType || undefined, source: form.sourceOfCustomer || undefined,
      interestedIn: form.interestedIn || undefined, classification: form.classification || undefined,
      group: form.group || undefined, tags: form.tags,
      phone: form.telephone || undefined, mobile: form.mobile || undefined, email: form.email || undefined,
      languageTag: form.languageTag || undefined, ownerIds: form.ownerIds,
    };
    try {
      if (editing) await api.patch(`/customer-leads/${id}`, payload);
      else await api.post('/customer-leads', payload);
      onSaved(); onClose();
    } catch (e) { setError(errMsg(e)); } finally { setBusy(false); }
  };

  const upd = (k: keyof CustomerForm, v: any) => setForm((f) => ({ ...f, [k]: v }));

  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{editing ? 'Edit Contact' : 'Register Contact'}</DialogTitle>
      <DialogContent>
        {error && <Typography color="error" variant="body2" sx={{ mb: 1 }}>{error}</Typography>}
        <Stack spacing={2} sx={{ mt: 1 }}>
          <Stack direction="row" spacing={1}>
            <TextField label="First Name *" value={form.firstName} onChange={(e) => upd('firstName', e.target.value)} fullWidth size="small" autoFocus
              error={!!error && !form.firstName.trim() && !form.companyName.trim()} />
            <TextField label="Last Name" value={form.lastName} onChange={(e) => upd('lastName', e.target.value)} fullWidth size="small" />
          </Stack>
          <TextField label="Company (optional)" value={form.companyName} onChange={(e) => upd('companyName', e.target.value)} fullWidth size="small"
            helperText="Leave empty for an individual lead — you can link a company later" />
          <Typography variant="caption" color="text.secondary">Provide at least a phone or an email below.</Typography>
          <Stack direction="row" spacing={1}>
            <FormControl size="small" fullWidth>
              <InputLabel>Customer State</InputLabel>
              <Select label="Customer State" value={form.primaryType} onChange={(e) => upd('primaryType', e.target.value)}>
                <MenuItem value="lead">Lead</MenuItem>
                <MenuItem value="prospect">Prospect</MenuItem>
                <MenuItem value="customer">Customer</MenuItem>
              </Select>
            </FormControl>
            <FormControl size="small" fullWidth>
              <InputLabel>Customer Type</InputLabel>
              <Select label="Customer Type" value={form.customerType} onChange={(e) => upd('customerType', e.target.value)}>
                <MenuItem value="Business">Business</MenuItem>
                <MenuItem value="Individual">Individual</MenuItem>
              </Select>
            </FormControl>
            <FormControl size="small" fullWidth>
              <InputLabel>Language</InputLabel>
              <Select label="Language" value={form.languageTag} onChange={(e) => upd('languageTag', e.target.value)}>
                {LANGS.map((l) => <MenuItem key={l} value={l}>{l || '—'}</MenuItem>)}
              </Select>
            </FormControl>
          </Stack>
          <Divider textAlign="left"><Typography variant="caption">Contact Details</Typography></Divider>
          <Stack direction="row" spacing={1}>
            <TextField label="Telephone" value={form.telephone} onChange={(e) => upd('telephone', e.target.value)} size="small" fullWidth />
            <TextField label="Mobile" value={form.mobile} onChange={(e) => upd('mobile', e.target.value)} size="small" fullWidth />
          </Stack>
          <TextField label="Email" value={form.email} onChange={(e) => upd('email', e.target.value)} size="small" fullWidth />
          <Divider textAlign="left"><Typography variant="caption">Grouping</Typography></Divider>
          <Stack direction="row" spacing={1}>
            <TextField label="Source Of Customer" value={form.sourceOfCustomer} onChange={(e) => upd('sourceOfCustomer', e.target.value)} size="small" fullWidth />
            <TextField label="Interested In" value={form.interestedIn} onChange={(e) => upd('interestedIn', e.target.value)} size="small" fullWidth />
          </Stack>
          <Stack direction="row" spacing={1}>
            <TextField label="Classification" value={form.classification} onChange={(e) => upd('classification', e.target.value)} size="small" fullWidth />
            <TextField label="Group" value={form.group} onChange={(e) => upd('group', e.target.value)} size="small" fullWidth />
          </Stack>
          <Autocomplete multiple freeSolo options={[]} value={form.tags} onChange={(_, v) => upd('tags', v)}
            renderTags={(val, getTagProps) => val.map((o, i) => <Chip {...getTagProps({ index: i })} key={o} label={o} size="small" />)}
            renderInput={(p) => <TextField {...p} label="Tags" size="small" placeholder="Type and press Enter" />} />
          <FormControl size="small" fullWidth>
            <InputLabel>Owner (assigned sales)</InputLabel>
            <Select multiple label="Owner (assigned sales)" value={form.ownerIds} onChange={(e) => upd('ownerIds', e.target.value)}
              renderValue={(sel) => (
                <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
                  {(sel as string[]).map((v) => <Chip key={v} size="small" label={employees.find((e) => e.id === v)?.name ?? v} />)}
                </Box>
              )}>
              {employees.map((e) => <MenuItem key={e.id} value={e.id}>{e.name} ({e.code})</MenuItem>)}
            </Select>
          </FormControl>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" onClick={save}
          disabled={busy || (!form.firstName.trim() && !form.companyName.trim()) || (!form.telephone.trim() && !form.mobile.trim() && !form.email.trim())}>
          {editing ? 'Save' : 'Create'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
