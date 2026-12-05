import { useEffect, useState } from 'react';
import {
  Alert, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, IconButton,
  MenuItem, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Tooltip, Typography,
} from '@mui/material';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import { api, errMsg } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import { can } from '../../auth/roleAccess';
import AgencyRateCard from '../AgencyRateCard';
import AgencyMangoCommission from './AgencyMangoCommission';
import { formatDate, formatMoney } from '../../utils/format';
import { businessToday } from '../../utils/today';

/**
 * Commission and bonus entries recorded against the agency (owner, 2026-11-26: "make all pages
 * working"). `POST` and `DELETE /agencies/:id/commissions` have existed for admin, closer and
 * super_admin (a manager passes every check); the tab only ever listed. The buttons appear for those
 * roles and nobody else, matching the server.
 */
const COMMISSION_EDIT_ROLES = ['manager', 'super_admin', 'admin', 'closer'] as const;
/** Commission imported from Mango: managers and admins, like Agency Sales and the server (2026-12-05). */
const MANGO_COMMISSION_ROLES = ['manager', 'super_admin', 'admin'] as const;

interface Entry { id: string; type: string; amount: number | string; periodDate: string; description?: string | null }

export default function AgencyCommissionTab({ agencyId }: { agencyId: string }) {
  const { user } = useAuth();
  const canEdit = can(user, COMMISSION_EDIT_ROLES);
  const [rows, setRows] = useState<Entry[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ type: 'commission', amount: '', periodDate: businessToday(), description: '' });
  const [deleting, setDeleting] = useState<Entry | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const load = () => {
    api.get<Entry[]>(`/agencies/${agencyId}/commissions`).then((r) => setRows(r.data ?? [])).catch(() => setRows([]));
  };
  useEffect(load, [agencyId]);

  const amount = Number(form.amount);
  const valid = Number.isFinite(amount) && amount > 0 && !!form.periodDate;
  const save = async () => {
    setSaving(true); setError('');
    try {
      await api.post(`/agencies/${agencyId}/commissions`, {
        type: form.type, amount, periodDate: form.periodDate, description: form.description.trim() || undefined,
      });
      setAdding(false); setForm({ type: 'commission', amount: '', periodDate: businessToday(), description: '' }); load();
    } catch (e) { setError(errMsg(e)); } finally { setSaving(false); }
  };
  const remove = async () => {
    if (!deleting) return;
    setSaving(true); setError('');
    try { await api.delete(`/agencies/${agencyId}/commissions/${deleting.id}`); setDeleting(null); load(); }
    catch (e) { setError(errMsg(e)); } finally { setSaving(false); }
  };

  return (
    <>
      {can(user, MANGO_COMMISSION_ROLES) && <AgencyMangoCommission agencyId={agencyId} />}
      <AgencyRateCard agencyId={agencyId} />
      <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ my: 1 }}>
        <Typography variant="subtitle2" fontWeight={700}>Commission and bonus entries</Typography>
        {canEdit && <Button size="small" variant="contained" startIcon={<AddRoundedIcon />} onClick={() => { setAdding(true); setError(''); }}>Add entry</Button>}
      </Stack>
      {!rows ? <Box sx={{ textAlign: 'center', py: 4 }}><CircularProgress size={24} /></Box>
        : !rows.length ? <Typography variant="body2" color="text.secondary">No commission or bonus entries.</Typography>
        : (
          <TableContainer sx={{ overflowX: 'auto' }}>
            <Table size="small">
              <TableHead><TableRow sx={{ '& th': { fontWeight: 700 } }}>
                <TableCell>Type</TableCell><TableCell align="right">Amount</TableCell><TableCell>Period</TableCell><TableCell>Remarks</TableCell>
                {canEdit && <TableCell />}
              </TableRow></TableHead>
              <TableBody>
                {rows.map((c) => (
                  <TableRow key={c.id} hover>
                    <TableCell><Chip size="small" label={c.type} /></TableCell>
                    <TableCell align="right">{formatMoney(Number(c.amount))}</TableCell>
                    <TableCell>{formatDate(c.periodDate)}</TableCell>
                    <TableCell>{c.description || '—'}</TableCell>
                    {canEdit && (
                      <TableCell align="right">
                        <Tooltip title="Delete entry"><IconButton size="small" aria-label="Delete entry" onClick={() => { setDeleting(c); setError(''); }}><DeleteOutlineRoundedIcon fontSize="small" /></IconButton></Tooltip>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        )}

      {adding && (
        <Dialog open onClose={() => setAdding(false)} fullWidth maxWidth="xs">
          <DialogTitle>Add commission / bonus</DialogTitle>
          <DialogContent>
            <Stack spacing={2} sx={{ mt: 1 }}>
              {error && <Alert severity="error">{error}</Alert>}
              <TextField select label="Type" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
                <MenuItem value="commission">Commission</MenuItem>
                <MenuItem value="bonus">Bonus</MenuItem>
              </TextField>
              <TextField label="Amount (THB)" type="number" value={form.amount} inputProps={{ min: 0, step: '0.01' }}
                onChange={(e) => setForm({ ...form, amount: e.target.value })} error={!!form.amount && !valid} />
              <TextField label="Period" type="date" value={form.periodDate} InputLabelProps={{ shrink: true }}
                onChange={(e) => setForm({ ...form, periodDate: e.target.value })} />
              <TextField label="Remarks" multiline minRows={2} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setAdding(false)}>Cancel</Button>
            <Button variant="contained" onClick={save} disabled={saving || !valid}>{saving ? 'Saving…' : 'Add'}</Button>
          </DialogActions>
        </Dialog>
      )}
      {deleting && (
        <Dialog open onClose={() => setDeleting(null)} fullWidth maxWidth="xs">
          <DialogTitle>Delete this entry?</DialogTitle>
          <DialogContent>
            {error && <Alert severity="error" sx={{ mb: 1 }}>{error}</Alert>}
            <Typography variant="body2">{deleting.type} · {formatMoney(Number(deleting.amount))} · {formatDate(deleting.periodDate)}. This cannot be undone.</Typography>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setDeleting(null)}>Cancel</Button>
            <Button color="error" variant="contained" onClick={remove} disabled={saving}>Delete</Button>
          </DialogActions>
        </Dialog>
      )}
    </>
  );
}
