import { useEffect, useState } from 'react';
import {
  Alert, Box, Button, Checkbox, Chip, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel,
  LinearProgress, MenuItem, Stack, TextField, Typography,
} from '@mui/material';
import { api, errMsg } from '../../api/client';
import { ASSIGNEE_POSITIONS } from '../../auth/assignmentAccess';
import { toast } from '../toast';
import type { BulkAgency, EmpOpt } from './BulkPlansDialog';
import { ASSIGN_KEEPS_SELLERS, customersMoveWarning } from '../../utils/agencyBulk';

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const label = (a: BulkAgency) => [a.code, a.name].filter(Boolean).join(' ');

/**
 * Assign one seller to the chosen agencies, from any agency list. Managers and administrators only,
 * as the server has it (`managesAssignments`); the caller shows it to them alone. The sellers offered
 * are the active ones (Sales, Closer, Online Sale), as every seller picker lists them.
 */
export default function BulkAssignDialog({ open, agencies, onRemove, onClose, onAssigned }: {
  open: boolean;
  agencies: BulkAgency[];
  onRemove?: (id: string) => void;
  onClose: () => void;
  onAssigned: () => void;
}) {
  const [people, setPeople] = useState<EmpOpt[] | null>(null);
  const [seller, setSeller] = useState('');
  const [understood, setUnderstood] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    if (!open) return;
    setSeller(''); setUnderstood(false); setMsg('');
    if (people !== null) return;
    api.get<EmpOpt[]>('/employees/options', { params: { position: ASSIGNEE_POSITIONS } })
      .then((r) => setPeople(r.data ?? []))
      .catch((e) => { setPeople([]); setMsg(errMsg(e)); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const name = people?.find((p) => p.id === seller)?.name ?? '';

  const assign = async () => {
    if (!seller || !understood || !agencies.length) return;
    setBusy(true); setMsg('');
    try {
      const { data } = await api.post<{ assigned: number; ownersSet: number; full?: number }>('/assignments/bulk', {
        items: agencies.map((a) => ({ agencyId: a.id, employeeId: seller })),
      });
      toast.success(`${name} assigned to ${plural(data.assigned, 'agency', 'agencies')}; ${plural(data.ownersSet, 'customer')} moved to ${name}`);
      // owner, 2026-12-22: an agency has a main seller and at most one co-seller
      const full = Number(data.full ?? 0);
      if (full) toast.error(`${plural(full, 'agency', 'agencies')} left out: already ${full === 1 ? 'has' : 'have'} a main seller and a co-seller.`);
      const failed = agencies.length - data.assigned - full;
      if (failed > 0) toast.error(`${plural(failed, 'agency', 'agencies')} could not be assigned.`);
      onAssigned();
    } catch (e) { setMsg(errMsg(e)); }
    finally { setBusy(false); }
  };

  return (
    <Dialog open={open} onClose={() => !busy && onClose()} fullWidth maxWidth="sm">
      <DialogTitle>Assign a seller to {plural(agencies.length, 'agency', 'agencies')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} mt={1}>
          {msg && <Alert severity="error">{msg}</Alert>}
          {busy && <LinearProgress />}
          <TextField select required size="small" label="Seller" value={seller} onChange={(e) => { setSeller(e.target.value); setUnderstood(false); }}
            helperText={people === null ? 'Loading sellers…' : 'Active Sales, Closer and Online Sale staff'}>
            {(people ?? []).map((p) => <MenuItem key={p.id} value={p.id}>{p.name} ({p.code})</MenuItem>)}
          </TextField>
          <Alert severity="warning">
            <Typography variant="body2" fontWeight={700} gutterBottom>Customers move too</Typography>
            <Typography variant="body2">{customersMoveWarning(agencies.length, name || 'this seller')}</Typography>
          </Alert>
          <Typography variant="body2" color="text.secondary">{ASSIGN_KEEPS_SELLERS}</Typography>
          <FormControlLabel disabled={!seller}
            control={<Checkbox checked={understood} onChange={(e) => setUnderstood(e.target.checked)} />}
            label={`I understand that the customers of ${agencies.length === 1 ? 'this agency' : 'these agencies'} move to ${name || 'this seller'}`} />
          <Box>
            <Typography variant="caption" color="text.secondary" fontWeight={600}>Selected agencies:</Typography>
            <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap mt={0.5}>
              {agencies.map((a) => <Chip key={a.id} size="small" label={label(a)} onDelete={onRemove ? () => onRemove(a.id) : undefined} />)}
            </Stack>
          </Box>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" color="warning" onClick={assign} disabled={busy || !seller || !understood || !agencies.length}>
          Assign and move customers
        </Button>
      </DialogActions>
    </Dialog>
  );
}
