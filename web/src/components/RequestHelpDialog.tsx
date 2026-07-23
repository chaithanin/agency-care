import { useEffect, useState } from 'react';
import {
  Dialog, DialogTitle, DialogContent, DialogActions, Button, Stack, TextField,
  MenuItem, ToggleButtonGroup, ToggleButton, Alert, Chip, Typography, CircularProgress,
} from '@mui/material';
import HelpOutlineIcon from '@mui/icons-material/HelpOutline';
import { api, errMsg } from '../api/client';

// Roles a Sales can ask for help (value = User.role or Employee.position on the server)
const RECIPIENT_ROLES = [
  { key: 'closer', label: 'Closer' },
  { key: 'agency_support', label: 'Agency Support' },
  { key: 'agency_support_manager', label: 'Agency Support Manager' },
  { key: 'businessman', label: 'Businessman' },
  { key: 'manager', label: 'Sales Manager' },
  { key: 'super_admin', label: 'IT Support' },
  { key: 'hr', label: 'HR' },
  { key: 'marketing', label: 'Marketing' },
  { key: 'admin', label: 'Admin' },
];

const CATEGORY_LABEL: Record<string, string> = {
  closing_assistance: 'Closing Assistance', agency_support: 'Agency Support', customer_issue: 'Customer Issue',
  booking: 'Booking', contract: 'Contract', document: 'Document', pricing_approval: 'Pricing Approval',
  promotion: 'Promotion', technical_problem: 'Technical Problem', payment: 'Payment', complaint: 'Complaint', other: 'Other',
};
const PRIORITY_SLA: Record<string, string> = { low: '24 hours', normal: '8 hours', high: '2 hours', urgent: '30 minutes' };

interface Emp { id: string; name: string; userId?: string; position?: string }
interface Team { id: string; name: string }

export interface RequestHelpContext {
  agencyId?: string; customerLeadId?: string; appointmentId?: string; visitPlanId?: string; bookingId?: string;
  agencyName?: string;
}

export default function RequestHelpDialog({
  open, onClose, onCreated, context = {},
}: { open: boolean; onClose: () => void; onCreated?: () => void; context?: RequestHelpContext }) {
  const [category, setCategory] = useState('closing_assistance');
  const [priority, setPriority] = useState('normal');
  const [recipientType, setRecipientType] = useState<'role' | 'team' | 'user'>('role');
  const [recipientRole, setRecipientRole] = useState('closer');
  const [recipientTeamId, setRecipientTeamId] = useState('');
  const [recipientUserId, setRecipientUserId] = useState('');
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [employees, setEmployees] = useState<Emp[]>([]);
  const [teams, setTeams] = useState<Team[]>([]);
  const [categories, setCategories] = useState<string[]>(Object.keys(CATEGORY_LABEL));
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (!open) return;
    api.get<{ categories: string[] }>('/help-requests/options').then((r) => setCategories(r.data.categories ?? [])).catch(() => {});
    api.get<Emp[]>('/employees').then((r) => setEmployees((r.data ?? []).filter((e) => e.userId))).catch(() => {});
    api.get<Team[]>('/scheduling/teams').then((r) => setTeams(r.data ?? [])).catch(() => {});
  }, [open]);

  const reset = () => {
    setCategory('closing_assistance'); setPriority('normal'); setRecipientType('role');
    setRecipientRole('closer'); setRecipientTeamId(''); setRecipientUserId('');
    setSubject(''); setDescription(''); setErr('');
  };

  const valid = subject.trim()
    && (recipientType === 'role' ? !!recipientRole : recipientType === 'team' ? !!recipientTeamId : !!recipientUserId);

  const submit = async () => {
    setSaving(true); setErr('');
    try {
      await api.post('/help-requests', {
        category, priority, recipientType,
        recipientRole: recipientType === 'role' ? recipientRole : undefined,
        recipientTeamId: recipientType === 'team' ? recipientTeamId : undefined,
        recipientUserId: recipientType === 'user' ? recipientUserId : undefined,
        subject, description: description || undefined,
        ...context,
        agencyName: undefined, // not a server field
      });
      reset(); onCreated?.(); onClose();
    } catch (e) { setErr(errMsg(e)); } finally { setSaving(false); }
  };

  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>
        <Stack direction="row" spacing={1} alignItems="center">
          <HelpOutlineIcon color="primary" />
          <span>Request Help</span>
          {context.agencyName && <Chip size="small" label={context.agencyName} variant="outlined" />}
        </Stack>
      </DialogTitle>
      <DialogContent dividers>
        {err && <Alert severity="error" sx={{ mb: 1.5 }} onClose={() => setErr('')}>{err}</Alert>}
        <Stack spacing={2} sx={{ mt: 0.5 }}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
            <TextField select fullWidth size="small" label="Help Category" value={category} onChange={(e) => setCategory(e.target.value)}>
              {categories.map((c) => <MenuItem key={c} value={c}>{CATEGORY_LABEL[c] ?? c}</MenuItem>)}
            </TextField>
            <TextField select fullWidth size="small" label="Priority" value={priority} onChange={(e) => setPriority(e.target.value)}
              helperText={`Respond within ${PRIORITY_SLA[priority]}`}>
              <MenuItem value="low">Low</MenuItem>
              <MenuItem value="normal">Normal</MenuItem>
              <MenuItem value="high">High</MenuItem>
              <MenuItem value="urgent">Urgent</MenuItem>
            </TextField>
          </Stack>

          <div>
            <Typography variant="caption" color="text.secondary">Send to</Typography>
            <ToggleButtonGroup size="small" exclusive fullWidth value={recipientType}
              onChange={(_, v) => v && setRecipientType(v)} sx={{ mt: 0.5 }}>
              <ToggleButton value="role">Role</ToggleButton>
              <ToggleButton value="team">Team</ToggleButton>
              <ToggleButton value="user">Individual</ToggleButton>
            </ToggleButtonGroup>
          </div>

          {recipientType === 'role' && (
            <TextField select fullWidth size="small" label="Recipient Role" value={recipientRole} onChange={(e) => setRecipientRole(e.target.value)}>
              {RECIPIENT_ROLES.map((r) => <MenuItem key={r.key} value={r.key}>{r.label}</MenuItem>)}
            </TextField>
          )}
          {recipientType === 'team' && (
            <TextField select fullWidth size="small" label="Recipient Team" value={recipientTeamId} onChange={(e) => setRecipientTeamId(e.target.value)}>
              {teams.map((t) => <MenuItem key={t.id} value={t.id}>{t.name}</MenuItem>)}
            </TextField>
          )}
          {recipientType === 'user' && (
            <TextField select fullWidth size="small" label="Recipient" value={recipientUserId} onChange={(e) => setRecipientUserId(e.target.value)}>
              {employees.map((e) => <MenuItem key={e.id} value={e.userId!}>{e.name}{e.position ? ` — ${e.position.replace(/_/g, ' ')}` : ''}</MenuItem>)}
            </TextField>
          )}

          <TextField fullWidth size="small" label="Subject *" value={subject} onChange={(e) => setSubject(e.target.value)}
            placeholder="Need assistance for customer meeting" />
          <TextField fullWidth size="small" multiline minRows={3} label="Description" value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Customer requests a special discount. Please join the meeting at 2:00 PM." />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving}>Cancel</Button>
        <Button variant="contained" onClick={submit} disabled={!valid || saving}
          startIcon={saving ? <CircularProgress size={14} /> : undefined}>
          {saving ? 'Sending…' : 'Submit Request'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
