import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, LinearProgress, MenuItem, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography,
  useMediaQuery, useTheme,
} from '@mui/material';
import { api, errMsg } from '../../../api/client';
import LoadError from '../../../components/LoadError';
import { toast } from '../../../components/toast';
import { DEPARTMENTS, departmentLabel, type InboxAccount } from '../../../utils/inbox';
import { ChannelIcon } from './ChannelAvatar';

/**
 * Account departments (owner, 2026-12-27: "By account, set once"): a manager gives each of our WhatsApp
 * numbers, Facebook Pages, Instagram accounts and respond.io channels a department, and its chats count
 * in it - unless a manager put one chat in another. Our own LINE accounts have their section on Settings,
 * LINE accounts, so they are not here. `onChanged` is told once something was saved, to read the counts again.
 */
export default function AccountDepartmentsDialog({ onClose, onChanged }: { onClose: () => void; onChanged: () => void }) {
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down('sm'));
  const [rows, setRows] = useState<InboxAccount[] | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState('');

  const load = useCallback(() => {
    setError('');
    api.get<InboxAccount[]>('/online-sale/inbox/accounts').then((r) => setRows(r.data)).catch((e) => setError(errMsg(e)));
  }, []);
  useEffect(load, [load]);

  const save = (a: InboxAccount, department: string) => {
    const key = `${a.channel}:${a.accountId}`;
    setSaving(key);
    api.put<InboxAccount[]>('/online-sale/inbox/accounts/department', { channel: a.channel, accountId: a.accountId, department: department || null })
      .then((r) => { setRows(r.data); onChanged(); toast.success(department ? `${a.label}: ${departmentLabel(department)}` : `${a.label}: no department`); })
      .catch((e) => toast.error(errMsg(e)))
      .finally(() => setSaving(''));
  };

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="md" fullScreen={phone} aria-labelledby="account-departments-title">
      <DialogTitle id="account-departments-title">Account departments</DialogTitle>
      <DialogContent dividers>
        <Typography variant="body2" color="text.secondary" mb={1.5}>
          The chats that come to an account count in its department, unless a manager put a chat in another one. LINE accounts have their section on Settings, LINE accounts.
        </Typography>
        {error && <LoadError what="the accounts" error={error} onRetry={load} />}
        {!rows && !error && <LinearProgress aria-label="Loading the accounts" />}
        {rows && rows.length === 0 && <Alert severity="info">No account of ours has chats here yet.</Alert>}
        {rows && rows.length > 0 && (
          <TableContainer>
            <Table size="small" aria-label="Our accounts and their departments">
              <TableHead>
                <TableRow><TableCell>Account</TableCell><TableCell align="right">Chats</TableCell><TableCell sx={{ minWidth: 200 }}>Department</TableCell></TableRow>
              </TableHead>
              <TableBody>
                {rows.map((a) => {
                  const key = `${a.channel}:${a.accountId}`;
                  return (
                    <TableRow key={key}>
                      <TableCell><Stack direction="row" alignItems="center" gap={1}><ChannelIcon channel={a.channel} />{a.label}</Stack></TableCell>
                      <TableCell align="right">{a.chats.toLocaleString('en-US')}</TableCell>
                      <TableCell>
                        <TextField select size="small" fullWidth label="Department" value={a.department ?? ''} disabled={saving === key} onChange={(e) => save(a, e.target.value)}
                          InputLabelProps={{ shrink: true }} SelectProps={{ displayEmpty: true }}>
                          <MenuItem value="">No department</MenuItem>
                          {DEPARTMENTS.map(([k, l]) => <MenuItem key={k} value={k}>{l}</MenuItem>)}
                        </TextField>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Close</Button></DialogActions>
    </Dialog>
  );
}
