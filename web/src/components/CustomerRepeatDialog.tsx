import { useEffect, useState } from 'react';
import {
  Dialog, DialogTitle, DialogContent, DialogActions, Button, TextField, MenuItem,
  Stack, Typography, Divider, Alert, Box,
} from '@mui/material';
import { api, errMsg } from '../api/client';
import { INTERESTED_QUOTA } from '../api/officeVisits';
import ProjectMultiSelect from './ProjectMultiSelect';
import { useUnsavedGuard } from '../hooks/useUnsavedGuard';

interface UserOpt { id: string; name: string }

// This cycle's source lives on the DEAL — it never overwrites the customer's original registration source.
const REPEAT_SOURCES = [
  { value: 'agency', label: 'Agency' },
  { value: 'online', label: 'Online' },
  { value: 'walk_in', label: 'Walk-in' },
  { value: 'other', label: 'Other' },
];

export default function CustomerRepeatDialog({ leadId, customer, onClose, onSaved, onOpenDeal }: {
  leadId: string;
  customer: { name?: string; agencyName?: string; phone?: string; mobile?: string; interestedProjects?: string[] };
  onClose: () => void;
  onSaved: (dealId: string) => void;
  onOpenDeal: (dealId: string) => void;
}) {
  const [users, setUsers] = useState<UserOpt[]>([]);
  const [customerSource, setCustomerSource] = useState('');
  const [projects, setProjects] = useState<string[]>([]);
  const [quota, setQuota] = useState('');
  const [note, setNote] = useState('');
  const [saleId, setSaleId] = useState('');
  const [closerId, setCloserId] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const guard = useUnsavedGuard(!!(customerSource || projects.length || quota || note.trim() || saleId || closerId));

  useEffect(() => {
    // names-only picker list, callable by every signed-in user (`/users` is admin-only).
    // Not in the refused logs only because a salesperson has to open this dialog to hit it;
    // it is the same Sale/Closer picker as the ones that were, so it is fixed with them.
    api.get<UserOpt[]>('/users/options')
      .then((r) => setUsers(r.data ?? []))
      .catch(() => {});
  }, []);

  const save = async () => {
    setSaving(true); setError('');
    try {
      const { data } = await api.post<{ dealId: string }>(`/deals/from-lead/${leadId}`, {
        isRepeat: true,
        customerSource: customerSource || undefined,
        interestedProjects: projects,
        quotaCategory: quota || undefined,
        note: note.trim() || undefined,
        saleId: saleId || undefined,
        closerId: closerId || undefined,
      });
      onSaved(data.dealId);
    } catch (e: any) {
      const d = e?.response?.data;
      // Already has an open card in the journey → send them to it instead of duplicating
      if (d?.code === 'LEAD_HAS_OPEN_DEAL' && d?.dealId) { onClose(); onOpenDeal(d.dealId); return; }
      setError(errMsg(e));
    } finally { setSaving(false); }
  };

  return (
    <Dialog open onClose={guard(onClose)} maxWidth="sm" fullWidth>
      <DialogTitle>🔁 Customer Repeat — new purchase cycle</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2} sx={{ mt: 0.5 }}>
          {error && <Alert severity="error" onClose={() => setError('')}>{error}</Alert>}

          {/* Pre-filled identity (read-only) */}
          <Box sx={{ p: 1.25, bgcolor: 'action.hover', borderRadius: 1 }}>
            <Typography variant="subtitle2" fontWeight={700}>{customer.name || '—'}</Typography>
            <Typography variant="caption" color="text.secondary" display="block">
              {customer.agencyName ? `Agency: ${customer.agencyName} · ` : ''}{customer.phone || customer.mobile || 'no phone'}
            </Typography>
            <Typography variant="caption" color="text.secondary">This starts a new deal for the existing customer — the original registration is untouched.</Typography>
          </Box>

          <Divider textAlign="left"><Typography variant="caption">This cycle</Typography></Divider>
          <TextField select label="Lead Source (this time)" size="small" fullWidth value={customerSource} onChange={(e) => setCustomerSource(e.target.value)}
            helperText="Recorded on this deal only — does not overwrite the first purchase's source">
            <MenuItem value=""><em>— Not set —</em></MenuItem>
            {REPEAT_SOURCES.map((s) => <MenuItem key={s.value} value={s.value}>{s.label}</MenuItem>)}
          </TextField>

          <ProjectMultiSelect value={projects} onChange={setProjects} />

          <TextField select label="Interested Quota" size="small" fullWidth value={quota} onChange={(e) => setQuota(e.target.value)}>
            <MenuItem value=""><em>— Not set —</em></MenuItem>
            {INTERESTED_QUOTA.map((q) => <MenuItem key={q} value={q}>{q}</MenuItem>)}
          </TextField>

          <TextField label="General Note" size="small" fullWidth multiline minRows={2} value={note} onChange={(e) => setNote(e.target.value)}
            placeholder="Added to the shared General Note thread…" />

          <Divider textAlign="left"><Typography variant="caption">Assignment</Typography></Divider>
          <Stack direction="row" spacing={1}>
            <TextField select label="Sales" size="small" fullWidth value={saleId} onChange={(e) => setSaleId(e.target.value)}>
              <MenuItem value=""><em>— Not set —</em></MenuItem>
              {users.map((u) => <MenuItem key={u.id} value={u.id}>{u.name}</MenuItem>)}
            </TextField>
            <TextField select label="Closer" size="small" fullWidth value={closerId} onChange={(e) => setCloserId(e.target.value)}>
              <MenuItem value=""><em>— Not set —</em></MenuItem>
              {users.map((u) => <MenuItem key={u.id} value={u.id}>{u.name}</MenuItem>)}
            </TextField>
          </Stack>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={guard(onClose)} disabled={saving}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={saving}>Create Repeat Deal</Button>
      </DialogActions>
    </Dialog>
  );
}
